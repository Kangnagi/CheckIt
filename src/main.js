// 리스트업 — 메인 프로세스
// 역할: 창 관리(메인 창 + 스티커 창들), 데이터 저장(JSON 파일), 이미지 파일 저장, 창 사이 동기화
const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

// listup://img/<파일명> 으로 저장된 이미지를 불러오기 위한 전용 주소 체계
protocol.registerSchemesAsPrivileged([
  { scheme: 'listup', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// 프로그램을 두 번 실행하면 새로 띄우지 않고 기존 창을 앞으로
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// 데이터 폴더를 %APPDATA%\listup 으로 고정 (개발 실행과 설치본이 같은 데이터를 씀)
// 점검용 실행처럼 앞에서 userData를 따로 지정했으면 그걸 존중
if (path.basename(app.getPath('userData')) === app.getName()) {
  app.setPath('userData', path.join(app.getPath('appData'), 'listup'));
}
const DATA_DIR = app.getPath('userData');
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const IMG_DIR = path.join(DATA_DIR, 'images');
fs.mkdirSync(IMG_DIR, { recursive: true });

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];

// ───────── 데이터 ─────────
let db = { notes: [] };
try {
  db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!Array.isArray(db.notes)) db.notes = [];
} catch {
  /* 첫 실행이면 파일이 없음 */
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  // 임시 파일에 쓰고 바꿔치기 → 저장 도중 꺼져도 기존 파일이 깨지지 않음
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

const findNote = (id) => db.notes.find((n) => n.id === id);

function newNote() {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    title: '',
    html: '',
    checklist: [],
    color: 'yellow',
    createdAt: now,
    updatedAt: now,
    sticky: { open: false, onTop: true, bounds: null },
  };
}

// 모든 창에 변경 알림 (보낸 창은 제외 — 입력 중 커서가 튀지 않도록)
function broadcast(channel, payload, exceptWebContents) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents === exceptWebContents) continue;
    win.webContents.send(channel, payload);
  }
}

// ───────── 창 ─────────
let mainWin = null;
const stickyWins = new Map(); // noteId → BrowserWindow
let quitting = false;

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 640,
    minHeight: 420,
    title: '리스트업',
    backgroundColor: '#f7f6f3',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin.on('closed', () => {
    mainWin = null;
    app.quit(); // 메인 창을 닫으면 앱 전체 종료 (열린 스티커는 다음 실행 때 복원)
  });
}

function openSticky(noteId) {
  const note = findNote(noteId);
  if (!note) return;
  const existing = stickyWins.get(noteId);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return;
  }
  const b = note.sticky.bounds || {};
  const win = new BrowserWindow({
    width: b.width || 300,
    height: b.height || 320,
    x: b.x,
    y: b.y,
    minWidth: 200,
    minHeight: 140,
    frame: false,
    alwaysOnTop: note.sticky.onTop !== false,
    skipTaskbar: true,
    title: note.title || '스티커메모',
    backgroundColor: '#fff7b8',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'sticky.html'), { query: { id: noteId } });
  stickyWins.set(noteId, win);

  const rememberBounds = () => {
    const n = findNote(noteId);
    if (n && !win.isDestroyed()) {
      n.sticky.bounds = win.getBounds();
      scheduleSave();
    }
  };
  win.on('moved', rememberBounds);
  win.on('resized', rememberBounds);
  win.on('closed', () => {
    stickyWins.delete(noteId);
    const n = findNote(noteId);
    // 앱 종료 때문에 닫힌 거면 "열려 있음"을 유지 → 다음 실행 때 다시 띄움
    if (n && !quitting) {
      n.sticky.open = false;
      scheduleSave();
      broadcast('note:updated', n);
    }
  });

  note.sticky.open = true;
  scheduleSave();
  broadcast('note:updated', note);
}

function closeSticky(noteId) {
  const win = stickyWins.get(noteId);
  if (win && !win.isDestroyed()) win.close();
}

// ───────── IPC (화면 ↔ 메인 프로세스) ─────────
ipcMain.handle('notes:list', () => db.notes);
ipcMain.handle('notes:get', (_e, id) => findNote(id) || null);

ipcMain.handle('notes:create', (e) => {
  const note = newNote();
  db.notes.unshift(note);
  scheduleSave();
  broadcast('note:created', note, e.sender);
  return note;
});

// 화면에서 바뀐 필드만 보내면 합쳐서 저장
ipcMain.handle('notes:update', (e, id, patch) => {
  const note = findNote(id);
  if (!note) return null;
  for (const key of ['title', 'html', 'checklist', 'color']) {
    if (key in patch) note[key] = patch[key];
  }
  note.updatedAt = Date.now();
  scheduleSave();
  broadcast('note:updated', note, e.sender);
  const win = stickyWins.get(id);
  if (win && !win.isDestroyed() && 'title' in patch) win.setTitle(note.title || '스티커메모');
  return note;
});

ipcMain.handle('notes:delete', async (e, id) => {
  const note = findNote(id);
  if (!note) return false;
  const owner = BrowserWindow.fromWebContents(e.sender);
  const { response } = await dialog.showMessageBox(owner, {
    type: 'warning',
    buttons: ['삭제', '취소'],
    defaultId: 1,
    cancelId: 1,
    title: '메모 삭제',
    message: `"${note.title || '제목 없음'}" 메모를 삭제할까요?`,
    detail: '삭제하면 되돌릴 수 없습니다.',
  });
  if (response !== 0) return false;
  closeSticky(id);
  db.notes = db.notes.filter((n) => n.id !== id);
  scheduleSave();
  cleanupImages();
  broadcast('note:deleted', id);
  return true;
});

ipcMain.handle('sticky:open', (_e, id) => openSticky(id));
ipcMain.handle('sticky:close', (_e, id) => closeSticky(id));
ipcMain.handle('sticky:setOnTop', (_e, id, onTop) => {
  const note = findNote(id);
  if (!note) return;
  note.sticky.onTop = onTop;
  const win = stickyWins.get(id);
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(onTop);
  scheduleSave();
  broadcast('note:updated', note);
});

// 메인 창을 띄우고 해당 메모를 열기 (스티커의 "크게 보기" 버튼)
ipcMain.handle('main:focusNote', (_e, id) => {
  if (!mainWin) createMainWindow();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  const send = () => mainWin.webContents.send('main:selectNote', id);
  if (mainWin.webContents.isLoading()) mainWin.webContents.once('did-finish-load', send);
  else send();
});

// 이미지 저장: 화면에서 붙여넣기/끌어놓기한 이미지 바이트를 파일로 저장하고 주소를 돌려줌
function storeImageBuffer(buffer, ext) {
  ext = String(ext || 'png').toLowerCase().replace('jpeg', 'jpg');
  if (!IMAGE_EXT.includes(ext)) ext = 'png';
  const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(IMG_DIR, name), Buffer.from(buffer));
  return `listup://img/${name}`;
}
ipcMain.handle('image:save', (_e, bytes, ext) => storeImageBuffer(bytes, ext));

// "이미지 첨부" 버튼: 파일 선택 창 → 복사해서 저장
ipcMain.handle('image:pick', async (e) => {
  const owner = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(owner, {
    title: '이미지 첨부',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '이미지', extensions: IMAGE_EXT }],
  });
  if (canceled) return [];
  return filePaths.map((p) => storeImageBuffer(fs.readFileSync(p), path.extname(p).slice(1)));
});

// 어떤 메모에서도 쓰지 않는 이미지 파일 정리
function cleanupImages() {
  const used = new Set();
  for (const n of db.notes) {
    for (const m of (n.html || '').matchAll(/listup:\/\/img\/([\w.-]+)/g)) used.add(m[1]);
  }
  for (const f of fs.readdirSync(IMG_DIR)) {
    if (!used.has(f)) fs.rmSync(path.join(IMG_DIR, f), { force: true });
  }
}

// ───────── 앱 시작/종료 ─────────
app.on('second-instance', () => {
  if (!mainWin) createMainWindow();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
});

app.whenReady().then(() => {
  protocol.handle('listup', (req) => {
    const url = new URL(req.url);
    const name = path.basename(decodeURIComponent(url.pathname)); // 경로 탈출 방지
    return net.fetch(pathToFileURL(path.join(IMG_DIR, name)).toString());
  });

  // 메모 안의 링크는 앱 안이 아니라 기본 브라우저로 열기
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (ev) => ev.preventDefault());
  });

  Menu.setApplicationMenu(null);
  createMainWindow();
  // 지난번에 열려 있던 스티커 다시 띄우기
  for (const n of db.notes) if (n.sticky && n.sticky.open) openSticky(n.id);
  cleanupImages();
});

app.on('before-quit', () => {
  quitting = true;
});

// 메인 창을 닫으면 앱 전체 종료 (스티커도 함께 닫히고, 다음 실행 때 복원)
app.on('window-all-closed', () => app.quit());
app.on('will-quit', saveNow);
