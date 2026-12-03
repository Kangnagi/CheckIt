// 메모 편집기 — 메인 창과 스티커 창이 함께 쓰는 부분
// 본문(서식 있는 글 + 이미지) + 체크리스트를 그리고, 바뀌면 메인 프로세스에 저장 요청

// bg·bar·dark(글자색)는 밝은 화면용, n*는 어두운 화면(다크 모드)용
const COLORS = {
  yellow: { name: '노랑', bg: '#fff7b8', bar: '#f6e27a', dark: '#4a4320', nbg: '#37321f', nbar: '#4a4227', nink: '#f2e7b6' },
  green: { name: '초록', bg: '#dcf5d6', bar: '#b4e3a8', dark: '#28452a', nbg: '#213326', nbar: '#2c4532', nink: '#cdeccf' },
  pink: { name: '분홍', bg: '#ffdbe6', bar: '#f9b5ca', dark: '#4d2734', nbg: '#3a262d', nbar: '#4e313b', nink: '#f6d3de' },
  blue: { name: '파랑', bg: '#d8ecff', bar: '#a9d1f7', dark: '#223e57', nbg: '#212e3c', nbar: '#2b3c50', nink: '#cfe3f7' },
  purple: { name: '보라', bg: '#e8ddff', bar: '#cbb6f6', dark: '#3a2d57', nbg: '#2d283f', nbar: '#3b3453', nink: '#e0d6fb' },
  gray: { name: '회색', bg: '#ececec', bar: '#d2d2d2', dark: '#3a3a3a', nbg: '#2c2c2e', nbar: '#3a3a3d', nink: '#e2e2e2' },
};

// 선 아이콘(SVG) — 이미지·체크 버튼과 같은 모양 규칙 (style.css 의 svg.ic)
const ICON_BELL =
  '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.8h-15z" /><path d="M10 21a2.2 2.2 0 0 0 4 0" /></svg>';

// 알림 시각을 짧게: "오후 3:00" / "내일 오전 9:00" / "12월 5일 (금) 오후 3:00"
function fmtRemind(ts) {
  const d = new Date(ts);
  const now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86400000);
  const time = d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  if (diff === 0) return time;
  if (diff === 1) return `내일 ${time}`;
  if (diff === -1) return `어제 ${time}`;
  return `${d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })} ${time}`;
}

// <input type="datetime-local"> 값(현지 시각 "YYYY-MM-DDTHH:MM") ↔ ms
const toLocalInput = (ts) => {
  const d = new Date(ts);
  const p = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fromLocalInput = (v) => (v ? new Date(v).getTime() : NaN);

function debounce(fn, ms) {
  let t = null;
  const d = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => {
      t = null;
      fn(...args);
    }, ms);
  };
  // 기다리는 저장이 있을 때만 바로 실행 (없으면 아무것도 안 함 → 메모를 열기만 해도 "수정됨"이 되는 문제 방지)
  d.flush = (...args) => {
    if (t === null) return;
    clearTimeout(t);
    t = null;
    fn(...args);
  };
  return d;
}

const uid = () => crypto.randomUUID();

// HTML → 글자만 (목록 미리보기용)
function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.querySelectorAll('br').forEach((el) => el.replaceWith('\n'));
  doc.querySelectorAll('div,p,li').forEach((el) => el.before('\n'));
  return doc.body.textContent.replace(/\n{2,}/g, '\n').trim();
}

const fileExt = (file) => (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');

class NoteEditor {
  // reorder: 체크 항목 왼쪽에 손잡이(⠿)를 달아 끌어서 순서 바꾸기 (메인 창·스티커 둘 다)
  constructor(root, { showTitle = true, reorder = true } = {}) {
    this.root = root;
    this.note = null;
    this.reorder = reorder;
    root.classList.add('note-editor');
    root.classList.toggle('can-reorder', reorder);
    root.innerHTML = `
      ${showTitle ? '<input class="ne-title" placeholder="제목" maxlength="200" />' : ''}
      <div class="ne-body" contenteditable="true" spellcheck="false" data-placeholder="메모를 입력하세요. 이미지는 붙여넣기(Ctrl+V)나 끌어다 놓기로 넣을 수 있어요."></div>
      <section class="ne-check">
        <div class="ne-check-head">
          <span class="ne-check-label">체크리스트</span>
          <span class="ne-progress"><i></i></span>
          <span class="ne-count"></span>
        </div>
        <ul class="ne-items"></ul>
        <button class="ne-add" type="button">＋ 항목 추가</button>
      </section>`;
    this.titleEl = root.querySelector('.ne-title');
    this.bodyEl = root.querySelector('.ne-body');
    this.checkEl = root.querySelector('.ne-check');
    this.itemsEl = root.querySelector('.ne-items');
    this.countEl = root.querySelector('.ne-count');
    this.barEl = root.querySelector('.ne-progress i');

    this.saveTitle = debounce(() => this.push({ title: this.note.title }), 300);
    this.saveHtml = debounce(() => this.push({ html: this.note.html }), 400);
    this.saveList = debounce(() => this.push({ checklist: this.note.checklist }), 300);

    this.bindBody();
    if (this.titleEl) {
      this.titleEl.addEventListener('input', () => {
        this.note.title = this.titleEl.value;
        this.saveTitle();
      });
      this.titleEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.bodyEl.focus();
        }
      });
    }
    root.querySelector('.ne-add').addEventListener('click', () => this.addItem());
  }

  // 저장 요청 + 다른 사람(목록 등)에게 알려 줄 콜백
  push(patch) {
    if (!this.note) return;
    window.listup.update(this.note.id, patch).then((n) => n && this.onChange && this.onChange(n));
  }

  flush() {
    if (!this.note) return;
    this.saveTitle.flush();
    this.saveHtml.flush();
    this.saveList.flush();
  }

  load(note) {
    if (this.note && this.note.id !== note.id) this.flush();
    this.note = structuredClone(note);
    if (this.titleEl) this.titleEl.value = note.title || '';
    this.bodyEl.innerHTML = note.html || '';
    this.renderList();
  }

  // 다른 창에서 같은 메모를 고쳤을 때: 지금 입력 중인 칸은 건드리지 않고 나머지만 갱신
  refresh(note) {
    if (!this.note || note.id !== this.note.id) return;
    const active = document.activeElement;
    this.note.color = note.color;
    if (this.titleEl && active !== this.titleEl) {
      this.note.title = note.title;
      this.titleEl.value = note.title || '';
    }
    if (!this.bodyEl.contains(active)) {
      this.note.html = note.html;
      this.bodyEl.innerHTML = note.html || '';
    }
    // 입력 중이거나 손잡이로 끄는 중이면 체크리스트는 그대로 (다시 그리면 끌던 줄이 새 목록과 섞임)
    if (!this.itemsEl.contains(active) && !this.itemsEl.classList.contains('reordering')) {
      this.note.checklist = structuredClone(note.checklist);
      this.renderList();
    }
  }

  // ───── 본문 ─────
  bindBody() {
    const body = this.bodyEl;
    body.addEventListener('input', () => {
      this.note.html = body.innerHTML === '<br>' ? '' : body.innerHTML;
      this.saveHtml();
    });

    // 붙여넣기: 이미지는 파일로 저장해서 넣고, 글은 서식 없이 넣음 (다른 곳의 지저분한 서식 방지)
    body.addEventListener('paste', async (e) => {
      const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
      e.preventDefault();
      if (files.length) {
        for (const f of files) await this.insertImageFile(f);
        return;
      }
      const text = e.clipboardData.getData('text/plain');
      if (text) document.execCommand('insertText', false, text);
    });

    // 끌어다 놓기: 놓은 위치에 이미지 넣기
    body.addEventListener('dragover', (e) => {
      if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) e.preventDefault();
    });
    body.addEventListener('drop', async (e) => {
      const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      const range = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (range) {
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      for (const f of files) await this.insertImageFile(f);
    });

    // 이미지 클릭 → 선택 표시 (Delete 키로 지울 수 있음), 더블클릭 → 크게 보기
    body.addEventListener('click', (e) => {
      body.querySelectorAll('img.sel').forEach((i) => i !== e.target && i.classList.remove('sel'));
      if (e.target.tagName === 'IMG') {
        e.target.classList.add('sel');
        const r = document.createRange();
        r.selectNode(e.target);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
    });
    body.addEventListener('dblclick', (e) => {
      if (e.target.tagName === 'IMG') showLightbox(e.target.src);
    });
  }

  async insertImageFile(file) {
    const url = await window.listup.saveImage(await file.arrayBuffer(), fileExt(file));
    this.insertImages([url]);
  }

  // 커서 위치(없으면 맨 끝)에 이미지 넣기
  insertImages(urls) {
    if (!urls.length) return;
    const sel = getSelection();
    if (!sel.rangeCount || !this.bodyEl.contains(sel.anchorNode)) {
      this.bodyEl.focus();
      const r = document.createRange();
      r.selectNodeContents(this.bodyEl);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    // lazy·async: 화면 밖 이미지는 보일 때 불러오고, 해석은 화면을 막지 않게
    const html = urls.map((u) => `<img src="${u}" alt="" loading="lazy" decoding="async">`).join('') + '<br>';
    document.execCommand('insertHTML', false, html);
  }

  async attachImages() {
    const urls = await window.listup.pickImages();
    this.insertImages(urls);
  }

  format(cmd) {
    this.bodyEl.focus();
    document.execCommand(cmd, false, null);
  }

  // ───── 체크리스트 ─────
  renderList() {
    const items = this.note.checklist || [];
    this.itemsEl.innerHTML = '';
    for (const item of items) this.itemsEl.append(this.itemRow(item));
    this.updateProgress();
  }

  updateProgress() {
    const items = this.note.checklist || [];
    const done = items.filter((i) => i.done).length;
    this.checkEl.classList.toggle('empty', items.length === 0);
    this.countEl.textContent = items.length ? `${done}/${items.length}` : '';
    this.barEl.style.width = items.length ? `${(done / items.length) * 100}%` : '0';
    // 체크리스트를 다 끝냈으면 제목에 취소선 (체크하는 순간 바로, 저장을 기다리지 않음)
    const allDone = items.length > 0 && done === items.length;
    this.root.classList.toggle('all-done', allDone);
    if (this.onProgress) this.onProgress(allDone);
  }

  itemRow(item) {
    const li = document.createElement('li');
    li.className = 'ne-item' + (item.done ? ' done' : '');
    li.dataset.id = item.id;
    li.innerHTML = `
      ${this.reorder ? '<span class="ne-grip" title="끌어서 순서 바꾸기 (Alt+↑↓)">⠿</span>' : ''}
      <input type="checkbox" ${item.done ? 'checked' : ''} />
      <input class="ne-item-text" placeholder="할 일" />
      <button class="ne-remind" type="button">${ICON_BELL}<span class="ne-remind-label"></span></button>
      <button class="ne-item-del" type="button" title="항목 삭제">✕</button>`;
    const [box, text] = li.querySelectorAll('input');
    text.value = item.text;
    this.paintRemind(li, item);
    li.querySelector('.ne-remind').addEventListener('click', (e) => this.openRemind(item, li, e.currentTarget));

    box.addEventListener('change', () => {
      item.done = box.checked;
      li.classList.toggle('done', item.done);
      this.paintRemind(li, item);
      this.updateProgress();
      this.saveList(); // 빠르게 여러 개 체크해도 저장은 한 번에 (메모 전환·창 닫기 때는 flush로 바로 저장됨)
    });
    text.addEventListener('input', () => {
      item.text = text.value;
      this.saveList();
    });
    text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        this.addItem(item.id);
      } else if (e.key === 'Backspace' && text.value === '') {
        e.preventDefault();
        this.removeItem(item.id, true);
      } else if (this.reorder && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        // Alt+↑↓: 이 항목을 한 칸 위·아래로
        e.preventDefault();
        const sib = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
        if (sib) {
          if (e.key === 'ArrowUp') sib.before(li);
          else sib.after(li);
          text.focus();
          this.syncOrder();
        }
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const sib = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
        if (sib) {
          e.preventDefault();
          sib.querySelector('.ne-item-text').focus();
        }
      }
    });
    li.querySelector('.ne-item-del').addEventListener('click', () => this.removeItem(item.id));
    if (this.reorder) this.bindGrip(li, li.querySelector('.ne-grip'));
    return li;
  }

  // 손잡이를 잡고 위아래로 끌면 칸이 마우스를 따라 자리를 바꾸고, 놓으면 그 순서로 저장
  // (HTML 끌어 놓기 대신 포인터 이벤트 — 입력칸이 있는 줄에서도 안정적이고 움직이는 동안 바로 보임)
  // 움직임은 창 전체(window)에서 받는다 — 끄는 줄을 DOM에서 옮기면 손잡이의 pointer capture가 풀려 끌기가 끊기기 때문
  bindGrip(li, grip) {
    let startOrder = '';
    let start = null; // { y, index, rowH }
    const move = (e) => {
      // 끌기 시작한 곳에서 몇 줄만큼 움직였는지(반 줄 넘으면 한 칸)로 자리를 정함
      // — 줄을 옮길 때마다 다른 줄 위치가 바뀌어도 흔들리지 않음 (체크 항목은 모두 한 줄 높이)
      const others = [...this.itemsEl.children].filter((x) => x !== li);
      const target = Math.max(0, Math.min(others.length, start.index + Math.round((e.clientY - start.y) / start.rowH)));
      const ref = others[target] || null;
      if (li.nextElementSibling !== ref || (!ref && this.itemsEl.lastElementChild !== li)) this.itemsEl.insertBefore(li, ref);
    };
    const end = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      removeEventListener('blur', end);
      li.classList.remove('dragging');
      this.itemsEl.classList.remove('reordering');
      if (this.domOrder() !== startOrder) this.syncOrder();
    };
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); // 글자 선택 막기
      startOrder = this.domOrder();
      start = { y: e.clientY, index: [...this.itemsEl.children].indexOf(li), rowH: li.getBoundingClientRect().height || 30 };
      li.classList.add('dragging');
      this.itemsEl.classList.add('reordering');
      addEventListener('pointermove', move);
      addEventListener('pointerup', end);
      addEventListener('pointercancel', end);
      addEventListener('blur', end); // 끄는 중 다른 창으로 가면 그 자리에서 끝냄
    });
  }

  domOrder() {
    return [...this.itemsEl.children].map((li) => li.dataset.id).join(',');
  }

  // ───── 체크 항목 알림 ─────
  // 알림이 있으면 종 + 시각을 항상 보여 주고, 없으면 마우스를 올렸을 때만 종을 보여 줌
  paintRemind(li, item) {
    const btn = li.querySelector('.ne-remind');
    const at = item.remindAt;
    const late = !!at && !item.done && at <= Date.now();
    btn.classList.toggle('set', !!at);
    btn.classList.toggle('late', late);
    li.querySelector('.ne-remind-label').textContent = at ? fmtRemind(at) : '';
    btn.title = at
      ? `알림: ${new Date(at).toLocaleString('ko-KR')}${late ? ' (지남)' : ''} — 눌러서 바꾸기`
      : '알림 시간 정하기';
  }

  // 시간이 흘러 "지남"이 되거나 날짜 이름(오늘·내일)이 바뀐 걸 다시 칠함 (다시 그리지는 않음)
  repaintReminders() {
    if (!this.note) return;
    const byId = new Map((this.note.checklist || []).map((i) => [i.id, i]));
    for (const li of this.itemsEl.children) {
      const item = byId.get(li.dataset.id);
      if (item) this.paintRemind(li, item);
    }
  }

  setRemind(item, li, at) {
    if (Number.isFinite(at)) item.remindAt = at;
    else delete item.remindAt;
    this.paintRemind(li, item);
    this.saveList();
    this.saveList.flush(); // 알림 시각은 기다리지 않고 바로 저장 (창을 바로 닫아도 남게)
  }

  // 알림 시간 고르기 창: 빠른 선택 + 직접 날짜·시각 입력
  openRemind(item, li, anchor) {
    const pop = (this.remindPop ||= this.buildRemindPop());
    pop.target = { item, li };
    const now = new Date();
    const at = (h, m = 0, addDay = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + addDay, h, m).getTime();
    const quick = [
      ['30분 뒤', Date.now() + 30 * 60000],
      ['1시간 뒤', Date.now() + 60 * 60000],
      now.getHours() < 17 && ['오늘 저녁 6시', at(18)],
      ['내일 아침 9시', at(9, 0, 1)],
    ].filter(Boolean);
    pop.quickEl.replaceChildren(
      ...quick.map(([label, ts]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.addEventListener('click', () => this.closeRemind(ts));
        return b;
      })
    );
    pop.inputEl.value = toLocalInput(item.remindAt || Math.ceil((Date.now() + 60 * 60000) / 300000) * 300000);
    pop.clearEl.hidden = !item.remindAt;
    pop.el.hidden = false;
    // 버튼 아래(자리가 없으면 위)에, 창 밖으로 나가지 않게
    const r = anchor.getBoundingClientRect();
    const pr = pop.el.getBoundingClientRect();
    const x = Math.max(4, Math.min(r.right - pr.width, innerWidth - pr.width - 4));
    const y = r.bottom + 4 + pr.height > innerHeight ? Math.max(4, r.top - pr.height - 4) : r.bottom + 4;
    pop.el.style.left = `${x}px`;
    pop.el.style.top = `${y}px`;
  }

  // at: 정할 시각(ms), null: 알림 끄기, undefined: 그냥 닫기
  closeRemind(at) {
    const pop = this.remindPop;
    if (!pop || pop.el.hidden) return;
    pop.el.hidden = true;
    const t = pop.target;
    pop.target = null;
    if (!t || at === undefined) return;
    if (this.note && this.note.checklist.includes(t.item)) this.setRemind(t.item, t.li, at === null ? NaN : at);
  }

  buildRemindPop() {
    const el = document.createElement('div');
    el.className = 'remind-pop';
    el.hidden = true;
    el.innerHTML = `
      <div class="rp-head">${ICON_BELL}<span>알림 시간</span></div>
      <div class="rp-quick"></div>
      <input class="rp-input" type="datetime-local" />
      <div class="rp-row">
        <button type="button" class="rp-clear">알림 끄기</button>
        <button type="button" class="rp-ok primary">정하기</button>
      </div>`;
    document.body.append(el);
    const pop = {
      el,
      target: null,
      quickEl: el.querySelector('.rp-quick'),
      inputEl: el.querySelector('.rp-input'),
      clearEl: el.querySelector('.rp-clear'),
    };
    const ok = () => {
      const ts = fromLocalInput(pop.inputEl.value);
      if (Number.isFinite(ts)) this.closeRemind(ts);
    };
    el.querySelector('.rp-ok').addEventListener('click', ok);
    pop.clearEl.addEventListener('click', () => this.closeRemind(null));
    pop.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') ok();
    });
    // 바깥을 누르거나 Esc·창 전환이면 그냥 닫기
    addEventListener('mousedown', (e) => !el.contains(e.target) && !e.target.closest('.ne-remind') && this.closeRemind());
    addEventListener('keydown', (e) => e.key === 'Escape' && this.closeRemind());
    addEventListener('blur', () => this.closeRemind());
    return pop;
  }

  // 화면에 놓인 순서대로 체크리스트를 다시 줄 세우고 저장
  syncOrder() {
    const byId = new Map((this.note.checklist || []).map((i) => [i.id, i]));
    this.note.checklist = [...this.itemsEl.children].map((li) => byId.get(li.dataset.id)).filter(Boolean);
    this.saveList();
  }

  // afterId 뒤에(없으면 맨 끝에) 새 항목
  addItem(afterId) {
    const list = (this.note.checklist ||= []);
    const item = { id: uid(), text: '', done: false };
    const idx = afterId ? list.findIndex((i) => i.id === afterId) + 1 : list.length;
    list.splice(idx, 0, item);
    const row = this.itemRow(item);
    this.itemsEl.insertBefore(row, this.itemsEl.children[idx] || null);
    row.querySelector('.ne-item-text').focus();
    this.updateProgress();
    this.saveList();
  }

  removeItem(id, focusPrev) {
    const list = this.note.checklist;
    const idx = list.findIndex((i) => i.id === id);
    if (idx < 0) return;
    list.splice(idx, 1);
    const row = this.itemsEl.children[idx];
    const prev = row.previousElementSibling;
    row.remove();
    if (focusPrev && prev) {
      const t = prev.querySelector('.ne-item-text');
      t.focus();
      t.setSelectionRange(t.value.length, t.value.length);
    }
    this.updateProgress();
    this.saveList();
  }
}

// 이미지 크게 보기 (아무 데나 누르거나 Esc로 닫기)
function showLightbox(src) {
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = `<img src="${src}" alt="">`;
  const close = () => {
    box.remove();
    removeEventListener('keydown', onKey);
  };
  const onKey = (e) => e.key === 'Escape' && close();
  box.addEventListener('click', close);
  addEventListener('keydown', onKey);
  document.body.append(box);
}

// 메모 색을 화면 변수에 반영 — 밝은·어두운 두 벌을 다 넣어 두고 어느 쪽을 쓸지는 CSS(.note-colored)가
// 화면 테마에 따라 고름 → 테마를 바꿔도 목록 칸을 다시 만들 필요가 없음
function applyColor(el, color) {
  const c = COLORS[color] || COLORS.yellow;
  el.classList.add('note-colored');
  el.style.setProperty('--nl-bg', c.bg);
  el.style.setProperty('--nl-bar', c.bar);
  el.style.setProperty('--nl-ink', c.dark);
  el.style.setProperty('--nd-bg', c.nbg);
  el.style.setProperty('--nd-bar', c.nbar);
  el.style.setProperty('--nd-ink', c.nink);
}
