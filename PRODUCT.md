# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** The creator and internal teammates/colleagues (including non-developers) working in a Korean office environment.
- **Situation & job:** Authoring, reviewing, and finalizing Korean business and official documents (e.g., reports, official proposals, technical/operational reviews) in Hancom Office Hangul (`.hwpx` / `.hwp`), especially when cross-checking figures, dates, terminology, and facts against local reference materials and applying targeted revisions without breaking document formatting.

## Product Purpose

- **What it does:** A locally hosted web sidebar (`한글 AI 검토`) that automatically docks beside an active Hancom Office Hangul window on Windows, synchronizes the open document, lets users run AI reviews via their own AI subscription (Codex, Claude Code, or Gemini Antigravity CLI + MCP v3) against either the whole document or a dragged Hangul selection with optional local reference files/folders, and lets them inspect, edit, locate, and selectively apply or undo individual proposals directly in Hangul.
- **Why it exists:** Eliminates manual copy-pasting between Hangul and external AI web chats while preserving complex Hangul formatting, tables, and page layouts, and keeping every document edit under explicit human review.
- **What success means:**
  - Seamless side-by-side review, reference cross-checking, and selective application without leaving Hangul.
  - High accuracy when verifying numbers, dates, proper nouns, and factual consistency across Hangul documents and attached multi-format local reference files/folders.
  - Safe, reversible application to Hangul that preserves document formatting, tables, and page layout (automatic backups, `Ctrl+Z` support in replace mode, 100% layout preservation in reload mode).

## Positioning

Unlike standalone web AI chats or separate HWPX web editors, `한글 AI 검토` docks natively alongside the user's real Hancom Office Hangul window via Windows COM/ROT integration, works directly with live `.hwpx`/`.hwp`/unsaved documents using whichever AI subscription the user already has (ChatGPT, Claude, or Google; switchable at any time) with no separate API key, attaches local multi-format reference folder trees, jumps directly to proposed locations inside Hangul, and applies approved edits one by one with automatic backups and undo.

## Operating Context

- **Environment:** Windows desktop running Hancom Office Hangul (2018, 2020, 2022, 2024) alongside a Microsoft Edge (or Chrome) app window (`127.0.0.1:18787`) docked to the right or left edge of the active Hangul window.
- **Viewport reality:** Narrow docked sidebar width (default `440px`, configurable `340px–720px`) used continuously beside an open Hangul document.
- **Reference materials:** Local files and nested project folders containing `.hwp`, `.hwpx`, `.pdf`, `.xls`/`.xlsx`, `.doc`/`.docx`, `.ppt`/`.pptx`, `.csv`, `.tsv`, `.txt`, `.md`, `.json`, `.html`, and images (up to 100 attached items per document).
- **Core workflow:**
  1. Launch from the Start menu or desktop shortcut `한글 AI 검토 사이드바` (installed app), `start-sidebar.bat` (portable), or `npm start` (development). This starts the local gateway, `hwpx-cowork` core server, AI worker, and docked app window without a console window; closing the sidebar exits the program.
  2. On first use, pick an AI provider in settings and press `시작`. If the user is not logged in, a browser login opens and the provider connects automatically afterwards.
  3. Load the currently open Hangul document (or open a local `.hwpx` file directly).
  4. Choose review scope (`문서 전체` or dragged `선택 영역` from Hangul), optionally attach reference files or pick local folders via Windows Explorer tree filter, pick a preset or enter custom review instructions, narrow `검토 포함 항목`, and optionally enable `본문 문장 구성 유지`. The first request to each AI company asks the user to confirm that document text, instructions, and selected references are sent to it.
  5. Monitor live progress and answer any AI clarification questions (`ask`).
  6. Review proposals across `대기` / `반영` / `거절` / `메모` tabs: inspect diffs, jump to the exact passage in Hangul (`한글에서 위치 보기`), inline-edit proposals, and selectively apply, reject, undo, or bulk-resolve them with immediate sync to Hangul.

## Capabilities and Constraints

- **Confirmed capabilities:**
  - Saved reviews (`저장된 검토`): every review is stored automatically on this PC and can be reopened later with its proposal states; reopening also opens the source file in Hangul when it is closed, then reconnects and docks beside it (`src/reviews.mjs`, `data/review-index.json`).
  - Windows ROT (`!HwpObject.*`) bridge (`scripts/hwp-bridge-worker.ps1`) supporting snapshot extraction (`.hwpx` direct copy, `.hwp` background conversion, unsaved block export), text selection capture, text location jumping (`RepeatFind`), security module DLL registration, and automatic original backups (`data/backups/`).
  - Auto-docking Edge/Chrome app window (`scripts/hwp-dock.ps1`) with toggleable docking, left/right side, and width (`340–720px`). When Hangul is snapped to part of the screen, Hangul and the sidebar share that area so other windows can use the rest; when the area is too narrow (under about 820px) the sidebar sits beside Hangul instead.
  - Two Hangul apply modes: `본문 교체` (keeps current window open, supports `Ctrl+Z`) and `파일 다시 열기` (100% page/layout preservation; preserves original `.hwp` and saves alongside as `_AI반영_*.hwpx`), plus optional Track Changes (`변경추적 포함`).
  - Local AI worker (`src/codex-manager.mjs`) for three interchangeable providers: Codex (ChatGPT), Claude (Claude Code), and Gemini (Antigravity). Each has CLI auto-detection with manual path override, model and reasoning-effort choice (available levels vary by provider and model), connection check, start/restart, stop, live logs, and browser login chained from `시작`.
  - Command execution by Claude and Gemini is off by default and opt-in in settings; Codex runs in its own sandbox.
  - Reference folder scanner (`scripts/pick-path.ps1`, `/api/sidebar/hwp/scan-path`) with nested folder tree, file-extension filters, and per-file/per-folder selection checkboxes.
  - Built-in review presets (`전체 점검`, `자료 대조`, `오탈자·문체`, `논리·간결화`, `표·수치 점검`, `공문서 격식`), review-focus toggles (`검토 포함 항목`), and strict minimal-edit toggle (`본문 문장 구성 유지`).
  - Exception rules (`표기·문법 예외 규칙`) that exclude intentional notation from current proposals and later reviews.
  - Proposal search, category filters, grouping of identical edits, and keyboard shortcuts for list review.
  - Per-user Windows installer without administrator rights, in-app update from GitHub Releases, storage cleanup, and backup/log folder shortcuts.
- **Technical and operational constraints:**
  - Windows-only for Hangul COM/ROT automation and Edge docking (manual `.hwpx` upload/download exists as fallback when Hangul is not connected).
  - Elevation parity required: Hangul and the sidebar must run at the same Windows privilege level (both standard or both administrator) for ROT connection to succeed.
  - Requires at least one AI app or CLI (Codex, Claude Code, or Antigravity) logged in with the user's own account. Logging in to the ChatGPT or Claude desktop app may not be enough; the CLI login can be separate.
  - Node.js 22 is bundled with the installer and portable builds; a separate Node.js >= 22 is needed only when running from source.
  - The installer is not code-signed, so antivirus or EDR software on company PCs may block it.
  - Optional Hancom Security Module (`FilePathCheckerModuleExample.dll`) registration is needed to suppress Hangul file-access approval dialogs.
  - Internal/personal use scope due to Hancom Office COM Automation licensing; must retain Apache License 2.0 attribution to `hwpx-cowork` (`NOTICE.md`).
- **Terminology:** Primary UI language is Korean (`lang="ko"`). Core domain terms: `문서 불러오기`, `선택 영역`, `참고 자료`, `자료 대조`, `검토 포함 항목`, `본문 문장 구성 유지`, `예외 규칙`, `대기`/`반영`/`거절`/`메모`, `한글에서 위치 보기`, `본문 교체`, `파일 다시 열기`, `변경추적 포함`.
- **Open / undecided:**
  - Formal accessibility standard (e.g., WCAG level, keyboard-only navigation, or font-scaling requirements) is not yet established. `DESIGN.md` does set a WCAG AA contrast floor.
  - Brand identity beyond the app icon (`ui/app-icon.png`, `ui/app-icon.ico`), such as a logo mark or custom icon set, is not defined.

## Brand Commitments

- **Product name:** `한글 AI 검토` (package name: `hwp-ai-sidebar`).
- **Language & voice:** Korean workplace utility tone — clear, direct, polite (`~해 주세요`, `~했습니다`), suitable for both technical and non-technical office colleagues.

## Evidence on Hand

- Product documentation and attribution: `README.md`, `NOTICE.md`.
- Active sidebar frontend: `ui/index.html`, `ui/app.js`, `ui/styles.css`.
- Local gateway, launcher, and AI worker: `src/gateway.mjs`, `src/launcher.mjs`, `src/codex-manager.mjs`, `src/hwp-bridge.mjs`.
- Native Windows Hangul COM bridge and docking utilities: `scripts/hwp-bridge-worker.ps1`, `scripts/hwp-dock.ps1`, `scripts/pick-path.ps1`.
- **Absences (do not fabricate):** No external marketing copy, user testimonials, published benchmarks, or pricing/SaaS claims exist; this is an internal/personal workplace tool.

## Product Principles

1. **Human-in-the-loop control:** AI proposes and explains changes, never silently overwrites the document; every edit can be inspected, edited inline, located in Hangul, selectively applied, or undone.
2. **Stay inside the Hangul workflow:** Every step—document sync, selection capture, reference attachment, review, location jump, and apply—happens in place beside Hangul without copy-paste detours.
3. **Preserve document fidelity and safety:** Never jeopardize original Hangul formatting, tables, or data; always back up originals automatically and offer safe apply/recovery modes.
4. **Compact clarity for narrow docking:** Design for continuous side-by-side operation inside a ~440px docked column, prioritizing immediate scanability and operable density for daily office work.
5. **Accessible to non-developer colleagues:** Keep everyday review workflows clear and self-explanatory for internal teammates who are not developers, while keeping advanced AI provider/docking/security settings neatly tucked away.
