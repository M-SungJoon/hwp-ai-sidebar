# Design System — 한글 AI 검토 (`hwp-ai-sidebar`)

## Mode & Visual Direction
- **Mode:** **Operate** — continuous side-by-side Korean document review utility docked beside Hancom Office Hangul on Windows.
- **Direction:** Crisp, light neutral slate/blue workplace tool prioritizing scanability, dense operability, clear human-in-the-loop safety, and effortless readability inside narrow docked columns (`340px–720px`, default `440px`).

---

## Color Tokens (`ui/styles.css`)

| Role | Token | Value | Contrast / Usage |
|---|---|---|---|
| Canvas background | `--bg` | `#f6f8fb` | Main scrollable list surface |
| Card / panel surface | `--surface` | `#ffffff` | Header, footer, drawers, proposal cards |
| Secondary surface | `--surface-2` | `#f1f5f9` | Doc bar, secondary buttons, subtle badges |
| Structural hairline | `--border` | `#d5dde8` | Non-interactive card/panel dividers only |
| Interactive control border | `--border-control` | `#64748b` | WCAG SC 1.4.11 (`≥ 3:1`) on inputs, selects, secondary buttons, tabs |
| Primary text | `--text` | `#0f172a` | `≥ 15:1` on white |
| Secondary text | `--text-secondary` | `#334155` | `≥ 10:1` on white |
| Muted metadata | `--muted` | `#475569` | `≥ 7:1` on white |
| Primary action | `--primary` / `--primary-hover` | `#2563eb` / `#1d4ed8` | Document sync, review trigger, focus ring |
| Primary ink & soft fill | `--primary-ink` / `--primary-soft` / `--primary-border` | `#1d4ed8` / `#eff6ff` / `#3b82f6` | Active pills, checked cards, selection bar |
| Apply / success | `--success` / `--success-hover` / `--success-ink` / `--success-bg` | `#15803d` / `#166534` / `#166534` / `#dcfce7` | Proposal apply CTAs, insertion highlights |
| Danger / deletion | `--danger-ink` / `--danger-bg` / `--danger-border` | `#991b1b` / `#fee2e2` / `#dc2626` | Errors, destructive confirmations, deletion redline |
| Warning / pending | `--warn-ink` / `--warn-bg` / `--warn-border` | `#92400e` / `#fef3c7` / `#d97706` | Document mismatch, inline confirmation, AI questions |

### Contrast & Accessibility Floor
- All body, label, placeholder, and badge text: **WCAG AA `≥ 4.5:1`**.
- All bordered interactive controls (`button`, `input`, `select`, `textarea`): **WCAG SC 1.4.11 `≥ 3.0:1`** (never use `--border` on interactive buttons; use `--border-control` or borderless `.btn-ghost`).
- Full Windows High Contrast (`@media (forced-colors: active)`) and Reduced Motion (`@media (prefers-reduced-motion: reduce)`) support.

---

## Typography
- **Font stack:** `"Pretendard Variable", "Pretendard", "SUIT", -apple-system, BlinkMacSystemFont, "Segoe UI", "Malgun Gothic", sans-serif`
- **Root size:** `html { font-size: 100%; }` (`16px` base — never shrink root `html` font-size).
- **Floor:** **Minimum UI font size is `0.75rem` (`12px`)**. Never render smaller text anywhere in the sidebar.
- **Scale:**
  - App title (`h1`): `0.9375rem` (`15px`), `700`, `-0.02em`
  - Empty/completion title: `0.875rem` (`14px`), `700`, `text-wrap: balance`
  - Body / diff / card prose: `0.8125rem` (`13px`), `line-height: 1.5–1.58`, `word-break: keep-all; overflow-wrap: anywhere`
  - Controls, badges, metadata, hints: `0.75rem` (`12px`), `font-variant-numeric: tabular-nums` on all counters/timers/PIDs.
- **Monospace (`Consolas`, `"D2Coding"`):** Strictly reserved for file paths, logs, and keyboard shortcut caps (`<code>`).

---

## Layout & Docked Viewport Budget
- **Shell:** Flex column `height: 100vh; overflow: hidden;` with fixed `.header`, scrollable `#mainScroll` (`overflow-y: auto`), and fixed `.footer-wrap`.
- **Chrome discipline:**
  - Once a document is loaded, auxiliary sync links (`#syncOptionsRow`) collapse out of the header (remaining accessible in Settings).
  - `#proposalsStickyHead` stays pinned at the top of `#mainScroll` (`position: sticky`). Search (`#proposalSearchWrap`) collapses behind `#toggleSearchBtn` (`/`) until needed; `#bulkActions` (`모두 반영/거절`) hides while `#selectionActionBar` is active so only one green apply CTA appears at a time.
- **Responsive breakpoint:** `@media (max-width: 399px)` adapts padding, full-width sync CTA, and wrapping dock inputs for `340px–399px` docked widths with zero horizontal overflow and zero mid-word button wrapping (`white-space: nowrap; word-break: keep-all`).
- **List performance:** Proposal cards use `contain: layout style; content-visibility: auto; contain-intrinsic-size: auto 155px;`, and checkbox selection updates DOM in place (`syncSelectionDom`) without replacing `#proposalList.innerHTML`.

---

## Core Components & Interaction Patterns
- **Buttons:** Primary (`.btn-primary`), Apply/Success (`.btn-success`), Secondary bordered (`.btn-secondary`), Borderless ghost (`.btn-ghost`), Danger ghost (`.btn-danger-ghost`). Minimum touch/click target `24×24px` (icon/checkbox wrappers) and `28–32px` height for buttons.
- **Drawers:** Single-open top drawers (`#settingsDrawer`, `#helpDrawer`, `#exceptionsDrawer`) with `aria-expanded`, `aria-controls`, and `Esc` dismissal.
- **Safety & Recovery:**
  - Inline two-step confirmation (`#bulkConfirmBar`, `#attachConfirmBar`, etc.) for bulk actions (`≥ 5` items or destructive operations).
  - Footer-anchored toast (`#alertBox`) with optional 1-click Undo (`되돌리기` / `실행 취소`) for rejections and exception registration.
- **Category Badges & Filter Strip:** `replace` proposals are auto-classified into `수치·날짜` (`#fef3c7`/`#92400e`), `문장·내용` (`#dbeafe`/`#1e3a8a`), `용어·오탈자` (`#ccfbf1`/`#115e59`), `기호·단위` (`#ede9fe`/`#5b21b6`), `띄어쓰기` (`#e2e8f0`/`#334155`), and non-replace `서식·구조` (`#e0e7ff`/`#3730a3`) — all `≥ 7.0:1` WCAG AAA. Filter chips wrap cleanly inside `.cat-filter-row` so every category stays 1-click reachable on desktop without horizontal scrolling, and `전체 선택` scopes strictly to the active category + search query.
- **Redline Diffs & Unified Change Notes:** Inline word/number LCS diff for minor edits; stacked Before/After blocks for heavy rewrites; a single unified `.proposal-reason` explanation line in consistent polite Korean (`~했습니다.`) covering both AI reasons and automatic notes for invisible/look-alike Unicode symbols (`～→∼`, `․→·`) and special HWP whitespace.
- **Keyboard Workflow:** `/` search, `J`/`K` card navigation, `X` toggle checkbox, `Enter` locate in Hangul, `Ctrl+Enter` submit review/save edit, `Esc` dismiss active layer.

---

## Copy & Localization Rules
- Primary language: polite, direct Korean (`~해 주세요`, `~했습니다`).
- Never surface raw internal identifiers (`s3/p7/n5`, raw `fetch failed`) to non-developer users; format paragraph/table refs into readable Korean (`8번째 문단 · 표/칸 6`) and keep technical refs in `title` tooltips only.
