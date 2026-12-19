# YPmind (AI PDF, Markdown, JSON & Excel Mindmap Studio) — 마스터 구현 프롬프트 (Master Prompt)

> **사용 방법**: 새로운 AI Studio, Cursor, Claude Code, 또는 AI 코딩 에이전트 채팅창에 본 프롬프트 전체를 복사하여 붙여넣으면, 현재 프로젝트(`YPmind` 웹 스튜디오 + **Tauri v2 / Rust 기반 초경량 네이티브 Windows 단일 실행 파일** `release/YPmind_App/YPmind.exe` 및 `release/YPmind.exe`, 약 6.3MB)와 100% 동일한 기능·UI·알고리즘·보안/성능 최적화·버그 픽스·예외 처리를 갖춘 최종 결과물을 처음부터 끝까지 완전하게 생성할 수 있습니다.

---

## 🎯 역할 및 프로젝트 목표

당신은 시니어 풀스택 엔지니어이자 데스크톱 애플리케이션 아키텍트입니다.
**PDF 기술 문서·보고서·논문, Markdown(`.md`), JSON(`.json`), Excel(`.xlsx`) 파일을 계층적 마인드맵으로 시각화·편집·내보내기**할 수 있는 Windows 데스크톱(Tauri v2 + Rust + OS 내장 Edge WebView2) 및 웹 겸용 애플리케이션 **YPmind (`ypmind-pc`)**를 처음부터 끝까지 완벽하게 구현하고, 최종적으로 **실행 시 `%TEMP%` 압축 해제가 전혀 발생하지 않는 초경량 단일 네이티브 실행 파일(`release/YPmind_App/YPmind.exe` 및 `release/YPmind.exe`)**까지 빌드해야 합니다.

아래에 명시된 **기술 스택, 디렉터리 구조, 핵심 기능 명세, 레이아웃/파서 알고리즘, UI/UX 세부 규격, React 훅 규칙(Rules of Hooks) 준수 지침, 사내 보안(AV/EDR/DRM) 대응 디스크 I/O 최소화, 에러/예외 처리 및 고도화 요구사항**을 단 하나도 빠짐없이 정확히 구현하세요.

---

## 1. 기술 스택 및 프로젝트 구조

### 1.1 기술 스택
- **Frontend**: React 19 (`react`, `react-dom`), TypeScript, Vite (`@vitejs/plugin-react`), Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react` 아이콘
- **Desktop Runtime & Native Backend**: **Tauri v2** (`@tauri-apps/api`, `@tauri-apps/cli`, `tauri` with `custom-protocol`), **Rust** (`axum` 내장 로컬 API 서버, `tokio`, `reqwest` rustls-tls, `flate2` PDF FlateDecode 해제, `regex`, `base64`, `tauri-plugin-single-instance`, `tauri-plugin-opener`, Win32 `comdlg32::GetSaveFileNameW` 네이티브 저장 대화상자), Windows Edge WebView2 Runtime
- **Web / Dev Backend**: Node.js + Express (`express`), `@google/genai` (Google Gemini SDK), `dotenv` (`npm run dev` 웹 개발 모드 및 테스트용)
- **Desktop Packaging**: `scripts/build-desktop.mjs` (`vite build` → `cargo build --release --features custom-protocol`, LTO/`opt-level = "s"`/`strip = true` 적용 → 약 6.3MB 단일 네이티브 `YPmind.exe` 생성 및 `release/YPmind_App/` 내 기존 사용자 데이터 보존)
- **Unit Testing**: Node.js 내장 테스트 러너 (`node:test`, `node:assert/strict`, `tsx`) + Rust 단위/통합 테스트 (`cargo test --manifest-path src-tauri/Cargo.toml`)

### 1.2 디렉터리 및 파일 구조
```text
├── public/
│   └── key-dialog.html         # 데스크톱 API 키 설정/변경 서브 윈도우 UI (Tauri IPC 연동)
├── src-tauri/
│   ├── capabilities/
│   │   └── default.json        # Tauri v2 윈도우/웹뷰/opener 권한 설정 (main, main-*, key-dialog)
│   ├── icons/                  # icon.ico, icon.png, 128x128.png, 32x32.png
│   ├── src/
│   │   ├── api.rs              # 내장 axum HTTP API 서버 (127.0.0.1:0 동적 포트, 최대 300MB PDF 업로드, /api/last-mindmap, /api/flush-mindmap, /api/ypimg, /api/api-key, /api/analyze-pdf, /api/expand-node) + 통합 테스트
│   │   ├── gemini.rs           # Gemini REST 클라이언트 (키 검증, 다중 모델 폴백/지수 백오프 재시도, 15MB+ Files API resumable 업로드/폴링/삭제, 한국어 오류 포맷팅)
│   │   ├── lib.rs              # Tauri v2 빌더 (disable_drag_drop_handler(), on_download 폴백, 단일 인스턴스 다중 창, IPC 명령, WebView2 AV/EDR 플래그, 종료 시 동기 플러시)
│   │   ├── main.rs             # Windows GUI 엔트리 포인트 (windows_subsystem = "windows")
│   │   ├── pdf_extract.rs      # 로컬 PDF FlateDecode 스트림 압축 해제 및 UTF-16BE/Literal 텍스트 추출 폴백 + 단위 테스트
│   │   ├── save_dialog.rs      # Win32 GetSaveFileNameW 네이티브 파일 저장 대화상자 & explorer.exe /select 폴더 열기 (한글 UTF-16, 금지 문자 치환, 확장자 자동 보정) + 단위 테스트
│   │   └── state.rs            # AppState (.env API 키, .last_mindmap.json 인메모리 캐시 + 30초 지연 플러시, ypimg/ 인덱스 캐시, 마지막 저장 폴더 기억)
│   ├── build.rs                # tauri-build 스크립트
│   ├── Cargo.toml              # Rust 의존성 및 custom-protocol 피처 / Release 최적화 프로파일
│   └── tauri.conf.json         # Tauri v2 앱 설정 (productName: YPmind, mainBinaryName: YPmind, frontendDist: ../dist)
├── scripts/
│   └── build-desktop.mjs       # Vite 빌드 -> Cargo release (--features custom-protocol) -> release/YPmind_App/YPmind.exe(--folder 지원, 사용자 데이터 보존) 및 release/YPmind.exe 생성
├── server/
│   ├── app.ts                  # Express 앱, Gemini API 다중 모델 폴백/재시도, 무파일 메모리 Blob 대용량 PDF 업로드, 인메모리 마인드맵/ypimg 캐싱 및 30초 유휴 지연 디스크 플러시(/api/flush-mindmap)
│   └── app.test.ts             # 서버 API 테스트 (PDF 분석 예외처리, ypimg 스토리지 격리, 인메모리 버퍼링/지연 플러시/중복 쓰기 방지 검증)
├── src/
│   ├── components/
│   │   ├── ExcelAnalysisModal.tsx # Level 구조 Excel(.xlsx) 파일 분석·다중 시트 선택·노드 메모/Bold/반전 복원 및 마인드맵 즉시 생성 모달
│   │   ├── ExportModal.tsx     # PNG, SVG, Draw.io(.drawio), JSON, Flow용 JSON(default_flow_최상위노드제목.json, [상위노드타이틀] 접두사 포함), 엑셀 파일(.xlsx 레벨별 전개표 + 실시간 Excel 미리보기), Markdown(.md), 인쇄(Print) 모달
│   │   ├── FlowSyncModal.tsx   # PMBOK Flow에서 수정한 Flow JSON(.json)을 현재 마인드맵 또는 외부 .md 파일에 자동 매칭·병합(완료/일정/제목/신규 항목)하고 .md로 저장·반영하는 모달
│   │   ├── HelpShortcutsModal.tsx # 단축키 및 사용법 도움말 모달
│   │   ├── JsonAnalysisModal.tsx # .last_mindmap.json / 구조화 JSON / 범용 트리 JSON 분석 및 즉시 불러오기 모달 (?lite=1 연동, Flow JSON 자동 감지 시 FlowSyncModal로 자동 전환)
│   │   ├── MarkdownEditor.tsx  # 줄 번호 + 선택 노드 자동 스크롤/하이라이트 + 실시간 마크다운 소스 에디터
│   │   ├── MdAnalysisModal.tsx # 로컬 .md 파일 업로드/구조 분석 및 마인드맵 즉시 생성 모달 (API 키 불필요, ?lite=1 연동)
│   │   ├── MindmapCanvas.tsx   # 인터랙티브 2D 마인드맵 캔버스 (React.memo 노드/SVG 분리, translate3d GPU 0-Latency 패닝, 일정 초과 미완료 최하위 노드 붉은색 포커스 표시, 노드 퀵 액션, 꽉 찬 이미지 모달, 우클릭 제스처)
│   │   ├── NodeInspector.tsx   # 우클릭 스티키 노트형 "노드 속성 및 계층 편집" (3:2 비율, 시작날짜/Working Day 일정 관리, Ctrl+B/Ctrl+5, 꽉 찬 이미지 모달)
│   │   ├── PdfAnalysisModal.tsx # PDF 업로드 & AI 계층형 마크다운 변환 모달 (대용량 PDF 및 API 키 입력 연동)
│   │   ├── RibbonToolbar.tsx   # Windows 11 Fluent 스타일 컴팩트 상단 리본 툴바 (PDF/.md/.json/.xlsx 분석, Flow 반영, Level 펴기, 시작 기본 뷰 설정 포함)
│   │   ├── StatusBar.tsx       # 하단 상태 표시줄 (노드 통계, 선택된 노드명 표시, 줌 슬라이더)
│   │   └── WindowsTitleBar.tsx # 데스크톱 타이틀바 (창 최대화/복원 시 자동 전체 맞춤 연동, 파일명, 새 창 열기, 새 마인드맵, API 키 변경, .md/.json/.xlsx 분석 및 Flow JSON 반영, 빠른 저장)
│   ├── utils/
│   │   ├── fileDrop.ts         # 5종 분석 모달 공용 HTML5 파일 드래그 앤 드롭 훅(useFileDropZone, 깊이 카운터, DataTransferItem 폴백, dragend 자동 해제)
│   │   ├── fileSave.ts         # 데스크톱(Tauri 네이티브 저장 대화상자/폴더 열기) & 브라우저(`<a download>` 지연 revoke) 공용 저장 유틸
│   │   ├── mindmapExcelExporter.ts # 무의존성 순수 TS OOXML(.xlsx) 단일 시트(레벨별 전개표) 생성기 (셀 내 메모·리치 텍스트 Bold/취소선·반전 서식·상위 노드 ID 기준 세로 병합)
│   │   ├── mindmapExcelImporter.ts # 무의존성 순수 TS OOXML(.xlsx) 리더 (STORE+DEFLATE ZIP 해제, XML 파서, Level 열 감지, 노드 메모·Bold·취소선·반전·일정 왕복 복원)
│   │   ├── mindmapExporters.ts # JSON, Flow용 JSON(flow.html 호환, [상위노드타이틀] 접두사 포함), Flow 동기화·Excel(.xlsx) 내보내기/불러오기 재수출, Draw.io XML, SVG, 고해상도 PNG, Markdown 내보내기 엔진
│   │   ├── mindmapFlowSync.ts  # PMBOK Flow 수정 JSON(.json) 감지·파싱·다단계 노드 매칭 및 마인드맵(.md) 완료/일정/제목/신규 항목 자동 병합 엔진
│   │   ├── mindmapLayout.ts    # 비겹침(Non-overlapping) 트리/좌우 균형형(Balanced) 레이아웃 및 동적 크기 계산 엔진
│   │   ├── mindmapParser.ts    # Markdown/JSON <-> MindmapNode 양방향 파서, 다단계 일정 자동 계산·영업일 역산·일정 초과 미완료 리프 판별·메모 동기화, 접힘상태 유지, 가시적 조상 노드 탐색(findNearestVisibleNodeId), Bold/취소선 직렬화, 위치 탐색
│   │   └── mindmapTheme.ts     # 4종 비주얼 테마 (Fluent Light, Dark Mode, High Contrast, Minimalist)
│   ├── App.tsx                 # 메인 워크스페이스 (분할 뷰 / 마인드맵 뷰 / 에디터 뷰, Undo/Redo, 데스크톱 localStorage 중복 쓰기 차단 + 1.5초 디바운스 + beforeunload sendBeacon 플러시, 지연 렌더링 인쇄 전용 루트)
│   ├── desktopBridge.ts        # Tauri v2 window.ypmindDesktop 브리지, /api/* fetch·sendBeacon 프록시, 전역 외부 파일 드롭 방어 가드, Ctrl+±/0 줌 단축키
│   ├── index.css               # 로컬 한글 시스템 폰트 스택, 그리드 패턴, 애니메이션, @media print 인쇄 전용 레이아웃 스타일
│   └── main.tsx                # 엔트리 포인트 (desktopBridge 최우선 초기화 + GlobalErrorBoundary 최상단 래핑)
├── index.html                  # 앱 타이틀 (YPmind - SW) 및 엔트리 마운트
├── package.json
├── server.ts                   # 웹/개발 모드 서버 엔트리
├── tsconfig.json
└── vite.config.ts
```

---

## 2. 핵심 아키텍처 및 필수 고도화 요구사항 (반드시 준수할 것)

### 요구사항 1: `GEMINI_API_KEY` 없이도 초기 실행 및 `.md` / `.json` / `.xlsx` 마인드맵 생성 가능 (Lazy API Key Prompt)
1. **초기 실행 시 API 키 강제 입력 차단 해제**:
   - `.md`, `.json`, `.xlsx` 파일 분석 및 마인드맵 생성은 100% 로컬 파서로 동작하므로, 프로그램 최초 실행 시 `GEMINI_API_KEY`가 없어도 API 키 입력창을 띄우거나 실행을 막지 말고 **즉시 메인 마인드맵 스튜디오 화면을 실행**해야 합니다.
2. **PDF → `.md` 변환 시점에만 API 키 요청**:
   - 사용자가 상단 툴바에서 **"PDF → .md 변환"** 버튼을 클릭하거나 PDF AI 분석을 요청할 때 `GEMINI_API_KEY`가 설정되어 있지 않다면, 그때 API 키 입력 모달(데스크톱 모드에서는 `window.ypmindDesktop.changeApiKey('pdf')` 네이티브 다이얼로그 또는 웹 모달 내 인라인 API 키 입력 UI)을 표시하여 키를 입력받습니다.
   - 백엔드에는 `GET /api/api-key-status` 및 `POST /api/api-key` 엔드포인트를 구현하여 런타임 중 앱 재시작 없이 즉시 `process.env.GEMINI_API_KEY`와 `.env` 파일에 반영되도록 합니다.

### 요구사항 2: 64MB 이상 대용량 PDF 분석 시 `503 UNAVAILABLE` 및 토큰 초과 에러 완벽 방지
1. **요청 본문 크기 제한 확장 (`300mb`) 및 바이너리 스트림 업로드 지원**:
   - Express의 `express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '300mb' })`, `express.json({ limit: '300mb' })`, `express.urlencoded({ limit: '300mb', extended: true })`를 설정하여 대용량 PDF 바이너리 스트림 및 Base64 인코딩 전송 시 `413 Payload Too Large`가 발생하지 않도록 합니다.
2. **다중 모델 자동 폴백(Fallback) 및 지수 백오프(Exponential Backoff) 재시도**:
   - 특정 Gemini 모델에 일시적 과부하(`503 UNAVAILABLE: This model is currently experiencing high demand`, `429 RESOURCE_EXHAUSTED`, `500`, `fetch failed`)가 발생할 경우를 대비해 `generateContentWithFallback` 함수를 구현합니다.
   - 일반 폴백 모델 체인(`MODEL_FALLBACK_CHAIN`): `['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-pro']`
   - 대용량 PDF 폴백 모델 체인(`LARGE_PDF_MODEL_CHAIN`): `['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-pro']`
3. **대용량 PDF 멀티모달 해상도 최적화 및 로컬 텍스트 추출 하이브리드 처리**:
   - **15MB 초과 PDF**: `%TEMP%`에 임시 `.pdf` 파일을 생성하지 않고, `pdfBuffer`의 Zero-copy `Uint8Array` 뷰로 생성한 메모리 `Blob`(`new Blob([pdfBytesView], { type: 'application/pdf' })`)을 Gemini Files API(`getAi().files.upload({ file: pdfBlob, ... })`)로 직접 스트리밍 업로드합니다. `config.mediaResolution = MediaResolution.MEDIA_RESOLUTION_LOW`를 자동 적용하여 페이지당 비전 토큰 사용량과 서버 타임아웃/503 확률을 대폭 낮추며, 분석 완료 후 `finally` 블록에서 원격 Files API 리소스를 즉시 삭제합니다.
   - **50MB 초과 초대용량 PDF 또는 멀티모달 실패 시 폴백**: Gemini 멀티모달 처리가 실패할 경우, Node.js 내장 `zlib.inflateSync` 기반 PDF 스트림 파서(`extractTextFromPdfBuffer`)로 PDF 내부 텍스트(UTF-16BE Hex 문자열 `<FEFF...>` 및 리터럴 문자열 `(...)`)를 로컬에서 직접 추출하여 텍스트 프롬프트로 Gemini에 전달함으로써 64MB 이상의 PDF도 에러 없이 마크다운으로 변환합니다.

### 요구사항 3: 노드 텍스트 길이에 따른 동적 높이 생성 및 타이트한 상하 여백 유지
1. **줄 수 제한(Line-clamp) 제거 및 동적 줄바꿈**:
   - 노드 텍스트가 아무리 길어도 노드 박스 밖으로 넘치거나 `...`으로 잘리지 않도록 CSS `line-clamp`를 절대 사용하지 않습니다.
   - 한글/CJK 문자 폭(`1.75` 단위)과 영문/숫자/기호 폭(`1.0` 단위)을 구분하는 `estimateTextVisualLength` 및 `wrapTextByVisualWidth`를 구현합니다.
2. **실제 DOM 렌더링 높이(`offsetHeight`) 최우선 반영으로 모든 노드의 상하 여백 균일화**:
   - `MindmapCanvas.tsx`에서 각 노드 콘텐츠 래퍼(`<div data-node-content-id={node.id} data-is-root={...}>`)의 실제 렌더링 높이 `el.offsetHeight`를 `useEffect`로 측정하여 `measuredHeights[node.id] = Math.ceil(el.offsetHeight + (isRootNode ? 10 : 8))`로 저장합니다.
   - **중요**: `computeMindmapLayout`에서 노드 높이를 결정할 때 `Math.max(estimated.height, domHeight)`를 사용하면 영문/숫자/괄호가 섞인 긴 문장에서 추정 높이(`estimated.height`)가 실제 줄 수보다 과대 계산되어 노드 상하에 큰 빈 여백이 생깁니다. 반드시 **`domHeight > 0 ? Math.max(minHeight, Math.ceil(domHeight)) : estimated.height`** 공식을 사용하여, 짧은 1~2줄 노드든 긴 다중 줄/메모 포함 노드든 **항상 상하 여백이 각 `4px`(루트는 `5px`)로 일정하게 유지**되도록 합니다.
   - 노드 카드 스타일은 `px-3 py-[3px]`를 적용하고, 레이아웃 상수 역시 컴팩트하게 `HORIZONTAL_GAP = 76`, `SIBLING_VERTICAL_GAP = 10`, `BRANCH_VERTICAL_GAP = 18`로 설정합니다.

### 요구사항 4: Markdown 소스 에디터 `"마인드맵 반영"` 시 기존 노드 접힘 상태 유지 및 `> ` 중복 증가 방지
1. **마인드맵 반영 시 기존 노드 접힘/펼침 상태(`node.collapsed`) 유지 (`transferCollapsedStates`)**:
   - 사용자가 소스 에디터에서 마크다운을 수정한 뒤 `"마인드맵 반영"`을 클릭하거나 화면이 갱신될 때, 모든 브랜치가 강제로 펼쳐지는(`모두 펴기`) 현상을 방지합니다.
   - 새 마크다운을 파싱한 뒤 `transferCollapsedStates(oldRoot, newRoot)`를 호출하여 계층 경로(`Root > Section > Subsection`) 및 레벨/텍스트(`level:::text`)를 기반으로 사용자가 접어두었던 노드의 `collapsed: true` 상태를 완벽히 계승합니다.
   - 또한 `findMatchingNodeId(oldRoot, selectedNodeId, withPreserved)`를 사용하여 에디터 반영 후에도 사용자가 선택 중이던 노드 선택(`selectedNodeId`)이 루트 노드로 초기화되지 않고 유지되도록 합니다.
2. **`> ` 중복 증가 원인 차단 및 양방향 정규화**:
   - `parseMarkdownToMindmap`에서 헤딩(`#`)이나 불릿(`*`, `-`, `1.`)이 아닌 연속 줄(노트/메모 라인)을 파싱할 때 반드시 정규식 `trimmed.replace(/^(?:>\s*)+/, '').trim()`으로 앞부분의 모든 `> ` 기호를 제거한 순수 텍스트만 `node.note`에 저장합니다.
   - `exportMindmapToMarkdown`에서도 `node.note`의 각 줄을 출력할 때 `rawLine.trim().replace(/^(?:>\s*)+/, '').trim()`으로 선행 `> `를 먼저 제거한 뒤 단일 `> `(또는 `${indent}  > `)만 붙여서 출력합니다.
   - `"마인드맵 반영"` 버튼 클릭이나 화면 새로고침을 수십 번 반복해도 `> > >`가 절대 증가하지 않도록 보장합니다.

### 요구사항 5: 우클릭 `"노드 속성 및 계층 편집"` 스티키 노트 UI 간소화 (3:2 비율) 및 `Ctrl+B` Bold 기능
1. **불필요한 하단 영역 제거 및 3:2 비율 배치**:
   - 마우스 우클릭 시 열리는 스티키 노트 팝업(`NodeInspector.tsx`, 크기 `w-[356px] h-[380px]`)에는 불필요한 하단 섹션(브랜치 컬러 핀, 계층 레벨 및 순서 이동 버튼, 자식/형제 추가 및 삭제 버튼, AI 하위 아이디어 노트)을 **모두 제거**합니다.
   - 본문 영역을 `flex-1 flex flex-col gap-3 p-3.5 min-h-0 overflow-hidden`으로 구성하고, 오직 다음 두 영역만 **세로 3 : 2 비율**로 배치합니다:
     - 상단: `📌 노드 텍스트 (제목)` (`flex-[3] flex flex-col min-h-0` — 60% 비율)
     - 하단: `📝 세부 설명 / 메모 (Sticky Memo)` (`flex-[2] flex flex-col min-h-0` — 40% 비율)
2. **마우스 텍스트 선택 후 `Ctrl+B` 입력 시 Bold(굵게) 즉시 변경**:
   - 두 입력 영역(`#node-inspector-title-input`, `#node-inspector-note-input`)을 리치 `contentEditable` 영역으로 구현하고 `markdownToBoldHtml`(`**텍스트**` → `<b>텍스트</b>`)과 `serializeDomNodeToMarkdown`(`<b>/<strong>` → `**텍스트**`)으로 양방향 직렬화합니다.
   - 사용자가 마우스로 텍스트 일부를 드래그하여 선택한 상태에서 **`Ctrl+B`**(또는 상단 헤더의 **`Ctrl+B` 버튼**)를 누르면:
     1. 편집창 내부에서 선택한 텍스트가 즉시 **굵게(`font-extrabold`)** 변경됩니다(이미 굵은 텍스트에서 다시 `Ctrl+B`를 누르면 굵기 해제).
     2. 동시에 `onUpdateNode`를 호출하여 마인드맵 캔버스 노드(`MindmapCanvas.tsx`)와 Markdown 소스 에디터(`**선택 텍스트**`)에도 실시간으로 반영됩니다.
   - `MindmapCanvas.tsx`에서도 `node.text`뿐만 아니라 `node.note`(세부 설명/메모) 내부의 `**...**` 구문도 `<strong>`으로 렌더링합니다.

### 요구사항 6: React Hook 호출 규칙(Rules of Hooks) 엄격 준수 (Minified React Error #310 원천 방지)
- **핵심 규칙**: React 컴포넌트 내부에서 `useState`, `useEffect`, `useCallback`, `useMemo`, `useRef` 등 모든 훅은 **어떠한 조기 종료(Early Return, e.g. `if (!isOpen || !node) return null;`)보다도 반드시 앞서서 무조건 최상단에 선언**되어야 합니다.
- **`NodeInspector.tsx` 주의사항**:
  - `activePreviewSrc` 정의 및 이미지 크기 자동 재계산 `useEffect`는 반드시 컴포넌트 본문 최상단에 위치해야 합니다.
  - `if (!isOpen || !node) return null;` 조건문 뒤에는 오직 순수 핸들러 함수와 JSX 렌더링 코드만 위치해야 합니다.
  - 이를 위반하여 `if (!isOpen) return null;` 뒤에 훅을 배치할 경우, 모달이 열릴 때(`isOpen = true`) 훅 호출 개수가 증가하여 **`Minified React error #310` 크래시**가 발생합니다.

### 요구사항 7: 첨부 이미지 미리보기 시 원본 비율 맞춤 "꽉 찬 사이즈" 자동 계산 (`calculateFittedImageModal`)
1. **이미지 해상도 기반 동적 꽉 찬 모달 크기 산출**:
   - 첨부된 이미지 미리보기 시 이전에 임의로 설정한 모달 크기나 고정된 크기 대신, 열람할 이미지의 원본 해상도(`naturalWidth`/`naturalHeight`)를 기반으로 뷰포트 내(화면 가로 최대 90%, 세로 최대 88%)에서 이미지가 불필요한 레터박스 여백 없이 **꽉 찬 사이즈(`calculateFittedImageModal`)**로 모달 창 크기와 위치(화면 중앙 배치)가 자동 계산되어 열립니다. 이전/다음 이미지로 전환할 때도 해당 이미지 비율에 맞춰 꽉 찬 크기로 자동 재계산됩니다.
   - 함수 인터페이스:
     ```ts
     export function calculateFittedImageModal(
       imgW: number,
       imgH: number,
       viewportW?: number,
       viewportH?: number
     ): { width: number; height: number; x: number; y: number }
     ```
2. **모달창 투명 배경 및 모서리 드래그 크기 조절**:
   - 팝업 모달은 배경이 dim 처리되지 않는 투명 배경(`bg-transparent`)이며, 상단 바(`image-preview-drag-handle`)를 드래그하여 이동할 수 있습니다.
   - 우측 하단 모서리에 **크기 조절 핸들(`data-testid="image-preview-resize-handle"` / `data-testid="canvas-image-preview-resize-handle"`)**을 배치하여, 사용자가 원하는 경우 마우스 또는 터치 드래그로 모달의 가로/세로 크기를 뷰포트 범위 내에서 추가 조절(`clampModalDimensions`)할 수 있습니다.
3. **`MindmapCanvas.tsx` 및 `NodeInspector.tsx` 양방향 풀 툴바 및 해당 노드 텍스트 표시**:
   - 미리보기 창 상단 헤더 바에 **해당 노드의 텍스트(제목)**가 `📷 첨부 이미지 미리보기 | <노드 텍스트> (1/N)` 형태로 선명하게 표기(긴 제목은 자동 말줄임 및 툴팁 제공)되어 어떤 노드의 첨부 이미지를 보고 있는지 한눈에 확인할 수 있습니다.
   - 캔버스 카드에서 썸네일을 직접 클릭하든, 인스펙터 메모에서 썸네일을 클릭하든 동일하게 확대(`+`), 축소(`-`), 100% 원본 비율 리셋, 다운로드, 다중 이미지 이전/다음 탐색 버튼이 포함된 일관된 모달이 제공됩니다.

### 요구사항 8: 실행 파일(`YPmind.exe`) 위치의 `ypimg` 폴더 영구 저장·경량 로드(`?lite=1`) 및 복원
1. **이미지 첨부 및 `IMAGE_STORE` 토큰화**:
   - `NodeInspector.tsx`의 세부 설명/메모란에 파일 선택, 클립보드 붙여넣기(`Ctrl+V`), 드래그 앤 드롭으로 이미지를 첨부합니다.
   - 첨부된 이미지는 `registerNodeImage`를 통해 압축 Data URL을 `ypimg://...` 토큰으로 등록하여 Markdown 에디터에서는 `> ![첨부 이미지 N](ypimg://...)` 한 줄로 깔끔하게 유지합니다.
2. **`ypimg` 폴더 디스크 영구 저장 및 경량 마인드맵 동기화**:
   - `YPmind.exe`가 있는 디렉터리(`std::env::current_exe().parent()` / `storageDir`)에 **`ypimg` 폴더를 자동 생성**하고, 노드에 첨부된 모든 이미지를 `ypimg/<이미지ID>.(png|jpg|webp|gif|svg)` 실제 이미지 파일로 즉시 저장(`POST /api/ypimg`, `POST /api/last-mindmap`)합니다.
   - `.last_mindmap.json`에는 수십 MB의 Base64 `imageStore`를 중복 저장하지 않고 순수 `{ markdown, documentTitle, savedAt }`만 경량으로 비동기 저장(`fs.promises.writeFile`)하며, 레거시 대용량 `.last_mindmap.json`(>256KB)이 존재하는 경우 서버 시작을 블로킹하지 않도록 `setImmediate` 백그라운드에서 `ypimg/`로 이미지를 추출한 뒤 `.last_mindmap.json`을 슬림화합니다.
   - `GET /api/last-mindmap?lite=1` 쿼리 옵션을 제공하여 초기 앱 구동(`App.tsx`) 및 모달(`.md 분석`, `.json 분석`)에서 마지막 마인드맵을 불러올 때 무거운 Base64 디스크 읽기를 건너뛰고 즉시 응답하며, 각 노드의 이미지는 `/api/ypimg/file/:imageId`(`Cache-Control: public, max-age=31536000, immutable`, `loading="lazy"`, `decoding="async"`)로 브라우저가 온디맨드 로드합니다.
   - `.last_mindmap.json` 파일이 없는 다른 환경이나 초기화된 상태에서 `.md` 파일을 로드하더라도 `ypimg` 폴더 내의 이미지들을 자동으로 불러와(`GET /api/ypimg`, `GET /api/ypimg/file/:imageId`) `IMAGE_STORE`에 복원 및 렌더링합니다.

### 요구사항 9: 선택된 노드 퀵 액션 리본 및 우클릭 드래그 제스처 빠른 추가
1. **선택된 노드 하단 퀵 액션 바 (`data-testid="node-quick-actions"`)**:
   - 캔버스에서 노드를 선택하거나 마우스를 올렸을 때 노드 하단에 플로팅 리본을 표시합니다:
     - `자식 (Tab)`: 하위 자식 노드 추가
     - `형제 (Enter)`: 동급 형제 노드 추가
     - `수정 (더블클릭/F2)`: 인라인 텍스트 편집
     - `삭제 (Del)`: 루트가 아닐 때 노드 삭제
2. **우클릭 드래그 제스처 판별 (`resolveRightClickGestureDirection`)**:
   - 노드를 선택한 상태(또는 노드 위에서 우클릭을 시작)에서 마우스 우클릭 버튼(`e.button === 2`)을 누른 채 이동 거리(`Math.hypot(dx, dy)`)가 `24px` 이상일 때:
     - **수평 방향 이동 (`Math.abs(dx) >= Math.abs(dy)`)**: 선택된 노드에 **자식 노드(`onAddChild`)**를 즉시 추가합니다.
     - **상하(수직) 방향 이동 (`Math.abs(dy) > Math.abs(dx)`)**: 선택된 노드에 **형제 노드(`onAddSibling`)**를 즉시 추가합니다.
   - 드래그 중에는 가이드라인과 플로팅 배지를 실시간 표시하고, 드래그 완료 시 컨텍스트 메뉴 오프닝을 억제합니다.

### 요구사항 10: `.json 분석 및 열기` (JsonAnalysisModal)
1. **3대 JSON 포맷 완벽 지원 (`parseMindmapJson`)**:
   - `.last_mindmap.json` / 작업 백업: `{ markdown: string, documentTitle?: string, imageStore?: Record<string, string> }`
   - 구조화 JSON: `{ format: 'YPmind-Mindmap-JSON', title: string, root: StructuredJsonNode }`
   - 일반 트리 JSON: `{ root: MindmapNode }` 또는 최상위 노드 객체 `{ id, text, children }`
2. **모달 UI 및 원클릭 불러오기**:
   - 상단 타이틀바 파일(F) 메뉴 및 리본 툴바에 `.json 분석 및 열기` 버튼을 제공합니다.
   - 로컬 `.json` 파일 선택 또는 텍스트 붙여넣기 시 노드 통계, 문서 제목, 이미지 개수를 즉시 파싱하여 미리보기를 제공하고, "마인드맵으로 열기" 클릭 시 캔버스에 즉시 로드 및 `imageStore`를 동기화합니다.

### 요구사항 11: `"분할 뷰"` 상태에서 노드 선택 시 `"Markdown 소스 에디터"` 자동 스크롤 이동
1. **노드-마크다운 위치 매핑 (`findNodeLocationInMarkdown`)**:
   - 마인드맵 트리의 전위 순회(Pre-order traversal) 순서와 마크다운 라인 순서를 매칭하여, 선택된 `selectedNodeId`에 해당하는 정확한 시작 줄(`lineIndex`), 끝 줄(`endLineIndex`), 문자 오프셋(`startOffset`, `endOffset`)을 반환합니다.
2. **자동 스크롤 및 시각적 하이라이트 (`MarkdownEditor.tsx`)**:
   - 분할 뷰(`viewMode === 'split'`)에서 마인드맵 노드를 클릭하면 에디터 투명 백드롭 내 하이라이트 마크의 실제 픽셀 `offsetTop`을 측정하여 오차 없이 부드럽게 스크롤합니다.
   - 캔버스 키보드 포커스를 방해하지 않고 에디터 하이라이트 밴드와 `📍 N행` 배지를 갱신합니다.

### 요구사항 12: 전용 인쇄 루트(지연 렌더링) 및 포터블 `YPmind.exe` 단일 인스턴스 기반 초고속 다중 창 지원
1. **전용 인쇄 루트(`#mindmap-print-root`) 및 `@media print` 지연 생성**:
   - `.no-print-screen` 클래스로 UI를 숨기고, `#mindmap-print-root.print-only-mindmap`에 고해상도 벡터 SVG(`generateMindmapSvgString`)를 렌더링하여 A4 가로 1페이지에 깔끔하게 인쇄되도록 합니다.
   - 평상시 캔버스 조작 시 이중 레이아웃 계산이 발생하지 않도록 `isPrinting`(`beforeprint`/`afterprint` 이벤트) 또는 `isExportModalOpen`이 `true`일 때만 SVG 데이터 URL을 지연 생성(Lazy evaluation)합니다.
2. **단일 인스턴스 기반 초고속 다중 창(Multi-Window) 및 영구 WebView2 프로필 캐시**:
   - `tauri-plugin-single-instance`를 사용하여 기본 인스턴스는 고정된 `%APPDATA%\YPmind_Profile` 디렉터리를 WebView2 `data_directory`로 재사용합니다.
   - 앱이 이미 실행 중일 때 `YPmind.exe`를 다시 실행하면 싱글 인스턴스 콜백을 통해 기존 Rust 프로세스에서 즉시 `create_main_window()`로 새 창을 띄워 이중 서버 기동 없이 초고속 다중 창을 지원합니다.
   - 내장 Rust `axum` 서버는 `TcpListener::bind("127.0.0.1:0")`으로 동적 포트를 할당(`window.__YPMIND_API_BASE__` 초기화 스크립트 주입)하며, 타이틀바의 `"새 창 열기"` 메뉴를 통해서도 언제든 새 마인드맵 윈도우를 열 수 있습니다.
3. **최상단 글로벌 예외 경계 (`GlobalErrorBoundary`)**:
   - `main.tsx`에서 React 최상단을 `GlobalErrorBoundary`로 감싸 일시적인 오류 발생 시 "화면 다시 불러오기" 및 로컬 스토리지 초기화 후 안전 재시작 버튼을 제공합니다.

### 요구사항 13: 첨부 이미지 미리보기 창 노드 텍스트 표기
1. `NodeInspector.tsx`의 독립적인 non-dimmed 드래그 가능 이미지 미리보기 모달 헤더에 현재 노드의 텍스트(`**` 및 `~~` 마커 제거)를 함께 표시하여 여러 노드를 오가며 이미지를 확인할 때도 어떤 노드의 첨부 이미지인지 즉시 식별할 수 있도록 합니다.

### 요구사항 14: 전체 맞춤 조건 분리(현재 배율 유지) 및 초기/분석/새 마인드맵 모두 접기
1. **전체 맞춤 실행 조건 격리 (`MindmapCanvas.tsx`, `App.tsx`)**:
   - `autoLayoutTrigger` 감시 `useEffect`는 `centerAndBalanceViewRef`를 사용해 `[autoLayoutTrigger]`에만 의존하도록 구성합니다.
   - 따라서 노드를 수정하거나 자식/형제 노드를 생성해도 자동으로 전체 맞춤이 재실행되지 않고 현재 배율(`zoom`)과 화면 위치(`pan`)가 유지됩니다.
   - 전체 맞춤은 **"전체 맞춤" 버튼**, **노드 펼치기(`handleExpandAll`, `handleExpandToLevel`)**, **노드 접기(`handleCollapseAll`)**, **레이아웃 모드 변경**, **자동 정렬**, **창 최대화/복원(`WindowsTitleBar.tsx`)** 시에만 실행됩니다.
2. **모두 접기 + 전체 맞춤 기본 동작**:
   - 프로그램 시작(초기 마운트 및 `/api/last-mindmap?lite=1` 복원), **`.md 분석`**, **`PDF 분석`**, **`.json 분석`**, **`.xlsx 분석`**, **`새 마인드맵`** 실행 시에는 `setAllCollapsed(..., true)`로 모두 접기 상태를 적용하고 `fitView`를 실행합니다.
   - 반면 **Markdown 소스 에디터의 `"마인드맵 반영"`**은 기존 노드의 접힘/펼침 상태와 현재 배율을 그대로 유지합니다.

### 요구사항 15: 취소선 단축키(`Ctrl + 5`) 및 캔버스 중첩 마크다운 렌더링
1. **부분 텍스트 취소선 (`Ctrl + 5`)**:
   - `NodeInspector.tsx`(제목/메모 `contentEditable`), `MindmapCanvas.tsx`(인라인 편집기), `MarkdownEditor.tsx`에서 텍스트를 선택하고 `Ctrl + 5`를 누르면 `~~...~~` 취소선을 토글합니다.
   - `mindmapParser.ts`의 `toggleMarkdownMarkerInRange` 공통 헬퍼를 통해 `toggleMarkdownBoldInRange`와 `toggleMarkdownStrikethroughInRange`를 일관되게 처리하며, `markdownToBoldHtml` 및 `serializeDomNodeToMarkdown`에서 `<s>` / `<strike>` / `<del>` / `line-through`와 `~~...~~`를 양방향 변환합니다.
2. **선택 노드 전체 취소선 (`Ctrl + 5`)**:
   - 텍스트 입력창 외부에서 노드가 선택된 상태로 `Ctrl + 5`를 누르면 `toggleNodeStrikethrough`가 동작하여 해당 노드 제목 전체에 `~~...~~` 취소선을 토글합니다.
3. **캔버스 타이틀/메모 중첩 렌더링**:
   - `renderRichInlineMarkdown`이 `**...**`와 `~~...~~`를 재귀적으로 파싱하여 `**~~텍스트~~**`와 `~~**텍스트**~~` 모두 노드 타이틀과 메모에 취소선(`line-through`)이 정상 표시되도록 합니다.

### 요구사항 16: 선택 노드 흑백 반전 토글 (`Ctrl + b`)
1. **노드 스타일 반전 (`toggleNodeInverted`)**:
   - 텍스트 입력창(`INPUT`, `TEXTAREA`, `contentEditable`) 외부에서 노드가 선택된 상태로 `Ctrl + b`를 누르면 해당 노드의 `inverted` 속성이 토글됩니다. (에디터 내 텍스트 선택 후 `Ctrl + b` 굵게 기능과 독립 동작)
   - `inverted: true`인 노드는 캔버스에서 **검정 배경(`bg-black`) + 흰색 글씨(`text-white`)**로 렌더링됩니다.
2. **Markdown 및 Excel(`.xlsx`) 영구 저장/복원**:
   - `exportMindmapToMarkdown` 및 `parseMarkdownToMindmap`에서 `<!-- ypmind:inverted -->` 주석을 통해 `.md` 저장 및 재로드 시에도 흑백 반전 상태가 유지됩니다.
   - `exportMindmapToExcelWorkbook`에서는 반전 노드를 어두운 배경(`#111827`) + 흰색 글씨(`#FFFFFF`) 셀 스타일로 출력하고, `parseExcelWorkbookToMindmap`에서는 어두운 단색 셀 채우기를 감지하여 `node.inverted = true`를 그대로 복원합니다.

### 요구사항 17: 시작 기본 뷰 설정(`마인드맵` 기본값) 및 파일 메뉴 `"새 마인드맵"` 추가
1. **시작 뷰 기본값 및 사용자 설정**:
   - 프로그램 최초 시작 시 기본 뷰는 **`마인드맵(canvas)`**으로 열립니다.
   - `RibbonToolbar.tsx`의 뷰 전환 버튼 우측에 시작 뷰 설정 셀렉터(`시작: 마인드맵` / `시작: 분할 뷰` / `시작: 마크다운`)를 제공하며 `localStorage`(`ypmind_default_view_mode_v1`)에 저장되어 다음 실행 시 반영됩니다.
2. **파일 메뉴 `"새 마인드맵"`**:
   - `WindowsTitleBar.tsx`의 `파일(F)` 메뉴에서 `"새 창 열기"` 바로 아래에 `"새 마인드맵"` 메뉴를 배치하여 언제든 처음부터 새 마인드맵을 작성할 수 있습니다.

### 요구사항 18: 자식/형제 노드 생성 시 새 노드로 자동 Focus 이동
1. **자동 선택 및 화면 포커스 (`focusNodeRequest`)**:
   - 툴바 버튼, 단축키(`Tab`/`Enter`), 노드 퀵 액션 바, 우클릭 드래그, `NodeInspector` 등 어떤 경로로 자식 또는 형제 노드를 생성하더라도 `selectedNodeId`가 즉시 새 노드로 이동합니다.
   - `MindmapCanvas.tsx`에서 `focusNodeRequest`를 감지하여 툴바 버튼 등에 남아 있던 DOM 포커스를 해제(`blur()`)해 후속 단축키가 즉시 새 노드에 적용되도록 하고, 새 노드가 뷰포트 밖에 있는 경우 현재 배율을 유지한 채 새 노드가 화면에 보이도록 자동 이동(pan)합니다.

### 요구사항 19: 노드별 일정 관리(시작 날짜 & Working Day) 및 다단계 계층 자동 산출·메모/캔버스 동기화
1. **최하위 노드(Leaf Node)의 일정 직접 입력 (`NodeInspector.tsx`)**:
   - 각 노드의 스티키 노트(`NodeInspector.tsx`) 내 `📌 노드 텍스트 (제목)` 라벨 우측에 **시작 날짜(`startDate`, `YYYY-MM-DD`, `<input type="date">`)**와 **Working Day(`workingDays`, 소요 영업일 수, `<input type="number" min={1}>`)** 입력란을 배치합니다.
   - 직접 입력은 **최하위 노드(Leaf Node, `!node.children || node.children.length === 0`)**에서만 가능하도록 제한합니다.
2. **중간 레벨 및 최상위 노드(Non-leaf Node)의 기간(`시작일 ~ 최종 완료일`) 및 Working Day 합계 자동 계산 (`getNodeScheduleInfo`, `recomputeScheduleHierarchy`)**:
   - 노드가 여러 레벨(Multi-level)로 구성된 경우, 중간 레벨 및 최상위 노드에는 입력창 대신 자동 계산된 읽기 전용 배지(`data-testid="parent-computed-schedule"`)를 표시합니다.
   - 하위 최하위 노드들 중 유효한 일정(`startDate`와 `workingDays > 0`)이 설정된 노드들을 대상으로:
     - **시작일(`startDate`)**: 가장 빠른 시작 날짜 (`min(startDate)`)
     - **최종 완료일(`endDate`)**: 각 최하위 노드의 시작 날짜에 해당 노드의 Working Day(주말 토·일을 제외한 월~금 영업일 기준, `calculateWorkingEndDate`)를 더한 완료 날짜 중 가장 늦은 최종 완료 날짜 (`max(calculateWorkingEndDate(leaf.startDate, leaf.workingDays))`)
     - **Working Day 합계(`workingDays`)**: 하위 최하위 노드들의 `workingDays` 총합
     - 배지 표시 형식: `📅 YYYY-MM-DD ~ YYYY-MM-DD • 🕒 N일` (예: `2026-11-16 ~ 2026-12-11 • 15일`, 하위 일정이 없을 경우 `미지정 • 0일`)
3. **스티키 노트 `"세부 설명 / 메모"` 및 마인드맵 캔버스 노드 자동 텍스트 표시 (`formatNodeScheduleSummary`, `syncNodeScheduleNote`)**:
   - **최하위 노드(Leaf Node)**와 **중간 레벨 및 최상위 노드(Non-leaf Node)** 모두 유효한 일정(`startDate` 및 `workingDays > 0`)이 존재하는 경우, `YYYY-MM-DD ~ YYYY-MM-DD • N일` 형식의 일정 텍스트를 해당 노드의 `"세부 설명 / 메모"`(`node.note`) 첫 줄에 자동으로 동기화합니다.
   - 이를 통해 스티키 노트의 `"📝 세부 설명 / 메모 (Sticky Memo)"` 영역뿐만 아니라 마인드맵 캔버스(`MindmapCanvas.tsx`)의 노드 카드 하단에서도 기간과 합산 영업일을 즉시 확인할 수 있습니다(기존에 사용자가 입력한 추가 메모 줄은 그 아래에 그대로 보존되며, 일정 변경 시 첫 줄의 자동 일정 텍스트만 갱신됩니다).
4. **Working Day가 `0`이거나 설정되지 않은 경우 자동 표시 제외**:
   - 시작 날짜(`startDate`)가 입력되어 있더라도 `workingDays`가 `0` 이하이거나 설정되지 않은(`undefined`) 경우에는 스티키 노트 `"세부 설명 / 메모"`(`node.note`) 및 마인드맵 캔버스 노드에 일정 자동 표시가 적용되지 않으며, 상위 노드의 일정 기간 및 합산 계산에서도 제외됩니다.
5. **Markdown 및 JSON 영구 저장/복원**:
   - `exportMindmapToMarkdown` 및 `parseMarkdownToMindmap`에서 최하위 노드의 일정을 `<!-- ypmind:schedule startDate=YYYY-MM-DD workingDays=N -->` 주석으로 저장·복원하며, 노드 추가/삭제/이동/수정/파싱 시마다 `recomputeScheduleHierarchy`를 호출하여 전체 계층의 일정 및 메모 텍스트를 일관되게 갱신합니다.

### 요구사항 20: `"Flow용 JSON파일 (.json)"` 내보내기 (`default_flow_최상위노드제목.json`) 및 `flow.html` 완벽 호환
1. **내보내기 모달(`ExportModal.tsx`) 확장 및 파일명 규칙**:
   - `"내보내기"` 모달에 **"Flow용 JSON파일 (.json)"** 내보내기 카드(복사 및 `.json 저장` 버튼)와 하단 실시간 데이터 미리보기 탭(`Flow JSON`)을 추가합니다.
   - 저장되는 파일의 이름은 `default_flow_최상위노드제목.json` (예: 최상위 노드 제목이 `최지훈`이면 `default_flow_최지훈.json`) 형식으로 자동 생성합니다(`getCleanRootTitle`).
2. **`default_flow_title.json` 및 `flow.html` 호환 포맷 생성 (`exportMindmapToFlowJson`)**:
   - 마인드맵 전체 노드 중 **시작 날짜(`startDate`)와 Working Day(`workingDays > 0`)가 모두 설정된 최하위 노드(Leaf Node)**들만 추출하여 `{ members, weeks, tasks }` 구조의 JSON을 생성합니다.
   - `members`: `[{ id, name: 최상위노드제목 }]`
   - `weeks`: 추출된 최하위 노드들의 가장 빠른 시작 주(월요일)부터 가장 늦은 완료 주(금요일)까지 모든 주차를 시간순으로 생성하며, 주차 이름은 `flow.html`의 정규식 파서와 100% 호환되는 `M월 W주차\n(MM.DD ~ MM.DD)` 형식으로 구성합니다.
   - `tasks`: 각 최하위 노드에 대해 `{ id, memberId, weekId, order, title, completed, startDate, endDate }` 객체를 생성하며, 생성된 JSON 파일을 프로젝트 내 `flow.html`(Weekly Flow)에서 불러왔을 때 주차별 카드 및 연장선이 정상적으로 적용·렌더링되어야 합니다.
3. **취소선 처리된 노드의 `"completed": true` 반영 (`isStrikethroughText`)**:
   - `"Flow용 JSON파일 (.json)"`으로 내보낼 때, 취소선 처리가 된 노드(`~~텍스트~~`, 굵은 글씨와 결합된 `**~~텍스트~~**` 또는 `~~**텍스트**~~`, 부분 취소선, HTML `<s>`/`<strike>`/`<del>`, 또는 캔버스/스티키 노트에서 `Ctrl + 5`로 취소선 적용된 노드 및 상위 취소선 브랜치 하위 노드)에 대해서는 `"completed"` 속성을 `true`로 설정하여 저장합니다(취소선이 없는 일반 노드는 `"completed": false`).
4. **`[상위노드타이틀]` 접두사 자동 추가 (`cleanFlowNodeTitle`)**:
   - 각 최하위 노드를 Flow 태스크로 내보낼 때 직속 상위 노드가 루트(Level 0)가 아닌 경우(`parentNode.level > 0`), 상위 노드 제목에서 마크다운 서식(`**`, `~~`, HTML 인라인 태그)을 정리한 뒤 **`[상위노드타이틀] 태스크명`** 형식으로 자동 추가합니다(예: `## BaseLine(2차)(Pri.1)` 하위 `* RTM 작성` → `"[BaseLine(2차)(Pri.1)] RTM 작성"`).
   - 루트 노드는 이미 `members[0].name`에 반영되므로 루트 직속 최하위 노드에는 접두사를 붙이지 않으며, 태스크명이 이미 `[상위노드타이틀]`로 시작하는 경우 중복 추가를 방지합니다.

### 요구사항 21: 기본 선택 노드 상시 보장 및 노드 접기 시 가시적 조상 노드 자동 선택 (`findNearestVisibleNodeId`)
1. **초기 실행 및 모든 상태 변이 시 유효 기준 노드 상시 선택**:
   - 초기 앱 실행(`useState<string | null>(() => root.id)`), `/api/last-mindmap` 복원 시(`setSelectedNodeId(parsed.id)`), 노드 삭제 시(`setSelectedNodeId(updated.id)`), Undo/Redo 시(`prevId && findNodeById(tree, prevId) ? prevId : tree.id`) 항상 루트 또는 유효 노드가 기본 선택되도록 보장합니다.
   - 이를 통해 사용자가 노드를 별도로 먼저 클릭하지 않더라도 단축키(`Tab`/`Enter`)나 마우스 우클릭 드래그 제스처가 언제나 즉시 동작합니다.
2. **노드 접기 시 숨겨진 하위 노드 대신 가시적 상위 조상 노드로 선택 자동 전환 (`findNearestVisibleNodeId`)**:
   - 특정 노드를 접거나(`handleToggleCollapse`), `"모두 접기"`(`handleCollapseAll`), `"모두 펴기"`(`handleExpandAll`), `"Level 펴기"`(`handleExpandToLevel`)를 실행했을 때, 기존에 선택되어 있던 노드가 접힌 브랜치(`collapsed: true`) 하위여서 화면에서 숨겨진 경우 `findNearestVisibleNodeId(updatedRoot, prevSelectedId)`를 호출하여 **화면에 실제로 보이는 가장 가까운 상위 조상 노드(Nearest Visible Ancestor) 또는 루트 노드(`root.id`)로 `selectedNodeId`를 자동 전환**합니다.
3. **마우스 우클릭 드래그 제스처 시작 시 가시적 노드 해석**:
   - 캔버스 빈 영역이나 노드 위에서 마우스 우클릭 드래그 제스처를 시작할 때도 `findNearestVisibleNodeId(root, rawTargetId)`를 거쳐 현재 화면에 표시 중인 노드를 타겟으로 확정함으로써, 접혀서 보이지 않는 하위 노드에 자식이 생성되는 문제를 원천 방지합니다.

### 요구사항 22: 창 초기 최대화 실행 및 최대화 / 복원 시 자동 `"전체 맞춤"` 정렬 (`WindowsTitleBar.tsx`, `src-tauri/src/lib.rs`)
1. **초기 실행 시 창 자동 최대화**:
   - `src-tauri/src/lib.rs`의 `create_main_window()`에서 `.decorations(false).maximized(true).visible(true)`로 빌드하여 프로그램 기동 시 프레임리스 최대화 상태로 즉시 열리도록 합니다.
   - `WindowsTitleBar.tsx`의 헤더 영역에 `data-tauri-drag-region`을 부여하여 창 드래그 이동 및 더블클릭 최대화/복원을 지원합니다.
2. **창 최대화 / 이전 크기로 복원 시 자동 `"전체 맞춤"` 실행**:
   - `WindowsTitleBar.tsx`에 `onFitView?: () => void` prop을 연결하고, 데스크톱 환경의 `window.ypmindDesktop.onMaximizeChange`(Tauri `appWindow.onResized` + `isMaximized()` 상태 변화 감지, 80ms 타이머) 및 웹 환경의 최대화 토글 버튼/타이틀바 더블클릭(`handleMaximize`, 60ms 타이머) 시 `onFitViewRef.current?.()`를 자동 실행합니다.
   - 창 크기가 최대화되거나 이전 크기로 복원된 직후 마인드맵이 변경된 뷰포트 중앙에 자동으로 `"전체 맞춤"` 정렬됩니다.

### 요구사항 23: Tauri v2 초경량 네이티브 빌드 및 캔버스 60fps 렌더링 성능 최적화
1. **Tauri v2 Rust 릴리스 최적화 및 빌드 산출물 자동 스테이징 (`scripts/build-desktop.mjs`, `src-tauri/Cargo.toml`)**:
   - `Cargo.toml`의 `[profile.release]`에 `codegen-units = 1`, `lto = true`, `opt-level = "s"`, `panic = "abort"`, `strip = true`를 적용하고, **`--features custom-protocol`**로 빌드하여 `dist/` 프론트엔드 에셋이 내장된 **약 6.3MB 단일 네이티브 `YPmind.exe`**를 생성합니다(기존 Electron 312MB 폴더 / 99MB 포터블 대비 약 94~98% 경량화).
   - 빌드 시 기존 `release/YPmind.exe`가 실행 중이어서 파일 잠금이 걸려 있는 경우 `YPmind.exe.old.<timestamp>`로 이름 변경 후 새 `YPmind.exe`를 배치하며, `release/YPmind_App/` 내 기존 사용자 데이터(`.env`, `.last_mindmap.json`, `ypimg/`)는 자동 보존합니다.
2. **Rust 내장 서버 논블로킹 기동 (`src-tauri/src/lib.rs`)**:
   - `.last_mindmap.json` 디스크 하이드레이션은 별도 백그라운드 스레드에서 비동기로 수행하고, `axum` HTTP 서버는 `127.0.0.1:0` 포트를 즉시 바인딩해 Tauri 비동기 런타임에 스폰함으로써 초기 창 표시 지연 시간을 최소화합니다.
3. **캔버스 0-Latency GPU 패닝 및 `React.memo` 컴포넌트 분리 (`MindmapCanvas.tsx`)**:
   - **0-Latency GPU 직접 변환**: 마우스 드래그로 캔버스를 패닝(`handleMouseMove`)할 때 `worldRef.current.style.transform = translate3d(${nextPan.x}px, ${nextPan.y}px, 0) scale(${zoomRef.current})`로 DOM 레이어를 지연 없이 즉시 이동시키고, React `setPan` 상태 반영은 `requestAnimationFrame`(`panRafRef`)으로 스로틀링합니다.
   - **`MemoizedConnectionsSvg` 및 `MemoizedNodeCard` (`React.memo`)**: SVG 베지어 연결선 레이어와 개별 노드 카드를 각각 `React.memo`로 분리하여 패닝/줌/노드 선택 시 전체 트리가 재렌더링되지 않도록 최적화합니다.
   - **조건부 전역 리스너 및 퀵 액션 지연 마운트**: `window`의 `mousemove`/`mouseup` 리스너는 드래그 또는 우클릭 제스처가 활성화된 동안(`isPointerTracking === true`)에만 등록하며, 노드 하단 퀵 액션 바(`data-testid="node-quick-actions"`)도 `(isSelected || isHovered) && !isEditing && !isDragging`인 노드에 한해서만 DOM에 마운트합니다.
   - **디바운스 자동 저장 및 종료 시 플러시**: `App.tsx`의 `saveLocalPersistedMindmap`에 1500ms 디바운스 타이머와 변경 해시 비교(`lastSyncedSignature`)를 적용하고, 데스크톱 모드에서는 중복 `localStorage` 기록을 생략하며 창 종료 시(`beforeunload`) `navigator.sendBeacon`으로 서버 디스크 플러시를 보장합니다.
4. **컴팩트 리본 툴바·상태 표시줄 및 로컬 한글 시스템 폰트 적용**:
   - `RibbonToolbar.tsx`의 버튼 패딩과 폰트(`text-[11px]`, `gap-1`)를 컴팩트하게 구성하고, `StatusBar.tsx`는 `선택됨: "{selectedNode.text}"`만 간결하게 표시합니다.
   - `index.html`, `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`의 앱 타이틀은 `YPmind - SW`로 통일하고, `src/index.css`는 외부 웹폰트 네트워크 요청 없이 로컬 한글 시스템 폰트 스택(`'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif`)을 사용하여 오프라인 환경에서도 폰트 지연 없이 즉시 렌더링되도록 합니다.

### 요구사항 24: `"엑셀 파일 (.xlsx)"` 내보내기 (`레벨별 전개표`) 및 셀 내 메모·Bold·반전 서식 유지
1. **내보내기 모달(`ExportModal.tsx`) 2열 카드 배치 및 실시간 Excel 미리보기**:
   - 기존에 가로 전체(`md:col-span-2`)를 차지하던 **"Flow용 JSON파일 (.json)"** 행을 2열 구성으로 변경하고, 같은 행 우측에 **"엑셀 파일 (.xlsx)"** 카드(`표 복사` TSV 버튼 + `.xlsx 저장` 버튼)를 배치합니다.
   - 하단 `"포맷 미리보기"` 탭에 **`Excel`** 탭을 추가하여, 병합(`rowSpan`)된 `레벨별 전개표` 테이블과 각 셀 내부의 메모·Bold·흑백 반전 스타일을 저장 전에 즉시 확인할 수 있도록 합니다(대형 문서는 상위 80개 경로 미리보기 표시, `.xlsx` 저장 및 `표 복사`는 전체 경로 포함).
2. **무의존성 순수 TypeScript OOXML(`.xlsx`) 단일 시트(`레벨별 전개표`) 생성 (`mindmapExcelExporter.ts`)**:
   - 외부 Excel 패키지 없이 표준 OOXML ZIP 아카이브(STORE + IEEE CRC-32 + UTF-8, `xl/worksheets/sheet1.xml`, `xl/styles.xml`, `xl/sharedStrings.xml` 등 9개 파일)를 생성합니다.
   - 시트는 **`레벨별 전개표`** 단일 시트만 생성하며, 불필요한 부제목/통계 설명 2번째 행 없이 다음 행 구조로 구성합니다:
     - **1행**: 문서 제목 배너(`A1:<lastCol>1` 병합, 네이비 배경 `#0F172A`, 흰색 Bold)
     - **2행**: 틀 고정(`ySplit="2"`, `topLeftCell="A3"`) 열 헤더(`No.`, `Level 0 (루트)`, `Level 1`, ..., `Level N`, 일정이 존재할 때만 `시작일`/`종료일`/`작업일(WD)`, 완료 또는 일정 존재 시 `상태`)
     - **3행~**: 최하위 노드 기준 `Level 0 → Level N` 경로 행
   - 동일 상위 노드는 텍스트가 아닌 **조상 노드 ID(`nodeId`) 기준**으로만 자동 세로 셀 병합(`mergeCells`)하여 서로 다른 분기 아래 동명의 하위 노드가 오병합되지 않도록 하며, 병합 범위 내 모든 덮인 셀에도 스타일/테두리를 기록하고 병합된 셀의 줄바꿈 높이를 spanned 행 전체에 균등 배분합니다.
   - 한글/CJK 시각 폭(`1.9x`) 기반 열 너비·행 높이 자동 산출 및 가로 1페이지 맞춤 인쇄(`fitToPage="1"`, `orientation="landscape"`)를 설정합니다.
3. **각 Level 셀 내 `메모 / 세부설명` 통합, 인라인 Bold 리치 텍스트 및 `Ctrl+B` 흑백 반전 출력**:
   - 별도의 `메모 / 세부설명` 열을 두지 않고, **Level 0 ~ Level N 모든 노드의 자체 `node.note`(자동 일정 요약줄 제외)**를 해당 Level 셀 내부의 노드 본문 아래 줄바꿈(`\n`)으로 함께 출력합니다(본문 `9.5~10.5pt` vs 메모 `9pt` 슬레이트 톤).
   - `parseMarkdownRichRuns`로 본문과 메모 내부의 `**Bold**`(연속 `****` 구문 및 `<b>`/`<strong>` 포함)와 취소선(`~~...~~`)을 파싱해 OOXML 리치 텍스트 런(`<si><r><rPr><b/>...<rFont val="Malgun Gothic"/>...</rPr><t>...</t></r></si>`)으로 직렬화하여, 한 셀 안에서 일부 단어만 굵게 지정한 경우도 Excel에서 정확히 Bold로 표시됩니다.
   - `Ctrl+B`로 반전 처리(`node.inverted === true`)된 노드는 Excel 셀에서도 **어두운 배경(`#111827`) + 흰색 본문(`#FFFFFF`) / 밝은 슬레이트 메모(`#CBD5E1`)**로 출력합니다(병합된 전체 셀 범위에 동일 반전 스타일 적용).

### 요구사항 25: `.xlsx 분석 및 열기` (`ExcelAnalysisModal`) 및 노드 메모·Bold·반전 무손실 왕복 복원
1. **진입점 및 분석 모달 UI (`WindowsTitleBar.tsx`, `RibbonToolbar.tsx`, `ExcelAnalysisModal.tsx`, `App.tsx`)**:
   - 상단 **`파일(F)` 메뉴**에 **`.xlsx 분석 및 열기`**, 리본 툴바 좌측에 **`.xlsx 분석`** 버튼을 추가합니다.
   - `ExcelAnalysisModal.tsx`에서 `.xlsx` 파일 드래그 앤 드롭/선택, 다중 시트 전환, 생성될 총 노드·최대 깊이·복원된 노드 메모 수·감지된 Level 열·주요 대분류 브랜치 요약, 편집 가능한 마크다운 변환 미리보기 및 `"마인드맵 생성 및 적용"`을 제공합니다.
2. **무의존성 순수 TypeScript `.xlsx` 리더 (`mindmapExcelImporter.ts`)**:
   - **Central Directory 기반 ZIP 리더**: YPmind가 생성한 STORE(압축 방식 0)뿐 아니라 Microsoft Excel/LibreOffice/Google Sheets가 편집·재저장한 **DEFLATE(압축 방식 8, `DecompressionStream('deflate-raw')`)** 및 Data Descriptor가 포함된 `.xlsx`까지 모두 외부 패키지 없이 해제합니다.
   - **순수 TS XML 파서**: 네임스페이스 접두사와 무관하게 동작하며 `<t>` 태그 내부 공백을 정확히 보존해 브라우저·Tauri(WebView2)·Node.js 테스트 환경에서 동일하게 실행됩니다.
   - **유연한 Level 구조 감지 및 트리 복원**:
     - `Level 0 ~ N`, `LV 0~N`, `L0~N`, `1단계~N단계`, `대분류/중분류/소분류` 헤더를 자동 감지하고, `Level 0` 열이 없는 외부 파일은 1행 제목 또는 파일명을 루트로 설정합니다.
     - 세로 병합(`mergeCells`) 앵커 기준으로 상위 노드를 정확히 재사용하며, 병합 없이 상위 셀을 비워둔 외부 엑셀 파일도 상위 셀 자동 채움(forward-fill)으로 계층을 복원합니다.
     - ISO 날짜 문자열 및 Excel 날짜 시리얼 숫자, `Working Day`, `상태`(`완료`)를 자동 복원합니다.
3. **노드 메모·Bold·취소선·흑백 반전(`Ctrl+B`)의 원래 노드 100% 복원**:
   - **메모 복원**: 각 Level 셀에서 리치 텍스트 메모 폰트 크기 경계(`sz <= 9` + `\n`), Excel 내 `Alt+Enter` 다중 줄(1행=제목, 2행~=메모), `[메모]` 라벨, Excel 셀 메모(`xl/comments*.xml`), 외부 파일의 별도 `메모/비고` 열을 모두 인식해 **해당 Level의 원래 노드(`node.note`)**에 정확히 복원합니다.
   - **Bold / 취소선 복원**: SharedStrings/inlineStr 리치 텍스트 런(`<rPr><b/>`/`<strike/>`)과 `xl/styles.xml`의 셀 전체 폰트(`Ctrl+B`)를 줄 단위 마크다운(`**...**`, `~~...~~`)으로 복원합니다(루트 노드의 균일 Bold는 `# 제목` 형태로 깔끔하게 유지).
   - **흑백 반전(`inverted`) 복원**: `xl/styles.xml`의 `<fills>` 단색 채우기(`fgColor`)에서 어두운 RGB(휘도 `< 0.28`), Office 테마 Dark 1/2(`theme="1"|"3"`), 레거시 검정 인덱스(`indexed="0"|"8"`)를 감지해 `node.inverted = true`(`> <!-- ypmind:inverted -->`)를 원래 노드에 그대로 복원합니다.

### 요구사항 26: 사내 보안 프로그램(백신·EDR·DRM/DLP) 대응 디스크 I/O 최소화 및 무압축 네이티브 단일 exe 최적화
사내 보안 정책상 신규 파일 생성이나 빈번한 파일 수정이 발생할 때마다 백신·EDR·문서보안(DRM/DLP) 에이전트가 실시간 검사로 과도한 메모리를 점유해 PC가 느려지는 문제를 근본적으로 방지하기 위해 아래 4가지 최적화를 필수 적용합니다:

1. **실행 시 `%TEMP%` 압축 해제 0건 단일 네이티브 `YPmind.exe` 배포 (`scripts/build-desktop.mjs`, `src-tauri/Cargo.toml`)**:
   - 번들 Chromium/Node.js DLL 없이 OS 내장 Edge WebView2와 Rust 단일 바이너리(약 6.3MB)로 동작하므로 실행 시 `%TEMP%` 파일 풀림이 전혀 발생하지 않습니다.
   - `npm run build:folder` 실행 시 `release/YPmind_App/YPmind.exe`만 빠르게 갱신하고, `npm run build:exe` 실행 시 `release/YPmind_App/YPmind.exe`와 `release/YPmind.exe`를 동시 생성하며, 기존 `release/YPmind_App/` 내부의 `.env`, `.last_mindmap.json`, `ypimg/` 데이터는 항상 보존합니다.
2. **WebView2 실시간 디스크 캐시·백그라운드 파일 쓰기 차단 (`src-tauri/src/lib.rs`)**:
   - `create_main_window()`의 `.additional_browser_args(...)`에 아래 플래그를 적용하여 `%APPDATA%\YPmind_Profile` 하위의 불필요한 디스크 I/O 및 백그라운드 네트워크를 차단합니다:
     - `--disable-background-networking --disable-component-update --disable-domain-reliability --disable-breakpad --no-pings --disable-gpu-shader-disk-cache --disk-cache-size=1`
   - 창 `CloseRequested` 및 앱 `RunEvent::Exit` / `ExitRequested` 시 `state.flush_mindmap_sync()`를 호출해 미기록 변경 사항을 안전하게 1회만 기록합니다.
3. **인메모리 마인드맵/이미지 캐싱 및 지연 디스크 플러시 (`src-tauri/src/state.rs`, `src-tauri/src/api.rs`, `src/App.tsx`)**:
   - **Rust 서버 인메모리 버퍼링 (`AppState`)**:
     - `persist_debounce_ms` 기본값 `30_000`ms(30초)로 마인드맵 상태를 메모리에 즉시 반영해 `GET /api/last-mindmap` / `GET /api/default-md`가 디스크 재읽기 없이 즉시 응답하도록 합니다.
     - 실제 `.last_mindmap.json` 디스크 쓰기는 30초 유휴 타이머(generation 카운터 기반) 만료 시, 명시적 플러시(`POST /api/last-mindmap?flush=1`, `body.flush === true`, `POST /api/flush-mindmap`) 시, 또는 앱 종료(`flush_mindmap_sync`) 시에만 수행하며, 직전 저장본과 내용(`documentTitle\0markdown`)이 동일하면 파일 쓰기를 생략합니다.
     - `ypimg/` 디렉터리를 최초 1회만 스캔하는 인메모리 `HashMap` 인덱스 및 Base64 캐시를 유지해 반복적인 디렉터리 스캔/재기록을 방지합니다.
   - **프론트엔드 중복 `localStorage` 쓰기 제거 (`src/App.tsx`)**:
     - 데스크톱 런타임(`window.ypmindDesktop?.isDesktop`)에서는 LevelDB(`.ldb`/`.log`) 수정을 유발하는 `localStorage` 마인드맵 읽기/쓰기를 건너뜁니다.
     - `saveLocalPersistedMindmap` 디바운스를 `1500ms`로 완화하고, 동일 시그니처(`documentTitle\0markdown`) 중복 전송을 차단하며, `Undo`/`Redo` 시에도 동기화합니다.
     - `window.addEventListener('beforeunload')`에서 미전송 변경분이 있으면 `navigator.sendBeacon('/api/last-mindmap?flush=1', blob)`, 없으면 `navigator.sendBeacon('/api/flush-mindmap')`을 전송하여 창을 닫는 즉시 무손실로 디스크에 반영되도록 보장합니다.
4. **대용량 PDF 분석 시 `%TEMP%` 임시 `.pdf` 파일 생성 원천 제거 (`src-tauri/src/gemini.rs`)**:
   - 15MB 초과 PDF 분석 시 디스크에 임시 `.pdf` 파일을 기록하지 않고, 메모리 바이트 버퍼(`Vec<u8>`)를 Gemini Files API resumable 업로드 엔드포인트로 직접 전송합니다. 이를 통해 사내 DRM/DLP의 대용량 임시 파일 실시간 검사 및 메모리 급증을 방지합니다.

### 요구사항 27: 일정 초과 미완료 최하위 노드 붉은색 포커스 표시 (`일정 초과`)
1. **일정 초과 미완료 최하위 노드 판별 (`getLocalTodayIso`, `isOverdueIncompleteLeaf`, `getOverdueLeafNodeIds`)**:
   - 최하위 노드(`!node.children || node.children.length === 0`) 중 시작일(`startDate`)과 `workingDays > 0`으로 산출된 완료 예정일(`endDate`)이 로컬 오늘 날짜보다 이전(`endDate < today`)이면서, 본인 및 상위 노드에 취소선(`isStrikethroughText`) 완료 처리가 되어 있지 않은 항목만 일정 초과 대상으로 판별합니다.
   - 오늘 마감인 항목(`endDate === today`), 미래 일정(`endDate > today`), 일정 미지정 항목, 취소선 완료 항목, 그리고 비최하위 부모 노드는 대상에서 제외합니다.
2. **캔버스 붉은색 포커스 Display (`MindmapCanvas.tsx`)**:
   - 일정 초과 미완료 최하위 노드에 `"검색 포커스"`와 동일한 시각적 강조 규칙을 붉은색 테마로 적용합니다:
     - 카드 배경/테두리: `bg-red-50 text-red-950 font-semibold border-2 border-red-400 shadow-md`
     - 포커스 링: `ring-4 ring-red-500 ring-offset-2 border-red-600 shadow-xl scale-[1.03]` (선택 상태일 때는 `ring-3 ring-blue-500 ring-offset-2 border-red-600 shadow-lg`로 선택 상태와 일정 초과 상태를 동시 식별)
     - 좌상단 포커스 배지: 붉은색 **`일정 초과`** 필(`bg-red-600 text-white`, `data-testid="overdue-focus-badge"`, 노드 요소 `data-overdue="true"`), 검색 포커스(`검색 포커스`)와 동시 해당 시 두 배지를 나란히 표시
   - 취소선(`Ctrl + 5`)으로 완료 처리하거나 일정을 미래로 수정하면 즉시 붉은색 포커스가 해제되며, 1분 주기 및 창 포커스/가시성 복귀 시 로컬 날짜(`todayIso`)를 자동 갱신하여 자정 경과 시에도 실시간 반영됩니다.

### 요구사항 28: PMBOK Flow 수정 JSON 불러오기 및 마인드맵(`.md`) 자동 반영 (`FlowSyncModal`, `mindmapFlowSync.ts`)
YPmind에서 내보낸 Flow용 JSON(`default_flow_*.json`)을 PMBOK Flow(`flow.html`)에서 수정·저장한 뒤, 변경 사항을 다시 YPmind 마인드맵과 `.md` 파일에 무손실로 병합 반영하는 양방향 워크플로우를 제공합니다:
1. **3가지 직관적 진입 경로 (`RibbonToolbar.tsx`, `WindowsTitleBar.tsx`, `JsonAnalysisModal.tsx`, `App.tsx`)**:
   - 상단 리본 툴바의 **`Flow 반영`** 버튼 및 상단 **`파일(F)` → `Flow JSON 반영 및 동기화`** 메뉴에서 `FlowSyncModal`을 직접 열 수 있습니다.
   - 사용자가 기존 **`.json 분석`(`JsonAnalysisModal`)** 창에 Flow JSON 파일(`isFlowExportJson` 자동 감지)을 드래그/선택한 경우에도 에러 없이 즉시 `FlowSyncModal`로 자동 전환하여 해당 파일을 로드합니다.
2. **반영 대상 선택 및 다단계 노드 매칭 (`applyFlowJsonToMindmap`)**:
   - 기본으로 **현재 열린 마인드맵**에 반영하며, 모달 상단의 **`다른 .md 파일 선택`** 버튼으로 디스크의 `.md` 파일을 직접 지정해 병합하는 것도 가능합니다.
   - Flow 태스크를 마인드맵 최하위 노드에 매칭할 때 5단계 우선순위(`expectedFlowTitle` 정확 일치 → `[상위노드]+본문` 일치 → 접두사 없는 레거시 리프 타이틀 일치 → 동일 세션 Flow ID 일치 → 동일 상위 노드 + 동일 `startDate`/`endDate` 유일 일치)를 적용하며, 다중 멤버 Flow JSON인 경우 루트 제목과 일치하는 멤버를 자동 선택(및 드롭다운 수동 전환)합니다.
3. **변경 사항 자동 병합·미리보기 및 `.md` 저장 (`calculateWorkingDaysBetween`)**:
   - **완료/취소선 반영**: `completed: true` 시 기존 `**Bold**` 서식을 보존하면서 `~~...~~` 취소선을 적용하고, `completed: false` 시 취소선을 제거합니다.
   - **일정 반영**: 수정된 `startDate`·`endDate`로부터 주말 제외 영업일(`calculateWorkingDaysBetween`)을 역산해 최하위 노드에 반영하고 `recomputeScheduleHierarchy`로 모든 상위 노드의 기간 및 Working Day 합계를 자동 재계산합니다.
   - **신규 Flow 항목 추가(옵션)**: 마인드맵에 존재하지 않는 Flow 항목은 체크박스(`마인드맵에 없는 신규 Flow 항목을 새 노드로 추가`) 활성화 시 `[상위노드타이틀]`에 해당하는 기존 상위 노드(없으면 신규 레벨 1 브랜치 또는 루트) 하위에 새 노드로 추가합니다.
   - 모달 내에서 요약 대시보드(전체/업데이트/신규 추가/변경 없음), 항목별 변경 Diff 목록, 반영된 `.md` 미리보기, **`반영된 .md 저장`**(네이티브 저장 대화상자) 및 **`마인드맵에 반영`**(Undo 이력 포함 실시간 적용)을 제공합니다.

### 요구사항 29: Tauri v2 `custom-protocol` 정적 에셋 내장 및 Win32 네이티브 파일 저장 대화상자 고도화 (`save_dialog.rs`, `fileSave.ts`, `ExportModal.tsx`)
1. **`custom-protocol` 릴리스 피처 필수 활성화 (`src-tauri/Cargo.toml`, `scripts/build-desktop.mjs`)**:
   - `Cargo.toml`에 `custom-protocol = ["tauri/custom-protocol"]` 피처를 선언하고, 릴리스 빌드 시 반드시 **`--features custom-protocol`**을 전달하여 `dist/index.html`, `dist/key-dialog.html`, `dist/assets/*`가 `YPmind.exe` 내부에 직접 내장되도록 합니다(누락 시 개발 서버 `127.0.0.1:5173` 접속을 시도하며 `ERR_CONNECTION_REFUSED` 발생 방지).
2. **네이티브 Windows "다른 이름으로 저장" 대화상자 및 탐색기 위치 열기 (`src-tauri/src/save_dialog.rs`, `src-tauri/src/lib.rs`)**:
   - Tauri v2 / WebView2에서 DOM 미부착 `<a download>` + 즉시 `URL.revokeObjectURL` 패턴이 무시되는 문제를 근본적으로 해결하기 위해, 추가 외부 크레이트 없이 Win32 `comdlg32::GetSaveFileNameW`(`OPENFILENAMEW`, `OFN_EXPLORER | OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR`)를 `tokio::task::spawn_blocking`에서 실행하는 **`desktop_save_file`** IPC 명령을 구현합니다.
   - 부모 창 `HWND`(`window.hwnd()`)를 연결해 항상 모달로 최상단에 표시하며, 한글 UTF-16 파일명 지원, Windows 금지 문자(`\/:*?"<>|`) 자동 치환, 확장자 자동 보정, 확장자 필터 목록, 세션 내 마지막 저장 폴더(`AppState::last_save_dir`) 기억을 지원합니다.
   - **`desktop_reveal_file`** IPC 명령(`explorer.exe /select,"<path>"`, `CREATE_NO_WINDOW`)으로 저장 직후 파일이 위치한 폴더를 탐색기에서 바로 선택해 열 수 있으며, `WebviewWindowBuilder::on_download` 폴백 핸들러도 `%USERPROFILE%\Downloads` 경로로 연결합니다.
3. **다중 포맷 저장 UI 고도화 (`src/utils/fileSave.ts`, `ExportModal.tsx`, `FlowSyncModal.tsx`, `MindmapCanvas.tsx`, `NodeInspector.tsx`)**:
   - `saveTextFile`, `saveBinaryFile`, `saveDataUrlOrSrcFile`, `revealSavedFile` 공용 유틸을 통해 데스크톱 모드에서는 네이티브 저장 대화상자를, 웹 브라우저 모드에서는 `document.body` 부착 `<a download>` 및 1500ms 지연 `URL.revokeObjectURL` 폴백을 실행합니다.
   - `ExportModal.tsx`의 모든 저장 버튼(`.md`, `.json`, `Flow용 .json`, `.xlsx`, `.drawio`, `.svg`, `.png`)은 저장 중 로딩 스피너(`savingType`), 중복 클릭 방지, 취소 시 무표시 처리, 저장 성공 배너 + **`폴더 열기`** 버튼, 오류 배너를 정확히 구분해 표시합니다.
   - `FlowSyncModal.tsx`의 `"반영된 .md 저장"`, `MindmapCanvas.tsx` 및 `NodeInspector.tsx`의 첨부 이미지 미리보기 다운로드 버튼도 동일한 `fileSave.ts` 헬퍼로 통일합니다.

### 요구사항 30: Windows WebView2 HTML5 외부 파일 드래그 앤 드롭 활성화 및 5종 분석 모달 드롭존 고도화 (`lib.rs`, `desktopBridge.ts`, `fileDrop.ts`)
1. **WebView2 외부 파일 드롭 차단 해제 (`src-tauri/src/lib.rs`)**:
   - Tauri v2(`wry`)는 Windows에서 기본 드래그 핸들러를 활성화하면서 WebView2에 `SetAllowExternalDrop(false)`를 호출해 프론트엔드 HTML5 `onDragOver`/`onDrop` 파일 이벤트를 차단합니다.
   - 따라서 `create_main_window()`의 `WebviewWindowBuilder`에서 반드시 **`.disable_drag_drop_handler()`**를 호출하여 OS 탐색기 → 분석 모달/스티키 메모로의 HTML5 파일 드래그 앤 드롭을 정상 활성화합니다.
2. **전역 외부 파일 드롭 페이지 이탈 방어 가드 (`src/desktopBridge.ts`)**:
   - 모달 드롭존 바깥 영역에 실수로 파일을 놓았을 때 WebView2가 해당 파일로 네비게이션하지 않도록, 버블 단계 `window` `dragover`/`drop` 리스너에서 `e.dataTransfer.types`에 `'Files'`가 포함되고 `!e.defaultPrevented`인 경우에만 `e.preventDefault()` 및 `dropEffect = 'none'`을 적용합니다.
3. **공용 드롭존 훅(`useFileDropZone`) 및 5종 분석 모달 고도화 (`src/utils/fileDrop.ts`)**:
   - `PdfAnalysisModal`, `MdAnalysisModal`, `JsonAnalysisModal`, `ExcelAnalysisModal`, `FlowSyncModal` 모두 깊이 카운터 기반 깜빡임 방지 하이라이트(`isDragOver`), 모달 카드 전체 영역 드롭 수용, `DataTransferItem.getAsFile()` 폴백, `window` `dragend`/`drop` 자동 상태 초기화, 파일 `<input>` 선택 후 `e.target.value = ''` 초기화(동일 파일 재선택 허용)를 적용합니다.
   - `MdAnalysisModal.tsx`의 확장자 검사는 대소문자 무시(`file.name.toLowerCase()`)로 처리하여 `.MD`, `.TXT` 파일도 정상 인식하도록 합니다.

---

## 3. 핵심 알고리즘 및 유틸리티 구현 명세

### 3.1 `src/components/NodeInspector.tsx` 핵심 함수
```ts
export function clampStickyNotePosition(
  x: number,
  y: number,
  viewportW: number,
  viewportH: number,
  noteW: number = 360,
  noteH: number = 480
): { x: number; y: number } {
  const margin = 16;
  const maxX = Math.max(margin, viewportW - noteW - margin);
  const maxY = Math.max(margin, viewportH - noteH - margin);
  return {
    x: Math.min(Math.max(margin, Math.round(x)), maxX),
    y: Math.min(Math.max(margin, Math.round(y)), maxY),
  };
}

export function clampModalDimensions(
  width: number,
  height: number,
  minWidth: number = 280,
  minHeight: number = 200,
  maxWidth: number = 1600,
  maxHeight: number = 1200
): { width: number; height: number } {
  const safeMaxW = Math.max(minWidth, maxWidth);
  const safeMaxH = Math.max(minHeight, maxHeight);
  return {
    width: Math.min(safeMaxW, Math.max(minWidth, Math.round(width))),
    height: Math.min(safeMaxH, Math.max(minHeight, Math.round(height))),
  };
}

export function calculateFittedImageModal(
  imgW: number,
  imgH: number,
  viewportW: number = typeof window !== 'undefined' ? window.innerWidth : 1440,
  viewportH: number = typeof window !== 'undefined' ? window.innerHeight : 900
): { width: number; height: number; x: number; y: number } {
  const safeImgW = Math.max(1, imgW || 800);
  const safeImgH = Math.max(1, imgH || 600);

  const headerH = 44;
  const chromeW = 20;
  const chromeH = headerH + 20;

  const maxModalW = Math.max(380, Math.min(Math.round(viewportW * 0.90), viewportW - 32));
  const maxModalH = Math.max(280, Math.min(Math.round(viewportH * 0.88), viewportH - 48));

  const maxContentW = Math.max(180, maxModalW - chromeW);
  const maxContentH = Math.max(140, maxModalH - chromeH);

  const scale = Math.min(1, maxContentW / safeImgW, maxContentH / safeImgH);
  const targetContentW = Math.round(safeImgW * scale);
  const targetContentH = Math.round(safeImgH * scale);

  const minModalW = 380;
  const minModalH = 280;

  const modalW = Math.min(maxModalW, Math.max(minModalW, targetContentW + chromeW));
  const modalH = Math.min(maxModalH, Math.max(minModalH, targetContentH + chromeH));

  const x = Math.max(16, Math.round((viewportW - modalW) / 2));
  const y = Math.max(16, Math.round((viewportH - modalH) / 2));

  return { width: modalW, height: modalH, x, y };
}
```

### 3.2 `src/utils/mindmapParser.ts` 핵심 파서 및 상태 계승
```ts
export function transferCollapsedStates(
  oldRoot: MindmapNode,
  newRoot: MindmapNode
): MindmapNode {
  const pathToCollapsed = new Map<string, boolean>();
  const levelTextToCollapsed = new Map<string, boolean>();

  const buildKeys = (node: MindmapNode, pathSegments: string[]) => {
    const currentPath = [...pathSegments, node.text.trim()];
    const pathKey = currentPath.join(' > ');
    const levelKey = `${node.level}:::${node.text.trim()}`;

    if (node.collapsed !== undefined) {
      pathToCollapsed.set(pathKey, Boolean(node.collapsed));
      levelTextToCollapsed.set(levelKey, Boolean(node.collapsed));
    }
    node.children.forEach((child) => buildKeys(child, currentPath));
  };

  buildKeys(oldRoot, []);

  const clonedNew = cloneTree(newRoot);
  const applyKeys = (node: MindmapNode, pathSegments: string[]) => {
    const currentPath = [...pathSegments, node.text.trim()];
    const pathKey = currentPath.join(' > ');
    const levelKey = `${node.level}:::${node.text.trim()}`;

    if (pathToCollapsed.has(pathKey)) {
      node.collapsed = pathToCollapsed.get(pathKey);
    } else if (levelTextToCollapsed.has(levelKey)) {
      node.collapsed = levelTextToCollapsed.get(levelKey);
    }
    node.children.forEach((child) => applyKeys(child, currentPath));
  };

  applyKeys(clonedNew, []);
  return clonedNew;
}

export function findMatchingNodeId(
  oldRoot: MindmapNode,
  oldSelectedId: string | null,
  newRoot: MindmapNode
): string | null {
  if (!oldSelectedId) return null;
  const targetNode = findNodeById(oldRoot, oldSelectedId);
  if (!targetNode) return null;

  const targetPathSegments: string[] = [];
  const buildPathTo = (node: MindmapNode, path: string[]): boolean => {
    const nextPath = [...path, node.text.trim()];
    if (node.id === oldSelectedId) {
      targetPathSegments.push(...nextPath);
      return true;
    }
    for (const child of node.children) {
      if (buildPathTo(child, nextPath)) return true;
    }
    return false;
  };
  buildPathTo(oldRoot, []);
  const targetPathKey = targetPathSegments.join(' > ');

  let matchedId: string | null = null;
  const searchInNew = (node: MindmapNode, path: string[]) => {
    const nextPath = [...path, node.text.trim()];
    if (nextPath.join(' > ') === targetPathKey) {
      matchedId = node.id;
      return;
    }
    for (const child of node.children) {
      searchInNew(child, nextPath);
      if (matchedId) return;
    }
  };
  searchInNew(newRoot, []);

  if (matchedId) return matchedId;

  // Fallback: match by level and text
  const searchByLevelText = (node: MindmapNode) => {
    if (node.level === targetNode.level && node.text.trim() === targetNode.text.trim()) {
      matchedId = node.id;
      return;
    }
    for (const child of node.children) {
      searchByLevelText(child);
      if (matchedId) return;
    }
  };
  searchByLevelText(newRoot);
  return matchedId;
}

export function findNearestVisibleNodeId(
  root: MindmapNode,
  targetId: string | null | undefined
): string {
  if (!targetId) return root.id;

  let visibleResult: string | null = null;

  function traverse(
    node: MindmapNode,
    firstCollapsedAncestorId: string | null
  ): boolean {
    if (node.id === targetId) {
      visibleResult = firstCollapsedAncestorId || node.id;
      return true;
    }
    const nextCollapsedAncestorId =
      firstCollapsedAncestorId || (node.collapsed ? node.id : null);
    for (const child of node.children) {
      if (traverse(child, nextCollapsedAncestorId)) {
        return true;
      }
    }
    return false;
  }

  traverse(root, null);
  return visibleResult || root.id;
}
```

### 3.3 `src/utils/mindmapParser.ts` 다단계 일정 자동 계산 및 메모(`node.note`) 동기화
```ts
export interface NodeScheduleInfo {
  startDate?: string;
  endDate?: string;
  workingDays?: number;
  isLeaf: boolean;
}

export function calculateWorkingEndDate(startDateStr: string, workingDays: number): string {
  const start = parseIsoDateLocal(startDateStr);
  if (!start) return startDateStr;
  const days = Math.max(1, Math.round(workingDays));
  const cur = new Date(start);

  if (cur.getDay() === 6) {
    cur.setDate(cur.getDate() + 2);
  } else if (cur.getDay() === 0) {
    cur.setDate(cur.getDate() + 1);
  }

  let remaining = days - 1;
  while (remaining > 0) {
    cur.setDate(cur.getDate() + 1);
    const day = cur.getDay();
    if (day !== 0 && day !== 6) {
      remaining--;
    }
  }
  return formatIsoDate(cur);
}

export function isStrikethroughText(text: string): boolean {
  if (!text) return false;
  return (
    /~~[\s\S]+?~~/.test(text) ||
    /<(s|strike|del)\b[^>]*>[\s\S]+?<\/\1>/i.test(text)
  );
}

const AUTO_SCHEDULE_NOTE_LINE_REGEX =
  /^(?:📅\s*)?(?:\d{4}-\d{2}-\d{2}(?:\s*~\s*\d{4}-\d{2}-\d{2})?|미지정)\s*(?:•|\||·)\s*(?:🕒\s*)?\d+일$/;

export function formatNodeScheduleSummary(info: NodeScheduleInfo): string | undefined {
  if (
    !info.startDate ||
    typeof info.workingDays !== 'number' ||
    info.workingDays <= 0
  ) {
    return undefined;
  }
  const periodPart = `${info.startDate} ~ ${info.endDate || info.startDate}`;
  const daysPart = `${info.workingDays}일`;
  return `${periodPart} • ${daysPart}`;
}

function syncNodeScheduleNote(node: MindmapNode, info: NodeScheduleInfo): void {
  const existingLines = (node.note || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !AUTO_SCHEDULE_NOTE_LINE_REGEX.test(l));

  const summaryLine = formatNodeScheduleSummary(info);
  const nextLines = summaryLine ? [summaryLine, ...existingLines] : existingLines;
  node.note = nextLines.length > 0 ? nextLines.join('\n') : undefined;
}

export function getNodeScheduleInfo(node: MindmapNode): NodeScheduleInfo {
  if (!node.children || node.children.length === 0) {
    const validStart =
      node.startDate && /^\d{4}-\d{2}-\d{2}$/.test(node.startDate)
        ? node.startDate
        : undefined;
    const validDays =
      typeof node.workingDays === 'number' && node.workingDays > 0
        ? node.workingDays
        : undefined;
    return {
      startDate: validStart,
      endDate:
        validStart && validDays
          ? calculateWorkingEndDate(validStart, validDays)
          : undefined,
      workingDays: validDays,
      isLeaf: true,
    };
  }

  let earliestStart: string | undefined = undefined;
  let latestEnd: string | undefined = undefined;
  let totalWorkingDays = 0;
  let hasWorkingDays = false;

  const visit = (n: MindmapNode) => {
    if (!n.children || n.children.length === 0) {
      const hasValidDays =
        typeof n.workingDays === 'number' && n.workingDays > 0;
      if (!hasValidDays) {
        return;
      }
      totalWorkingDays += n.workingDays!;
      hasWorkingDays = true;

      if (n.startDate && /^\d{4}-\d{2}-\d{2}$/.test(n.startDate)) {
        if (!earliestStart || n.startDate < earliestStart) {
          earliestStart = n.startDate;
        }
        const leafEnd = calculateWorkingEndDate(n.startDate, n.workingDays!);
        if (!latestEnd || leafEnd > latestEnd) {
          latestEnd = leafEnd;
        }
      }
      return;
    }
    for (const child of n.children) {
      visit(child);
    }
  };

  visit(node);

  return {
    startDate: hasWorkingDays ? earliestStart : undefined,
    endDate: hasWorkingDays ? latestEnd : undefined,
    workingDays: hasWorkingDays ? totalWorkingDays : undefined,
    isLeaf: false,
  };
}

export function recomputeScheduleHierarchy(node: MindmapNode): void {
  if (!node.children || node.children.length === 0) {
    const leafInfo = getNodeScheduleInfo(node);
    node.endDate = leafInfo.endDate;
    syncNodeScheduleNote(node, leafInfo);
    return;
  }
  node.children.forEach(recomputeScheduleHierarchy);
  const info = getNodeScheduleInfo(node);
  node.startDate = info.startDate;
  node.endDate = info.endDate;
  node.workingDays = info.workingDays;
  syncNodeScheduleNote(node, info);
}

// Flow 수정 일정 역산 (월~금 영업일 수 계산) 및 일정 초과 미완료 최하위 노드 판별
export function calculateWorkingDaysBetween(
  startDateStr: string,
  endDateStr: string
): number | undefined;

export function getLocalTodayIso(referenceDate?: Date | string): string;

export function isOverdueIncompleteLeaf(
  node: MindmapNode,
  options?: { referenceDate?: Date | string; ancestorCompleted?: boolean }
): boolean;

export function getOverdueLeafNodeIds(
  root: MindmapNode,
  referenceDate?: Date | string
): Set<string>;
```

### 3.4 `src/utils/mindmapExporters.ts` Flow용 JSON 내보내기 (`exportMindmapToFlowJson`)
```ts
export function exportMindmapToFlowJson(
  root: MindmapNode,
  options?: { documentTitle?: string }
): string {
  const rootTitle = getCleanRootTitle(root, options?.documentTitle);
  const memberId = makeFlowShortId(`member_${rootTitle}`, 1);

  const scheduledLeaves: {
    leaf: MindmapNode;
    parentTitle?: string;
    ancestorCompleted: boolean;
  }[] = [];
  function collectScheduledLeaves(
    node: MindmapNode,
    parentNode: MindmapNode | null,
    parentCompleted: boolean
  ) {
    const selfCompleted = parentCompleted || isStrikethroughText(node.text);
    if (!node.children || node.children.length === 0) {
      if (
        node.startDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(node.startDate.trim()) &&
        typeof node.workingDays === 'number' &&
        node.workingDays > 0
      ) {
        const cleanParentTitle =
          parentNode && parentNode.level > 0
            ? cleanFlowNodeTitle(parentNode.text)
            : '';
        scheduledLeaves.push({
          leaf: node,
          parentTitle: cleanParentTitle || undefined,
          ancestorCompleted: selfCompleted,
        });
      }
      return;
    }
    for (const child of node.children) {
      collectScheduledLeaves(child, node, selfCompleted);
    }
  }
  collectScheduledLeaves(root, null, false);
  // ... 각 태스크 제목에 `[상위노드타이틀] 태스크명` 접두사(중복 방지) 적용 후 주차(weeks)·태스크(tasks) JSON 반환
}
```

### 3.5 `src/utils/mindmapExcelExporter.ts` & `src/utils/mindmapExcelImporter.ts` Excel 왕복 인터페이스
```ts
// 내보내기 (단일 시트 '레벨별 전개표', 행1=제목, 행2=헤더(틀고정), 행3~=데이터)
export function parseMarkdownRichRuns(
  raw: string,
  inheritedStrike?: boolean
): { runs: ExcelTextRun[]; plainText: string; hasExplicitBold: boolean };

export function buildExcelMindmapData(
  root: MindmapNode,
  options?: { documentTitle?: string; exportedAt?: string }
): ExcelMindmapTableData;

export function exportMindmapToExcelWorkbook(
  root: MindmapNode,
  options?: { documentTitle?: string; exportedAt?: string }
): Uint8Array<ArrayBuffer>;

export function exportMindmapToExcelTsv(
  root: MindmapNode,
  options?: { documentTitle?: string; exportedAt?: string }
): string;

// 불러오기 (STORE + DEFLATE-RAW ZIP 해제, 메모·Bold·취소선·반전·일정 복원)
export async function parseExcelWorkbookToMindmap(
  bytes: Uint8Array,
  options?: { fileName?: string; sheetIndex?: number }
): Promise<ParsedExcelMindmapResult>;
```

### 3.6 `src/utils/mindmapFlowSync.ts` Flow JSON → 마인드맵(`.md`) 동기화 인터페이스
```ts
export function isFlowExportJson(rawInput: unknown): boolean;

export function parseFlowExportJson(rawInput: string | object): ParsedFlowJson;

export function splitFlowTaskTitle(rawTitle: string): {
  prefixParent: string;
  body: string;
};

export function resolveDefaultFlowMemberId(
  root: MindmapNode,
  members: FlowJsonMember[]
): string | '__all__';

export function applyFlowJsonToMindmap(
  root: MindmapNode,
  rawFlowInput: string | object | ParsedFlowJson,
  options?: {
    addUnmatchedTasks?: boolean;
    memberIdFilter?: string;
  }
): FlowSyncResult;
```

---

## 4. 검증 및 완료 기준 (Definition of Done)

프로젝트 구현 및 수정 후 반드시 아래의 모든 테스트와 빌드를 수행하여 100% 정상 통과해야 합니다:
1. **React 훅 규칙 스캔**: `src/**/*.tsx` 전체 파일에서 `if (...) return null;` 등 조기 종료문 뒤에 훅이 위치하지 않는지 정적 분석 통과.
2. **TypeScript 타입 검사**: `npm run lint` (`tsc --noEmit`) 실행 시 0 에러 통과.
3. **단위 및 서버/Rust 통합 테스트**:
   - `npm test` (`tsx --test server/app.test.ts src/utils/*.test.ts`): 일정 초과 미완료 최하위 노드 판별, Flow JSON `[상위노드타이틀]` 접두사 내보내기, Flow 수정 JSON → 마인드맵(`.md`) 완료/일정/신규 항목 병합 왕복 복원, `.xlsx` STORE 및 DEFLATE 왕복 복원, `ypimg` 스토리지 격리, 인메모리 버퍼링·지연 플러시 검증 포함.
   - `npm run test:rust` (`cargo test --manifest-path src-tauri/Cargo.toml`): Rust `pdf_extract`(FlateDecode UTF-16BE 추출), `api`(마인드맵/ypimg/노드확장 라운드트립), `save_dialog`(Windows 금지 문자 치환·확장자 자동 보정) 전체 통과 (0 실패).
4. **데스크톱 실행 파일 필수 빌드 (항상 생성)**:
   - 모든 기능 추가·수정 작업 완료 후 반드시 `npm run build:exe`를 실행하여 `--features custom-protocol`이 적용된 **Tauri v2 초경량 네이티브 단일 실행 파일** **`release/YPmind_App/YPmind.exe`**(기존 `.env`/`.last_mindmap.json`/`ypimg/` 보존)와 **`release/YPmind.exe`**(약 6.3MB)가 최신 코드로 정상 생성되고 내장 Rust API 서버(`/api/last-mindmap?lite=1`)가 HTTP 200으로 응답하는지 확인합니다(폴더 전용 빠른 빌드는 `npm run build:folder`).
