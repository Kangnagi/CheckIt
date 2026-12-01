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
  renderList();
  if (n.id === currentId) renderMeta(n);
}

// ───── 목록 ─────
function fmtTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
}

function renderList() {
  const q = $('#search').value.trim().toLowerCase();
  const list = $('#noteList');
  list.innerHTML = '';
  const sorted = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const n of sorted) {
    const text = htmlToText(n.html);
    const checkText = (n.checklist || []).map((i) => i.text).join(' ');
    if (q && !`${n.title} ${text} ${checkText}`.toLowerCase().includes(q)) continue;

    const total = (n.checklist || []).length;
    const done = (n.checklist || []).filter((i) => i.done).length;
    const hasImg = /<img/i.test(n.html || '');
    const firstLine = text.split('\n')[0];

    const li = document.createElement('li');
    li.className = 'note-item' + (n.id === currentId ? ' active' : '');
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
    li.addEventListener('click', () => select(n.id));
    list.append(li);
  }
  $('#empty').hidden = notes.length > 0;
  if (!notes.length) $('#editorWrap').hidden = true;
}

// ───── 선택/편집 ─────
function select(id) {
  const n = notes.find((x) => x.id === id);
  if (!n) return;
  currentId = id;
  $('#editorWrap').hidden = false;
  editor.load(n);
  renderMeta(n);
  renderList();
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
  $('#search').value = '';
  const n = await window.listup.create();
  notes.unshift(n);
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
$('#search').addEventListener('input', renderList);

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
  renderList();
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
