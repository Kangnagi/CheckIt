// 스티커 창 — 메모 하나를 바탕화면 위에 작게 띄움
const $ = (s) => document.querySelector(s);
const noteId = new URLSearchParams(location.search).get('id');

// 스티커는 제목을 머리 막대에 두므로 편집기 안의 제목 칸은 숨김
const editor = new NoteEditor($('#editor'), { showTitle: false });
let note = null;

function paint(n) {
  applyColor(document.body, n.color);
  $('#pinBtn').classList.toggle('on', n.sticky.onTop !== false);
  $('#pinBtn').title = n.sticky.onTop !== false ? '항상 위에 두기: 켜짐' : '항상 위에 두기: 꺼짐';
  document.title = n.title || '스티커메모';
}

$('#title').addEventListener('input', () => {
  note.title = $('#title').value;
  editor.note.title = note.title;
  editor.saveTitle();
});
$('#title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    editor.bodyEl.focus();
  }
});

// 색 고르기
for (const [key, c] of Object.entries(COLORS)) {
  const b = document.createElement('button');
  b.className = 'swatch';
  b.title = c.name;
  b.style.background = c.bg;
  b.style.borderColor = c.bar;
  b.addEventListener('click', () => {
    note.color = editor.note.color = key;
    paint(note);
    editor.push({ color: key });
    $('#palette').hidden = true;
  });
  $('#palette').append(b);
}
$('#colorBtn').addEventListener('click', () => ($('#palette').hidden = !$('#palette').hidden));

$('#pinBtn').addEventListener('click', () => {
  note.sticky.onTop = note.sticky.onTop === false;
  paint(note);
  window.listup.setOnTop(noteId, note.sticky.onTop);
});
$('#openBtn').addEventListener('click', () => {
  editor.flush();
  window.listup.focusInMain(noteId);
});
$('#closeBtn').addEventListener('click', () => {
  editor.flush();
  window.listup.closeSticky(noteId);
});
$('#imgBtn').addEventListener('click', () => editor.attachImages());
$('#checkBtn').addEventListener('click', () => editor.addItem());

editor.onChange = (n) => {
  note = n;
  paint(n);
};

window.listup.onUpdated((n) => {
  if (n.id !== noteId) return;
  note = n;
  paint(n);
  if (document.activeElement !== $('#title')) $('#title').value = n.title || '';
  editor.refresh(n);
});
window.listup.onDeleted((id) => id === noteId && window.close());

addEventListener('beforeunload', () => editor.flush());

(async () => {
  note = await window.listup.get(noteId);
  if (!note) return window.close();
  $('#title').value = note.title || '';
  editor.load(note);
  paint(note);
})();
