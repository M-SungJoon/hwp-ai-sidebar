# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** The creator and internal teammates/colleagues (including non-developers) working in a Korean office environment.
- **Situation & job:** Authoring, reviewing, and finalizing Korean business and official documents (e.g., reports, official proposals, technical/operational reviews) in Hancom Office Hangul (`.hwpx` / `.hwp`), especially when cross-checking figures, dates, terminology, and facts against local reference materials and applying targeted revisions without breaking document formatting.

## Product Purpose

- **What it does:** A locally hosted web sidebar (`한글 AI 검토`) that automatically docks beside an active Hancom Office Hangul window on Windows, synchronizes the open document, lets users run AI reviews via their personal ChatGPT subscription (Codex CLI + MCP v3) against either the whole document or a dragged Hangul selection with optional local reference files/folders, and lets them inspect, edit, locate, and selectively apply or undo individual proposals directly in Hangul.
- **Why it exists:** Eliminates manual copy-pasting between Hangul and external AI web chats while preserving complex Hangul formatting, tables, and page layouts, and keeping every document edit under explicit human review.
- **What success means:**
  - Seamless side-by-side review, reference cross-checking, and selective application without leaving Hangul.
  - High accuracy when verifying numbers, dates, proper nouns, and factual consistency across Hangul documents and attached multi-format local reference files/folders.
  - Safe, reversible application to Hangul that preserves document formatting, tables, and page layout (automatic backups, `Ctrl+Z` support in replace mode, 100% layout preservation in reload mode).

## Positioning

Unlike standalone web AI chats or separate HWPX web editors, `한글 AI 검토` docks natively alongside the user's real Hancom Office Hangul window via Windows COM/ROT integration, works directly with live `.hwpx`/`.hwp`/unsaved documents using the user's existing ChatGPT subscription (Codex CLI) with no separate API key, attaches local multi-format reference folder trees, jumps directly to proposed locations inside Hangul, and applies approved edits one by one with automatic backups and undo.

## Operating Context

- **Environment:** Windows desktop running Hancom Office Hangul (2018, 2020, 2022, 2024) alongside a Microsoft Edge app window (`127.0.0.1:18787`) docked to the right or left edge of the active Hangul window.
- **Viewport reality:** Narrow docked sidebar width (default `440px`, configurable `340px–720px`) used continuously beside an open Hangul document.
- **Reference materials:** Local files and nested project folders containing `.hwp`, `.hwpx`, `.pdf`, `.xls`/`.xlsx`, `.doc`/`.docx`, `.ppt`/`.pptx`, `.csv`, `.tsv`, `.txt`, `.md`, `.json`, `.html`, and images (up to 100 attached items per document).
- **Core workflow:**
  1. Launch via `start-sidebar.bat` or `npm start` (starts local Express gateway, `hwpx-cowork` core server, Codex worker, and docked Edge window).
  2. Load the currently open Hangul document (or open a local `.hwpx` file directly).
  3. Choose review scope (`문서 전체` or dragged `선택 영역` from Hangul), optionally attach reference files or pick local folders via Windows Explorer tree filter, pick a preset or enter custom review instructions, and optionally enable `본문 문장 구성 유지`.
  4. Monitor live progress and answer any AI clarification questions (`ask`).
  5. Review proposals across `대기` / `반영` / `거절` / `메모` tabs: inspect diffs, jump to the exact passage in Hangul (`한글에서 위치 보기`), inline-edit proposals, and selectively apply, reject, undo, or bulk-resolve them with immediate sync to Hangul.

## Capabilities and Constraints

- **Confirmed capabilities:**
  - Windows ROT (`!HwpObject.*`) bridge (`bin/hwp-bridge.exe`, `native/HwpBridge.cs`) supporting snapshot extraction (`.hwpx` direct copy, `.hwp` background conversion, unsaved block export), text selection capture, text location jumping (`RepeatFind`), security module DLL registration, and automatic original backups (`data/backups/`).
  - Auto-docking Edge app window (`bin/hwp-dock.exe`, `native/HwpDocker.cs`, `scripts/hwp-dock.ps1`) with toggleable docking, left/right side, and width (`340–720px`).
  - Two Hangul apply modes: `본문 교체` (keeps current window open, supports `Ctrl+Z`) and `파일 다시 열기` (100% page/layout preservation; preserves original `.hwp` and saves alongside as `_AI반영_*.hwpx`), plus optional Track Changes (`변경추적 포함`).
  - Local Codex CLI worker (`src/codex-manager.mjs`) configurable by model ID and reasoning effort (`low` / `medium` / `high`) with connection check, restart, stop, and live logs.
  - Reference folder scanner (`scripts/pick-path.ps1`, `/api/sidebar/hwp/scan-path`) with nested folder tree, file-extension filters, and per-file/per-folder selection checkboxes.
  - Built-in review presets (`자료 대조`, `오탈자·문체`, `논리·간결화`, `표·수치 점검`, `공문서 격식`) and strict minimal-edit toggle (`본문 문장 구성 유지`).
- **Technical and operational constraints:**
  - Windows-only for Hangul COM/ROT automation and Edge docking (manual `.hwpx` upload/download exists as fallback when Hangul is not connected).
  - Elevation parity required: Hangul and the sidebar must run at the same Windows privilege level (both standard or both administrator) for ROT connection to succeed.
  - Requires Node.js >= 22 and an authenticated local Codex CLI (`codex login`).
  - Optional Hancom Security Module (`FilePathCheckerModuleExample.dll`) registration is needed to suppress Hangul file-access approval dialogs.
  - Internal/personal use scope due to Hancom Office COM Automation licensing; must retain Apache License 2.0 attribution to `hwpx-cowork` (`NOTICE.md`).
- **Terminology:** Primary UI language is Korean (`lang="ko"`). Core domain terms: `문서 불러오기`, `선택 영역`, `참고 자료`, `자료 대조`, `본문 문장 구성 유지`, `대기`/`반영`/`거절`/`메모`, `한글에서 위치 보기`, `본문 교체`, `파일 다시 열기`, `변경추적 포함`.
- **Open / undecided:**
  - Formal accessibility standard (e.g., WCAG level, keyboard-only navigation, or font-scaling requirements) is not yet established.
  - Specific visual brand identity assets (logo mark, custom icon set) are not defined.

## Brand Commitments

- **Product name:** `한글 AI 검토` (package name: `hwp-ai-sidebar`).
- **Language & voice:** Korean workplace utility tone — clear, direct, polite (`~해 주세요`, `~했습니다`), suitable for both technical and non-technical office colleagues.

## Evidence on Hand

- Product documentation and attribution: `README.md`, `NOTICE.md`.
- Active sidebar frontend: `ui/index.html`, `ui/app.js`, `ui/styles.css`.
- Local gateway, launcher, and Codex worker: `src/gateway.mjs`, `src/launcher.mjs`, `src/codex-manager.mjs`, `src/hwp-bridge.mjs`.
- Native Windows Hangul COM bridge and docking utilities: `native/HwpBridge.cs`, `native/HwpDocker.cs`, `scripts/hwp-dock.ps1`, `scripts/pick-path.ps1`.
- **Absences (do not fabricate):** No external marketing copy, user testimonials, published benchmarks, or pricing/SaaS claims exist; this is an internal/personal workplace tool.

## Product Principles

1. **Human-in-the-loop control:** AI proposes and explains changes, never silently overwrites the document; every edit can be inspected, edited inline, located in Hangul, selectively applied, or undone.
2. **Stay inside the Hangul workflow:** Every step—document sync, selection capture, reference attachment, review, location jump, and apply—happens in place beside Hangul without copy-paste detours.
3. **Preserve document fidelity and safety:** Never jeopardize original Hangul formatting, tables, or data; always back up originals automatically and offer safe apply/recovery modes.
4. **Compact clarity for narrow docking:** Design for continuous side-by-side operation inside a ~440px docked column, prioritizing immediate scanability and operable density for daily office work.
5. **Accessible to non-developer colleagues:** Keep everyday review workflows clear and self-explanatory for internal teammates who are not developers, while keeping advanced Codex/docking/security settings neatly tucked away.
