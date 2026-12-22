# 한글 AI 검토 사이드바 (`hwp-ai-sidebar`)

한컴오피스 한글(2018 · 2020 · 2022 · 2024) 창 옆에 자동으로 도킹되어, **내 구독 AI(Codex · Claude Code · Gemini Antigravity + MCP v3)**로 현재 열린 문서를 검토하고 수정 제안을 확인한 뒤 **원하는 항목만 선택 반영**하는 개인·사내 업무용 도구입니다.

> 이 프로젝트는 [hwpx-cowork](https://github.com/nagmint12/hwpxcowork)(Copyright 2026 nagmint12, Apache License 2.0)의 HWPX 엔진(`engine/`), MCP v3 서버(`server/`), 개인 AI 실행기(`scripts/ai-worker.mjs`)를 바탕으로 구축되었습니다. 상세 고지는 [`NOTICE.md`](NOTICE.md)를 참고하세요.

---

## 구성 요소

- **`bin/hwp-bridge.exe`** (`native/HwpBridge.cs`): Windows ROT(`!HwpObject.*`)로 실행 중인 모든 버전의 한글 창에 연결해 문서 스냅샷 추출(`.hwpx` 직접 복사 / `.hwp` 백그라운드 변환 / 미저장 문서 블록 내보내기), 텍스트 위치 점프(`RepeatFind`), 자동 백업 후 선택 반영본 적용을 수행합니다. (Python·.NET SDK 불필요)
- **`bin/hwp-dock.exe`** (`native/HwpDocker.cs`): Windows 기본 Microsoft Edge 앱 창으로 사이드바를 띄우고 활성 한글 창 옆에 자동 도킹합니다.
- **`src/gateway.mjs`**: `hwpx-cowork` 코어 서버 + Codex 워커 + 한글 COM 브리지를 하나로 묶는 로컬 게이트웨이(`127.0.0.1:18787`).
- **`ui/`**: 한글 사이드바 폭(440px)에 맞춘 AI 요청·질문 답변·제안 Diff 검토·선택 반영 UI.

---

## 사전 준비

1. **Node.js 22 이상** 설치
2. **사용할 AI CLI 중 하나 이상 로그인** (별도 API 키 불필요, 사이드바에서 언제든 전환 가능):
   - **Codex (ChatGPT 구독)**: `codex login`
   - **Claude (Claude 구독)**: `claude auth login`
   - **Gemini (Antigravity)**: `agy` 실행 후 Google 계정 로그인
3. **(선택, 권장) 한글 파일접근 보안 모듈 등록**:
   - 한컴디벨로퍼의 `FilePathCheckerModuleExample.dll`을 사내/개인 PC에 두고 사이드바 우측 상단 `⚙ 설정 → 한글 파일접근 보안 모듈`에서 경로를 한 번 등록하면, 문서 불러오기/적용 시 한글 보안 승인 팝업 없이 바로 동작합니다.

---

## 실행 방법

1. 한컴오피스 한글에서 검토할 문서(`.hwpx` 또는 `.hwp`)를 엽니다.
2. **`start-sidebar.bat`**을 더블클릭하거나 터미널에서 실행합니다:
   ```powershell
   npm start
   ```
3. 한글 창 오른쪽에 사이드바가 자동으로 붙습니다.
   - **[문서 불러오기]** 클릭 → 검토 지시 입력 후 **[Codex 검토 요청]**
   - 도착한 수정 제안 카드에서 **[한글에서 위치 보기]**, **[반영]**, **[거절]**, **[되돌리기]** 선택
   - 하단 **[한글 문서에 적용]** 클릭 (적용 전 `data/backups/`에 원본 자동 백업)

---

## 주의사항

- **실행 권한 일치**: 한글이 일반 권한으로 실행 중이면 사이드바도 일반 권한으로, 관리자 권한이면 관리자 권한으로 실행해야 ROT 연동이 정상 동작합니다.
- **`.hwp`(구형 바이너리) 문서 반영**:
  - `본문 교체` 모드는 현재 열린 한글 창 본문에 반영하며, `파일 다시 열기` 모드는 원본 `.hwp`를 보존하고 옆에 `_AI반영_*.hwpx` 파일로 저장해 엽니다.
- **내부/개인 업무용**: 한컴오피스 COM 오토메이션을 사용하므로 외부 상용 재배포 시 한컴 라이선스 확인이 필요합니다.
