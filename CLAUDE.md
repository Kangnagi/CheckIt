# 리스트업 — Claude 작업 가이드

- Windows 데스크톱 메모 앱 (메모장 + 스티커메모 + 이미지 첨부 + 체크리스트). 2026-12-01 시작, 앱 이름은 임시.
- Electron + 바닐라 JS. 구조·기능·저장 위치는 `README.md` 참고.
- 실행: `npm.cmd start` (PowerShell에서 `npm`은 실행 정책으로 막혀 있음 → `npm.cmd`, `npx.cmd`).
- 데이터는 메인 프로세스(`src/main.js`)만 파일에 쓴다. 화면은 `window.listup.*`(preload)로 요청만 한다.
  변경은 `note:updated` 등으로 모든 창에 방송하고, 보낸 창은 제외(입력 중 커서 튐 방지).
- 이미지는 `%APPDATA%\listup\images\`에 파일로 저장하고 본문에는 `listup://img/<파일명>` 주소만 넣는다.
- 본문 붙여넣기는 이미지 외엔 서식 없는 글자로만 들어간다(외부 HTML 차단 목적) — 바꿀 때 보안 고려.
- 설치 파일(.exe) 빌드는 사용자가 요청할 때만: `npm.cmd run dist` → `dist\ListUp-Setup-<버전>.exe`.
  새 버전이면 `package.json`의 `version`부터 올린다. `dist/`는 git에 넣지 않는다.
- 데이터 폴더는 `main.js`에서 `%APPDATA%\listup`으로 고정 (productName이 한글이라 기본값이면 `%APPDATA%\리스트업`이 됨).
