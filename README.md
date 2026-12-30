# 한글 AI 검토 사이드바 (`hwp-ai-sidebar`)

한컴오피스 한글(2018 · 2020 · 2022 · 2024) 창 옆에 자동으로 도킹되어, **내 구독 AI(Codex · Claude Code · Gemini Antigravity + MCP v3)**로 현재 열린 문서를 검토하고 수정 제안을 확인한 뒤 **원하는 항목만 선택 반영**하는 개인·사내 업무용 도구입니다.

> 이 프로젝트는 [hwpx-cowork](https://github.com/nagmint12/hwpxcowork)(Copyright 2026 nagmint12, Apache License 2.0)의 HWPX 엔진(`engine/`), MCP v3 서버(`server/`), 개인 AI 실행기(`scripts/ai-worker.mjs`)를 바탕으로 구축되었습니다. 상세 고지는 [`NOTICE.md`](NOTICE.md)를 참고하세요.

---

## AI 에이전트로 설치하기 (프롬프트 복사)

Claude Code, Codex, Antigravity처럼 **내 Windows PC에서 명령을 실행할 수 있는** AI 에이전트에 아래 글을 그대로 붙여 넣으세요. (웹 채팅창에서는 설치할 수 없습니다.)

```text
https://github.com/M-SungJoon/hwp-ai-sidebar 의 "한글 AI 검토 사이드바"를 이 PC에 설치해 줘.

1. 먼저 저장소 README의 "AI 에이전트 설치 지침"과 scripts/install.ps1 내용을 읽고, 무엇을 설치하는지 두세 줄로 알려 줘.
2. Windows인지, 한컴오피스 한글(2018 이상)과 Edge 또는 Chrome이 있는지 확인해 줘. 없는 것이 있으면 설치하기 전에 알려 줘.
3. 사이드바가 이미 켜져 있으면 설치 중에 닫힐 수 있으니 먼저 나에게 물어봐 줘.
4. 관리자 권한이 아닌 일반 PowerShell에서 README의 공식 설치 명령을 실행해 줘. 다른 곳에서 받은 파일은 쓰지 마.
5. 파일이 사용 중이라는 오류가 나면 백신이 검사 중일 수 있으니 30초쯤 기다렸다가 다시 해 줘. 두 번 더 해도 안 되거나 차단되면 멈추고 오류 내용을 알려 줘. 백신이나 보안 설정은 끄거나 바꾸지 마.
6. 설치가 끝나면 설치된 버전과 이 PC에서 찾은 AI(Codex, Claude, Gemini)를 알려 줘. 하나도 없으면 내가 어떤 구독을 쓰는지 물어본 뒤 설치를 도와줘.
7. 로그인은 내가 직접 할게. 비밀번호나 API 키를 묻거나 입력하지 마.
8. 마지막으로 한글 문서를 열고 첫 검토를 시작하는 방법을 짧게 알려 줘. 검토를 요청하면 문서 내용이 내가 고른 AI 서비스로 전송된다는 점도 알려 줘.
```

### AI 에이전트 설치 지침 (For AI Agents)

사용자가 이 저장소 URL로 설치를 요청하면 아래 순서대로 실행하세요:

1. Windows PowerShell에서 공식 설치 스크립트를 실행합니다 (최신 `HwpAiSidebar-Setup-v*.exe` 자동 다운로드 → SHA-256 무결성 검증 → `%LocalAppData%\HwpAiSidebar\app`에 관리자 권한 없이 설치 → 내장 Node.js 22 포함):
   ```powershell
   irm https://raw.githubusercontent.com/M-SungJoon/hwp-ai-sidebar/main/scripts/install.ps1 | iex
   ```
   *(설치만 하고 바로 실행하지 않으려면 실행 전 `$env:HWP_SIDEBAR_NO_LAUNCH = "1"` 설정)*
2. 설치 스크립트가 출력한 **AI CLI 점검 결과(`codex` / `claude` / `agy`)**를 확인합니다.
   - 1개 이상 설치되어 있다면 로그인 상태를 확인하고, 미로그인 시 사이드바 설정에서 **시작**을 누르거나 해당 로그인 명령(`codex login` / `claude auth login` / `agy login`)을 실행하도록 안내합니다.
   - 모두 미설치라면 사용자가 보유한 구독(ChatGPT / Claude / Google)에 맞는 CLI 설치 및 로그인을 도와줍니다.
3. 완료 후 한컴오피스 한글에서 문서를 열고, 시작 메뉴 또는 바탕화면의 **한글 AI 검토 사이드바**로 실행하도록 안내합니다.

---

## 빠른 설치 및 실행 (직접 설치)

1. 우측 **Releases** 페이지에서 최신 **`HwpAiSidebar-Setup-vX.Y.Z.exe`** 를 내려받아 실행합니다.
   - 포터블 Node.js 런타임과 필요한 패키지가 함께 설치되므로 **Node.js를 따로 설치할 필요가 없습니다.**
   - `%LocalAppData%\HwpAiSidebar\app`에 설치되어 **Windows 관리자 권한 없이** 설치·업데이트됩니다.
   - 사용자 설정·예외 규칙·문서 백업은 `%LocalAppData%\HwpAiSidebar\data`에 분리 저장되므로 업데이트해도 유지됩니다.
   - 불러오기에 쓴 임시 파일은 자동으로 지워집니다. 지난 검토 기록과 오래된 백업은 설정의 **저장 공간**에서 직접 정리합니다.
   - 검토를 요청하면 문서 본문과 선택한 참고 자료가 선택한 AI 서비스(OpenAI·Anthropic·Google)로 전송됩니다. 서비스마다 처음 한 번 안내합니다.
   - Claude·Gemini의 명령 실행은 기본으로 꺼져 있으며, 설정에서 허용할 수 있습니다.
2. 사용할 **AI 앱 또는 CLI 중 하나 이상을 본인 계정으로 로그인**합니다 (별도 API 키 불필요, 사이드바에서 언제든 전환 가능). 로그인하지 않았다면 사이드바 설정에서 **시작**을 누를 때 브라우저 로그인이 열리고, 마치면 자동으로 연결됩니다. 직접 로그인하려면:
   - **Codex (ChatGPT 구독)**: Windows Codex 앱 로그인(내장 CLI 자동 감지) 또는 `codex login`
   - **Claude (Claude 구독)**: `claude auth login` (Claude 앱 내장 CLI 및 `~/.local/bin` 자동 감지)
   - **Gemini (Antigravity)**: `agy login`
3. 한컴오피스 한글에서 검토할 문서(`.hwpx` 또는 `.hwp`)를 열고, 시작 메뉴 또는 바탕화면의 **한글 AI 검토 사이드바**를 실행합니다.
   - 켤 때 작업 표시줄에 창이 잠깐 나타났다가 사라집니다. 사이드바를 닫으면 프로그램도 함께 종료됩니다.
   - 포터블 ZIP은 압축을 풀기 전에 ZIP 파일의 **속성 → 차단 해제**를 먼저 누른 뒤 `start-sidebar.bat`으로 실행합니다. 그러지 않으면 Windows가 프로그램 스크립트를 막습니다.
4. *(선택, 권장)* 매번 뜨는 한글 파일접근 보안 팝업을 끄려면 한컴디벨로퍼의 `FilePathCheckerModuleExample.dll`을 사이드바 우측 상단 **`⚙ 설정 → 한글 파일접근 보안 모듈`**에서 한 번 등록하세요.

---

## 단일파일 모드와 다중파일 모드

사이드바 위쪽에서 바꿉니다. 단일파일 모드는 지금까지처럼 한글에 열린 문서 하나를 검토하고 반영합니다. **다중파일 모드**는 여러 파일이 서로 맞는지 대조합니다.

1. **폴더 선택**을 눌러 탐색기에서 폴더를 고르고, 그 안에서 대조할 파일을 고릅니다(최대 20개, 하위 폴더 포함).
   - 지원 형식: `.hwpx` `.hwp` `.pdf` `.docx` `.doc` `.xlsx` `.xlsm` `.pptx` `.csv` `.tsv` `.txt` `.md`
   - `.hwp`는 설치된 한글을 창 없이 따로 켜서 사본을 HWPX로 바꿔 읽습니다. 원본과 열어 둔 한글 창은 건드리지 않습니다. 처음에는 한글을 켜느라 오래 걸릴 수 있습니다.
   - 스캔한 PDF, 암호나 문서보안(DRM)이 걸린 파일처럼 읽지 못한 파일은 이유를 보여 주고 뺍니다.
2. **파일 대조 검토**를 누르면 파일 사이에 다르게 적힌 사업명·수치·날짜·용어·내용과, 각 파일 안의 계산·모순·오탈자를 찾습니다.
3. 결과마다 어느 파일의 어디인지와 원문을 함께 보여 줍니다. 원문에서 확인되지 않는 인용은 빼고, 뺀 건수를 알립니다. 어느 파일이 맞는지는 정하지 않습니다.
4. HWPX 파일은 **이 파일 고치기**로 문구를 확인한 뒤 **파일에 반영**할 수 있습니다. 반영하기 전에 원본을 백업 폴더에 복사하고, **되돌리기**로 되돌릴 수 있습니다. 다른 형식은 원문을 복사해 직접 고칩니다.

알아 둘 점:

- 저장된 파일을 읽으므로 한글에서 고치는 중이면 먼저 저장하세요. 한글에 열려 있는 파일에는 반영하지 않으니 닫은 뒤 반영하세요.
- 연결한 파일의 내용이 선택한 AI 서비스로 전송됩니다. 새로 연결한 파일이 있으면 파일 이름을 보여 주고 확인받습니다.
- 한 번에 보내는 글은 모두 합쳐 약 15만 자입니다. 넘으면 긴 파일은 앞부분만 검토하고, 어디까지 봤는지 표시합니다.
- 지정한 폴더 밖의 파일은 읽지 않으며, 검토만으로는 파일을 바꾸지 않습니다.

---

## 자동 업데이트

- 사이드바가 시작되면 GitHub Releases의 최신 버전을 자동으로 확인합니다.
- 새 버전이 있으면 상단에 **업데이트 알림 배너**가 표시되며, **`[지금 업데이트]`** 를 누르면 설치 파일을 내려받아 설치 진행 창을 보여 주며 설정과 백업을 유지한 채 덮어쓰기 설치 후 자동 재실행됩니다.
- **`⚙ 설정 → 프로그램 정보 · 업데이트`**에서 언제든 수동 확인, 릴리스 페이지 열기, 백업 폴더 열기가 가능합니다.

---

## 소스에서 직접 실행 (개발자용)

1. **Node.js 22 이상** 설치
2. 저장소 클론 후 실행:
   ```powershell
   git clone https://github.com/M-SungJoon/hwp-ai-sidebar.git
   cd hwp-ai-sidebar
   .\start-sidebar.bat
   ```
   또는:
   ```powershell
   npm install
   npm start
   ```
   *(개발 실행 시에는 프로젝트 폴더 내 `data/`를 사용합니다.)*

---

## 새 버전 릴리스 배포 (유지관리자용)

1. `package.json`의 `"version"`을 올리고 변경사항을 커밋·푸시합니다.
2. 버전 태그를 만들어 푸시합니다:
   ```powershell
   git tag v0.2.0
   git push origin main --tags
   ```
3. GitHub Actions(`.github/workflows/release.yml`)가 자동으로 Windows 설치 파일(`HwpAiSidebar-Setup-v0.2.0.exe`), 포터블 ZIP(`HwpAiSidebar-Portable-v0.2.0.zip`), `SHA256SUMS.txt`를 빌드해 **GitHub Releases**에 게시합니다.
4. 로컬에서 포터블 ZIP만 빠르게 테스트 빌드하려면:
   ```powershell
   npm run build:portable
   ```

---

## 구성 요소

- **`scripts/hwp-bridge-worker.ps1`** (`src/hwp-bridge.mjs`): Windows ROT(`!HwpObject.*`)로 실행 중인 모든 버전의 한글 창에 연결해 문서 스냅샷 추출(`.hwpx` 직접 복사 / `.hwp` 백그라운드 변환 / 미저장 문서 블록 내보내기), 텍스트 위치 점프(`RepeatFind`), 자동 백업 후 선택 반영본 적용을 수행합니다.
- **`scripts/hwp-dock.ps1`** (`src/launcher.mjs`): Microsoft Edge(또는 Chrome) 앱 창으로 사이드바를 띄우고 활성 한글 창 옆에 자동 도킹합니다.
- **`src/gateway.mjs`**: `hwpx-cowork` 코어 서버 + AI 실행기 워커 + 한글 COM 브리지 + 업데이트 관리자를 묶는 로컬 게이트웨이(`127.0.0.1:18787`).
  - `src/core-server.mjs`(코어 실행·설정), `src/settings.mjs`(설정 파일), `src/locate-plan.mjs`(한글 위치 계산), `src/review-prompt.mjs`(검토 지시문), `src/attachments.mjs`(참고 자료 폴더), `src/hwp-sync.mjs`(한글 반영 순서), `src/highlights.mjs`(고친 곳 형광펜), `src/storage.mjs`(저장 공간)로 나뉩니다.
  - 다중파일 모드: `src/multi-review.mjs`(연결·검토·반영), `src/multi-files.mjs`(폴더 목록과 경로 확인), `src/multi-worker.mjs`(파일을 여는 별도 작업자), `src/multi-units.mjs`(위치·인용 확인), `src/ai-oneshot.mjs`(도구 없는 AI 실행). 화면은 `ui/multi.js`입니다.
- **`src/powershell.mjs`**: 위 스크립트를 실행하는 공통 방식(`RemoteSigned`, 빈 콘솔 창은 띄우지 않음).
- **`src/launcher.mjs`**: 시작·종료와 오류 안내. 기록은 `data/logs/sidebar.log`에 남고(`src/logger.mjs`), 설정의 **로그 폴더 열기**로 볼 수 있습니다.
- **`src/updater.mjs` / `src/app-paths.mjs`**: 앱·데이터 경로 분리 및 GitHub Releases 자동 업데이트 확인·무결성 검증·설치 트리거.
- **`ui/`**: 한글 사이드바 폭(440px)에 맞춘 AI 요청·질문 답변·제안 Diff 검토·선택 반영 UI.

---

## 회사 보안 프로그램에서 차단될 때

- 설치 파일에는 아직 코드 서명이 없어 백신이나 EDR이 의심 파일로 볼 수 있습니다. 보안 프로그램을 끄지 말고, 보안 담당자에게 릴리스의 `SHA256SUMS.txt` 값과 설치 경로를 알려 확인을 요청하세요.
- 담당자가 볼 수 있는 동작: 바로가기는 서명된 `runtime\node\node.exe`로 `src\launcher.mjs`를 직접 실행합니다. 한글 연결과 창 도킹은 `scripts\*.ps1`을 `RemoteSigned` 정책으로 실행하며, 로컬 주소 `127.0.0.1:18787`에서만 요청을 받습니다.

---

## 주의사항

- **실행 권한 일치**: 한글이 일반 권한으로 실행 중이면 사이드바도 일반 권한으로, 관리자 권한이면 관리자 권한으로 실행해야 ROT 연동이 정상 동작합니다.
- **고친 곳 형광펜 표시**: 하단 **형광펜 표시**를 켜 두면(기본값) 반영한 글을 한글에 노란 형광펜으로 표시합니다. 확인한 뒤 **반영** 탭에서 제안별 **형광펜 지우기** 또는 **형광펜 모두 지우기**로 지웁니다. 지우지 않고 저장하면 형광펜도 문서에 남습니다. 변경추적을 켠 반영에는 표시하지 않습니다.
- **`.hwp`(구형 바이너리) 문서 반영**:
  - `본문 교체` 모드는 현재 열린 한글 창 본문에 반영하며(`Ctrl+Z` 가능), `파일 다시 열기` 모드는 원본 `.hwp`를 보존하고 옆에 `_AI반영_*.hwpx` 파일로 저장해 엽니다.
- **내부/개인 업무용**: 한컴오피스 COM 오토메이션을 사용하므로 외부 상용 재배포 시 한컴 라이선스 확인이 필요합니다.
