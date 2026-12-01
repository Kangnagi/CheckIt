// 성능 테스트 결과(JSON) → 마크다운 표
// 직접 실행: node tests/report.js tests/records/<파일>.json
const COLS = [
  ['ms', '걸린 시간(ms)'],
  ['cpuAvg', 'CPU 평균%'],
  ['cpuMax', 'CPU 최대%'],
  ['gpuCpuAvg', 'GPU 평균%'],
  ['privMaxMB', '메모리(실사용) MB'],
  ['memMaxMB', '메모리(작업 집합) MB'],
  ['fps', 'FPS'],
  ['frameGapMax', '최대 프레임 간격(ms)'],
  ['longTasks', '긴 작업 수'],
  ['longMax', '가장 긴 작업(ms)'],
  ['mainLagMax', '메인 지연(ms)'],
];
const STD = new Set(['name', 'note', 'procs', ...COLS.map((c) => c[0])]);
const cell = (v) => (v === null || v === undefined ? '–' : String(v));

function toMarkdown(s, title) {
  const lines = [];
  lines.push(`### ${title || s.label || s.date}`);
  lines.push('');
  const when = s.dateText || new Date(s.date).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  const mb = (v) => (v === null || v === undefined ? '–' : `${v}MB`);
  const damaged = s.dataOk === null || s.dataOk === undefined ? '확인 못 함' : s.dataOk ? '없음' : '**있음**';
  lines.push(`- 날짜: ${when}${s.commit ? ` · 코드: \`${s.commit}\`` : ''}`);
  lines.push(`- 환경: ${s.machine.cpu} (${s.machine.cores}코어), RAM ${s.machine.ramGB}GB, GPU ${s.gpu.name} (가속 ${s.gpu.compositing}), Electron ${s.electron}`);
  lines.push(`- 데이터: 메모 ${s.notes}개 (시작 ${mb(s.seedMB)} → 끝 ${mb(s.dataMB)}), 이미지 ${mb(s.imagesMB)}`);
  lines.push(`- 시작 시간: ${s.startupMs ? s.startupMs + 'ms' : '–'} · 데이터 손상: ${damaged} · 충돌: ${s.crashes.length ? '**' + s.crashes.join(', ') + '**' : '없음'}`);
  if (s.incomplete) lines.push(`- **미완료**: ${s.incomplete}`);
  lines.push('');
  const cols = COLS.filter(([k]) => s.phases.some((p) => p[k] !== undefined));
  lines.push(`| 상황 | ${cols.map((c) => c[1]).join(' | ')} | 추가 |`);
  lines.push(`|---|${cols.map(() => '--:').join('|')}|---|`);
  for (const p of s.phases) {
    const extra = Object.entries(p)
      .filter(([k]) => !STD.has(k))
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    lines.push(`| ${p.name}${p.note ? ` (${p.note})` : ''} | ${cols.map(([k]) => cell(p[k])).join(' | ')} | ${extra} |`);
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = { toMarkdown };

if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('사용법: node tests/report.js <결과.json> [제목]');
    process.exit(1);
  }
  const s = JSON.parse(require('fs').readFileSync(file, 'utf8'));
  console.log(toMarkdown(s, process.argv[3]));
}
