// 메인 창 — 왼쪽 메모 목록 + 오른쪽 편집기
const $ = (s) => document.querySelector(s);

let notes = [];
let currentId = null;
const editor = new NoteEditor($('#editor'));

// 편집기에서 저장될 때마다 목록의 해당 메모도 최신으로
editor.onChange = (n) => upsert(n);

function upsert(n) {
  const i = notes.findIndex((x) => x.id === n.id);
  if (i >= 0) notes[i] = n;
  else notes.unshift(n);
  patchItem(n);
  if (n.id === currentId) renderMeta(n);
}

// 메모 하나가 바뀌었을 때 그 칸만 고침 (저장될 때마다 2,000칸을 다시 그리지 않도록)
function patchItem(n) {
  const list = $('#noteList');
  if ($('#search').value.trim() || !list.firstElementChild) return scheduleRender(); // 검색 중엔 걸러야 하니 통째로
  const old = itemCache.get(n.id);
  const oldLi = old && old.li;
  const it = listItem(n);
  it.li.classList.toggle('active', n.id === currentId);
  if (oldLi && oldLi !== it.li && oldLi.isConnected) oldLi.replaceWith(it.li);
  // 가장 최근에 고친 메모면 맨 위로 (목록은 고친 시각 순)
  const first = list.firstElementChild;
  const firstNote = first && notes.find((x) => x.id === first.dataset.id);
  if (!it.li.isConnected || (first !== it.li && (!firstNote || n.updatedAt >= firstNote.updatedAt))) list.prepend(it.li);
}

function removeItem(id) {
  const hit = itemCache.get(id);
  if (hit) hit.li.remove();
  itemCache.delete(id);
}

// 목록 다시 그리기는 한 화면 갱신(프레임)에 한 번만 — 저장·동기화가 몰려도 여러 번 그리지 않음
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderList();
  });
}

// ───── 목록 ─────
function fmtTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
}

// 메모마다 목록 칸(li)과 검색용 글자를 만들어 두고, 메모가 바뀌었을 때만 다시 만듦
// (예전엔 글자 하나 칠 때마다 모든 메모 본문을 다시 해석해서 메모가 많으면 느렸음)
const itemCache = new Map(); // id → { key, li, haystack }

function listItem(n) {
  const key = `${n.updatedAt}|${n.color}|${n.sticky && n.sticky.open}|${n.title}`;
  const hit = itemCache.get(n.id);
  if (hit && hit.key === key) return hit;

  const text = htmlToText(n.html);
  const checkText = (n.checklist || []).map((i) => i.text).join(' ');
  const total = (n.checklist || []).length;
  const done = (n.checklist || []).filter((i) => i.done).length;
  const hasImg = /<img/i.test(n.html || '');
  const firstLine = text.split('\n')[0];

  const li = document.createElement('li');
  li.className = 'note-item';
  li.dataset.id = n.id;
  applyColor(li, n.color);
  li.innerHTML = `
    <div class="ni-top">
      <span class="ni-title"></span>
      ${n.sticky && n.sticky.open ? '<span class="ni-badge" title="스티커로 떠 있음">📌</span>' : ''}
    </div>
    <div class="ni-preview"></div>
    <div class="ni-meta">
      <span>${fmtTime(n.updatedAt)}</span>
      ${hasImg ? '<span>🖼</span>' : ''}
      ${total ? `<span class="${done === total ? 'all-done' : ''}">☑ ${done}/${total}</span>` : ''}
    </div>`;
  li.querySelector('.ni-title').textContent = n.title || firstLine || '제목 없음';
  li.querySelector('.ni-preview').textContent = n.title ? firstLine : text.split('\n')[1] || '';
  const entry = { key, li, haystack: `${n.title} ${text} ${checkText}`.toLowerCase() };
  itemCache.set(n.id, entry);
  return entry;
}

function renderList() {
  const q = $('#search').value.trim().toLowerCase();
  const sorted = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
  const lis = [];
  for (const n of sorted) {
    const it = listItem(n);
    if (q && !it.haystack.includes(q)) continue;
    it.li.classList.toggle('active', n.id === currentId);
    lis.push(it.li);
  }
  $('#noteList').replaceChildren(...lis);
  // 지워진 메모의 칸은 버림
  if (itemCache.size > notes.length) {
    const alive = new Set(notes.map((n) => n.id));
    for (const id of itemCache.keys()) if (!alive.has(id)) itemCache.delete(id);
  }
  $('#empty').hidden = notes.length > 0;
  if (!notes.length) $('#editorWrap').hidden = true;
}

// 목록 클릭은 한 곳에서 처리 (칸마다 이벤트를 달지 않음)
$('#noteList').addEventListener('click', (e) => {
  const li = e.target.closest('.note-item');
  if (li) select(li.dataset.id);
});

function markActive() {
  for (const li of $('#noteList').querySelectorAll('.note-item.active')) li.classList.remove('active');
  const hit = itemCache.get(currentId);
  if (hit) hit.li.classList.add('active');
}

// ───── 선택/편집 ─────
function select(id) {
  const n = notes.find((x) => x.id === id);
  if (!n) return;
  currentId = id;
  $('#editorWrap').hidden = false;
  editor.load(n);
  renderMeta(n);
  markActive(); // 목록 전체를 다시 그리지 않고 선택 표시만 옮김
}

function renderMeta(n) {
  applyColor($('#paper'), n.color);
  document.querySelectorAll('#colors button').forEach((b) => b.classList.toggle('on', b.dataset.color === n.color));
  const open = n.sticky && n.sticky.open;
  $('#stickyBtn').textContent = open ? '📌 스티커 닫기' : '📌 스티커로 띄우기';
  $('#stickyBtn').classList.toggle('on', !!open);
  $('#status').textContent = `만든 날 ${new Date(n.createdAt).toLocaleString('ko-KR')} · 고친 날 ${new Date(
    n.updatedAt
  ).toLocaleString('ko-KR')}`;
}

async function createNote() {
  editor.flush();
  const hadQuery = !!$('#search').value;
  $('#search').value = '';
  const n = await window.listup.create();
  notes.unshift(n);
  if (hadQuery) renderList(); // 검색어를 지웠으니 목록 전체를 다시
  else patchItem(n); // 새 칸만 맨 위에 추가
  select(n.id);
  editor.titleEl.focus();
}

// ───── 도구 막대 ─────
for (const [key, c] of Object.entries(COLORS)) {
  const b = document.createElement('button');
  b.className = 'swatch';
  b.dataset.color = key;
  b.title = c.name;
  b.style.background = c.bg;
  b.style.borderColor = c.bar;
  b.addEventListener('click', () => {
    if (!currentId) return;
    editor.note.color = key;
    editor.push({ color: key });
  });
  $('#colors').append(b);
}

document.querySelectorAll('[data-cmd]').forEach((b) =>
  b.addEventListener('mousedown', (e) => {
    e.preventDefault(); // 버튼을 눌러도 본문 커서·선택이 유지되도록
    editor.format(b.dataset.cmd);
  })
);
$('#imgBtn').addEventListener('click', () => editor.attachImages());
$('#checkBtn').addEventListener('click', () => editor.addItem());
$('#stickyBtn').addEventListener('click', () => {
  const n = notes.find((x) => x.id === currentId);
  if (!n) return;
  editor.flush();
  if (n.sticky && n.sticky.open) window.listup.closeSticky(n.id);
  else window.listup.openSticky(n.id);
});
$('#delBtn').addEventListener('click', async () => {
  if (!currentId) return;
  editor.flush();
  await window.listup.remove(currentId); // 확인 창은 메인 프로세스가 띄움
});

$('#newBtn').addEventListener('click', createNote);
$('#emptyNew').addEventListener('click', createNote);
$('#search').addEventListener('input', scheduleRender);

addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    createNote();
  } else if (e.ctrlKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    $('#search').focus();
    $('#search').select();
  }
});

// ───── 다른 창(스티커)에서 온 변경 ─────
window.listup.onCreated((n) => upsert(n));
window.listup.onUpdated((n) => {
  upsert(n);
  if (n.id === currentId) editor.refresh(n);
});
window.listup.onDeleted((id) => {
  notes = notes.filter((n) => n.id !== id);
  if (id === currentId) {
    currentId = null;
    editor.note = null;
    if (notes.length) select([...notes].sort((a, b) => b.updatedAt - a.updatedAt)[0].id);
    else $('#editorWrap').hidden = true;
  }
  removeItem(id);
  if (!notes.length) renderList(); // 빈 화면 안내 표시
});
window.listup.onSelect((id) => select(id));

addEventListener('beforeunload', () => editor.flush());

// ───── 시작 ─────
(async () => {
  notes = await window.listup.list();
  renderList();
  const first = [...notes].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (first) select(first.id);
})();
