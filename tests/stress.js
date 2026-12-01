// 리스트업 성능·강도 테스트
// 실행: npm.cmd run stress   (메모 개수 바꾸기: $env:STRESS_NOTES=5000; npm.cmd run stress)
// 기록 남기기: $env:STRESS_LABEL='무엇을 바꿨는지'; npm.cmd run stress:record  → tests/records/ + tests/측정기록.md
// 임시 데이터 폴더에 메모를 잔뜩 만들어 앱을 띄운 뒤, 여러 상황에서
// CPU·GPU·메모리 사용량, 화면 끊김(프레임 간격·긴 작업), 메인 프로세스 지연, 충돌 여부를 잰다.
process.env.LISTUP_TEST = '1';
const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const N_NOTES = Number(process.env.STRESS_NOTES || 2000);
const N_STICKY = Number(process.env.STRESS_STICKY || 30);
const OUT_DIR = path.join(__dirname, 'results'); // 그냥 돌려 본 결과 (git 제외)
const RECORD_DIR = path.join(__dirname, 'records'); // 남겨 둘 측정 기록 (git 포함)
const LOG_MD = path.join(__dirname, '측정기록.md');
const { toMarkdown } = require('./report');
const tmp = path.join(os.tmpdir(), `listup-stress-${Date.now()}`);
fs.mkdirSync(tmp, { recursive: true });
app.setPath('userData', tmp);

// 다른 창에 가려지거나 최소화돼도 화면을 계속 그리게 함 (측정용).
// 실제 앱은 가려진 창 그리기를 쉬어서 CPU를 아끼는데, 그러면 프레임을 기다리는 측정이 멈추거나 숫자가 튐.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// 삭제 확인 창은 자동으로 "삭제"를 누른 것으로 처리
dialog.showMessageBox = async () => ({ response: 0 });

// ───── 큰 데이터 미리 만들기 ─────
const words = '오늘 회의 자료 정리 과제 제출 운동 장보기 독서 프로젝트 일정 확인 메일 답장 코드 리뷰 배포 준비 회고'.split(' ');
const rnd = (a) => a[Math.floor(Math.random() * a.length)];
const sentence = (n) => Array.from({ length: n }, () => rnd(words)).join(' ');
const now = Date.now();
const seed = {
  settings: { trayHintShown: true },
  notes: Array.from({ length: N_NOTES }, (_, i) => ({
    id: crypto.randomUUID(),
    title: `메모 ${i + 1} ${rnd(words)}`,
    html: Array.from({ length: 6 }, () => `<div>${sentence(12)}</div>`).join(''),
    checklist: Array.from({ length: 5 }, (_, j) => ({ id: crypto.randomUUID(), text: sentence(3), done: j % 2 === 0 })),
    color: rnd(['yellow', 'green', 'pink', 'blue', 'purple', 'gray']),
    createdAt: now - i * 60000,
    updatedAt: now - i * 60000,
    sticky: { open: false, onTop: true, bounds: null },
  })),
};
fs.writeFileSync(path.join(tmp, 'data.json'), JSON.stringify(seed));
const seedBytes = fs.statSync(path.join(tmp, 'data.json')).size;

// ───── 충돌 감시 ─────
const crashes = [];
app.on('render-process-gone', (_e, wc, d) => crashes.push(`화면 프로세스 종료: ${d.reason} (${wc.getURL().split('/').pop()})`));
app.on('child-process-gone', (_e, d) => crashes.push(`보조 프로세스 종료: ${d.type} ${d.reason}`));
app.on('web-contents-created', (_e, wc) => wc.on('unresponsive', () => crashes.push(`응답 없음: ${wc.getURL().split('/').pop()}`)));
process.on('uncaughtException', (e) => crashes.push(`메인 예외: ${e.message}`));

const tStart = performance.now();
require('../src/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[stress]', ...a);

// ───── 측정기 ─────
// 1) 프로세스별 CPU·메모리 (0.5초마다)
let samples = [];
setInterval(() => {
  const m = app.getAppMetrics();
  const by = (t) => m.filter((p) => p.type === t);
  samples.push({
    cpu: m.reduce((s, p) => s + p.cpu.percentCPUUsage, 0),
    gpuCpu: by('GPU').reduce((s, p) => s + p.cpu.percentCPUUsage, 0),
    memMB: m.reduce((s, p) => s + p.memory.workingSetSize, 0) / 1024, // 공유 메모리 중복 포함
    privMB: m.reduce((s, p) => s + (p.memory.privateBytes || 0), 0) / 1024, // 각 프로세스만 쓰는 메모리 (실제 사용량에 가까움)
    procs: m.length,
  });
}, 500);
// 2) 메인 프로세스 지연 (50ms 타이머가 얼마나 늦게 오는지 = 저장 등으로 막힌 시간)
let mainLagMax = 0;
let lastTick = performance.now();
setInterval(() => {
  const t = performance.now();
  mainLagMax = Math.max(mainLagMax, t - lastTick - 50);
  lastTick = t;
}, 50);

// 3) 화면 끊김: 프레임 간격·긴 작업(50ms 넘게 화면을 막은 작업)
const PERF_PROBE = `(() => {
  if (window.__perf) return;
  window.__perf = { maxGap: 0, longTasks: 0, longMax: 0, frames: 0, last: performance.now(), paused: false, running: true };
  const loop = (t) => { const p = window.__perf; if (p.paused) { p.running = false; return; } p.maxGap = Math.max(p.maxGap, t - p.last); p.last = t; p.frames++; requestAnimationFrame(loop); };
  window.__perfLoop = loop;
  requestAnimationFrame(loop);
  new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__perf.longTasks++; window.__perf.longMax = Math.max(window.__perf.longMax, e.duration); })).observe({ entryTypes: ['longtask'] });
})()`;
const PERF_RESET = `Object.assign(window.__perf, { maxGap: 0, longTasks: 0, longMax: 0, frames: 0, last: performance.now() })`;
// 대기 측정 때는 프레임 측정기(매 프레임 깨어남) 자체가 CPU를 쓰므로 잠시 끔
const PERF_PAUSE = `window.__perf.paused = true`;
const PERF_RESUME = `(() => { const p = window.__perf; p.paused = false; if (!p.running) { p.running = true; p.last = performance.now(); requestAnimationFrame(window.__perfLoop); } })()`;
const PERF_READ = `({ ...window.__perf })`;

const results = [];
let main;
const js = (code) => main.webContents.executeJavaScript(code);

async function phase(name, fn, { idle = false } = {}) {
  await js(idle ? PERF_PAUSE : PERF_RESUME);
  await wait(idle ? 1000 : 0); // 앞 단계 여파가 가라앉게
  samples = [];
  mainLagMax = 0;
  await js(PERF_RESET);
  const t0 = performance.now();
  // 한 상황이 2분을 넘기면 "시간 초과"로 적고 다음으로 (테스트가 영원히 멈추지 않게)
  const TIMEOUT = 120000;
  let timer;
  const extra =
    (await Promise.race([
      fn(),
      new Promise((r) => (timer = setTimeout(() => r({ timeout: true }), TIMEOUT))),
    ])) || {};
  clearTimeout(timer);
  if (extra.timeout) crashes.push(`시간 초과(2분): ${name}`);
  const ms = performance.now() - t0;
  await wait(600); // 마지막 측정값 받기
  const p = await js(PERF_READ);
  const note = idle ? '프레임 측정 끔' : '';
  const avg = (k) => (samples.length ? samples.reduce((s, x) => s + x[k], 0) / samples.length : 0);
  const max = (k) => (samples.length ? Math.max(...samples.map((x) => x[k])) : 0);
  const r = {
    name,
    note,
    ms: Math.round(ms),
    cpuAvg: +avg('cpu').toFixed(1),
    cpuMax: +max('cpu').toFixed(1),
    gpuCpuAvg: +avg('gpuCpu').toFixed(1),
    memMaxMB: Math.round(max('memMB')),
    privMaxMB: Math.round(max('privMB')),
    procs: max('procs'),
    fps: !idle && p.frames && ms > 0 ? Math.round((p.frames / (ms + 600)) * 1000) : null,
    frameGapMax: idle ? null : Math.round(p.maxGap),
    longTasks: p.longTasks,
    longMax: Math.round(p.longMax),
    mainLagMax: Math.round(mainLagMax),
    ...extra,
  };
  results.push(r);
  log(JSON.stringify(r));
  return r;
}

app.whenReady().then(async () => {
  // 메인 창 준비 기다리기
  while (!(main = BrowserWindow.getAllWindows()[0])) await wait(20);
  await new Promise((r) => (main.webContents.isLoading() ? main.webContents.once('did-finish-load', r) : r()));
  while (!(await js(`document.querySelectorAll('.note-item').length`))) await wait(20);
  const startupMs = Math.round(performance.now() - tStart);
  await js(PERF_PROBE);
  const t = global.__listupTest;

  const gpuStatus = app.getGPUFeatureStatus();
  const gpuInfo = await app.getGPUInfo('basic').catch(() => ({}));
  const gpuName = (gpuInfo.gpuDevice || []).filter((d) => d.active).map((d) => d.description || `${d.vendorId}:${d.deviceId}`).join(', ') || '알 수 없음';

  // ① 가만히 있을 때
  await phase('대기 (메모 ' + N_NOTES + '개 열린 상태, 10초)', () => wait(10000), { idle: true });

  // ② 검색창에 한 글자씩 입력 (매번 목록 전체 다시 그림)
  await phase('검색 입력 20글자', async () => {
    const times = await js(`(async () => {
      const s = document.querySelector('#search'); const out = [];
      for (const ch of '메모 1 회의 자료 정리 과제 제출 운동'.slice(0, 20)) {
        // 입력 → 목록이 화면에 그려질 때까지(다음 프레임 2번) 걸린 시간
        const t = performance.now(); s.value += ch; s.dispatchEvent(new Event('input'));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); out.push(performance.now() - t);
        await new Promise(r => setTimeout(r, 60));
      }
      s.value = ''; s.dispatchEvent(new Event('input'));
      return out;
    })()`);
    return { perKeyMaxMs: Math.round(Math.max(...times)), perKeyAvgMs: Math.round(times.reduce((a, b) => a + b, 0) / times.length) };
  });

  // ③ 메모 100개를 차례로 눌러 보기
  await phase('메모 전환 100번', async () => {
    const times = await js(`(async () => {
      const out = [];
      for (let i = 0; i < 100; i++) {
        const items = document.querySelectorAll('.note-item');
        const t = performance.now(); items[(i * 7) % items.length].click();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); out.push(performance.now() - t);
        await new Promise(r => setTimeout(r, 30));
      }
      return out;
    })()`);
    return { perSwitchMaxMs: Math.round(Math.max(...times)), perSwitchAvgMs: Math.round(times.reduce((a, b) => a + b, 0) / times.length) };
  });

  // ④ 본문에 빠르게 2,000자 타이핑 (저장이 계속 일어남)
  await phase('본문 2,000자 연속 입력', async () => {
    await js(`document.querySelectorAll('.note-item')[0].click()`);
    await js(`(async () => {
      editor.bodyEl.focus();
      const sel = getSelection(); const r = document.createRange(); r.selectNodeContents(editor.bodyEl); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
      for (let i = 0; i < 2000; i++) {
        document.execCommand('insertText', false, i % 50 === 49 ? '\\n' : '가');
        if (i % 4 === 0) await new Promise(r => setTimeout(r, 8));
      }
    })()`);
    await wait(800);
  });

  // ⑤ 체크리스트 500개 추가 후 전부 체크
  await phase('체크리스트 500개 추가 + 전부 체크', async () => {
    return await js(`(async () => {
      let t = performance.now();
      for (let i = 0; i < 500; i++) { editor.addItem(); const ins = editor.itemsEl.lastElementChild.querySelector('.ne-item-text'); ins.value = '항목 ' + i; ins.dispatchEvent(new Event('input')); }
      const addMs = performance.now() - t;
      await new Promise(r => setTimeout(r, 300));
      t = performance.now();
      for (const b of editor.itemsEl.querySelectorAll('input[type=checkbox]')) { b.checked = true; b.dispatchEvent(new Event('change')); }
      return { addMs: Math.round(addMs), checkAllMs: Math.round(performance.now() - t) };
    })()`);
  });

  // ⑥ 큰 이미지 20장 (2400x1600) 넣고 위아래로 스크롤
  await phase('큰 이미지 20장 넣기', async () => {
    return await js(`(async () => {
      await new Promise(r => setTimeout(r, 100));
      const t = performance.now();
      for (let i = 0; i < 20; i++) {
        const c = document.createElement('canvas'); c.width = 2400; c.height = 1600; const g = c.getContext('2d');
        const grd = g.createLinearGradient(0, 0, 2400, 1600); grd.addColorStop(0, 'hsl(' + i * 18 + ',70%,60%)'); grd.addColorStop(1, '#222');
        g.fillStyle = grd; g.fillRect(0, 0, 2400, 1600);
        for (let k = 0; k < 3000; k++) { g.fillStyle = 'hsl(' + (k % 360) + ',80%,50%)'; g.fillRect(Math.random() * 2400, Math.random() * 1600, 30, 30); }
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        await editor.insertImageFile(new File([blob], 'big' + i + '.png', { type: 'image/png' }));
      }
      // 이미지는 화면에 보일 때만 불러오므로(lazy) 전부 불러오기를 기다리지 않음
      return { insertMs: Math.round(performance.now() - t), perImageMs: Math.round((performance.now() - t) / 20) };
    })()`);
  });
  const imgDir = path.join(tmp, 'images');
  const imgMB = fs.readdirSync(imgDir).reduce((s, f) => s + fs.statSync(path.join(imgDir, f)).size, 0) / 1048576;
  await phase('이미지 많은 메모 스크롤 (위↔아래 3번)', async () => {
    await js(`(async () => {
      const p = document.querySelector('#paper');
      for (let k = 0; k < 3; k++) {
        for (let y = 0; y <= p.scrollHeight; y += 40) { p.scrollTop = y; await new Promise(r => requestAnimationFrame(r)); }
        for (let y = p.scrollHeight; y >= 0; y -= 40) { p.scrollTop = y; await new Promise(r => requestAnimationFrame(r)); }
      }
    })()`);
  });

  // ⑦ 스티커 여러 개 띄우기
  const ids = await js(`[...notes].sort((a,b)=>b.updatedAt-a.updatedAt).slice(1, ${N_STICKY + 1}).map(n => n.id)`);
  await phase(`스티커 ${N_STICKY}개 띄우기`, async () => {
    for (const id of ids) await js(`window.listup.openSticky('${id}')`);
    // 모두 그려질 때까지
    for (const w of t.stickyWins.values()) {
      if (w.webContents.isLoading()) await new Promise((r) => w.webContents.once('did-finish-load', r));
    }
    await wait(500);
    return { stickyWindows: t.stickyWins.size };
  });
  await phase(`스티커 ${N_STICKY}개 떠 있는 채로 대기 10초`, () => wait(10000), { idle: true });

  // ⑧ 창 사이 동기화 지연: 메인에서 고친 제목이 스티커에 보이기까지
  await phase('메인→스티커 동기화 20번', async () => {
    const sw = t.stickyWins.get(ids[0]);
    const lat = [];
    for (let i = 0; i < 20; i++) {
      const title = `동기화 ${i} ${Date.now()}`;
      const t0 = performance.now();
      await js(`window.listup.update('${ids[0]}', { title: ${JSON.stringify(title)} })`);
      while ((await sw.webContents.executeJavaScript(`document.querySelector('#title').value`)) !== title) {
        if (performance.now() - t0 > 3000) break;
      }
      lat.push(performance.now() - t0);
    }
    return { syncMaxMs: Math.round(Math.max(...lat)), syncAvgMs: Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) };
  });

  // ⑨ 스티커 열고 닫기 50번 반복 (창 누수·충돌 확인)
  await phase('스티커 열고 닫기 50번', async () => {
    const id = ids[ids.length - 1];
    await js(`window.listup.closeSticky('${id}')`);
    await wait(300);
    for (let i = 0; i < 50; i++) {
      await js(`window.listup.openSticky('${id}')`);
      const w = t.stickyWins.get(id);
      if (w && w.webContents.isLoading()) await new Promise((r) => w.webContents.once('did-finish-load', r));
      await js(`window.listup.closeSticky('${id}')`);
      await wait(40);
    }
    await wait(500);
    return { windowsAfter: BrowserWindow.getAllWindows().length, expected: 1 + N_STICKY - 1 };
  });

  // ⑩ 메모 200개 만들고 지우기 반복
  await phase('메모 200개 만들기 → 지우기', async () => {
    const before = await js(`notes.length`);
    await js(`(async () => {
      const made = [];
      for (let i = 0; i < 200; i++) { await createNote(); made.push(currentId); } // '새 메모' 버튼과 같은 경로
      for (const id of made) await window.listup.remove(id);
    })()`);
    await wait(500);
    return { notesBefore: before, notesAfter: await js(`notes.length`) };
  });

  // ⑪ 마무리 대기 — 메모리가 계속 늘어나는지
  await phase('마무리 대기 10초', () => wait(10000), { idle: true });

  // 저장 파일이 손상되지 않았는지
  await wait(800);
  let dataOk = true;
  let dataMB = 0;
  try {
    const d = JSON.parse(fs.readFileSync(path.join(tmp, 'data.json'), 'utf8'));
    dataOk = Array.isArray(d.notes) && d.notes.length === N_NOTES;
    dataMB = fs.statSync(path.join(tmp, 'data.json')).size / 1048576;
  } catch (e) {
    dataOk = false;
    crashes.push('data.json 읽기 실패: ' + e.message);
  }

  // 어떤 코드로 잰 건지 남김 (커밋 + 커밋 안 된 변경이 있으면 표시)
  let commit = '';
  try {
    const { execSync } = require('child_process');
    const cwd = path.join(__dirname, '..');
    commit = execSync('git rev-parse --short HEAD', { cwd, encoding: 'utf8' }).trim();
    if (execSync('git status --porcelain -- src', { cwd, encoding: 'utf8' }).trim()) commit += ' (+ 커밋 안 된 변경)';
  } catch {
    /* git 없음 */
  }

  const summary = {
    label: process.env.STRESS_LABEL || '',
    commit,
    date: new Date().toISOString(),
    machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, ramGB: Math.round(os.totalmem() / 1073741824) },
    electron: process.versions.electron,
    gpu: { name: gpuName === '알 수 없음' ? require('child_process').execSync('powershell -NoProfile -Command "(Get-CimInstance Win32_VideoController).Name"', { encoding: 'utf8' }).trim().split(/\r?\n/).join(', ') : gpuName, rasterization: gpuStatus.rasterization, compositing: gpuStatus.gpu_compositing, webgl: gpuStatus.webgl },
    notes: N_NOTES,
    seedMB: +(seedBytes / 1048576).toFixed(2),
    dataMB: +dataMB.toFixed(2),
    imagesMB: +imgMB.toFixed(1),
    startupMs,
    dataOk,
    crashes,
    phases: results,
  };
  // 기본은 tests/results/ (git 제외). STRESS_RECORD=1 이면 tests/records/ 에 남기고 측정기록.md 에 표를 덧붙임
  const record = !!process.env.STRESS_RECORD;
  const dir = record ? RECORD_DIR : OUT_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const slug = (summary.label || 'run').replace(/[^\w가-힣-]+/g, '-').slice(0, 40);
  const base = `${local}_${slug}`;
  fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(summary, null, 2));
  const md = toMarkdown(summary, `${local.slice(0, 10)} ${local.slice(11).replace('-', ':')} — ${summary.label || '측정'}`);
  if (record) {
    fs.appendFileSync(LOG_MD, `\n${md}\n원본: [records/${base}.json](records/${base}.json)\n`);
  }
  log('SUMMARY ' + JSON.stringify({ ...summary, phases: undefined }));
  log(`결과 파일: tests/${record ? 'records' : 'results'}/${base}.json${record ? ' · tests/측정기록.md 에 추가함' : ''}`);
  console.log(md);

  app.quit();
  setTimeout(() => fs.rmSync(tmp, { recursive: true, force: true }), 0);
});
