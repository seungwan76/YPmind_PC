<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# YPmind PC (Tauri v2 + Rust + React)

PDF 분석 및 계층적 마인드맵 스튜디오 데스크톱 애플리케이션입니다.
**Tauri v2 (Rust 네이티브 백엔드 + Windows Edge WebView2 + React 19 UI)** 아키텍처로 구동되어 초경량 단일 실행 파일, 빠른 기동 속도, 낮은 메모리 사용량을 제공합니다.

## 사전 요구 사항

- **Node.js** (프론트엔드 빌드)
- **Rust & Cargo** (백엔드 및 Tauri v2 데스크톱 바이너리 빌드)
- **Windows Edge WebView2 Runtime** (Windows 11 및 최신 Windows 10 기본 내장)

## 개발 실행

```bash
npm install

# Tauri v2 데스크톱 개발 모드 (Rust 백엔드 + Vite HMR)
npm run tauri:dev

# 또는 웹 브라우저 개발 모드
npm run dev
```

## Windows 단독 GUI 실행 파일(.exe) 빌드

터미널이나 외부 웹 브라우저 없이 **단일 네이티브 Windows 실행 파일**로 빌드됩니다.

```bash
npm install

# 폴더형 출력 (release/YPmind_App/YPmind.exe, 기존 .env/.last_mindmap.json/ypimg 보존)
npm run build:folder

# 폴더형(release/YPmind_App/YPmind.exe) + 단일 포터블(release/YPmind.exe) 동시 빌드
npm run build:exe
```

### 테스트 실행

```bash
# TypeScript 타입 검사
npm run lint

# 프론트엔드/유틸 테스트
npm test

# Rust 백엔드 단위/통합 테스트
npm run test:rust
```

### 주요 특징 (Tauri v2 전환)
1. **초경량 단일 네이티브 바이너리**: 번들 Chromium/Node.js 없이 프론트엔드 에셋이 내장된 단일 `.exe` 파일로 빌드되며, 실행 시 `%TEMP%` 압축 해제가 전혀 발생하지 않아 사내 보안(AV/EDR/DRM) 환경에 최적화되어 있습니다.
2. **Rust 내장 API 서버 (`axum` + `reqwest`)**: `.env` API Key 관리, `.last_mindmap.json` 30초 지연 디스크 플러시, `ypimg/` 인메모리 이미지 인덱스 및 파일 서빙, 최대 300MB 대용량 PDF Gemini Files API 업로드 및 로컬 텍스트 추출 폴백을 모두 순수 Rust로 처리합니다.
3. **네이티브 윈도우 제어 & GUI API Key 팝업**: 프레임리스 커스텀 타이틀바 드래그/최소화/최대화/멀티 창/인쇄 및 Gemini API Key 설정 창을 Tauri v2 IPC로 제공합니다.
