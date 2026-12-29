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
| Neutral tint | `--surface-3` | `#e2e8f0` | Neutral hover fill, count and extension tags |
| Structural hairline | `--border` | `#d5dde8` | Non-interactive card/panel dividers only |
| Interactive control border | `--border-control` | `#64748b` | WCAG SC 1.4.11 (`≥ 3:1`) on inputs, selects, secondary buttons, tabs |
| Primary text | `--text` | `#0f172a` | `≥ 15:1` on white |
| Text on filled color | `--on-fill` | `#ffffff` | Label on any solid button, tab, or chip fill |
| Secondary text | `--text-secondary` | `#334155` | `≥ 10:1` on white |
| Muted metadata | `--muted` | `#475569` | `≥ 7:1` on white |
| Primary action | `--primary` / `--primary-hover` | `#2563eb` / `#1d4ed8` | Document sync, review trigger, focus ring |
| Primary ink & soft fill | `--primary-ink` / `--primary-soft` / `--primary-border` | `#1d4ed8` / `#eff6ff` / `#3b82f6` | Active pills, checked cards, selection bar |
| Apply / success | `--success` / `--success-hover` / `--success-ink` / `--success-bg` | `#15803d` / `#166534` / `#166534` / `#dcfce7` | Proposal apply CTAs, insertion highlights |
| Danger / deletion | `--danger-ink` / `--danger-bg` / `--danger-border` | `#991b1b` / `#fee2e2` / `#dc2626` | Errors, destructive confirmations, deletion redline |
| Warning / pending | `--warn-ink` / `--warn-bg` / `--warn-border` | `#92400e` / `#fef3c7` / `#d97706` | Document mismatch, inline confirmation, AI questions |
| Primary tints | `--primary-wash` / `--primary-tint` / `--primary-ink-strong` | `#f8fbff` / `#dbeafe` / `#1e3a8a` | Selected or located card fill / expanded and hover fill / text on those tints |
| Soft state surfaces | `--success-soft` / `--danger-soft` / `--warn-soft` | `#f0fdf4` / `#fef2f2` / `#fffbeb` | Alert, banner, and confirmation panel backgrounds; use the `-bg` token for badges and diffs |
| Diff text | `--success-ink-strong` / `--danger-ink-strong` | `#14532d` / `#7f1d1d` | Text on the insertion / deletion blocks |
| Tool accent | `--accent-tint` / `--accent-border` / `--accent-ink` | `#e0e7ff` / `#4f46e5` / `#3730a3` | Active utility tools (`묶음`/`예외`/`검색`), group badges |

**Category colors** are not global tokens. Each category has one `--cat-*` block in `ui/styles.css` (`.cat-chip[data-cat="…"], .badge-cat-…`) that drives the chip (rest, hover, active) and the matching card badge. Add or recolor a category only there.

**Shared values, separate roles:** use a token by its role, not because the hex matches. One-off values (tray and tree backgrounds, shadows, status dots) stay literal until the same role appears three times.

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
  - `#proposalsStickyHead` stays pinned at the top of `#mainScroll` (`position: sticky`). Search (`#proposalSearchWrap`) collapses behind `#toggleSearchBtn` (`/`) until needed; `#bulkActions` (`모두 반영/거절`, or `보이는 N건 반영/거절` while a filter or search hides items), `#revertBulkActions` (`모두 되돌리기/다시 열기` on the applied and rejected tabs) and `#selectionActionBar` (`선택 N건 반영/선택 거절`) share the exact same top-right slot in `.tabs-bar` so the reflect CTA never shifts position when items are checked. Bulk actions only touch visible proposals; hidden checked items always need a confirm that states their count.
- **Zoomed or short windows:** Below `320px` wide (only reachable by zooming) or `480px` tall, `#proposalsStickyHead` stops sticking so the list keeps its space.
- **Forced colors:** Selected controls use `Highlight`/`HighlightText` with `forced-color-adjust: none`. Add any new selectable control to that list in `ui/styles.css`.
- **Text enlargement:** `.header-top` and `.header-actions` wrap instead of overlapping when text is enlarged (checked at 200%) or the AI status label is long.
- **Responsive breakpoint:** `@media (max-width: 399px)` adapts padding, full-width sync CTA, and wrapping dock inputs for `340px–399px` docked widths with zero horizontal overflow and zero mid-word button wrapping (`white-space: nowrap; word-break: keep-all`).
- **List performance:** Proposal cards use `contain: layout style; content-visibility: auto; contain-intrinsic-size: auto 155px;`, and checkbox selection updates DOM in place (`syncSelectionDom`) without replacing `#proposalList.innerHTML`.

---

## Core Components & Interaction Patterns
- **Buttons:** Primary (`.btn-primary`), Apply/Success (`.btn-success`), Secondary bordered (`.btn-secondary`), Borderless ghost (`.btn-ghost`), Danger ghost (`.btn-danger-ghost`). Minimum touch/click target `24×24px` (icon/checkbox wrappers) and `28–32px` height for buttons.
- **Drawers:** Single-open top drawers (`#settingsDrawer`, `#helpDrawer`, `#exceptionsDrawer`) with `aria-expanded`, `aria-controls`, and `Esc` dismissal.
- **Safety & Recovery:**
  - Inline two-step confirmation (`#bulkConfirmBar`, `#attachConfirmBar`, etc.) for bulk actions (`≥ 5` items or destructive operations).
  - Before/after rows carry a leading `전` / `후` text label (`.diff-side`), never color alone.
  - Repeated card buttons keep the short visible label and append their target in the accessible name (`반영, 제안 #3`), via `ariaFor()`.
  - Focus survives re-renders: the same control, else the same card, else the card now in that position. Drawers and inline confirms return focus to their opener.
  - The locate button (`한글에서 위치 보기`, plus `n/N` on grouped cards) is always the first item of the card's bottom-left action row, followed by `표기 예외`.
  - Footer-anchored toast (`#alertBox`) with optional 1-click Undo (`되돌리기` / `실행 취소`) for applies, rejections and exception registration. Partial bulk failures keep the toast open with the failed numbers, and each failed card shows its reason (`.proposal-failure`).
- **Focused Review Presets & Scope Chips:** Presets (`전체 점검`, `표·수치 점검`, `자료 대조`, `오탈자·문체`, `논리·간결화`, `공문서 격식`) auto-configure `.focus-chip` toggles (`수치·표 계산`, `문장·논리`, `용어·오탈자`, `기호·단위`, `띄어쓰기·문법`); subsets inject explicit include/exclude constraints into the AI review prompt so unselected categories are suppressed.
- **3-Tier Color-Coded Proposal Header:** Status tabs (`대기`/`반영`/`거절`/`메모`) live in a segmented slate tray with semantic active fills (blue/green/slate/amber); utility tools (`묶음`/`예외`/`검색`) sit inside a distinct `#edf2f8` toolbar strip with indigo active accents; and multi-select category filter chips (`전체`, `수치·날짜` `#fef3c7`/`#92400e`, `문장·내용` `#dbeafe`/`#1e3a8a`, `용어·오탈자` `#ccfbf1`/`#115e59`, `기호·단위` `#ede9fe`/`#5b21b6`, `띄어쓰기` `#e2e8f0`/`#334155`, `서식·구조` `#e0e7ff`/`#3730a3`) match card badge colors, toggle independently, and reset via `전체`.
- **Memos are plain text:** Memo cards show `.memo-text` directly on the card. The diff box is reserved for proposed changes, so a memo never looks like an edit to apply.
- **Unified Stacked Diffs & Change Notes:** All `replace` proposals render as clean stacked Before (soft red) / After (soft green) blocks without `변경 전`/`변경 후` prefix labels, softly highlighting partial token changes inside longer sentences; a single unified `.proposal-reason` explanation line in consistent polite Korean (`~했습니다.`) covers both AI reasons and automatic notes for invisible/look-alike Unicode symbols (`～→∼`, `․→·`) and special HWP whitespace.
- **Keyboard Workflow:** `/` search, `J`/`K` card navigation, `X` toggle checkbox (single-key shortcuts can be turned off in the help drawer), `Enter` on a focused card locates in Hangul, `Ctrl+Enter` submit review/save edit, `Esc` dismiss active layer.

---

## Copy & Localization Rules
- Primary language: polite, direct Korean (`~해 주세요`, `~했습니다`).
- Never surface raw internal identifiers (`s3/p7/n5`, raw `fetch failed`) to non-developer users; format paragraph/table refs into readable Korean (`8번째 문단 · 표/칸 6`) and keep technical refs in `title` tooltips only.
