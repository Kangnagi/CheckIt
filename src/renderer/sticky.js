// 스티커 창 — 메모 하나를 바탕화면 위에 작게 띄움
const $ = (s) => document.querySelector(s);
const noteId = new URLSearchParams(location.search).get('id');

// 스티커는 제목을 머리 막대에 두므로 편집기 안의 제목 칸은 숨김
const editor = new NoteEditor($('#editor'), { showTitle: false });
let note = null;
// 체크리스트를 다 끝내면 머리 막대 제목에도 취소선
editor.onProgress = (allDone) => $('#title').classList.toggle('all-done', allDone);

function paint(n) {
  applyColor(document.body, n.color);
  $('#pinBtn').classList.toggle('on', n.sticky.onTop === true);
  $('#pinBtn').title = n.sticky.onTop === true ? '항상 위에 두기: 켜짐' : '항상 위에 두기: 꺼짐';
  document.title = n.title || '스티커메모';
}

// ───────── 제목 칸: 끌면 창 이동, 더블클릭하면 제목 수정 ─────────
// app-region: drag 를 쓰면 Windows가 마우스를 가로채 더블클릭이 안 들어오므로 직접 옮긴다.
const titleEl = $('#title');
let drag = null;
let titleBefore = '';

titleEl.addEventListener('mousedown', (e) => {
  if (titleEl.readOnly) e.preventDefault(); // 끌 때 글자 선택·커서 안 생기게
});
titleEl.addEventListener('pointerdown', (e) => {
  if (!titleEl.readOnly || e.button !== 0) return;
  titleEl.setPointerCapture(e.pointerId); // 창 밖으로 빨리 움직여도 계속 따라옴
  // 위치 계산은 메인 프로세스가 실제 커서 위치로 함 — 여기선 "움직였다"만 알림
  drag = { sx: e.screenX, sy: e.screenY, moved: false };
  window.listup.moveStickyStart();
});
titleEl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  // 더블클릭하려다 살짝 흔들린 건 무시
  if (!drag.moved && Math.abs(e.screenX - drag.sx) + Math.abs(e.screenY - drag.sy) < 3) return;
  drag.moved = true;
  window.listup.moveSticky();
});
const endDrag = () => {
  if (!drag) return;
  if (drag.moved) window.listup.moveStickyEnd(); // 옮긴 자리 저장
  drag = null;
};
titleEl.addEventListener('pointerup', endDrag);
titleEl.addEventListener('pointercancel', endDrag);
titleEl.addEventListener('lostpointercapture', endDrag);

function startTitleEdit() {
  titleBefore = titleEl.value;
  titleEl.readOnly = false;
  titleEl.classList.add('editing');
  titleEl.focus();
  titleEl.select();
}
function endTitleEdit() {
  if (titleEl.readOnly) return;
  titleEl.readOnly = true;
  titleEl.classList.remove('editing');
  titleEl.setSelectionRange(0, 0);
  titleEl.scrollLeft = 0;
}
// 더블클릭: 끌기 모드 → 수정 시작, 수정 중 → 수정 완료(입력한 제목은 이미 저장 중)
titleEl.addEventListener('dblclick', (e) => {
  if (titleEl.readOnly) return startTitleEdit();
  e.preventDefault();
  titleEl.blur(); // blur → endTitleEdit 로 끌기 모드 복귀
  window.getSelection()?.removeAllRanges(); // 더블클릭으로 잡힌 단어 선택 표시 지우기
});
titleEl.addEventListener('blur', endTitleEdit);

titleEl.addEventListener('input', () => {
  note.title = titleEl.value;
  editor.note.title = note.title;
  editor.saveTitle();
});
titleEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    endTitleEdit();
    editor.bodyEl.focus();
  } else if (e.key === 'Escape') {
    // 고치기 전 제목으로 되돌림
    e.preventDefault();
    if (titleEl.value !== titleBefore) {
      titleEl.value = titleBefore;
      titleEl.dispatchEvent(new Event('input'));
    }
    titleEl.blur();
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
  note.sticky.onTop = note.sticky.onTop !== true;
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
// 알림이 울리거나 시간이 흐르면 항목의 알림 시각 글자(지남·오늘·내일)를 맞춤
window.listup.onReminderFired((id) => id === noteId && editor.repaintReminders());
setInterval(() => editor.repaintReminders(), 60 * 1000);

addEventListener('beforeunload', () => editor.flush());

(async () => {
  note = await window.listup.get(noteId);
  if (!note) return window.close();
  $('#title').value = note.title || '';
  editor.load(note);
  paint(note);
})();
