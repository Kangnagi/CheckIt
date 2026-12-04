// 메인 창 — 왼쪽 메모 목록(Notion처럼 메모 안에 메모, 끌어서 정리, 즐겨찾기) + 오른쪽 편집기
const $ = (s) => document.querySelector(s);

let notes = [];
let currentId = null;
const editor = new NoteEditor($('#editor'));

const getNote = (id) => notes.find((x) => x.id === id);

// 편집기에서 저장될 때마다 목록의 해당 메모도 최신으로
editor.onChange = (n) => upsert(n);

// 위치·순서·즐겨찾기가 바뀌면 목록 모양이 바뀌므로 통째로, 아니면 그 칸만 고침
const STRUCT_KEYS = ['parentId', 'order', 'favorite'];
function upsert(n) {
  const i = notes.findIndex((x) => x.id === n.id);
  const old = i >= 0 ? notes[i] : null;
  if (old) notes[i] = n;
  else notes.unshift(n);
  if (!old) insertNew(n);
  else if (STRUCT_KEYS.some((k) => old[k] !== n[k])) scheduleRender();
  else patchItem(n);
  if (n.id === currentId) renderMeta(n);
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

// ───── 트리 계산 ─────
// 펼친 메모 목록은 이 컴퓨터 화면 상태라서 메모 파일이 아닌 localStorage에 둠
const expanded = new Set(JSON.parse(localStorage.getItem('listup.expanded') || '[]'));
const saveExpanded = () => localStorage.setItem('listup.expanded', JSON.stringify([...expanded]));

let kidsMap = new Map(); // parentId(맨 바깥은 null) → 순서대로 정렬된 하위 메모들
function buildKids() {
  const ids = new Set(notes.map((n) => n.id));
  kidsMap = new Map();
  for (const n of notes) {
    const p = n.parentId && ids.has(n.parentId) ? n.parentId : null;
    if (!kidsMap.has(p)) kidsMap.set(p, []);
    kidsMap.get(p).push(n);
  }
  for (const arr of kidsMap.values()) arr.sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt);
}
const kidsOf = (id) => kidsMap.get(id) || [];
const parentOf = (n) => (n.parentId && getNote(n.parentId)) || null;

function isInside(id, ancestorId) {
  for (let n = getNote(id); n; n = parentOf(n)) if (n.id === ancestorId) return true;
  return false;
}
function pathOf(n) {
  const out = [];
  for (let p = parentOf(n); p; p = parentOf(p)) out.unshift(p);
  return out;
}

// ───── 목록 칸 ─────
function fmtTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
}

// 본문 글자 뽑기는 무거워서 메모가 바뀌었을 때만 (검색·제목 없는 메모 이름에 씀)
const textCache = new Map(); // id → { at, text, haystack }
function textOf(n) {
  const hit = textCache.get(n.id);
  if (hit && hit.at === n.updatedAt) return hit;
  const text = htmlToText(n.html);
  const checkText = (n.checklist || []).map((i) => i.text).join(' ');
  const entry = { at: n.updatedAt, text, haystack: `${n.title} ${text} ${checkText}`.toLowerCase() };
  textCache.set(n.id, entry);
  return entry;
}
const displayTitle = (n) => n.title || textOf(n).text.split('\n')[0] || '제목 없음';

// 아직 체크 안 한 항목 중 가장 이른 알림 (지난 게 있으면 그게 먼저)
function nextRemind(n) {
  let at = 0;
  for (const i of n.checklist || []) if (i.remindAt && !i.done && (!at || i.remindAt < at)) at = i.remindAt;
  return { at, late: !!at && at <= Date.now() };
}

function iconHtml(n) {
  // 아이콘이 없으면 메모 색 점
  return n.icon ? `<span class="ni-icon"></span>` : `<span class="ni-dot"></span>`;
}

// 트리 칸은 메모마다 만들어 두고(itemCache) 모양에 영향 주는 값이 바뀔 때만 다시 만듦
// (메모 2,000개를 저장할 때마다 다시 만들면 느림)
const itemCache = new Map(); // id → { key, li }

function treeItem(n, depth) {
  const kids = kidsOf(n.id).length;
  const open = expanded.has(n.id);
  const sticky = !!(n.sticky && n.sticky.open);
  const total = (n.checklist || []).length;
  const done = total ? n.checklist.filter((i) => i.done).length : 0;
  const remind = nextRemind(n);
  const key = `${n.updatedAt}|${n.title}|${n.icon}|${n.color}|${sticky}|${depth}|${kids}|${open}|${done}/${total}|${remind.at}|${remind.late}`;
  const hit = itemCache.get(n.id);
  if (hit && hit.key === key) return hit;

  const li = document.createElement('li');
  li.className = 'note-item' + (total && done === total ? ' all-done' : '');
  li.dataset.id = n.id;
  li.draggable = true;
  li.style.setProperty('--depth', depth);
  applyColor(li, n.color);
  li.innerHTML = `
    <button class="ni-toggle${kids ? '' : ' none'}" data-act="toggle" tabindex="-1"
      title="${kids ? (open ? '접기' : `펼치기 (안에 ${kids}개)`) : ''}">${open ? '▾' : '▸'}</button>
    ${iconHtml(n)}
    <span class="ni-title"></span>
    ${total ? `<span class="ni-count${done === total ? ' all-done' : ''}">${done}/${total}</span>` : ''}
    ${remind.at ? `<span class="ni-remind${remind.late ? ' late' : ''}" title="${remind.late ? '지난 알림' : '다음 알림'} ${fmtRemind(remind.at)}">${ICON_BELL}</span>` : ''}
    ${sticky ? '<span class="ni-badge" title="스티커로 떠 있음">📌</span>' : ''}
    <span class="ni-actions">
      <button data-act="menu" tabindex="-1" title="더보기 (우클릭)">⋯</button>
      <button data-act="add" tabindex="-1" title="이 메모 안에 새 메모">＋</button>
    </span>`;
  if (n.icon) li.querySelector('.ni-icon').textContent = n.icon;
  li.querySelector('.ni-title').textContent = displayTitle(n);
  li.title = `고친 날 ${fmtTime(n.updatedAt)}`;
  const entry = { key, li };
  itemCache.set(n.id, entry);
  return entry;
}

// 즐겨찾기·검색 결과 칸 (몇 개 안 되니 그때그때 만듦)
function flatItem(n, { preview = false } = {}) {
  const li = document.createElement('li');
  const total = (n.checklist || []).length;
  li.className = 'note-item flat' + (total && n.checklist.every((i) => i.done) ? ' all-done' : '');
  li.dataset.id = n.id;
  applyColor(li, n.color);
  const path = pathOf(n).map(displayTitle).join(' › ');
  li.innerHTML = `
    <div class="ni-line">${iconHtml(n)}<span class="ni-title"></span>
      <span class="ni-actions"><button data-act="menu" tabindex="-1" title="더보기 (우클릭)">⋯</button></span></div>
    ${preview ? '<div class="ni-preview"></div>' : ''}
    ${preview && path ? '<div class="ni-path"></div>' : ''}`;
  if (n.icon) li.querySelector('.ni-icon').textContent = n.icon;
  li.querySelector('.ni-title').textContent = displayTitle(n);
  if (preview) {
    const lines = textOf(n).text.split('\n').filter(Boolean);
    li.querySelector('.ni-preview').textContent = (n.title ? lines[0] : lines[1]) || '';
    if (path) li.querySelector('.ni-path').textContent = `${path} 안`;
  }
  li.classList.toggle('active', n.id === currentId);
  return li;
}

function renderList() {
  buildKids();
  const q = $('#search').value.trim().toLowerCase();
  const searching = !!q;
  $('#sideScroll').classList.toggle('searching', searching);

  if (searching) {
    // 검색: 펼침과 상관없이 모든 메모에서 찾아 최근 고친 순으로
    const hits = notes.filter((n) => textOf(n).haystack.includes(q)).sort((a, b) => b.updatedAt - a.updatedAt);
    $('#treeLabelText').textContent = `검색 결과 ${hits.length}개`;
    $('#favSection').hidden = true;
    $('#noteList').replaceChildren(...hits.map((n) => flatItem(n, { preview: true })));
  } else {
    $('#treeLabelText').textContent = '메모';
    const favs = notes.filter((n) => n.favorite).sort((a, b) => a.favorite - b.favorite);
    $('#favSection').hidden = !favs.length;
    $('#favList').replaceChildren(...favs.map((n) => flatItem(n)));

    // 펼친 메모만 따라 내려가며 칸을 모음 (접힌 메모 안은 그리지 않음)
    const lis = [];
    const walk = (parentId, depth) => {
      for (const n of kidsOf(parentId)) {
        const it = treeItem(n, depth);
        it.li.classList.toggle('active', n.id === currentId);
        lis.push(it.li);
        if (expanded.has(n.id)) walk(n.id, depth + 1);
      }
    };
    walk(null, 0);
    $('#noteList').replaceChildren(...lis);
  }

  // 지워진 메모의 칸은 버림
  if (itemCache.size > notes.length || textCache.size > notes.length) {
    const alive = new Set(notes.map((n) => n.id));
    for (const m of [itemCache, textCache]) for (const id of m.keys()) if (!alive.has(id)) m.delete(id);
  }
  $('#empty').hidden = notes.length > 0;
  if (!notes.length) $('#editorWrap').hidden = true;
}

// 메모 하나가 바뀌었을 때 그 칸만 고침
function patchItem(n) {
  if ($('#search').value.trim() || !$('#noteList').firstElementChild) return scheduleRender();
  const old = itemCache.get(n.id);
  if (old && old.li.isConnected) {
    const depth = Number(old.li.style.getPropertyValue('--depth')) || 0;
    const it = treeItem(n, depth);
    it.li.classList.toggle('active', n.id === currentId);
    if (it.li !== old.li) old.li.replaceWith(it.li);
  }
  // 즐겨찾기 칸 제목·아이콘도 맞춤
  if (n.favorite) {
    for (const li of $('#favList').querySelectorAll(`[data-id="${n.id}"]`)) li.replaceWith(flatItem(n));
  }
  // 하위 메모가 제목 없이 상위 이름을 따라 쓰진 않으니 다른 칸은 그대로
}

// 새 메모: 맨 바깥 맨 위에 생긴 거면 그 칸만 맨 위에 끼움 (메모가 많을 때 통째로 다시 그리지 않도록)
function insertNew(n) {
  const list = $('#noteList');
  const isTopRoot = !n.parentId && kidsOf(null).every((x) => x.order >= n.order);
  if ($('#search').value.trim() || !list.firstElementChild || !isTopRoot || n.favorite) return scheduleRender();
  if (!kidsMap.has(null)) kidsMap.set(null, []);
  kidsMap.get(null).unshift(n);
  const it = treeItem(n, 0);
  it.li.classList.toggle('active', n.id === currentId);
  list.prepend(it.li);
  $('#empty').hidden = true;
}

// 지운 메모: 하위 메모가 없으면 그 칸만 뺌 (하위가 있으면 위로 옮겨지므로 통째로)
function removeNoteRow(id) {
  if ($('#search').value.trim() || kidsOf(id).length) return scheduleRender();
  for (const li of $('#sideScroll').querySelectorAll(`.note-item[data-id="${id}"]`)) li.remove();
  itemCache.delete(id);
  textCache.delete(id);
  for (const [p, arr] of kidsMap) {
    const i = arr.findIndex((x) => x.id === id);
    if (i >= 0) {
      arr.splice(i, 1);
      // 상위 메모의 ▸ 표시(하위 개수)가 바뀌므로 그 칸은 다시 그림
      if (p) {
        const pn = getNote(p);
        if (pn) patchItem(pn);
      }
      break;
    }
  }
  if (!$('#favList').firstElementChild) $('#favSection').hidden = true;
  if (!notes.length) renderList(); // 빈 화면 안내
}

function markActive() {
  for (const li of $('#sideScroll').querySelectorAll('.note-item.active')) li.classList.remove('active');
  for (const li of $('#sideScroll').querySelectorAll(`.note-item[data-id="${currentId}"]`)) li.classList.add('active');
}

// 선택한 메모가 접힌 메모 안에 있으면 위쪽을 펼쳐서 보이게
function reveal(id) {
  const n = getNote(id);
  if (!n) return;
  let changed = false;
  for (const p of pathOf(n)) {
    if (!expanded.has(p.id)) {
      expanded.add(p.id);
      changed = true;
    }
  }
  if (changed) {
    saveExpanded();
    renderList();
  }
  const li = $('#noteList').querySelector(`.note-item[data-id="${id}"]`);
  if (li) li.scrollIntoView({ block: 'nearest' });
}

function toggle(id, force) {
  const open = force ?? !expanded.has(id);
  if (open) expanded.add(id);
  else expanded.delete(id);
  saveExpanded();
  renderList();
}

// ───── 목록 클릭 (칸마다 이벤트를 달지 않고 한 곳에서) ─────
$('#sideScroll').addEventListener('click', (e) => {
  const li = e.target.closest('.note-item');
  if (!li) return;
  const id = li.dataset.id;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'toggle') return toggle(id);
  if (act === 'add') return createNote(id);
  if (act === 'menu') {
    const r = e.target.getBoundingClientRect();
    return openMenu(id, r.left, r.bottom + 2);
  }
  select(id);
});
$('#sideScroll').addEventListener('contextmenu', (e) => {
  const li = e.target.closest('.note-item');
  if (!li) return;
  e.preventDefault();
  openMenu(li.dataset.id, e.clientX, e.clientY);
});

// ───── 끌어서 정리 (위쪽 1/4: 앞에, 아래쪽 1/4: 뒤에, 가운데: 안에 넣기) ─────
let dragId = null;
let dropAt = null; // { li, zone }
let hoverOpenTimer = null;

function clearDrop() {
  if (dropAt) dropAt.li.classList.remove('drop-before', 'drop-after', 'drop-inside');
  $('#rootDrop').classList.remove('drop-on');
  $('#favSection').classList.remove('drop-on');
  dropAt = null;
  clearTimeout(hoverOpenTimer);
}

$('#noteList').addEventListener('dragstart', (e) => {
  const li = e.target.closest('.note-item');
  if (!li || li.classList.contains('flat')) return e.preventDefault();
  dragId = li.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
  li.classList.add('dragging');
  $('#sideScroll').classList.add('drag-active');
});
addEventListener('dragend', () => {
  clearDrop();
  for (const li of document.querySelectorAll('.note-item.dragging')) li.classList.remove('dragging');
  $('#sideScroll').classList.remove('drag-active');
  dragId = null;
});

$('#noteList').addEventListener('dragover', (e) => {
  if (!dragId) return;
  const li = e.target.closest('.note-item');
  if (!li) return;
  const id = li.dataset.id;
  if (id === dragId || isInside(id, dragId)) return clearDrop(); // 자기 자신 안으로는 못 넣음
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const r = li.getBoundingClientRect();
  const y = (e.clientY - r.top) / r.height;
  const zone = y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside';
  if (dropAt && dropAt.li === li && dropAt.zone === zone) return;
  clearDrop();
  dropAt = { li, zone };
  li.classList.add(`drop-${zone}`);
  // 접힌 메모 위에 잠깐 머물면 펼쳐 줌 (Notion처럼)
  if (zone === 'inside' && kidsOf(id).length && !expanded.has(id)) {
    hoverOpenTimer = setTimeout(() => toggle(id, true), 700);
  }
});
$('#noteList').addEventListener('drop', (e) => {
  if (!dragId || !dropAt) return;
  e.preventDefault();
  moveNote(dragId, dropAt.li.dataset.id, dropAt.zone);
  clearDrop();
});

// 목록 아래 빈 곳: 맨 바깥 맨 아래로
$('#rootDrop').addEventListener('dragover', (e) => {
  if (!dragId) return;
  e.preventDefault();
  clearDrop();
  $('#rootDrop').classList.add('drop-on');
});
$('#rootDrop').addEventListener('dragleave', () => $('#rootDrop').classList.remove('drop-on'));
$('#rootDrop').addEventListener('drop', (e) => {
  if (!dragId) return;
  e.preventDefault();
  buildKids();
  const roots = kidsOf(null).filter((n) => n.id !== dragId);
  organize(dragId, { parentId: null, order: roots.length ? roots[roots.length - 1].order + 1 : 0 });
  clearDrop();
});

// 즐겨찾기 칸에 놓으면 즐겨찾기에 추가
$('#favSection').addEventListener('dragover', (e) => {
  if (!dragId) return;
  e.preventDefault();
  clearDrop();
  $('#favSection').classList.add('drop-on');
});
$('#favSection').addEventListener('drop', (e) => {
  if (!dragId) return;
  e.preventDefault();
  organize(dragId, { favorite: true });
  clearDrop();
});
// (즐겨찾기가 없을 때 끄는 동안 안내 칸을 띄우면 목록이 밀려서 놓을 자리가 어긋남 → 첫 즐겨찾기는 메뉴로)

function moveNote(id, targetId, zone) {
  buildKids();
  const t = getNote(targetId);
  if (!t || id === targetId || isInside(targetId, id)) return;
  let parentId;
  let order;
  // 펼쳐진 메모 "아래쪽"에 놓으면 그 메모 안 맨 위로 (화면에서 바로 아래가 첫 하위 메모라서)
  if (zone === 'after' && expanded.has(t.id) && kidsOf(t.id).some((k) => k.id !== id)) {
    zone = 'first-inside';
  }
  if (zone === 'inside' || zone === 'first-inside') {
    const kids = kidsOf(t.id).filter((n) => n.id !== id);
    parentId = t.id;
    if (!kids.length) order = 0;
    else order = zone === 'inside' ? kids[kids.length - 1].order + 1 : kids[0].order - 1;
    expanded.add(t.id);
    saveExpanded();
  } else {
    parentId = t.parentId && getNote(t.parentId) ? t.parentId : null;
    const sibs = kidsOf(parentId).filter((n) => n.id !== id);
    const i = sibs.indexOf(t);
    if (zone === 'before') {
      const prev = sibs[i - 1];
      order = prev ? (prev.order + t.order) / 2 : t.order - 1;
    } else {
      const next = sibs[i + 1];
      order = next ? (t.order + next.order) / 2 : t.order + 1;
    }
  }
  organize(id, { parentId, order });
}

// 정리 변경: 화면 먼저 바꾸고 메인 프로세스에 저장 (거절되면 되돌림)
async function organize(id, patch) {
  const n = getNote(id);
  if (!n) return;
  const before = { ...n };
  const local = { ...n, ...patch };
  if ('favorite' in patch) local.favorite = patch.favorite ? Date.now() : 0;
  upsert(local);
  const saved = await window.listup.organize(id, patch);
  upsert(saved || before);
}

// ───── 우클릭·⋯ 메뉴 ─────
const menu = $('#ctxMenu');
function openMenu(id, x, y) {
  const n = getNote(id);
  if (!n) return;
  closePopups();
  const nested = !!parentOf(n);
  const sticky = n.sticky && n.sticky.open;
  const items = [
    ['＋', '안에 새 메모', () => createNote(id)],
    [n.favorite ? '☆' : '⭐', n.favorite ? '즐겨찾기에서 빼기' : '즐겨찾기에 추가', () => organize(id, { favorite: !n.favorite })],
    ['😀', '아이콘 바꾸기', () => openIconPicker(id, x, y)],
    ['✏️', '이름 바꾸기', () => renameInList(id)],
    ['⧉', '복제', () => duplicateNote(id)],
    nested && ['⤴', '밖으로 꺼내기', () => outdent(id)],
    ['📌', sticky ? '스티커 닫기' : '스티커로 띄우기', () => (sticky ? window.listup.closeSticky(id) : window.listup.openSticky(id))],
    '-',
    ['🗑', '휴지통으로', () => deleteNote(id), 'danger'],
  ].filter(Boolean);
  menu.replaceChildren(
    ...items.map((it) => {
      if (it === '-') return Object.assign(document.createElement('hr'), {});
      const [icon, label, fn, cls] = it;
      const b = document.createElement('button');
      b.className = cls || '';
      b.innerHTML = `<span class="cm-icon"></span><span></span>`;
      b.firstElementChild.textContent = icon;
      b.lastElementChild.textContent = label;
      b.addEventListener('click', () => {
        closePopups();
        fn();
      });
      return b;
    })
  );
  showPopup(menu, x, y);
}

function showPopup(el, x, y) {
  el.hidden = false;
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 6))}px`;
  el.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 6))}px`;
}
function closePopups() {
  menu.hidden = true;
  $('#iconPicker').hidden = true;
}
addEventListener('mousedown', (e) => {
  if (!e.target.closest('#ctxMenu, #iconPicker')) closePopups();
});
addEventListener('blur', closePopups);
$('#sideScroll').addEventListener('scroll', closePopups);

// ───── 아이콘 고르기 (분류 탭 + 한글 검색 + 최근 쓴 것, 목록은 icons.js) ─────
const RECENT_KEY = 'listup.recentIcons';
const RECENT_MAX = 16;
let iconTarget = null;
const loadRecent = () => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
};
const iconWords = new Map(); // 이모지 → 검색어 (마우스를 올리면 아래에 보여 줌)
for (const set of ICON_SETS) for (const it of set.items) if (!iconWords.has(it.emoji)) iconWords.set(it.emoji, it.words);

function iconButton(emoji) {
  const b = document.createElement('button');
  b.textContent = emoji;
  b.dataset.icon = emoji;
  return b;
}
function iconSection(name, emojis) {
  const sec = document.createElement('section');
  sec.className = 'icon-sec';
  sec.dataset.name = name;
  const label = document.createElement('div');
  label.className = 'icon-sec-label';
  label.textContent = name;
  const grid = document.createElement('div');
  grid.className = 'icon-grid';
  grid.append(...emojis.map(iconButton));
  sec.append(label, grid);
  return sec;
}
// 검색어가 없으면 최근 + 분류 전부, 있으면 맞는 것만 한 묶음으로
function renderIcons() {
  const q = $('#iconSearch').value.trim().toLowerCase();
  const box = $('#iconGrid');
  if (q) {
    const found = [];
    for (const set of ICON_SETS)
      for (const it of set.items) if ((it.words.includes(q) || it.emoji === q) && !found.includes(it.emoji)) found.push(it.emoji);
    box.replaceChildren(found.length ? iconSection(`"${$('#iconSearch').value.trim()}" 찾은 아이콘 ${found.length}개`, found) : emptyIcons());
  } else {
    const recent = loadRecent();
    box.replaceChildren(
      ...(recent.length ? [iconSection('최근', recent)] : []),
      ...ICON_SETS.map((s) => iconSection(s.name, s.items.map((i) => i.emoji)))
    );
  }
  box.scrollTop = 0;
  paintIconTabs();
}
function emptyIcons() {
  const p = document.createElement('p');
  p.className = 'icon-none';
  p.textContent = '맞는 아이콘이 없어요. 아래 칸에 직접 넣을 수도 있어요 (Win+.)';
  return p;
}
// 분류 탭 — 누르면 그 분류로 스크롤, 스크롤하면 지금 보이는 분류에 불
for (const set of ICON_SETS) {
  const b = document.createElement('button');
  b.textContent = set.tab;
  b.title = set.name;
  b.dataset.name = set.name;
  b.addEventListener('click', () => {
    if ($('#iconSearch').value) {
      $('#iconSearch').value = '';
      renderIcons();
    }
    const sec = $('#iconGrid').querySelector(`.icon-sec[data-name="${set.name}"]`);
    if (sec) $('#iconGrid').scrollTop = sec.offsetTop; // .icon-scroll 이 position: relative 라 offsetTop 은 스크롤 상자 기준
  });
  $('#iconTabs').append(b);
}
function paintIconTabs() {
  const box = $('#iconGrid');
  const top = box.scrollTop + 4;
  let cur = null;
  for (const sec of box.querySelectorAll('.icon-sec')) if (sec.offsetTop <= top) cur = sec.dataset.name;
  for (const b of $('#iconTabs').children) b.classList.toggle('on', !$('#iconSearch').value && b.dataset.name === cur);
}
$('#iconGrid').addEventListener('scroll', paintIconTabs);
$('#iconGrid').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-icon]');
  if (b) setIcon(b.dataset.icon);
});
$('#iconGrid').addEventListener('mouseover', (e) => {
  const b = e.target.closest('button[data-icon]');
  $('#iconHint').textContent = b ? `${b.dataset.icon} ${(iconWords.get(b.dataset.icon) || '').split(' ').slice(1, 4).join(', ')}` : '';
});
$('#iconGrid').addEventListener('mouseleave', () => ($('#iconHint').textContent = ''));
$('#iconSearch').addEventListener('input', renderIcons);
$('#iconSearch').addEventListener('keydown', (e) => {
  // Enter: 찾은 것 중 첫 번째
  if (e.key === 'Enter') {
    const first = $('#iconGrid').querySelector('button[data-icon]');
    if (first && $('#iconSearch').value.trim()) setIcon(first.dataset.icon);
  }
});
$('#iconRandom').addEventListener('click', () => {
  const all = [...iconWords.keys()];
  setIcon(all[Math.floor(Math.random() * all.length)]);
});

function openIconPicker(id, x, y) {
  iconTarget = id;
  closePopups();
  $('#iconInput').value = '';
  $('#iconSearch').value = '';
  $('#iconHint').textContent = '';
  renderIcons();
  showPopup($('#iconPicker'), x, y);
  paintIconTabs(); // 창이 보인 뒤에야 분류 위치(offsetTop)를 잴 수 있음
  $('#iconSearch').focus();
}
function setIcon(icon) {
  if (iconTarget) organize(iconTarget, { icon });
  if (icon) {
    const recent = [icon, ...loadRecent().filter((i) => i !== icon)].slice(0, RECENT_MAX);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {}
  }
  closePopups();
}
$('#iconClear').addEventListener('click', () => setIcon(''));
$('#iconInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && $('#iconInput').value.trim()) setIcon([...$('#iconInput').value.trim()].slice(0, 2).join(''));
  if (e.key === 'Escape') closePopups();
});
addEventListener('keydown', (e) => e.key === 'Escape' && closePopups());

// ───── 메뉴 동작 ─────
function renameInList(id) {
  const n = getNote(id);
  reveal(id);
  const li = $('#noteList').querySelector(`.note-item[data-id="${id}"]`);
  if (!n || !li) return;
  const span = li.querySelector('.ni-title');
  const input = document.createElement('input');
  input.className = 'ni-rename';
  input.value = n.title;
  input.placeholder = '제목 없음';
  li.draggable = false;
  span.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    li.draggable = true;
    input.replaceWith(span);
    if (save && input.value !== n.title) setTitle(id, input.value);
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}

async function setTitle(id, title) {
  if (id === currentId && editor.note) {
    // 편집 중인 메모면 편집기를 거쳐야 기다리던 저장이 제목을 덮어쓰지 않음
    editor.titleEl.value = title;
    editor.note.title = title;
    editor.saveTitle();
    editor.saveTitle.flush();
    return;
  }
  const n = await window.listup.update(id, { title });
  if (n) upsert(n);
}

async function duplicateNote(id) {
  editor.flush();
  const n = await window.listup.duplicate(id); // 목록에는 note:created 로 들어옴
  if (n) {
    upsert(n);
    select(n.id);
  }
}

function outdent(id) {
  const n = getNote(id);
  const p = n && parentOf(n);
  if (!p) return;
  buildKids();
  // 상위 메모 바로 다음 자리로
  const sibs = kidsOf(p.parentId && getNote(p.parentId) ? p.parentId : null);
  const next = sibs[sibs.indexOf(p) + 1];
  organize(id, { parentId: p.parentId || null, order: next ? (p.order + next.order) / 2 : p.order + 1 });
}

// 지우기 = 휴지통으로 (확인 창 없이 바로, 아래 띠에서 되돌리기)
async function deleteNote(id) {
  editor.flush();
  const n = getNote(id);
  if (!(await window.listup.remove(id))) return;
  showToast(`"${n ? displayTitle(n) : '메모'}"을(를) 휴지통으로 옮겼어요`, '되돌리기', () => restoreNote(id));
}

async function restoreNote(id) {
  const n = await window.listup.trashRestore(id); // 목록에는 note:created 로 들어옴
  if (!n) return;
  upsert(n);
  select(n.id);
}

// ───── 아래쪽 알림 띠 ─────
let toastTimer = null;
let toastFn = null;
function showToast(text, actionLabel, fn) {
  $('#toastText').textContent = text;
  $('#toastAction').textContent = actionLabel || '';
  $('#toastAction').hidden = !actionLabel;
  toastFn = fn || null;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 6000);
}
function hideToast() {
  $('#toast').hidden = true;
  toastFn = null;
}
$('#toastAction').addEventListener('click', () => {
  const fn = toastFn;
  hideToast();
  if (fn) fn();
});

// ───── 휴지통 창 ─────
const DAY = 24 * 60 * 60 * 1000;
const TRASH_DAYS = 30;
async function openTrash() {
  closePopups();
  $('#trashPanel').hidden = false;
  await renderTrash();
}
function closeTrash() {
  $('#trashPanel').hidden = true;
}
async function renderTrash() {
  if ($('#trashPanel').hidden) return;
  const items = await window.listup.trashList();
  $('#trashNone').hidden = items.length > 0;
  $('#trashEmptyBtn').disabled = !items.length;
  $('#trashList').replaceChildren(
    ...items.map((n) => {
      const li = document.createElement('li');
      li.className = 'trash-item';
      applyColor(li, n.color);
      const ago = Math.floor((Date.now() - n.deletedAt) / DAY);
      const left = Math.max(1, TRASH_DAYS - ago);
      li.innerHTML = `
        <span class="ni-dot"></span>
        <div class="ti-main"><div class="ti-title"></div><div class="ti-meta"></div></div>
        <button class="ti-restore">되살리기</button>
        <button class="ti-purge danger" title="영구 삭제">영구 삭제</button>`;
      const lines = htmlToText(n.html).split('\n').filter(Boolean);
      li.querySelector('.ti-title').textContent = `${n.icon ? n.icon + ' ' : ''}${n.title || lines[0] || '제목 없음'}`;
      li.querySelector('.ti-meta').textContent = `${ago ? `${ago}일 전` : '오늘'} 지움 · ${left}일 뒤 영구 삭제`;
      li.querySelector('.ti-restore').addEventListener('click', async () => {
        await restoreNote(n.id);
        renderTrash();
      });
      li.querySelector('.ti-purge').addEventListener('click', () => window.listup.trashPurge(n.id));
      return li;
    })
  );
}
function paintTrashCount(count) {
  $('#trashCount').textContent = count ? String(count) : '';
}
$('#trashBtn').addEventListener('click', openTrash);
$('#trashCloseBtn').addEventListener('click', closeTrash);
$('#trashPanel').addEventListener('mousedown', (e) => e.target === e.currentTarget && closeTrash());
$('#trashEmptyBtn').addEventListener('click', () => window.listup.trashPurge('all'));
window.listup.onTrashChanged((count) => {
  paintTrashCount(count);
  renderTrash();
});

// ───── 화면 테마 (Windows 설정 따라가기 / 밝게 / 어둡게) ─────
const THEME_ICONS = {
  system:
    '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></svg>',
  light:
    '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></svg>',
  dark: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></svg>',
};
const THEME_NAMES = { system: 'Windows 설정 따라가기', light: '밝게', dark: '어둡게' };
let theme = 'system';
function paintTheme(t) {
  theme = t;
  $('#themeBtn').innerHTML = THEME_ICONS[t];
  $('#themeBtn').title = `화면 테마: ${THEME_NAMES[t]}`;
}
$('#themeBtn').addEventListener('click', (e) => {
  closePopups();
  menu.replaceChildren(
    ...Object.keys(THEME_NAMES).map((t) => {
      const b = document.createElement('button');
      b.className = t === theme ? 'on' : '';
      b.innerHTML = `<span class="cm-icon">${THEME_ICONS[t]}</span><span></span>`;
      b.lastElementChild.textContent = THEME_NAMES[t];
      b.addEventListener('click', () => {
        closePopups();
        paintTheme(t);
        window.listup.setTheme(t);
      });
      return b;
    })
  );
  const r = e.currentTarget.getBoundingClientRect();
  showPopup(menu, r.left, r.top - 4 - 3 * 34); // 버튼 위쪽으로
});
window.listup.onThemeChanged(paintTheme); // 트레이 메뉴에서 바꿨을 때

// ───── 선택/편집 ─────
function select(id) {
  const n = getNote(id);
  if (!n) return;
  currentId = id;
  $('#editorWrap').hidden = false;
  editor.load(n);
  renderMeta(n);
  reveal(id);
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
  // 위치(상위 메모들) — 누르면 그 메모로
  const crumbs = pathOf(n).map((p) => {
    const a = document.createElement('button');
    a.className = 'crumb';
    a.textContent = `${p.icon ? p.icon + ' ' : ''}${displayTitle(p)}`;
    a.addEventListener('click', () => select(p.id));
    return a;
  });
  $('#crumbs').replaceChildren(...crumbs.flatMap((c, i) => (i ? [Object.assign(document.createElement('span'), { textContent: '›' }), c] : [c])));
  $('#pageIcon').textContent = n.icon || '＋ 아이콘';
  $('#pageIcon').classList.toggle('empty', !n.icon);
}

$('#pageIcon').addEventListener('click', (e) => {
  if (!currentId) return;
  const r = e.currentTarget.getBoundingClientRect();
  openIconPicker(currentId, r.left, r.bottom + 4);
});

async function createNote(parentId = null) {
  editor.flush();
  const hadQuery = !!$('#search').value;
  if (hadQuery) $('#search').value = '';
  const n = await window.listup.create(parentId ? { parentId } : undefined);
  if (parentId) {
    expanded.add(parentId);
    saveExpanded();
  }
  if (parentId || hadQuery) {
    notes.unshift(n);
    renderList(); // 검색 결과 → 트리로, 또는 상위 메모를 펼쳐야 해서 통째로
  } else upsert(n); // 맨 위에 칸 하나만 끼움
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
  const n = getNote(currentId);
  if (!n) return;
  editor.flush();
  if (n.sticky && n.sticky.open) window.listup.closeSticky(n.id);
  else window.listup.openSticky(n.id);
});
$('#delBtn').addEventListener('click', () => currentId && deleteNote(currentId));

$('#newBtn').addEventListener('click', () => createNote());
$('#newRootBtn').addEventListener('click', () => createNote());
$('#emptyNew').addEventListener('click', () => createNote());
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

// ───── 다른 창(스티커·트레이)에서 온 변경 ─────
window.listup.onCreated((n) => upsert(n));
window.listup.onUpdated((n) => {
  upsert(n);
  if (n.id === currentId) editor.refresh(n);
});
window.listup.onDeleted((id) => {
  notes = notes.filter((n) => n.id !== id);
  if (expanded.delete(id)) saveExpanded();
  removeNoteRow(id);
  if (id === currentId) {
    currentId = null;
    editor.note = null;
    const first = kidsOf(null)[0];
    if (first) select(first.id);
    else $('#editorWrap').hidden = true;
  }
});
window.listup.onSelect((id) => select(id));

// 알림이 울리면 그 메모 칸의 종을 "지남"으로, 열려 있으면 편집기 항목도
window.listup.onReminderFired((id) => {
  const n = getNote(id);
  if (n) patchItem(n);
  if (id === currentId) editor.repaintReminders();
});
// 1분마다 편집기의 알림 시각 글자(오늘·내일, 지남)를 맞춤
setInterval(() => editor.repaintReminders(), 60 * 1000);

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#trashPanel').hidden) closeTrash();
});

addEventListener('beforeunload', () => editor.flush());

// ───── 시작 ─────
(async () => {
  paintTheme(await window.listup.getTheme());
  paintTrashCount((await window.listup.trashList()).length);
  notes = await window.listup.list();
  renderList();
  const first = kidsOf(null)[0];
  if (first) select(first.id);
})();
