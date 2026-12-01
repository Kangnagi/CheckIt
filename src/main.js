// 리스트업 — 메인 프로세스
// 역할: 창 관리(메인 창 + 스티커 창들), 데이터 저장(JSON 파일), 이미지 파일 저장, 창 사이 동기화
const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu, Tray, nativeImage, screen } = require('electron');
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
let db = { notes: [], settings: {} };
try {
  db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!Array.isArray(db.notes)) db.notes = [];
} catch {
  /* 첫 실행이면 파일이 없음 */
}
// 0.2.0까지는 스티커가 기본으로 "항상 위"라 다른 창을 가렸음 → 한 번만 모두 끔 (📍로 다시 켤 수 있음)
if (db.settings && !db.settings.onTopDefaultOff) {
  for (const n of db.notes) if (n.sticky) n.sticky.onTop = false;
  db.settings.onTopDefaultOff = true;
}
db.settings ||= {};

// 목록 정리(0.4.0~): 메모 안에 메모(parentId), 직접 정한 순서(order), 아이콘(icon), 즐겨찾기(favorite = 넣은 시각, 0이면 아님)
// 예전 메모엔 순서가 없음 → 예전 목록처럼 최근 고친 순으로 매김
if (db.notes.some((n) => typeof n.order !== 'number')) {
  [...db.notes].sort((a, b) => b.updatedAt - a.updatedAt).forEach((n, i) => {
    if (typeof n.order !== 'number') n.order = i;
  });
}
{
  const ids = new Set(db.notes.map((n) => n.id));
  for (const n of db.notes) {
    if (!n.parentId || !ids.has(n.parentId)) n.parentId = null; // 상위 메모가 없어졌으면 맨 위로
    n.icon ||= '';
    n.favorite ||= 0;
  }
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

const siblingsOf = (parentId) => db.notes.filter((n) => n.parentId === parentId);

// 맨 위(가장 작은 순서보다 1 작게) 또는 맨 아래 순서 값
function edgeOrder(parentId, atEnd) {
  const sib = siblingsOf(parentId);
  if (!sib.length) return 0;
  const orders = sib.map((n) => n.order);
  return atEnd ? Math.max(...orders) + 1 : Math.min(...orders) - 1;
}

// 맨 위 메모는 목록 맨 위에, 하위 메모는 그 메모 안 맨 아래에 (Notion과 같음)
function newNote(parentId = null) {
  const now = Date.now();
  if (parentId && !findNote(parentId)) parentId = null;
  return {
    id: crypto.randomUUID(),
    title: '',
    html: '',
    checklist: [],
    color: 'yellow',
    createdAt: now,
    updatedAt: now,
    parentId,
    order: edgeOrder(parentId, !!parentId),
    icon: '',
    favorite: 0,
    sticky: { open: false, onTop: false, bounds: null }, // 항상 위는 📍로 직접 켤 때만
  };
}

// id 메모를 parentId 아래로 옮기면 고리(자기 자신 안으로)가 생기는지
function makesCycle(id, parentId) {
  for (let p = parentId; p; p = findNote(p)?.parentId) if (p === id) return true;
  return false;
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
const stickySize = new Map(); // noteId → [너비, 높이] (끌어서 옮길 때 유지할 크기)
let quitting = false;
let tray = null;

const ICON_PATH = path.join(__dirname, 'assets', 'icon.png');
// Windows 시작할 때 자동 실행되면 이 인자가 붙음 → 메인 창은 숨기고 스티커만 띄움
const STARTED_HIDDEN = process.argv.includes('--hidden');

function createMainWindow({ show = true } = {}) {
  mainWin = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 640,
    minHeight: 420,
    title: '리스트업',
    icon: ICON_PATH,
    show: false,
    backgroundColor: '#f7f6f3',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), spellcheck: false }, // 맞춤법 검사기는 창마다 메모리를 먹고 본문에서도 꺼 둠
  });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (show) mainWin.once('ready-to-show', () => mainWin.show());

  // X를 눌러도 끄지 않고 트레이로 숨김 (스티커는 그대로). 완전 종료는 트레이 메뉴의 "종료"
  mainWin.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    mainWin.hide();
    if (!db.settings.trayHintShown && tray) {
      tray.displayBalloon({
        iconType: 'info',
        title: '리스트업은 계속 실행 중이에요',
        content: '작업 표시줄 오른쪽 트레이 아이콘을 누르면 다시 열려요. 끄려면 아이콘 우클릭 → 종료.',
      });
      db.settings.trayHintShown = true;
      scheduleSave();
    }
  });
  mainWin.on('closed', () => {
    mainWin = null;
  });
}

function showMain(noteId) {
  if (!mainWin) createMainWindow();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  if (!noteId) return;
  const send = () => mainWin.webContents.send('main:selectNote', noteId);
  if (mainWin.webContents.isLoading()) mainWin.webContents.once('did-finish-load', send);
  else send();
}

// ───────── 트레이 + 자동 실행 ─────────
// 개발 실행(npm start)에서는 electron.exe가 등록돼 버리므로 설치본에서만 켤 수 있게 함
const canAutoStart = app.isPackaged;
const isAutoStart = () => canAutoStart && app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
function setAutoStart(on) {
  if (!canAutoStart) return;
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
}

function createNoteAndBroadcast() {
  const note = newNote(null);
  db.notes.unshift(note);
  scheduleSave();
  broadcast('note:created', note);
  return note;
}

function buildTrayMenu() {
  const stickyCount = stickyWins.size;
  return Menu.buildFromTemplate([
    { label: '리스트업 열기', click: () => showMain() },
    { label: '새 메모', click: () => showMain(createNoteAndBroadcast().id) },
    { label: '새 스티커메모', click: () => openSticky(createNoteAndBroadcast().id) },
    {
      label: `스티커 모두 앞으로 (${stickyCount})`,
      enabled: stickyCount > 0,
      click: () => stickyWins.forEach((w) => !w.isDestroyed() && (w.show(), w.moveTop())),
    },
    { type: 'separator' },
    {
      label: canAutoStart ? 'Windows 시작 시 자동 실행' : 'Windows 시작 시 자동 실행 (설치본에서만)',
      type: 'checkbox',
      enabled: canAutoStart,
      checked: isAutoStart(),
      click: (item) => setAutoStart(item.checked),
    },
    { type: 'separator' },
    { label: '종료', click: () => app.quit() },
  ]);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON_PATH).resize({ width: 16, height: 16, quality: 'best' }));
  tray.setToolTip('리스트업');
  tray.on('click', () => showMain());
  // 메뉴는 열 때마다 새로 만들어 스티커 개수·자동 실행 상태를 최신으로
  tray.on('right-click', () => tray.popUpContextMenu(buildTrayMenu()));
  // 자동 점검 스크립트에서만 쓰는 손잡이
  if (process.env.LISTUP_TEST) global.__listupTest = { tray, buildTrayMenu, stickyWins };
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
    maximizable: false, // 끌기 막대를 더블클릭해도 전체 화면으로 커지지 않게
    alwaysOnTop: note.sticky.onTop === true,
    skipTaskbar: true,
    title: note.title || '스티커메모',
    backgroundColor: '#fff7b8',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), spellcheck: false }, // 맞춤법 검사기는 창마다 메모리를 먹고 본문에서도 꺼 둠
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
  // 제목 칸 끌기에 쓸 창 크기 — 사용자가 크기를 바꿀 때만 다시 잰다 (아래 sticky:move 참고)
  stickySize.set(noteId, win.getSize());
  win.on('resized', () => !win.isDestroyed() && stickySize.set(noteId, win.getSize()));
  win.on('closed', () => {
    stickyWins.delete(noteId);
    stickySize.delete(noteId);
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

ipcMain.handle('notes:create', (e, opts = {}) => {
  const note = newNote(opts.parentId || null);
  db.notes.unshift(note);
  scheduleSave();
  broadcast('note:created', note, e.sender);
  return note;
});

// 목록 정리: 위치·순서·아이콘·즐겨찾기. 내용이 바뀐 건 아니라서 "고친 날"은 그대로 둔다
ipcMain.handle('notes:organize', (e, id, patch) => {
  const note = findNote(id);
  if (!note) return null;
  if ('parentId' in patch) {
    const p = patch.parentId || null;
    if (p && (!findNote(p) || makesCycle(id, p))) return null;
    note.parentId = p;
  }
  if (Number.isFinite(patch.order)) note.order = patch.order;
  if (typeof patch.icon === 'string') note.icon = patch.icon.slice(0, 16);
  if ('favorite' in patch) note.favorite = patch.favorite ? Date.now() : 0;
  scheduleSave();
  broadcast('note:updated', note, e.sender);
  return note;
});

// 복제: 바로 아래에 같은 내용의 메모 (이미지 파일은 같이 씀 — 어느 메모든 쓰는 한 지워지지 않음)
ipcMain.handle('notes:duplicate', (_e, id) => {
  const src = findNote(id);
  if (!src) return null;
  const next = siblingsOf(src.parentId)
    .filter((n) => n.order > src.order)
    .reduce((m, n) => Math.min(m, n.order), Infinity);
  const note = {
    ...newNote(src.parentId),
    title: src.title ? `${src.title} (사본)` : '',
    html: src.html,
    checklist: src.checklist.map((i) => ({ ...i, id: crypto.randomUUID() })),
    color: src.color,
    icon: src.icon,
    order: next === Infinity ? src.order + 1 : (src.order + next) / 2,
  };
  db.notes.unshift(note);
  scheduleSave();
  broadcast('note:created', note); // 보낸 창도 이걸로 목록에 넣음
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
  const kids = siblingsOf(id).sort((a, b) => a.order - b.order);
  const { response } = await dialog.showMessageBox(owner, {
    type: 'warning',
    buttons: ['삭제', '취소'],
    defaultId: 1,
    cancelId: 1,
    title: '메모 삭제',
    message: `"${note.title || '제목 없음'}" 메모를 삭제할까요?`,
    detail:
      '삭제하면 되돌릴 수 없습니다.' +
      (kids.length ? `\n안에 있는 메모 ${kids.length}개는 지워지지 않고 한 단계 위로 옮겨집니다.` : ''),
  });
  if (response !== 0) return false;
  closeSticky(id);
  // 하위 메모는 지운 메모 자리에 순서 그대로 꺼내 놓음
  if (kids.length) {
    const next = siblingsOf(note.parentId)
      .filter((n) => n.order > note.order)
      .reduce((m, n) => Math.min(m, n.order), Infinity);
    const gap = next === Infinity ? 1 : next - note.order;
    kids.forEach((k, i) => {
      k.parentId = note.parentId;
      k.order = note.order + (gap * (i + 1)) / (kids.length + 1);
      broadcast('note:updated', k);
    });
  }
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

// 스티커 제목 칸을 끌어서 옮기기 (보낸 창만 움직임)
const stickyIdOf = (wc) => {
  for (const [id, w] of stickyWins) if (!w.isDestroyed() && w.webContents === wc) return id;
  return null;
};
// 위치는 화면 이벤트 좌표가 아니라 실제 마우스 커서(screen.getCursorScreenPoint)로 계산한다
// — 창이 움직이는 중엔 창 기준 좌표가 밀려서 마우스보다 더 멀리 날아감.
// 크기는 stickySize(사용자가 크기를 바꿀 때만 잼)로 고정: 배율 125%·150% 화면에서
// setPosition 이나 "지금 크기"로 setBounds 하면 옮길 때마다 창이 1px씩 커짐 (직접 재 봄)
const dragStart = new Map();
ipcMain.on('sticky:moveStart', (e) => {
  const id = stickyIdOf(e.sender);
  if (id) dragStart.set(id, { cursor: screen.getCursorScreenPoint(), pos: stickyWins.get(id).getPosition() });
});
function followCursor(id) {
  const s = dragStart.get(id);
  const win = stickyWins.get(id);
  if (!s || !win || win.isDestroyed()) return;
  const c = screen.getCursorScreenPoint();
  const [width, height] = stickySize.get(id) || win.getSize();
  win.setBounds({ x: s.pos[0] + c.x - s.cursor.x, y: s.pos[1] + c.y - s.cursor.y, width, height });
}
ipcMain.on('sticky:move', (e) => {
  const id = stickyIdOf(e.sender);
  if (id) followCursor(id);
});
ipcMain.on('sticky:moveEnd', (e) => {
  const id = stickyIdOf(e.sender);
  if (id) followCursor(id); // 마지막 위치까지 맞춘 뒤 끝냄
  dragStart.delete(id);
  const note = id && findNote(id);
  if (!note) return;
  note.sticky.bounds = stickyWins.get(id).getBounds();
  scheduleSave();
});

// 메인 창을 띄우고 해당 메모를 열기 (스티커의 "크게 보기" 버튼)
ipcMain.handle('main:focusNote', (_e, id) => showMain(id));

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
// 이미 실행 중일 때 바로가기를 또 누르면 → 숨어 있던 메인 창을 보여 줌
app.on('second-instance', () => showMain());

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
  createTray();
  createMainWindow({ show: !STARTED_HIDDEN });
  // 지난번에 열려 있던 스티커 다시 띄우기
  for (const n of db.notes) if (n.sticky && n.sticky.open) openSticky(n.id);
  cleanupImages();
});

app.on('before-quit', () => {
  quitting = true;
});

// 창이 다 닫혀도 트레이에 남아 있음 (종료는 트레이 메뉴에서)
app.on('window-all-closed', () => {});
app.on('will-quit', saveNow);
