# 체크잇 — Claude 작업 가이드

- Windows 데스크톱 메모 앱 (메모장 + 스티커메모 + 이미지 첨부 + 체크리스트). 2026-12-01 시작. 처음 이름은 "리스트업"(ListUp), 2026-12-03에 "체크잇"(CheckIt)으로 바꿈.
- 이름을 바꿔도 **안쪽 이름 `listup`은 그대로 둔다**: 이미지 주소 `listup://`(저장된 메모 본문에 들어 있음), 데이터 폴더 `%APPDATA%\listup`,
  `appId`(com.kangnagi.listup — 바꾸면 Windows가 다른 앱으로 여겨 예전 버전이 따로 남음), 설치 폴더(`package.json`의 `name`), `window.listup`, localStorage 키.
  화면에 보이는 이름만 `productName`·`shortcutName`·창 제목·트레이 글자에서 바꾼다.
- Electron + 바닐라 JS. 구조·기능·저장 위치는 `README.md` 참고.
- 실행: `npm.cmd start` (PowerShell에서 `npm`은 실행 정책으로 막혀 있음 → `npm.cmd`, `npx.cmd`).
- 데이터는 메인 프로세스(`src/main.js`)만 파일에 쓴다. 화면은 `window.listup.*`(preload)로 요청만 한다.
  변경은 `note:updated` 등으로 모든 창에 방송하고, 보낸 창은 제외(입력 중 커서 튐 방지).
- 이미지는 `%APPDATA%\listup\images\`에 파일로 저장하고 본문에는 `listup://img/<파일명>` 주소만 넣는다.
- 본문 붙여넣기는 이미지 외엔 서식 없는 글자로만 들어간다(외부 HTML 차단 목적) — 바꿀 때 보안 고려.
- 설치 파일(.exe) 빌드는 사용자가 요청할 때만: `npm.cmd run dist` → `dist\CheckIt-Setup-<버전>.exe`.
  새 버전이면 `package.json`의 `version`부터 올린다. `dist/`는 git에 넣지 않는다.
- 메인 창 X는 트레이로 숨기기만 한다. 진짜 종료는 `app.quit()`(트레이 "종료") → `quitting=true`라서 스티커의 "열림" 상태가 유지됨.
- 자동 실행은 `app.setLoginItemSettings({ args: ['--hidden'] })` (HKCU\...\Run). 개발 실행에선 electron.exe가 등록되므로 `app.isPackaged`일 때만 켤 수 있다.
- 성능·강도 테스트: `npm.cmd run stress` (`tests/stress.js`). 목록·저장 쪽을 고치면 돌려서 `tests/측정기록.md`와 비교.
  남길 만한 회차는 `$env:STRESS_LABEL='…'; npm.cmd run stress:record` → `tests/records/` + 측정기록.md 표 자동 추가, "회차별 메모"는 직접 적는다.
  테스트는 가려진 창 그리기 쉬기를 끄고 돌린다(안 그러면 프레임 대기가 멈춤). 한 상황 2분 넘으면 시간 초과로 기록.
  목록은 메모마다 칸을 캐시(`itemCache`)하고 바뀐 칸만 고친다(`patchItem`, 새 메모 `insertNew`, 지운 메모 `removeNoteRow`)
  — 전체 다시 그리기(`renderList`)는 검색·시작·위치가 바뀔 때만. 지울 때마다 통째로 그렸더니 200개 만들기→지우기가 18.7초까지 느려졌었음.
- 목록 정리(Notion식 트리, 0.4.0~): 메모마다 `parentId`(상위 메모, 맨 바깥은 null)·`order`(형제 사이 순서, 사이에 끼울 땐 앞뒤 평균)·`icon`·`favorite`(넣은 시각, 0=아님).
  정리 변경은 `notes:organize`로 — `updatedAt`("고친 날")을 바꾸지 않는다. 고리(자기 하위 안으로 옮기기)는 메인에서도 막음(`makesCycle`).
  아이콘 목록은 `src/renderer/icons.js`(`ICON_SETS`, 한 줄 = "이모지 검색어 …", 분류 이름도 검색어에 들어감). 최근 쓴 아이콘은 localStorage `listup.recentIcons`.
  아이콘 창의 분류 위치(offsetTop)는 창이 보인 뒤에야 잴 수 있다(숨겨져 있으면 전부 0).
  메모를 지우면 하위 메모는 한 단계 위로 옮긴다(지우지 않음). 펼친 메모 목록은 메인 창 localStorage(`listup.expanded`).
  목록 칸은 한 줄이고 `.note-item`(강도 테스트가 이 이름으로 칸을 찾음), 즐겨찾기·검색 결과 칸은 `.note-item.flat`.
  끌기 시작할 때 목록 위에 뭔가를 새로 띄우면 칸들이 밀려 놓을 자리가 어긋남 — 레이아웃을 바꾸지 말 것.
  편집기 `flush()`는 기다리는 저장이 있을 때만 저장한다 (메모를 열기만 해도 수정 시각이 바뀌던 버그 방지).
- 스티커 제목 칸 끌기는 `-webkit-app-region: drag`를 쓰지 않고 직접 옮긴다(그걸 쓰면 Windows가 마우스를 가로채 더블클릭으로 제목 수정이 안 됨).
  화면은 `sticky:moveStart/move/moveEnd`만 보내고, 메인이 `screen.getCursorScreenPoint()`로 위치를 계산해 `setBounds`.
  크기는 `stickySize`(사용자가 크기 바꿀 때만 갱신)로 고정 — 지금 크기로 setBounds/setPosition 하면 배율 화면에서 옮길 때마다 1px씩 커짐.
- 체크 항목 순서 바꾸기(`NoteEditor`의 `reorder` 옵션, 메인 창·스티커): 손잡이 `pointerdown` 뒤 움직임은 window에서 받는다
  (끄는 줄을 DOM에서 옮기면 손잡이의 pointer capture가 풀려 끌기가 끊김). 자리는 "시작점에서 몇 줄 움직였나"로 정함.
  놓을 때 화면 순서대로 `syncOrder()` → 저장. Alt+↑↓도 같은 함수.
  끄는 중(`.ne-items.reordering`)에 다른 창 갱신이 오면 `refresh()`가 체크리스트를 다시 그리지 않는다(끌던 줄이 섞이므로).
- 휴지통(0.5.0~): `notes:delete`는 지우지 않고 `db.trash`로 옮긴다(`deletedAt`, 스티커는 닫힘, 하위 메모는 한 단계 위로). 확인 창 대신 화면 아래 `되돌리기` 띠.
  확인 창은 `trash:purge`(영구 삭제·비우기)에만. 30일 지난 건 시작할 때 `purgeOldTrash`. 이미지 정리(`cleanupImages`)는 휴지통 메모가 쓰는 이미지도 남긴다.
- 체크 항목 알림: 항목 `remindAt`(ms). 메인이 20초마다 `checkReminders` → Electron `Notification`(누르면 `showMain(noteId)`).
  울린 기록은 항목이 아니라 `settings.firedReminders[항목 id] = remindAt` — 편집기가 들고 있던 옛 체크리스트로 덮어써도 지워지지 않게. 시각을 바꾸면 다시 울린다.
  알림이 화면에 뜨려면 `app.setAppUserModelId`가 필요(설치본은 appId, 개발 실행은 electron.exe 경로).
- 화면 테마: `settings.theme` → `nativeTheme.themeSource`. CSS는 `prefers-color-scheme`로만 나눈다(클래스 토글 없음).
  메모 색은 `applyColor`가 밝은(`--nl-*`)·어두운(`--nd-*`) 두 벌을 넣고 `.note-colored`가 고름. 메모 안 흐린 색은 `rgba(0,0,0,x)` 대신 `color-mix(in srgb, currentColor x%, transparent)`.
- 점검 스크립트용 손잡이: 환경변수 `LISTUP_TEST`가 있으면 `global.__listupTest`(tray, buildTrayMenu, stickyWins, checkReminders, db(), notify(f) — 알림을 실제로 띄우지 않고 f로 받기).
- 데이터 폴더는 `main.js`에서 `%APPDATA%\listup`으로 고정 (productName이 한글이라 기본값이면 `%APPDATA%\리스트업`이 됨).
