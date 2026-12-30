import { classifyProposalCategory } from './proposal-category.js';
import { createMultiView } from './multi.js';

const $ = (id) => document.getElementById(id);

const SVG_CLOSE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const SVG_FOLDER = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>';
const SVG_CHEVRON_RIGHT = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
const SVG_CHEVRON_DOWN = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const SVG_CHECK_CIRCLE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
const SVG_DOC_CHECK = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="m9 15 2 2 4-4"/></svg>';

const SYNC_METHOD_LABELS = {
  'direct-copy-hwpx': '원본 직접 불러옴',
  'hidden-hwp-to-hwpx': '.hwp 변환 불러옴',
  'block-export-hwpx': '열린 본문 불러옴',
  'manual-upload': '파일 직접 열기',
};

const TYPE_LABELS = {
  replace: '문장 수정',
  insert: '문단 추가',
  delete: '문단 삭제',
  delete_paragraphs: '문단 삭제',
  move_paragraphs: '문단 이동',
  format: '서식 변경',
  restyle: '스타일/서식',
  table: '표 추가',
  table_edit: '표 편집',
  figure: '그림',
  toc: '차례',
  page_layout: '쪽 구성',
};

const PROPOSAL_CATEGORIES = [
  { id: 'number', label: '수치·날짜', badgeClass: 'badge-cat-number' },
  { id: 'sentence', label: '문장·내용', badgeClass: 'badge-cat-sentence' },
  { id: 'word', label: '용어·오탈자', badgeClass: 'badge-cat-word' },
  { id: 'symbol', label: '기호·단위', badgeClass: 'badge-cat-symbol' },
  { id: 'spacing', label: '띄어쓰기', badgeClass: 'badge-cat-spacing' },
  { id: 'structure', label: '서식·구조', badgeClass: 'badge-cat-structure' },
];
const PROPOSAL_CATEGORY_MAP = new Map(PROPOSAL_CATEGORIES.map((c) => [c.id, c]));

function getProposalBadgeInfo(p) {
  if (!p) return { label: '문장 수정', badgeClass: 'badge-type' };
  if (p.type !== 'replace') {
    return { label: TYPE_LABELS[p.type] || p.type, badgeClass: 'badge-cat-structure' };
  }
  const cat = PROPOSAL_CATEGORY_MAP.get(classifyProposalCategory(p));
  return cat ? { label: cat.label, badgeClass: cat.badgeClass } : { label: '문장 수정', badgeClass: 'badge-type' };
}

const ALL_FOCUS_IDS = ['numbers', 'sentence', 'word', 'symbol', 'spacing'];
const FOCUS_LABELS = {
  numbers: '수치·표 계산',
  sentence: '문장·논리',
  word: '용어·오탈자',
  symbol: '기호·단위',
  spacing: '띄어쓰기·문법',
};

const AI_PROVIDER_FALLBACK = [
  {
    id: 'codex',
    label: 'Codex (ChatGPT)',
    shortLabel: 'Codex',
    loginHint: 'ChatGPT 구독 계정 (codex login · API 키 미사용)',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    defaultEffort: 'medium',
    models: [
      { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6-astra', label: 'GPT-6-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6-sol', label: 'GPT-6-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'medium' },
      { id: 'gpt-6-luna', label: 'GPT-6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
      { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
    ],
  },
  {
    id: 'claude-code',
    label: 'Claude (Claude Code)',
    shortLabel: 'Claude',
    loginHint: 'Claude 구독 계정 (claude auth login · API 키 미사용)',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    models: [
      { id: 'fable', label: 'Fable 최신 (자동)' },
      { id: 'opus', label: 'Opus 최신 (자동)' },
      { id: 'sonnet', label: 'Sonnet 최신 (자동)' },
      { id: 'haiku', label: 'Haiku 최신 (자동)' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    ],
  },
  {
    id: 'antigravity',
    label: 'Gemini (Antigravity)',
    shortLabel: 'Gemini',
    loginHint: 'Google Antigravity 로그인 (agy · Gemini·Antigravity 모델)',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    models: [
      { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
      { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
      { id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro' },
      { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
    ],
  },
];

const EFFORT_LABELS = {
  '': '추론: 기본',
  low: '추론: 낮음',
  medium: '추론: 보통',
  high: '추론: 높음',
  xhigh: '추론: 매우 높음',
  max: '추론: 최대',
  ultra: '추론: 울트라',
};

const state = {
  hwp: null,
  session: null,
  codex: null,
  aiProviders: AI_PROVIDER_FALLBACK,
  aiSettings: null,
  settingsDraftProvider: 'codex',
  settingsDraftProfiles: {},
  core: null,
  dock: { enabled: true, side: 'right', width: 440 },
  doc: null,
  requests: [],
  proposals: [],
  memos: [],
  attachments: [],
  exceptions: [],
  groupDuplicates: true,
  expandedGroups: new Set(),
  selectedPids: new Set(),
  proposalFailures: new Map(), // pid → { action, reason, status, editedAt }
  groupLocateCursor: new Map(),
  proposalQuery: '',
  categoryFilters: new Set(),
  searchOpen: false,
  selectedAids: new Set(),
  knownAids: new Set(),
  attachExtFilter: 'all',
  attachCollapsedDirs: new Set(),
  folderScan: null,
  editingProposal: null,
  editDrafts: new Map(), // 실행 중에만 문서·제안별 초안을 보관한다.
  activity: [],
  filter: 'pending',
  scope: 'document', // 'document' | 'selection'
  selection: null,   // { text, matched, target, charCount, lineCount }
  selectedInstanceIndex: 0,
  busy: false,
  busyProposal: null, // { pid, action }
  locatedPid: null,
  pollFailCount: 0,
  lastAnnouncedReqKey: '',
  hwpPendingDismissedAt: 0, // 사용자가 닫은 미반영 알림의 시각
  dismissedSummaryRid: null,
  composerExpandedOverride: null, // null (auto) | true | false
  activePresetId: '',
  focusCategories: new Set(ALL_FOCUS_IDS),
  lastPresetPrompt: '',
  lastSubmittedInstruction: '',
  lastSubmission: null, // 마지막으로 보낸 요청 { docId, docName, attachmentNames, payload, rid }
  settingsHydrated: false,
  requestStartMap: new Map(), // rid -> ms timestamp
  app: null,
  update: null,
  dismissedUpdateVersion: '',
};

const PREFS_KEY = 'hwp_ai_sidebar_prefs_v1';
function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p.applyMode === 'replace' || p.applyMode === 'reload') $('applyModeSelect').value = p.applyMode;
    if (typeof p.tracked === 'boolean') $('trackedCheck').checked = p.tracked;
    if (typeof p.highlight === 'boolean') $('highlightCheck').checked = p.highlight;
    if (typeof p.saveFirst === 'boolean') $('saveFirstCheck').checked = p.saveFirst;
    if (typeof p.singleKeys === 'boolean') $('singleKeysCheck').checked = p.singleKeys;
    if (typeof p.groupDuplicates === 'boolean') state.groupDuplicates = p.groupDuplicates;
  } catch {}
}
function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      applyMode: $('applyModeSelect')?.value || 'replace',
      tracked: Boolean($('trackedCheck')?.checked),
      highlight: $('highlightCheck').checked,
      saveFirst: Boolean($('saveFirstCheck')?.checked),
      groupDuplicates: Boolean(state.groupDuplicates),
      singleKeys: $('singleKeysCheck').checked,
    }));
  } catch {}
}

function announceStatus(msg) {
  const el = $('statusAnnouncer');
  if (!el || !msg) return;
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = msg; });
}

const renderCache = {
  codexLogsSig: null,
  aiModelsSig: null,
  aiEffortsSig: null,
  folderPickerSig: null,
  attachFilterSig: null,
  attachListSig: null,
  activitySig: null,
  proposalsSig: null,
  categoryFilterSig: null,
  instancesSig: null,
  exceptionsSig: null,
};

let pollInFlight = false;
let pollQueued = false;
let pollTimer = null;
let elapsedTimer = null;
let alertTimer = null;
let alertActionHandler = null;
let renderedQuestionId = null;
let pendingConfirm = null; // { targetElId, onConfirm, extraAction, opener }
const POLL_INTERVAL_MS = 2000;

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/** 앞에서부터 지금 쓸 수 있는 첫 요소로 키보드 위치를 옮긴다 */
function focusFirst(...els) {
  const el = els.find((x) => x?.isConnected && x !== document.body && !x.disabled && x.checkVisibility());
  // 포커스 둘 곳이 없어 탭으로 돌릴 때는 보던 자리를 떠나지 않는다
  el?.focus({ preventScroll: el === getActiveTab() });
  return el;
}

function getActiveTab() {
  return document.querySelector('#filterTabs .tab.active');
}

function isFocusLost() {
  const el = document.activeElement;
  return !el || el === document.body || el.disabled || !el.checkVisibility();
}

function showAlert(msg, type = 'info', duration = null, action = null) {
  const box = $('alertBox');
  const textEl = $('alertText');
  const actionBtn = $('alertActionBtn');
  const isError = type === 'error';
  const effectiveDuration = duration !== null ? duration : (isError ? 0 : action ? 6500 : 4800);

  textEl.textContent = msg;
  box.className = `alert ${isError ? 'error' : type === 'success' ? 'success' : ''}`;
  box.setAttribute('role', isError ? 'alert' : 'status');
  box.setAttribute('aria-live', isError ? 'assertive' : 'polite');

  if (actionBtn) {
    if (action && action.label && typeof action.onClick === 'function') {
      alertActionHandler = action.onClick;
      actionBtn.textContent = action.label;
      actionBtn.classList.remove('hidden');
    } else {
      const hadFocus = document.activeElement === actionBtn;
      alertActionHandler = null;
      actionBtn.classList.add('hidden');
      if (hadFocus) $('alertCloseBtn').focus();
    }
  }

  box.classList.remove('hidden');
  $('footerWrap')?.classList.add('has-alert');

  clearTimeout(alertTimer);
  alertTimer = null;
  if (effectiveDuration > 0) {
    alertTimer = setTimeout(() => {
      hideAlert();
    }, effectiveDuration);
  }
}

function hideAlert() {
  clearTimeout(alertTimer);
  alertTimer = null;
  alertActionHandler = null;
  const hadFocus = $('alertBox').contains(document.activeElement);
  $('alertActionBtn')?.classList.add('hidden');
  $('alertBox')?.classList.add('hidden');
  $('footerWrap')?.classList.remove('has-alert');
  if (hadFocus) focusFirst(getActiveTab());
}

function hideAllInlineConfirms() {
  pendingConfirm = null;
  for (const id of ['bulkConfirmBar', 'attachConfirmBar', 'codexStopConfirm', 'presetConflictBar', 'cancelReqConfirm', 'transferConfirm', 'allowShellConfirm', 'storageConfirm', 'reviewOpenConfirm', 'multiConfirm']) {
    const el = $(id);
    if (el) {
      el.classList.add('hidden');
      el.innerHTML = '';
    }
  }
}

/** 확인창을 닫고 창을 연 버튼으로 키보드 위치를 돌려준다 */
function closeInlineConfirm() {
  const { opener, back } = pendingConfirm || {};
  hideAllInlineConfirms();
  back?.();
  focusFirst(opener, getActiveTab());
}

function showInlineConfirm({ containerId, message, confirmLabel, confirmBtnClass = 'btn-primary', danger = false, extraAction = null, details = [], opener: openerEl = null, onConfirm }) {
  const opener = openerEl || pendingConfirm?.opener || document.activeElement;
  const prevBack = pendingConfirm?.back;
  hideAllInlineConfirms();
  const box = $(containerId);
  if (!box) return;

  pendingConfirm = { targetElId: containerId, onConfirm, extraAction, opener };
  box.className = `inline-confirm${danger ? ' danger' : ''}`;
  box.innerHTML = `
    <span class="inline-confirm-msg">${escapeHtml(message)}</span>
    ${details.length ? `<dl class="inline-confirm-details">${details.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>` : ''}
    <div class="inline-confirm-btns">
      ${extraAction ? `<button type="button" class="btn btn-xs btn-secondary inline-confirm-extra">${escapeHtml(extraAction.label)}</button>` : ''}
      <button type="button" class="btn btn-xs ${confirmBtnClass} inline-confirm-ok">${escapeHtml(confirmLabel)}</button>
      <button type="button" class="btn btn-xs btn-ghost inline-confirm-cancel">취소</button>
    </div>
  `;
  const release = holdListPosition();
  box.classList.remove('hidden');

  box.querySelector('.inline-confirm-ok')?.addEventListener('click', async () => {
    const fn = onConfirm;
    closeInlineConfirm();
    await fn?.();
  });
  box.querySelector('.inline-confirm-extra')?.addEventListener('click', async () => {
    const fn = extraAction?.onClick;
    closeInlineConfirm();
    await fn?.();
  });
  box.querySelector('.inline-confirm-cancel')?.addEventListener('click', closeInlineConfirm);
  // 낮은 창에서는 확인창이 화면 밖에 열려 그리로 옮겨 가므로, 닫을 때 보던 카드로 돌아온다
  const from = $('mainScroll').scrollTop;
  box.querySelector('.inline-confirm-ok')?.focus();
  const moved = Math.abs($('mainScroll').scrollTop - from) > 1;
  pendingConfirm.back = prevBack || (moved ? release : null);
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok || (data && data.ok === false)) {
    const err = new Error((data && data.error) || `요청 실패 (${res.status})`);
    err.code = data?.code || '';
    err.payload = data;
    throw err;
  }
  return data;
}

function fmtTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function fmtShortTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

function fmtElapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtSize(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

function fileExtBadge(name) {
  const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || ''));
  return m ? m[1].toUpperCase() : 'FILE';
}

function fileExtLower(name) {
  const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || ''));
  return m ? `.${m[1].toLowerCase()}` : '';
}

function formatRefLabel(ref) {
  if (!ref) return '';
  const s = String(ref);
  const nm = /^s(\d+)\/p(\d+)((?:\/n\d+)+)$/.exec(s);
  if (nm) {
    const nums = nm[3].slice(1).split('/').map((part) => Number(part.slice(1)) + 1);
    return `${Number(nm[2]) + 1}번째 문단 · 표/칸 ${nums.join('-')}`;
  }
  const m = /^s(\d+)\/p(\d+)$/.exec(s);
  if (m) return Number(m[1]) > 0 ? `${Number(m[1]) + 1}구역 · ${Number(m[2]) + 1}번째 문단` : `${Number(m[2]) + 1}번째 문단`;
  const tm = /^s(\d+)\/t(\d+)\/r(\d+)\/c(\d+)/.exec(s);
  if (tm) return `표 ${Number(tm[2]) + 1} (${Number(tm[3]) + 1}행 ${Number(tm[4]) + 1}열)`;
  return s;
}

function getActiveHwpInstance() {
  const list = state.hwp?.instances || [];
  if (!list.length) return null;
  if (state.selectedInstanceIndex < 0 || state.selectedInstanceIndex >= list.length) {
    state.selectedInstanceIndex = 0;
  }
  return list[state.selectedInstanceIndex] || list[0];
}

function normalizePathKey(p) {
  return String(p || '').trim().replace(/\//g, '\\').toLowerCase();
}

function isDocumentMismatched() {
  const inst = getActiveHwpInstance();
  const sess = state.session;
  if (!inst || !sess?.docId || sess.syncMethod === 'manual-upload') return false;
  if (sess.sourcePath && inst.docPath) {
    return normalizePathKey(sess.sourcePath) !== normalizePathKey(inst.docPath);
  }
  if (sess.sourceName && inst.docName) {
    return sess.sourceName.toLowerCase() !== inst.docName.toLowerCase();
  }
  return false;
}

let captureSequence = 0;

function selectionWindowKey() {
  const inst = getActiveHwpInstance();
  return inst ? JSON.stringify([inst.hwnd, inst.docId, normalizePathKey(inst.docPath || inst.docName)]) : '';
}

function clearCapturedSelection() {
  captureSequence++;
  state.selection = null;
  $('selectionPreview').textContent = '';
  if (pendingConfirm?.targetElId === 'transferConfirm') hideAllInlineConfirms();
}

function setDocumentSession(next) {
  const previous = state.session;
  state.session = next;
  if (previous?.docId === next?.docId && previous?.syncedAt === next?.syncedAt) return;

  // 처음 불러오기 전에 가져온 선택만 같은 한글 문서에서 이어 쓴다.
  const selection = state.selection;
  if (selection && !previous?.docId && next?.docId && next.syncMethod !== 'manual-upload'
      && selection.windowKey && selection.windowKey === selectionWindowKey() && !isDocumentMismatched()
      && (!next.hwnd || next.hwnd === getActiveHwpInstance()?.hwnd)) {
    selection.source = { docId: next.docId, syncedAt: next.syncedAt };
  } else {
    clearCapturedSelection();
  }
  state.lastSubmission = null;
  state.lastSubmittedInstruction = '';
  resetDocViewState();
  if (next?.syncMethod === 'manual-upload') state.scope = 'document';
}

function getLatestRequest() {
  const reqs = state.requests || [];
  return reqs.length ? reqs[reqs.length - 1] : null;
}

function isRequestRunning(req = getLatestRequest()) {
  if (!req) return false;
  return ['pending', 'working', 'waiting', 'awaiting_answer', 'queued'].includes(req.status);
}

function getProviderInfo(providerId) {
  const list = Array.isArray(state.aiProviders) && state.aiProviders.length ? state.aiProviders : AI_PROVIDER_FALLBACK;
  return list.find((p) => p.id === providerId) || list[0] || AI_PROVIDER_FALLBACK[0];
}

function getActiveProviderId() {
  return state.codex?.provider || state.aiSettings?.provider || 'codex';
}

function getSavedProfile(providerId) {
  const info = getProviderInfo(providerId);
  const fromSettings = state.aiSettings?.profiles?.[providerId];
  if (fromSettings) {
    return {
      model: String(fromSettings.model || '').trim(),
      effort: fromSettings.effort != null ? String(fromSettings.effort) : info.defaultEffort,
      cliPath: String(fromSettings.cliPath || '').trim(),
    };
  }
  if (state.codex?.provider === providerId) {
    return {
      model: String(state.codex.model || '').trim(),
      effort: state.codex.effort != null ? String(state.codex.effort) : info.defaultEffort,
      cliPath: String(state.codex.cliPath || '').trim(),
    };
  }
  return { model: '', effort: info.defaultEffort, cliPath: '' };
}

/** 지금 고른 AI·모델·추론 강도. 새 요청과 다시 요청이 함께 쓴다 */
function getCurrentAiChoice() {
  const provider = getActiveProviderId();
  const draft = state.settingsDraftProfiles[provider];
  const saved = getSavedProfile(provider);
  const live = state.codex?.provider === provider ? state.codex : null;
  if (draft) return { provider, model: String(draft.model || '').trim(), effort: String(draft.effort ?? '').trim() };
  return {
    provider,
    model: live ? String(live.model || saved.model || '').trim() : saved.model,
    effort: live ? String(live.effort ?? saved.effort ?? '').trim() : saved.effort,
  };
}

/** 요청을 맡은 AI. 기록이 없는 요청은 지금 고른 AI로 본다 */
function getRequestProviderId(req) {
  return req?.options?.runSettings?.kind || getActiveProviderId();
}

/** 처리 중으로 남았지만 지금 연결된 AI가 맡을 수 없는 요청인가. 질문에 답을 기다리는 요청은 뺀다 */
function isWrongRunner(req) {
  return ['pending', 'queued', 'working'].includes(req?.status) && getRequestProviderId(req) !== getActiveProviderId();
}

function getDraftProfile(providerId) {
  if (state.settingsDraftProfiles[providerId]) {
    return state.settingsDraftProfiles[providerId];
  }
  const saved = getSavedProfile(providerId);
  const info = getProviderInfo(providerId);
  const knownIds = new Set((info.models || []).map((m) => m.id));
  return {
    model: saved.model,
    effort: saved.effort,
    cliPath: saved.cliPath || '',
    customMode: Boolean(saved.model && !knownIds.has(saved.model)),
    cliPathOpen: Boolean(saved.cliPath),
  };
}

function captureCurrentSettingsDraft() {
  const providerId = state.settingsDraftProvider || getActiveProviderId();
  const modelSel = $('aiModelSelect');
  const customInput = $('codexModelInput');
  const effortSel = $('codexEffortSelect');
  const cliInput = $('aiCliPathInput');
  const cliRow = $('aiCliPathRow');
  if (!modelSel || !effortSel) return;
  const customMode = modelSel.value === '__custom__';
  const model = customMode ? String(customInput?.value || '').trim() : String(modelSel.value || '').trim();
  const effort = String(effortSel.value || '').trim();
  const cliPath = String(cliInput?.value || '').trim();
  const cliPathOpen = Boolean(cliPath) || (cliRow ? !cliRow.classList.contains('hidden') : false);
  state.settingsDraftProfiles[providerId] = { model, effort, cliPath, customMode, cliPathOpen };
}

function getSelectedSettingsFormValues() {
  const provider = state.settingsDraftProvider || getActiveProviderId();
  const modelSel = $('aiModelSelect');
  const customInput = $('codexModelInput');
  const effortSel = $('codexEffortSelect');
  const cliInput = $('aiCliPathInput');
  const customMode = modelSel?.value === '__custom__';
  const model = customMode
    ? String(customInput?.value || '').trim()
    : String(modelSel?.value || '').trim();
  const effort = String(effortSel?.value ?? '').trim();
  const cliPath = String(cliInput?.value ?? '').trim();
  return { provider, model, effort, cliPath };
}

function renderAiSettingsPanel({ forceValues = false } = {}) {
  const activeProvider = getActiveProviderId();
  const activeInfo = getProviderInfo(activeProvider);
  const draftProvider = state.settingsDraftProvider || activeProvider;
  const draftInfo = getProviderInfo(draftProvider);

  // 현재 실행 중 배지
  const badge = $('aiActiveBadge');
  if (badge) {
    const st = state.codex?.status;
    const statusText = st === 'running' ? '실행 중' : st === 'starting' ? '시작 중' : st === 'login' ? '로그인 대기' : st === 'error' ? '오류' : '중지됨';
    badge.textContent = `${activeInfo.shortLabel} ${statusText}`;
    badge.className = `ai-active-badge${st === 'error' ? ' is-error' : !['running', 'starting', 'login'].includes(st) ? ' is-stopped' : ''}`;
  }

  // 프로바이더 선택 버튼
  const toggle = $('aiProviderToggle');
  if (toggle) {
    for (const btn of toggle.querySelectorAll('.provider-btn')) {
      const isSelected = btn.dataset.provider === draftProvider;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-checked', String(isSelected));
      btn.tabIndex = isSelected ? 0 : -1;
    }
  }

  // 로그인 안내
  const hint = $('aiProviderHint');
  if (hint) {
    const failed = state.codex?.status === 'error' && state.codex.provider === draftProvider && state.codex.lastError;
    const loggingIn = state.codex?.status === 'login' && state.codex.provider === draftProvider;
    hint.textContent = loggingIn
      ? `브라우저에서 ${draftInfo.shortLabel} 로그인을 마쳐 주세요. 끝나면 자동으로 연결됩니다.`
      : failed || draftInfo.loginHint || '';
    hint.classList.toggle('is-error', Boolean(failed));
  }

  // CLI 자동 감지 상태 및 경로 입력란
  const draft = getDraftProfile(draftProvider);
  const detectText = $('aiCliDetectText');
  const cliPathRow = $('aiCliPathRow');
  const cliPathInput = $('aiCliPathInput');
  const cliToggleBtn = $('aiCliPathToggleBtn');
  const det = draftInfo.detectedCli;
  if (detectText) {
    if (det?.found) {
      detectText.textContent = `감지됨: ${det.sourceLabel}`;
      detectText.className = 'cli-detect-text is-found';
      detectText.title = det.command || det.sourceLabel;
    } else if (det) {
      detectText.textContent = det.sourceLabel || '실행 파일을 찾지 못했습니다';
      detectText.className = 'cli-detect-text is-missing';
      detectText.title = det.command || det.sourceLabel || '';
    } else {
      detectText.textContent = '자동 감지 사용 중';
      detectText.className = 'cli-detect-text';
      detectText.title = '';
    }
  }
  if (cliPathRow && cliPathInput) {
    const showCliInput = Boolean(draft.cliPathOpen || draft.cliPath || (det && !det.found));
    cliPathRow.classList.toggle('hidden', !showCliInput);
    if (cliToggleBtn) {
      cliToggleBtn.setAttribute('aria-expanded', String(showCliInput));
      cliToggleBtn.textContent = showCliInput ? '경로 숨기기' : '경로 지정';
    }
    if (forceValues || document.activeElement !== cliPathInput) {
      cliPathInput.value = draft.cliPath || '';
    }
  }

  // 모델 목록 & 드롭다운 갱신
  const modelSel = $('aiModelSelect');
  const customRow = $('customModelRow');
  const customInput = $('codexModelInput');
  const effortSel = $('codexEffortSelect');
  const models = Array.isArray(draftInfo.models) ? draftInfo.models : [];
  const knownIds = new Set(models.map((m) => m.id));

  if (modelSel) {
    const modelsSig = JSON.stringify([draftProvider, models.map((m) => [m.id, m.label || ''])]);
    if (renderCache.aiModelsSig !== modelsSig) {
      renderCache.aiModelsSig = modelsSig;
      const optionsHtml = [
        '<option value="">모델: 기본 (자동)</option>',
        ...models.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label || m.id)}</option>`),
        '<option value="__custom__">직접 입력...</option>',
      ].join('');
      modelSel.innerHTML = optionsHtml;
      forceValues = true;
    }

    if (forceValues || document.activeElement !== modelSel) {
      if (draft.customMode || (draft.model && !knownIds.has(draft.model))) {
        modelSel.value = '__custom__';
        customRow?.classList.remove('hidden');
        if (customInput && (forceValues || document.activeElement !== customInput)) {
          customInput.value = draft.model || '';
        }
      } else {
        modelSel.value = draft.model || '';
        customRow?.classList.add('hidden');
        if (customInput && forceValues) customInput.value = '';
      }
    }
  }

  // 추론 강도 목록 (프로바이더 + 선택된 모델별 허용 강도 반영)
  if (effortSel) {
    const chosenModelId = modelSel?.value === '__custom__'
      ? String(customInput?.value || '').trim()
      : String(modelSel?.value || '').trim();
    const modelObj = models.find((m) => m.id === chosenModelId);
    const allowedEfforts = Array.isArray(modelObj?.efforts) && modelObj.efforts.length
      ? modelObj.efforts
      : (Array.isArray(draftInfo.efforts) && draftInfo.efforts.length ? draftInfo.efforts : ['low', 'medium', 'high']);

    const effortsSig = JSON.stringify([draftProvider, chosenModelId, allowedEfforts]);
    if (renderCache.aiEffortsSig !== effortsSig) {
      renderCache.aiEffortsSig = effortsSig;
      const opts = [
        '<option value="">추론: 기본</option>',
        ...allowedEfforts.map((ef) => `<option value="${escapeHtml(ef)}">${escapeHtml(EFFORT_LABELS[ef] || `추론: ${ef}`)}</option>`),
      ];
      effortSel.innerHTML = opts.join('');
      forceValues = true;
    }

    let nextEffort = draft.effort != null ? String(draft.effort) : '';
    if (nextEffort && !allowedEfforts.includes(nextEffort)) {
      nextEffort = (modelObj?.defaultEffort && allowedEfforts.includes(modelObj.defaultEffort))
        ? modelObj.defaultEffort
        : allowedEfforts[0] || '';
      state.settingsDraftProfiles[draftProvider] = { ...draft, effort: nextEffort };
    }
    if (forceValues || document.activeElement !== effortSel) {
      effortSel.value = nextEffort;
    }
  }

  // 재시작/전환 버튼 라벨
  const restartBtn = $('codexRestartBtn');
  if (restartBtn && !restartBtn.disabled) {
    const isRunningOrStarting = state.codex?.status === 'running' || state.codex?.status === 'starting';
    if (draftProvider !== activeProvider) {
      restartBtn.textContent = `${draftInfo.shortLabel}로 전환`;
    } else if (state.codex?.status === 'login') {
      restartBtn.textContent = '로그인 다시 열기';
    } else if (!isRunningOrStarting) {
      restartBtn.textContent = `${draftInfo.shortLabel} 시작`;
    } else {
      restartBtn.textContent = '실행기 재시작';
    }
  }
}

function hydrateSettingsFromState({ force = false } = {}) {
  const drawer = $('settingsDrawer');
  const isOpen = drawer && !drawer.classList.contains('hidden');
  if (!force && state.settingsHydrated && isOpen) {
    renderAiSettingsPanel({ forceValues: false });
    return;
  }

  const active = document.activeElement;
  const setIfUnfocused = (id, val) => {
    const el = $(id);
    if (!el || val == null) return;
    if (!force && active === el) return;
    el.value = String(val);
  };

  if (state.dock) {
    if (state.dock.side) setIfUnfocused('dockSideSelect', state.dock.side);
    if (state.dock.width) setIfUnfocused('dockWidthInput', state.dock.width);
  }
  if (!state.settingsHydrated) {
    state.settingsDraftProvider = getActiveProviderId();
    state.settingsDraftProfiles = {};
  } else if (force) {
    state.settingsDraftProvider = getActiveProviderId();
  }
  renderAiSettingsPanel({ forceValues: force || !state.settingsHydrated });
  state.settingsHydrated = true;
}

function renderComposerCollapse() {
  const card = $('promptCard');
  const bar = $('composerBar');
  const body = $('composerBody');
  const collapseBtn = $('collapseComposerBtn');
  const toggleBtn = $('composerToggleBtn');
  if (!card || !bar || !body) return;

  const hasDoc = Boolean(state.session?.docId);
  const hasResults = (state.proposals?.length || 0) > 0 || (state.memos?.length || 0) > 0;
  const running = isRequestRunning();
  const canCollapse = !hasDoc || hasResults || running;
  const collapsed = canCollapse && (state.composerExpandedOverride === null ? true : !state.composerExpandedOverride);

  card.classList.toggle('is-collapsed', collapsed);
  bar.classList.toggle('hidden', !collapsed);
  body.classList.toggle('hidden', collapsed);
  if (collapseBtn) collapseBtn.classList.toggle('hidden', !canCollapse || collapsed);
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleBtn.textContent = hasDoc ? '새 검토 펼치기' : '검토 옵션 미리보기';
  }

  if (collapsed) {
    if (!hasDoc) {
      $('composerSummaryText').textContent = '문서를 불러온 뒤 검토 지시를 입력할 수 있습니다';
    } else {
      const pShort = getProviderInfo(getActiveProviderId()).shortLabel;
      const scopeLabel = state.scope === 'selection' ? '선택 영역' : '문서 전체';
      const focusPart = getFocusSummaryLabel(true);
      const attCount = state.selectedAids.size;
      const attPart = attCount ? ` · 참고 ${attCount}건` : '';
      const instr = ($('instructionInput')?.value || state.lastSubmittedInstruction || '').trim();
      const snippet = instr ? ` · ${instr.slice(0, 22)}${instr.length > 22 ? '…' : ''}` : '';
      $('composerSummaryText').textContent = `${pShort} · ${scopeLabel}${focusPart ? ` · ${focusPart}` : ''}${attPart}${snippet}`;
    }
  }
}

function renderHeader() {
  keepListPosition(drawHeader);
  if (isMultiMode()) multiView.render();
}

function drawHeader() {
  if (state.selection && state.selection.windowKey !== selectionWindowKey()) clearCapturedSelection();
  const instances = state.hwp?.instances || [];
  const inst = getActiveHwpInstance();
  const sess = state.session;
  const dot = $('hwpDot');
  const pill = $('sessionStatusPill');
  const mismatch = isDocumentMismatched();
  const isManual = Boolean(sess?.docId && sess.syncMethod === 'manual-upload');

  // 다중 한글 창 선택 드롭다운
  const instRow = $('hwpInstanceRow');
  const instSel = $('hwpInstanceSelect');
  if (instRow && instSel) {
    if (instances.length > 1) {
      instRow.classList.remove('hidden');
      const sig = JSON.stringify([state.selectedInstanceIndex, instances.map((x) => [x.index, x.docName, x.docPath])]);
      if (renderCache.instancesSig !== sig) {
        renderCache.instancesSig = sig;
        instSel.innerHTML = instances
          .map((x, idx) => `<option value="${idx}" ${idx === state.selectedInstanceIndex ? 'selected' : ''}>${escapeHtml(x.docName || `한글 창 ${idx + 1}`)}${x.version ? ` (한글 ${escapeHtml(x.version)})` : ''}</option>`)
          .join('');
      }
    } else {
      instRow.classList.add('hidden');
      renderCache.instancesSig = null;
    }
  }

  const syncBtn = $('syncBtn');
  const titleEl = $('hwpDocTitle');
  const metaEl = $('hwpDocMeta');
  if (inst && !isManual) {
    dot.className = mismatch ? 'brand-dot warn' : 'brand-dot online';
    const titleStr = `${inst.docName}${inst.isModified ? ' *' : ''}`;
    const ver = inst.version ? `한글 ${inst.version}` : inst.moniker;
    const pages = inst.pageCount ? ` · ${inst.pageCount}쪽` : '';
    const metaStr = `${ver}${pages}${inst.docPath ? ` · ${inst.docPath}` : ' (저장 전 문서)'}`;
    titleEl.textContent = titleStr;
    titleEl.title = titleStr;
    metaEl.textContent = metaStr;
    metaEl.title = metaStr;
    syncBtn.disabled = state.busy;
    syncBtn.textContent = sess?.docId && !mismatch ? '다시 불러오기' : '문서 불러오기';
  } else if (isManual) {
    dot.className = 'brand-dot online';
    const titleStr = sess.sourceName || sess.title || '직접 연 .hwpx 문서';
    const metaStr = inst
      ? `한글에 연결 안 됨 · 한글에 열린 문서: ${inst.docName}`
      : '한글에 연결 안 됨 · 하단 [.hwpx 저장]으로 내려받기';
    titleEl.textContent = titleStr;
    titleEl.title = titleStr;
    metaEl.textContent = metaStr;
    metaEl.title = metaStr;
    syncBtn.disabled = state.busy || !inst;
    syncBtn.textContent = '문서 불러오기';
  } else if (state.hwp?.hangulInstalled === false) {
    dot.className = 'brand-dot error';
    titleEl.textContent = '한컴오피스 한글 미설치';
    titleEl.title = '한컴오피스 한글 미설치';
    metaEl.textContent = '아래 [.hwpx 직접 열기]로 문서를 열어 검토할 수 있습니다';
    metaEl.title = metaEl.textContent;
    syncBtn.disabled = true;
    syncBtn.textContent = '문서 불러오기';
  } else if (!state.hwp && state.pollFailCount > 0) {
    // 한 번도 연결하지 못해 한글이 열려 있는지 알 수 없다
    dot.className = 'brand-dot error';
    titleEl.textContent = '한글 상태를 확인할 수 없습니다';
    titleEl.title = titleEl.textContent;
    metaEl.textContent = '사이드바 프로그램에 연결되면 열린 문서를 찾습니다';
    metaEl.title = metaEl.textContent;
    syncBtn.disabled = true;
    syncBtn.textContent = '문서 불러오기';
  } else {
    dot.className = 'brand-dot warn';
    titleEl.textContent = '열린 한글 창이 없습니다';
    titleEl.title = '열린 한글 창이 없습니다';
    metaEl.textContent = '한글을 열면 자동 연결됩니다. 안 되면 한글·사이드바 실행 권한을 맞춰 주세요';
    metaEl.title = metaEl.textContent;
    syncBtn.disabled = true;
    syncBtn.textContent = '문서 불러오기';
  }

  // 세션 동기화 상태 배지
  if (pill) {
    if (mismatch) {
      pill.textContent = '문서 다름';
      pill.className = 'session-pill mismatch';
    } else if (sess?.docId) {
      const t = fmtShortTime(sess.syncedAt);
      pill.textContent = isManual ? '직접 열림' : (t ? `불러옴 · ${t}` : '불러옴');
      pill.className = 'session-pill synced';
    } else if (inst) {
      pill.textContent = '불러오기 필요';
      pill.className = 'session-pill unsynced';
    } else {
      pill.className = 'session-pill hidden';
    }
  }

  // 문서가 이미 불러와졌으면 헤더의 보조 동기화 옵션 줄을 숨겨 세로 목록 공간 확보 (설정 드로어에서 언제든 접근 가능)
  const syncRow = $('syncOptionsRow');
  if (syncRow) {
    syncRow.classList.toggle('hidden', Boolean(sess?.docId));
  }

  // 문서 불일치 경고 배너
  const mismatchBanner = $('docMismatchBanner');
  if (mismatchBanner) {
    if (mismatch) {
      $('docMismatchDesc').textContent = `불러온 문서(${sess.sourceName})와 현재 한글 창(${inst.docName})이 다릅니다. 안전을 위해 한글 반영이 일시 차단됩니다.`;
      mismatchBanner.classList.remove('hidden');
    } else {
      mismatchBanner.classList.add('hidden');
    }
  }

  // 한글 적용 실패 재시도 배너
  const retryBanner = $('hwpRetryBanner');
  if (retryBanner) {
    const pending = state.session?.hwpPending;
    const dismissed = Boolean(pending) && pending.at === state.hwpPendingDismissedAt;
    if (pending) {
      $('hwpRetryTitle').textContent = pendingLabel(pending);
      $('hwpRetryDesc').textContent = pending.message || '';
    }
    retryBanner.classList.toggle('hidden', !pending || dismissed);
    // 알림을 닫아도 남은 건수와 다시 적용할 길은 문서 상태에 남긴다
    $('hwpPendingRow').classList.toggle('hidden', !dismissed);
    if (dismissed) {
      const n = pending.pids?.length || 0;
      $('hwpPendingText').textContent = n ? `한글에 적용되지 않은 수정 ${n}건` : '한글에 적용되지 않은 수정이 있음';
      $('hwpPendingRetryBtn').disabled = state.busy;
    }
  }

  // 로컬 서버 단절 배너
  const offlineBanner = $('serverOfflineBanner');
  if (offlineBanner) {
    offlineBanner.classList.toggle('hidden', state.pollFailCount < 2);
  }

  // AI 엔진 칩 (현재 선택된 AI 연결 + 상태 표시)
  const cx = state.codex;
  const cxDot = $('codexDot');
  const cxChip = $('codexChip');
  const activeProvider = getActiveProviderId();
  const activeInfo = getProviderInfo(activeProvider);
  const pShort = activeInfo.shortLabel;
  if (state.pollFailCount >= 2) {
    cxDot.className = 'chip-dot error';
    $('codexLabel').textContent = '연결 끊김';
  } else if (cx?.status === 'running') {
    cxDot.className = 'chip-dot online';
    $('codexLabel').textContent = `${pShort} 준비됨`;
  } else if (cx?.status === 'starting') {
    cxDot.className = 'chip-dot warn';
    $('codexLabel').textContent = `${pShort} 시작 중`;
  } else if (cx?.status === 'login') {
    cxDot.className = 'chip-dot warn';
    $('codexLabel').textContent = `${pShort} 로그인 대기`;
  } else if (cx?.status === 'error') {
    cxDot.className = 'chip-dot error';
    $('codexLabel').textContent = `${pShort} 오류`;
  } else {
    cxDot.className = 'chip-dot';
    $('codexLabel').textContent = `${pShort} 중지됨`;
  }
  if (cxChip) {
    const parts = [activeInfo.label];
    if (cx?.model) parts.push(`모델: ${cx.model}`);
    if (cx?.effort) parts.push(`추론: ${cx.effort}`);
    cxChip.title = `${parts.join(' · ')} (클릭해 AI 연결 설정 열기)`;
  }

  // Dock button
  const dockBtn = $('dockToggleBtn');
  const dockEnabled = Boolean(state.dock?.enabled);
  dockBtn.classList.toggle('active', dockEnabled);
  dockBtn.setAttribute('aria-pressed', String(dockEnabled));
  dockBtn.title = dockEnabled ? '한글 창 자동 도킹 켜짐 (클릭해 끄기)' : '한글 창 자동 도킹 꺼짐 (클릭해 켜기)';

  // Security module hint
  const sec = state.hwp?.securityModule;
  $('securityModuleHint').textContent = sec
    ? `등록됨: ${sec} (${state.hwp.securityModulePath})`
    : '미등록 (한글 접근 시 보안 승인창이 뜰 수 있습니다. DLL을 등록하면 팝업 없이 동작합니다.)';

  // Codex log box (변경 시에만 갱신, 비어지면 기본 문구 복원)
  const nextLogText = cx?.logs?.length
    ? cx.logs.map((l) => `[${fmtTime(l.at)}] ${l.text}`).join('\n')
    : (cx?.lastError || '로그 없음');
  if (renderCache.codexLogsSig !== nextLogText) {
    renderCache.codexLogsSig = nextLogText;
    const logBox = $('codexLogBox');
    const wasNearBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 24;
    logBox.textContent = nextLogText;
    if (wasNearBottom) logBox.scrollTop = logBox.scrollHeight;
  }

  // 선택 영역 감지 버튼 (문서 전체 모드에서는 실제 선택이 감지됐을 때만 노출)
  const capBtn = $('captureSelectionBtn');
  if (capBtn) {
    const hasHwpInst = Boolean(inst);
    const hwpHasSel = Boolean(inst?.hasSelection);
    const showInDocMode = !isManual && !mismatch && state.scope === 'document' && hasHwpInst && hwpHasSel;
    capBtn.classList.toggle('hidden', !showInDocMode);
    capBtn.disabled = !hasHwpInst || state.busy;
    capBtn.classList.toggle('has-hwp-sel', hwpHasSel);
  }
  document.querySelector('#scopeToggle [data-scope="selection"]').disabled = isManual || mismatch;
  const recapBtn = $('recaptureSelectionBtn');
  if (recapBtn) {
    recapBtn.disabled = !inst || state.busy || isManual || mismatch;
  }

  // 수동 .hwpx 저장 버튼 & 반영 방식 옵션 가시성
  const dlBtn = $('downloadHwpxBtn');
  const applyModeEl = $('applyModeSelect');
  const showDownload = Boolean(sess?.docId && (!inst || isManual));
  if (dlBtn) {
    dlBtn.classList.toggle('hidden', !showDownload);
    dlBtn.disabled = state.busy;
  }
  if (applyModeEl) {
    applyModeEl.classList.toggle('hidden', isManual);
  }

  // 검토 요청 버튼 및 비활성 사유 안내
  const running = isRequestRunning();
  const reviewBtn = $('reviewBtn');
  const reasonEl = $('reviewReasonHint');
  let disabledReason = '';
  if (running) {
    reviewBtn.disabled = true;
    reviewBtn.textContent = '검토 진행 중...';
  } else if (!sess?.docId) {
    reviewBtn.disabled = true;
    reviewBtn.textContent = state.scope === 'selection' ? '선택 영역 AI 검토' : 'AI 검토 요청';
    disabledReason = inst
      ? '먼저 상단에서 [문서 불러오기]를 눌러 현재 한글 문서를 가져와 주세요.'
      : '한글에서 문서를 열거나 [.hwpx 직접 열기]로 문서를 불러와 주세요.';
  } else if (state.scope === 'selection' && !state.selection?.text) {
    reviewBtn.disabled = true;
    reviewBtn.textContent = '선택 영역 AI 검토';
    disabledReason = '한글 본문에서 검토할 문장을 드래그한 뒤 [다시 가져오기]를 눌러 주세요.';
  } else {
    reviewBtn.disabled = state.busy;
    reviewBtn.textContent = state.scope === 'selection' ? '선택 영역 AI 검토' : 'AI 검토 요청';
  }

  if (reasonEl) {
    if (disabledReason) {
      reasonEl.textContent = disabledReason;
      reasonEl.classList.remove('hidden');
    } else {
      reasonEl.classList.add('hidden');
    }
  }

  const confirmFolderBtn = $('confirmFolderFilesBtn');
  if (confirmFolderBtn && state.folderScan) {
    confirmFolderBtn.disabled = state.folderScan.checkedPaths.size === 0 || state.busy;
  }

  hydrateSettingsFromState();
  renderSelectionUI();
  renderAttachments();
  renderComposerCollapse();
}

// ── 폴더 트리 선택 패널 헬퍼 ──
function collectVisibleTreeFiles(node, filterExt, out = []) {
  if (!node) return out;
  if (node.kind === 'file') {
    if (filterExt === 'all' || node.ext === filterExt) out.push(node);
    return out;
  }
  for (const ch of node.children || []) {
    collectVisibleTreeFiles(ch, filterExt, out);
  }
  return out;
}

function renderFolderPickerNode(node, scan, depth = 0) {
  if (node.kind === 'file') {
    if (scan.filterExt !== 'all' && node.ext !== scan.filterExt) return '';
    const checked = scan.checkedPaths.has(node.fullPath) ? 'checked' : '';
    return `
      <div class="tree-row tree-file" style="--depth:${depth}" title="${escapeHtml(node.relPath)} (${fmtSize(node.size)})">
        <label class="attach-check-label">
          <input type="checkbox" class="fp-file-cb" data-path="${escapeHtml(node.fullPath)}" ${checked} />
          <span class="attach-ext">${escapeHtml(fileExtBadge(node.name))}</span>
          <span class="attach-name">${escapeHtml(node.name)}</span>
        </label>
        <span class="tree-size">${escapeHtml(fmtSize(node.size))}</span>
      </div>
    `;
  }

  const visibleFiles = collectVisibleTreeFiles(node, scan.filterExt, []);
  if (!visibleFiles.length) return '';

  const dirKey = node.relPath || '__root__';
  const collapsed = scan.collapsedDirs.has(dirKey);
  const checkedCount = visibleFiles.filter((f) => scan.checkedPaths.has(f.fullPath)).length;
  const allChecked = checkedCount === visibleFiles.length;
  const partial = checkedCount > 0 && checkedCount < visibleFiles.length;

  const childrenHtml = collapsed
    ? ''
    : (node.children || []).map((ch) => renderFolderPickerNode(ch, scan, depth + 1)).join('');

  return `
    <div class="tree-row tree-dir" style="--depth:${depth}">
      <button type="button" class="tree-caret fp-dir-toggle" data-dir="${escapeHtml(dirKey)}" aria-label="${escapeHtml(node.name)} 폴더 ${collapsed ? '펼치기' : '접기'}" aria-expanded="${!collapsed}">${collapsed ? SVG_CHEVRON_RIGHT : SVG_CHEVRON_DOWN}</button>
      <label class="attach-check-label">
        <input type="checkbox" class="fp-dir-cb" data-dir="${escapeHtml(dirKey)}" ${allChecked ? 'checked' : ''} data-indeterminate="${partial ? '1' : '0'}" />
        <span class="tree-folder-icon">${SVG_FOLDER}</span>
        <span class="tree-folder-name">${escapeHtml(node.name)}</span>
      </label>
      <span class="tree-size">${checkedCount}/${visibleFiles.length}</span>
    </div>
    ${childrenHtml}
  `;
}

function findDirNode(node, dirKey) {
  if (!node || node.kind !== 'dir') return null;
  if ((node.relPath || '__root__') === dirKey) return node;
  for (const ch of node.children || []) {
    if (ch.kind === 'dir') {
      const found = findDirNode(ch, dirKey);
      if (found) return found;
    }
  }
  return null;
}

function renderFolderPicker() {
  const box = $('folderPickerBox');
  if (!box) return;
  const scan = state.folderScan;
  if (!scan) {
    box.classList.add('hidden');
    renderCache.folderPickerSig = null;
    return;
  }

  box.classList.remove('hidden');
  $('folderTruncatedWarn')?.classList.toggle('hidden', !scan.truncated);

  const visibleFiles = collectVisibleTreeFiles(scan.tree, scan.filterExt, []);
  const visibleCheckedCount = visibleFiles.filter((f) => scan.checkedPaths.has(f.fullPath)).length;
  const totalCheckedCount = scan.checkedPaths.size;
  const hiddenCheckedCount = Math.max(0, totalCheckedCount - visibleCheckedCount);

  const remainingSlots = Math.max(0, 100 - (state.attachments?.length || 0));
  const overLimitCount = Math.max(0, totalCheckedCount - remainingSlots);
  const hiddenNote = $('folderHiddenNote');
  if (hiddenNote) {
    if (overLimitCount > 0) {
      $('folderHiddenNoteText').textContent = `문서당 최대 100건 한도입니다. 현재 선택 ${totalCheckedCount}건 중 ${remainingSlots}건만 추가됩니다.`;
      hiddenNote.classList.remove('hidden');
      $('folderSelectOnlyVisibleBtn')?.classList.add('hidden');
    } else if (scan.filterExt !== 'all' && hiddenCheckedCount > 0) {
      $('folderHiddenNoteText').textContent = `다른 형식 ${hiddenCheckedCount}개도 함께 선택됨 (총 ${totalCheckedCount}개)`;
      hiddenNote.classList.remove('hidden');
      $('folderSelectOnlyVisibleBtn')?.classList.remove('hidden');
    } else {
      hiddenNote.classList.add('hidden');
    }
  }

  $('folderSelectedCount').textContent = scan.filterExt !== 'all' && hiddenCheckedCount > 0
    ? `현재 ${visibleCheckedCount}개 · 총 ${totalCheckedCount}개 선택`
    : `${totalCheckedCount}개 선택됨`;
  const confirmBtn = $('confirmFolderFilesBtn');
  confirmBtn.disabled = totalCheckedCount === 0 || remainingSlots === 0 || state.busy;
  confirmBtn.textContent = totalCheckedCount > 0
    ? `${Math.min(totalCheckedCount, remainingSlots)}개 파일 추가`
    : '선택한 파일 추가';

  const sig = JSON.stringify([
    scan.rootPath,
    scan.totalFiles,
    scan.filterExt,
    [...scan.checkedPaths].sort(),
    [...scan.collapsedDirs].sort(),
  ]);
  if (renderCache.folderPickerSig === sig) return;
  renderCache.folderPickerSig = sig;

  const titleEl = $('folderPickerTitle');
  titleEl.innerHTML = `${SVG_FOLDER}<span>${escapeHtml(scan.rootName)}</span>`;
  titleEl.title = scan.rootPath;

  const extEntries = Object.entries(scan.extCounts || {}).sort((a, b) => b[1] - a[1]);
  const filterChips = [
    `<button type="button" class="ext-chip fp-ext-chip ${scan.filterExt === 'all' ? 'active' : ''}" data-ext="all">전체 ${scan.totalFiles}</button>`,
    ...extEntries.map(([ext, cnt]) => {
      const label = ext.replace(/^\./, '').toUpperCase();
      return `<button type="button" class="ext-chip fp-ext-chip ${scan.filterExt === ext ? 'active' : ''}" data-ext="${escapeHtml(ext)}">${escapeHtml(label)} ${cnt}</button>`;
    }),
  ];
  $('folderExtFilters').innerHTML = filterChips.join('');

  $('folderVisibleHint').textContent = scan.filterExt === 'all'
    ? `하위 폴더 ${scan.folderCount}개 · 총 ${scan.totalFiles}개 파일`
    : `${scan.filterExt.replace(/^\./, '').toUpperCase()} 파일 ${visibleFiles.length}개 표시 중`;

  const treeEl = $('folderTreeList');
  const prevScrollTop = treeEl.scrollTop;
  treeEl.innerHTML = renderFolderPickerNode(scan.tree, scan, 0)
    || `<div class="hint" style="padding:8px;text-align:center;">표시할 파일이 없습니다.</div>`;

  treeEl.querySelectorAll('input[data-indeterminate="1"]').forEach((cb) => {
    cb.indeterminate = true;
  });
  treeEl.scrollTop = prevScrollTop;
}

// ── 첨부 완료된 참고 자료 트리 렌더링 ──
function buildAttachedTree(items) {
  const root = { kind: 'dir', key: '__root__', name: '', children: new Map(), files: [] };

  for (const a of items) {
    const rel = String(a.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = [];
    if (a.rootName) parts.push(a.rootName);
    if (rel && rel.includes('/')) {
      parts.push(...rel.split('/').slice(0, -1));
    }

    if (!parts.length) {
      root.files.push(a);
      continue;
    }

    let cur = root;
    let acc = '';
    for (const seg of parts) {
      acc = acc ? `${acc}/${seg}` : seg;
      if (!cur.children.has(seg)) {
        cur.children.set(seg, { kind: 'dir', key: acc, name: seg, children: new Map(), files: [] });
      }
      cur = cur.children.get(seg);
    }
    cur.files.push(a);
  }
  return root;
}

function collectAttachedAids(dirNode, out = []) {
  for (const f of dirNode.files) out.push(f.aid);
  for (const sub of dirNode.children.values()) collectAttachedAids(sub, out);
  return out;
}

function renderAttachedFileRow(a, depth, dis) {
  const checked = state.selectedAids.has(a.aid) ? 'checked' : '';
  const displayTitle = a.origName || a.name;
  const ext = fileExtBadge(displayTitle);
  const tip = [a.name, a.sourcePath ? `경로: ${a.sourcePath}` : '', fmtSize(a.size)].filter(Boolean).join('\n');
  return `
    <div class="attach-item ${checked ? 'selected' : ''}" style="--depth:${depth}" title="${escapeHtml(tip)}">
      <label class="attach-check-label">
        <input type="checkbox" class="attach-toggle" data-aid="${escapeHtml(a.aid)}" ${checked} ${dis} />
        <span class="attach-ext">${escapeHtml(ext)}</span>
        <span class="attach-name">${escapeHtml(displayTitle)}</span>
      </label>
      <button type="button" class="attach-del-btn" data-aid="${escapeHtml(a.aid)}" aria-label="${escapeHtml(displayTitle)} 참고 자료 삭제" title="참고 자료 삭제" ${dis}>${SVG_CLOSE}</button>
    </div>
  `;
}

function renderAttachedDirNode(dirNode, depth, dis) {
  let html = '';
  const subDirs = [...dirNode.children.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  for (const sub of subDirs) {
    const aids = collectAttachedAids(sub, []);
    if (!aids.length) continue;
    const collapsed = state.attachCollapsedDirs.has(sub.key);
    const selCount = aids.filter((id) => state.selectedAids.has(id)).length;
    const allSel = selCount === aids.length;
    const partial = selCount > 0 && selCount < aids.length;

    html += `
      <div class="tree-row tree-dir attach-dir-row" style="--depth:${depth}">
        <button type="button" class="tree-caret attach-dir-toggle" data-dir="${escapeHtml(sub.key)}" aria-label="${escapeHtml(sub.name)} 폴더 ${collapsed ? '펼치기' : '접기'}" aria-expanded="${!collapsed}">${collapsed ? SVG_CHEVRON_RIGHT : SVG_CHEVRON_DOWN}</button>
        <label class="attach-check-label">
          <input type="checkbox" class="attach-dir-cb" data-aids="${escapeHtml(aids.join(','))}" ${allSel ? 'checked' : ''} data-indeterminate="${partial ? '1' : '0'}" ${dis} />
          <span class="tree-folder-icon">${SVG_FOLDER}</span>
          <span class="tree-folder-name">${escapeHtml(sub.name)}</span>
        </label>
        <div class="attach-dir-right">
          <span class="tree-size">${selCount}/${aids.length}</span>
          <button type="button" class="attach-del-btn attach-dir-del-btn" data-aids="${escapeHtml(aids.join(','))}" data-dir-name="${escapeHtml(sub.name)}" aria-label="${escapeHtml(sub.name)} 폴더의 파일 ${aids.length}건 삭제" title="이 폴더의 파일 ${aids.length}건 삭제" ${dis}>${SVG_CLOSE}</button>
        </div>
      </div>
    `;
    if (!collapsed) {
      html += renderAttachedDirNode(sub, depth + 1, dis);
    }
  }

  for (const f of dirNode.files) {
    html += renderAttachedFileRow(f, depth, dis);
  }
  return html;
}

function renderAttachments() {
  const list = state.attachments || [];
  const countEl = $('attachCount');
  const filterBar = $('attachFilterBar');
  const listEl = $('attachList');
  const dropHint = $('attachDropHint');
  if (!countEl || !listEl) return;

  const activeIds = new Set(list.map((a) => a.aid));
  for (const aid of [...state.selectedAids]) {
    if (!activeIds.has(aid)) state.selectedAids.delete(aid);
  }
  for (const aid of [...state.knownAids]) {
    if (!activeIds.has(aid)) state.knownAids.delete(aid);
  }
  for (const a of list) {
    if (!state.knownAids.has(a.aid)) {
      state.knownAids.add(a.aid);
      state.selectedAids.add(a.aid);
    }
  }

  const selectedCount = state.selectedAids.size;
  countEl.textContent = list.length ? `${selectedCount}/${list.length}` : '0';
  countEl.classList.toggle('has-items', selectedCount > 0);

  if (dropHint) {
    dropHint.classList.toggle('hidden', list.length > 0 || Boolean(state.folderScan));
  }

  updatePresetAttachHint();

  const clearAllBtn = $('clearAllAttachBtn');
  if (clearAllBtn) {
    clearAllBtn.classList.toggle('hidden', list.length === 0);
    clearAllBtn.disabled = state.busy;
  }

  if (!list.length) {
    state.attachExtFilter = 'all';
    if (filterBar && renderCache.attachFilterSig !== 'empty') {
      filterBar.classList.add('hidden');
      filterBar.innerHTML = '';
      renderCache.attachFilterSig = 'empty';
    }
    if (renderCache.attachListSig !== 'empty') {
      listEl.classList.add('hidden');
      listEl.innerHTML = '';
      renderCache.attachListSig = 'empty';
    }
    return;
  }

  const extCounts = {};
  for (const a of list) {
    const ext = fileExtLower(a.origName || a.name) || '.etc';
    extCounts[ext] = (extCounts[ext] || 0) + 1;
  }
  const extEntries = Object.entries(extCounts).sort((a, b) => b[1] - a[1]);
  if (state.attachExtFilter !== 'all' && !extCounts[state.attachExtFilter]) {
    state.attachExtFilter = 'all';
  }

  if (filterBar) {
    const filterSig = JSON.stringify([list.length, state.attachExtFilter, extEntries]);
    if (renderCache.attachFilterSig !== filterSig) {
      renderCache.attachFilterSig = filterSig;
      if (extEntries.length >= 2) {
        filterBar.classList.remove('hidden');
        filterBar.innerHTML = [
          `<button type="button" class="ext-chip att-ext-chip ${state.attachExtFilter === 'all' ? 'active' : ''}" data-ext="all">전체 ${list.length}</button>`,
          ...extEntries.map(([ext, cnt]) => {
            const label = ext.replace(/^\./, '').toUpperCase();
            return `<button type="button" class="ext-chip att-ext-chip ${state.attachExtFilter === ext ? 'active' : ''}" data-ext="${escapeHtml(ext)}">${escapeHtml(label)} ${cnt}</button>`;
          }),
        ].join('');
      } else {
        filterBar.classList.add('hidden');
        filterBar.innerHTML = '';
      }
    }
  }

  const listSig = JSON.stringify([
    state.attachExtFilter,
    state.busy,
    [...state.selectedAids].sort(),
    [...state.attachCollapsedDirs].sort(),
    list.map((a) => [a.aid, a.name, a.origName, a.relPath, a.rootName, a.size, a.sourcePath]),
  ]);
  if (renderCache.attachListSig === listSig) return;
  renderCache.attachListSig = listSig;

  const filtered = state.attachExtFilter === 'all'
    ? list
    : list.filter((a) => (fileExtLower(a.origName || a.name) || '.etc') === state.attachExtFilter);

  const prevScrollTop = listEl.scrollTop;
  listEl.classList.remove('hidden');
  const dis = state.busy ? 'disabled' : '';
  const tree = buildAttachedTree(filtered);
  listEl.innerHTML = renderAttachedDirNode(tree, 0, dis);
  listEl.querySelectorAll('input[data-indeterminate="1"]').forEach((cb) => {
    cb.indeterminate = true;
  });
  listEl.scrollTop = prevScrollTop;
}

function formatTargetRef(target) {
  if (!target?.ref) return '';
  const refs = Array.isArray(target.refs) && target.refs.length ? target.refs : [target.ref];
  if (refs.length > 1) return `${formatRefLabel(refs[0])}~${formatRefLabel(refs[refs.length - 1])} (${refs.length}문단)`;
  return formatRefLabel(refs[0]);
}

function renderSelectionUI() {
  document.querySelectorAll('#scopeToggle .scope-btn').forEach((btn) => {
    const active = btn.dataset.scope === state.scope;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  const box = $('selectionBox');
  if (!box) return;

  if (state.scope === 'selection') {
    box.classList.remove('hidden');
    const sel = state.selection;
    if (sel?.text) {
      $('selectionMetaBadge').textContent = `${sel.lineCount || 1}줄 · ${sel.charCount || sel.text.length}자`;
      const refBadge = $('selectionRefBadge');
      refBadge.textContent = sel.matched && sel.target ? formatTargetRef(sel.target) : '텍스트 기준';
      refBadge.classList.remove('hidden');
      $('selectionPreview').textContent = sel.text;
      $('selectionPreview').classList.remove('empty');
      $('clearSelectionBtn').classList.remove('hidden');
    } else {
      $('selectionMetaBadge').textContent = '선택 영역 없음';
      $('selectionRefBadge').classList.add('hidden');
      $('selectionPreview').textContent = '한글에서 검토할 문장이나 문단을 드래그한 뒤 [다시 가져오기]를 눌러 주세요.';
      $('selectionPreview').classList.add('empty');
      $('clearSelectionBtn').classList.add('hidden');
    }
  } else {
    box.classList.add('hidden');
  }
}

function getPendingQuestion(req) {
  if (!req) return null;
  if (Array.isArray(req.clarifications) && req.clarifications.length) {
    const open = [...req.clarifications].reverse().find((c) => c.answer == null);
    if (open) return open;
  }
  return req.question || null;
}

function updateElapsedTicker(latest) {
  const elapsedEl = $('reqElapsed');
  if (!elapsedEl) return;

  if (!latest || !isRequestRunning(latest)) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
    elapsedEl.textContent = '';
    return;
  }

  const key = latest.rid ?? 'current';
  if (!state.requestStartMap.has(key)) {
    const parsed = latest.createdAt ? Date.parse(latest.createdAt) : NaN;
    state.requestStartMap.set(key, Number.isFinite(parsed) ? parsed : Date.now());
  }
  const startedAt = state.requestStartMap.get(key);
  const paint = () => {
    elapsedEl.textContent = fmtElapsed(Date.now() - startedAt);
  };
  paint();
  if (!elapsedTimer) {
    elapsedTimer = setInterval(() => {
      if (!document.hidden) paint();
    }, 1000);
  }
}

function renderActiveRequest() {
  const latest = getLatestRequest();
  const activeCard = $('activeRequestCard');
  const summaryCard = $('summaryCard');

  if (!latest) {
    activeCard.classList.add('hidden');
    summaryCard.classList.add('hidden');
    renderedQuestionId = null;
    updateElapsedTicker(null);
    return;
  }

  const isAwaiting = latest.status === 'awaiting_answer' || latest.status === 'waiting';
  const running = isRequestRunning(latest);
  updateElapsedTicker(latest);

  const statusKey = `${latest.rid}:${latest.status}`;
  if (state.lastAnnouncedReqKey !== statusKey) {
    state.lastAnnouncedReqKey = statusKey;
    if (isAwaiting) announceStatus('AI가 확인 질문을 보냈습니다.');
    else if (latest.status === 'working') announceStatus('AI가 문서를 검토하고 있습니다.');
    else if (!running && latest.error) announceStatus('AI 검토가 실패했습니다.');
    else if (!running && latest.summary) announceStatus('AI 검토가 완료되었습니다.');
  }

  if (running) {
    activeCard.classList.remove('hidden');
    const badge = $('reqStatusBadge');
    const statusText = $('reqStatusText');

    const activeShort = getProviderInfo(getActiveProviderId()).shortLabel;
    const ownerId = getRequestProviderId(latest);
    const ownerShort = getProviderInfo(ownerId).shortLabel;
    const wrongRunner = isWrongRunner(latest);
    if (wrongRunner) {
      statusText.textContent = '멈춤';
      badge.className = 'badge badge-pending';
      $('reqTitle').textContent = `${ownerShort}에 보낸 요청이라 진행되지 않습니다`;
    } else if (isAwaiting) {
      statusText.textContent = '답변 대기';
      badge.className = 'badge badge-pending';
      $('reqTitle').textContent = `${ownerShort}가 확인 질문을 보냈습니다`;
    } else if (latest.status === 'pending' || latest.status === 'queued') {
      statusText.textContent = '대기 중';
      badge.className = 'badge badge-pending';
      $('reqTitle').textContent = `${activeShort} 실행기가 요청을 준비하는 중...`;
    } else {
      statusText.textContent = '검토 중';
      badge.className = 'badge badge-working';
      $('reqTitle').textContent = `${activeShort}가 문서를 읽고 제안을 작성 중...`;
    }

    const staleHint = $('reqStaleHint');
    if (staleHint) {
      const hasArrivedProposals = (state.proposals?.length || 0) > 0;
      const workerDown = state.codex && state.codex.status !== 'running' && state.codex.status !== 'starting';
      const coreRestarted = (state.core?.restarts || 0) > 0;
      if (wrongRunner) {
        staleHint.textContent = `지금 연결된 AI는 ${activeShort}입니다. [취소]한 뒤 새로 요청하면 ${activeShort}로 보냅니다.`;
        staleHint.classList.remove('hidden');
      } else if (!isAwaiting && hasArrivedProposals && (workerDown || coreRestarted)) {
        staleHint.textContent = '이미 도착한 제안은 아래에서 바로 검토·반영할 수 있습니다. 검토 상태가 멈춘 경우 [취소]를 눌러도 도착한 제안은 그대로 유지됩니다.';
        staleHint.classList.remove('hidden');
      } else {
        staleHint.classList.add('hidden');
      }
    }

    const actList = $('activityList');
    const acts = (Array.isArray(state.activity) ? state.activity : []).slice(-8);
    const activitySig = JSON.stringify([
      isAwaiting,
      wrongRunner,
      acts.map((a) => [a.at, a.label || a.text || a.detail || a.tool || '']),
    ]);
    if (renderCache.activitySig !== activitySig) {
      renderCache.activitySig = activitySig;
      const wasNearBottom = actList.scrollHeight - actList.scrollTop - actList.clientHeight < 20;
      actList.innerHTML = acts.length
        ? acts.map((a) => `<div class="activity-item"><span class="activity-time">${fmtTime(a.at)}</span><span>${escapeHtml(a.label || a.text || a.detail || a.tool || '')}</span></div>`).join('')
        : wrongRunner ? '' : `<div class="hint">${isAwaiting ? '아래 질문에 답하면 검토를 이어서 진행합니다.' : '작업 내역을 기다리는 중입니다...'}</div>`;
      if (wasNearBottom) actList.scrollTop = actList.scrollHeight;
    }

    const q = getPendingQuestion(latest);
    const qBox = $('questionBox');
    if (isAwaiting && q) {
      qBox.classList.remove('hidden');
      const qKey = `${latest.rid}:${q.id || q.question || ''}`;
      if (renderedQuestionId !== qKey) {
        renderedQuestionId = qKey;
        $('questionText').textContent = q.question || q.text || '';
        const choicesEl = $('questionChoices');
        const options = Array.isArray(q.options) ? q.options : (Array.isArray(q.choices) ? q.choices : []);
        choicesEl.innerHTML = options
          .map((c, idx) => `<button type="button" class="choice-btn" data-choice="${escapeHtml(c)}"><span class="choice-num">${idx + 1}</span><span>${escapeHtml(c)}</span></button>`)
          .join('');
        qBox.classList.remove('just-arrived');
        void qBox.offsetWidth;
        qBox.classList.add('just-arrived');
        const showQuestion = () => qBox.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
        // 아래에서 제안을 보는 중이면 화면을 끌어올리지 않고 알림에서 이동하게 한다
        if (qBox.getBoundingClientRect().bottom <= $('mainScroll').getBoundingClientRect().top) {
          showAlert('AI가 확인 질문을 보냈습니다. 답해야 검토가 이어집니다.', 'info', 0, { label: '질문 보기', onClick: showQuestion });
        } else {
          showQuestion();
          showAlert('AI가 확인 질문을 보냈습니다. 답변을 선택하거나 입력해 주세요.', 'info', 4500);
        }
      }
    } else {
      qBox.classList.add('hidden');
      renderedQuestionId = null;
    }
  } else {
    activeCard.classList.add('hidden');
    renderedQuestionId = null;
  }

  const dismissed = state.dismissedSummaryRid != null && state.dismissedSummaryRid === latest.rid;
  if (!running && !dismissed && latest.error) {
    summaryCard.classList.remove('hidden');
    $('summaryTitle').textContent = 'AI 검토 실패';
    $('summaryText').textContent = String(latest.error);
    $('summaryErrorActions')?.classList.remove('hidden');
    $('retryReviewBtn').classList.toggle('hidden', !canRetryLastReview());
  } else {
    summaryCard.classList.add('hidden');
  }
}

// ── 어절·숫자 단위 인라인 Redline Diff ──
function tokenizeForDiff(str) {
  return String(str ?? '').match(/(\s+|\d+(?:,\d+)*(?:\.\d+)?|[A-Za-z0-9_]+|[가-힣]+|[^\s])/g) || [];
}

function computeTokenLcs(a, b) {
  const n = a.length;
  const m = b.length;
  if (n * m > 20000) return null; // 매우 긴 문단은 문단 비교 폴백
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'eq', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: 'del', text: a[i] });
      i++;
    } else {
      ops.push({ kind: 'ins', text: b[j] });
      j++;
    }
  }
  while (i < n) ops.push({ kind: 'del', text: a[i++] });
  while (j < m) ops.push({ kind: 'ins', text: b[j++] });
  return ops;
}

function mergeDiffOps(ops) {
  // 연속된 변경 블록 사이에 공백만 끼어 있으면 하나의 [삭제 묶음 + 삽입 묶음]으로 정리
  const grouped = [];
  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx].kind === 'eq') {
      grouped.push(ops[idx++]);
      continue;
    }
    let delBuf = '';
    let insBuf = '';
    while (idx < ops.length) {
      if (ops[idx].kind === 'del') {
        delBuf += ops[idx++].text;
      } else if (ops[idx].kind === 'ins') {
        insBuf += ops[idx++].text;
      } else if (
        ops[idx].kind === 'eq'
        && /^\s+$/.test(ops[idx].text)
        && idx + 1 < ops.length
        && ops[idx + 1].kind !== 'eq'
      ) {
        delBuf += ops[idx].text;
        insBuf += ops[idx].text;
        idx++;
      } else {
        break;
      }
    }
    if (delBuf) grouped.push({ kind: 'del', text: delBuf });
    if (insBuf) grouped.push({ kind: 'ins', text: insBuf });
  }
  const merged = [];
  for (const op of grouped) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === op.kind) prev.text += op.text;
    else merged.push({ kind: op.kind, text: op.text });
  }
  return merged;
}

// 색을 구분하지 못하거나 화면을 듣는 사용자도 전후를 알 수 있게 글자로 적는다
const DIFF_SIDE_BEFORE = '<span class="diff-side"><span class="sr-only">변경 </span>전</span>';
const DIFF_SIDE_AFTER = '<span class="diff-side"><span class="sr-only">변경 </span>후</span>';

function renderStackedDiffHtml(before, after) {
  let beforeHtml = escapeHtml(before);
  let afterHtml = escapeHtml(after);

  const a = tokenizeForDiff(before);
  const b = tokenizeForDiff(after);
  const ops = computeTokenLcs(a, b);
  if (ops) {
    const eqChars = ops.filter((o) => o.kind === 'eq' && o.text.trim()).reduce((acc, o) => acc + o.text.length, 0);
    const maxChars = Math.max(before.trim().length, after.trim().length, 1);
    if (eqChars > 0 && eqChars / maxChars >= 0.2) {
      const merged = mergeDiffOps(ops);
      beforeHtml = merged
        .filter((seg) => seg.kind !== 'ins')
        .map((seg) => (seg.kind === 'del' ? `<mark class="diff-mark-del">${escapeHtml(seg.text)}</mark>` : escapeHtml(seg.text)))
        .join('');
      afterHtml = merged
        .filter((seg) => seg.kind !== 'del')
        .map((seg) => (seg.kind === 'ins' ? `<mark class="diff-mark-ins">${escapeHtml(seg.text)}</mark>` : escapeHtml(seg.text)))
        .join('');
    }
  }

  return `
    <div class="diff-block">
      <div class="diff-del">${DIFF_SIDE_BEFORE}${beforeHtml}</div>
      <div class="diff-ins">${DIFF_SIDE_AFTER}${afterHtml}</div>
    </div>
  `;
}

function firstLineSnippet(raw) {
  if (Array.isArray(raw)) raw = raw.join('\n');
  const line = String(raw ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.length > 0);
  return line ? line.slice(0, 80) : '';
}

function getLocateSnippets(p) {
  const before = firstLineSnippet(p.find || p.original || p.before || '');
  const after = firstLineSnippet(p.replace || p.text || p.paragraphs || '');
  if (p.status === 'applied') {
    return {
      primary: after || before,
      fallback: after && before && after !== before ? before : '',
    };
  }
  return {
    primary: before || after,
    fallback: before && after && before !== after ? after : '',
  };
}

function buildPostApplyLocate(proposal, { action = 'apply', overrideText = '' } = {}) {
  if (!proposal) return null;
  const ref = String(proposal.ref || proposal.afterRef || '').trim();
  const before = firstLineSnippet(proposal.find || proposal.original || proposal.before || '');
  const after = firstLineSnippet(overrideText || proposal.replace || proposal.text || proposal.paragraphs || '');
  if (action === 'undo') {
    return (before || ref) ? { ref, text: before || after, altText: after } : null;
  }
  return (after || before || ref) ? { ref, text: after || before, altText: before } : null;
}

function getMemoLocateSnippet(m) {
  const quoted = firstLineSnippet(m.quote || m.anchorText || m.excerpt || '');
  if (quoted) return quoted;
  const text = String(m.text || '');
  const match = /["“'‘]([^"”'’]{4,60})["”'’]/.exec(text);
  return match ? match[1].trim() : '';
}

function describeSubtleDiff(p) {
  if (!p || p.type !== 'replace') return '';
  const before = String(p.find ?? p.original ?? '');
  const after = String(p.replace ?? '');
  if (!before || !after || before === after) return '';

  const notes = [];
  const hasSpecialSpace = /[\u00A0\u2000-\u200B\u202F\u205F\u3000]/.test(before) && !/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/.test(after);
  if (hasSpecialSpace) {
    notes.push('특수 공백(고정폭·전각 공백)을 정리했습니다.');
  } else if (before.replace(/\s+/g, '') === after.replace(/\s+/g, '')) {
    notes.push('띄어쓰기(공백)만 조정했습니다.');
  }

  const SYMBOL_NAMES = {
    '\uFF5E': '전각 물결표(～)',
    '\u223C': '물결 기호(∼)',
    '~': '반각 물결표(~)',
    '\u2024': '점 기호(․)',
    '\u0387': '그리스 점(·)',
    '\u318D': '아래아(ㆍ)',
    '\u2027': '가운뎃점 변형(‧)',
    '\u2219': '불릿 점(∙)',
    '\u30FB': '전각 가운뎃점(・)',
    '\u00B7': '가운뎃점(·)',
    '\u2010': '하이픈 변형(‐)',
    '\u2013': '긴 대시(–)',
    '\u2014': '줄표(—)',
    '\u2212': '빼기 기호(−)',
    '\uFF0D': '전각 하이픈(－)',
    '-': '하이픈(-)',
  };

  if (before.length <= 3 && after.length <= 3 && SYMBOL_NAMES[before] && SYMBOL_NAMES[after]) {
    notes.push(`${SYMBOL_NAMES[before]}를 ${SYMBOL_NAMES[after]}로 통일했습니다.`);
  } else {
    const stripLookalikes = (s) => s
      .replace(/[\uFF5E\u223C~]/g, '~')
      .replace(/[\u2024\u0387\u318D\u2027\u2219\u30FB\u2022\u00B7]/g, '·')
      .replace(/[\u2010\u2011\u2013\u2014\u2212\uFF0D-]/g, '-');
    if (stripLookalikes(before) === stripLookalikes(after)) {
      if (/[\uFF5E\u223C~]/.test(before) && before.replace(/[\uFF5E\u223C~]/g, '') === after.replace(/[\uFF5E\u223C~]/g, '')) {
        notes.push('물결표 기호 표기를 통일했습니다.');
      } else if (/[\u2024\u0387\u318D\u2027\u2219\u30FB\u2022\u00B7]/.test(before)) {
        notes.push('가운뎃점(·) 기호 표기를 통일했습니다.');
      } else {
        notes.push('하이픈(-) 기호 표기를 통일했습니다.');
      }
    }
  }

  return notes.join(' ');
}

function buildProposalExplanation(p, { isNonTextDupReason = false } = {}) {
  const aiReason = !isNonTextDupReason ? String(p?.reason || '').trim() : '';
  const subtle = describeSubtleDiff(p);
  if (!aiReason) return subtle;
  if (!subtle) return aiReason;
  // AI 사유에 이미 같은 표기·공백 설명이 들어 있으면 중복 생략
  if (/(띄어쓰기|공백|물결|가운뎃점|하이픈|기호)/.test(aiReason)) {
    return aiReason;
  }
  return `${aiReason} (${subtle})`;
}

/** 카드마다 같은 버튼이 있으므로 스크린리더에는 화면 글자 뒤에 대상을 붙여 읽어 준다 */
function ariaFor(text, subject) {
  return `aria-label="${escapeHtml(`${text}, ${subject}`)}"`;
}

function isEditableProposal(p) {
  return p.status === 'pending' && (p.type === 'replace' || p.type === 'insert');
}

function renderProposalDiff(p) {
  const isEditing = state.editingProposal && Number(state.editingProposal.pid) === Number(p.pid);
  if (isEditing) {
    const del = p.type === 'replace' ? (p.find ?? p.original ?? '') : '';
    return `
      <div class="diff-block">
        ${del ? `<div class="diff-del">${DIFF_SIDE_BEFORE}${escapeHtml(del)}</div>` : ''}
        <div class="proposal-edit-wrap">
          <label class="sr-only" for="proposalEditTextarea">제안 문구 직접 수정</label>
          <textarea class="proposal-edit-input" id="proposalEditTextarea" rows="3" placeholder="직접 수정할 문구를 입력하세요... (Ctrl+Enter 저장, Esc 취소)">${escapeHtml(state.editingProposal.value)}</textarea>
        </div>
      </div>
    `;
  }
  if (p.type === 'replace') {
    const del = String(p.find ?? p.original ?? '');
    const ins = String(p.replace ?? '');
    if (del && ins) {
      return renderStackedDiffHtml(del, ins);
    }
    if (del && !ins) {
      return `<div class="diff-block"><div class="diff-del"><span class="diff-label">삭제</span><span class="diff-del-text">${escapeHtml(del)}</span></div></div>`;
    }
    return `<div class="diff-block"><div class="diff-ins"><span class="diff-label">추가</span>${escapeHtml(ins)}</div></div>`;
  }
  if (p.type === 'insert') {
    const text = p.text || (Array.isArray(p.paragraphs) ? p.paragraphs.join('\n') : '') || '(새 문단 삽입)';
    return `<div class="diff-block"><div class="diff-ins"><span class="diff-label">문단 추가</span>+ ${escapeHtml(text)}</div></div>`;
  }
  if (p.type === 'delete' || p.type === 'delete_paragraphs') {
    return `<div class="diff-block"><div class="diff-del"><span class="diff-label">문단 삭제</span><span class="diff-del-text">${escapeHtml(p.find || p.text || '문단 삭제')}</span></div></div>`;
  }
  const detail = p.summary || p.description || p.reason || `${TYPE_LABELS[p.type] || p.type} 변경 제안`;
  return `<div class="diff-block"><div class="diff-info">${escapeHtml(detail)}</div></div>`;
}

function getDuplicateGroupKey(p) {
  if (!p || p.type !== 'replace') return null;
  const find = String(p.find ?? p.original ?? '');
  const rep = String(p.replace ?? '');
  if (!find && !rep) return null;
  return JSON.stringify([p.type, find, rep]);
}

function matchesProposalQuery(p, q) {
  if (!q) return true;
  if (/^#\d+$/.test(q)) {
    return String(p.pid) === q.slice(1);
  }
  const needle = q.toLowerCase();
  const refLabel = formatRefLabel(p.ref || p.afterRef || '');
  const hay = [
    `#${p.pid}`,
    p.find,
    p.original,
    p.before,
    p.replace,
    p.text,
    Array.isArray(p.paragraphs) ? p.paragraphs.join(' ') : '',
    p.reason,
    p.summary,
    p.description,
    p.ref,
    p.afterRef,
    refLabel,
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
  return hay.includes(needle);
}

function matchesMemoQuery(m, q) {
  if (!q) return true;
  const needle = q.toLowerCase();
  const hay = [
    m.number != null ? `#${m.number}` : '',
    m.text,
    m.quote,
    m.anchorText,
    m.ref,
    formatRefLabel(m.ref || ''),
    m.author,
    m.by,
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
  return hay.includes(needle);
}

function findMatchingPendingForRule(rule, proposals = state.proposals || []) {
  if (!rule || rule.kind !== 'pair' || !rule.find) return [];
  return proposals.filter((p) => (
    p.status === 'pending'
    && p.type === 'replace'
    && String(p.find ?? p.original ?? '') === rule.find
    && (rule.replace === '' || rule.replace == null || String(p.replace ?? '') === String(rule.replace))
  ));
}

function findMatchingPendingForAllExceptions(exceptions = state.exceptions || [], proposals = state.proposals || []) {
  const pids = new Set();
  for (const r of exceptions) {
    if (r.kind !== 'pair') continue;
    for (const p of findMatchingPendingForRule(r, proposals)) {
      pids.add(Number(p.pid));
    }
  }
  return [...pids];
}

function renderExceptionsDrawer() {
  const rules = Array.isArray(state.exceptions) ? state.exceptions : [];
  const countStr = String(rules.length);
  const compCnt = $('composerExceptionCount');
  if (compCnt) compCnt.textContent = countStr;
  const tbCnt = $('toolbarExceptionCount');
  if (tbCnt) tbCnt.textContent = countStr;
  $('openExceptionsBtn')?.classList.toggle('has-exceptions', rules.length > 0);

  const matchingPids = findMatchingPendingForAllExceptions(rules, state.proposals || []);
  const matchBanner = $('exceptionMatchBanner');
  if (matchBanner) {
    if (matchingPids.length > 0 && state.session?.docId) {
      $('exceptionMatchText').textContent = `현재 대기 제안 중 등록된 예외 규칙과 일치하는 항목이 ${matchingPids.length}건 있습니다.`;
      $('applyExceptionsToPendingBtn').textContent = `${matchingPids.length}건 일괄 제외`;
      $('applyExceptionsToPendingBtn').disabled = state.busy;
      matchBanner.classList.remove('hidden');
    } else {
      matchBanner.classList.add('hidden');
    }
  }

  const listEl = $('exceptionList');
  if (!listEl) return;
  const sig = JSON.stringify([state.busy, rules.map((r) => [r.id, r.kind, r.find, r.replace, r.note])]);
  if (renderCache.exceptionsSig === sig) return;
  renderCache.exceptionsSig = sig;

  if (!rules.length) {
    listEl.innerHTML = `<div class="exception-empty">등록된 예외 규칙이 없습니다. 제안 카드의 [예외] 또는 위 입력란에서 추가할 수 있습니다.</div>`;
    return;
  }
  const dis = state.busy ? 'disabled' : '';
  listEl.innerHTML = rules
    .map((r) => {
      if (r.kind === 'pair') {
        const findText = String(r.find || '');
        const repText = String(r.replace ?? '');
        const label = repText ? `「${findText}」 → 「${repText}」 변경 안 함` : `「${findText}」 표기 유지`;
        return `
          <div class="exception-item">
            <div class="exception-item-body">
              <span class="exception-kind-tag">표기 예외</span>
              <span class="exception-pair-text">${escapeHtml(label)}</span>
            </div>
            <button type="button" class="attach-del-btn exc-del-btn" data-exc-id="${escapeHtml(r.id)}" aria-label="${escapeHtml(label)} 예외 규칙 삭제" title="예외 규칙 삭제" ${dis}>${SVG_CLOSE}</button>
          </div>
        `;
      }
      return `
        <div class="exception-item">
          <div class="exception-item-body">
            <span class="exception-kind-tag">직접 규칙</span>
            <span class="exception-pair-text">${escapeHtml(r.note || '')}</span>
          </div>
          <button type="button" class="attach-del-btn exc-del-btn" data-exc-id="${escapeHtml(r.id)}" aria-label="${escapeHtml(r.note || '')} 예외 규칙 삭제" title="예외 규칙 삭제" ${dis}>${SVG_CLOSE}</button>
        </div>
      `;
    })
    .join('');
}

function buildGroupedPendingEntries(list) {
  const buckets = new Map();
  const entries = [];
  for (const p of list) {
    // 수정 중인 제안은 입력란이 보이도록 묶지 않는다
    const editing = Number(state.editingProposal?.pid) === Number(p.pid)
      || state.editDrafts.has(draftKey(p.pid));
    const key = editing ? '' : getDuplicateGroupKey(p);
    if (!key) {
      entries.push({ kind: 'single', item: p });
      continue;
    }
    if (!buckets.has(key)) {
      const bucket = { key, items: [p] };
      buckets.set(key, bucket);
      entries.push({ kind: 'bucket', bucket });
    } else {
      buckets.get(key).items.push(p);
    }
  }
  let dupGroupCount = 0;
  let dupItemCount = 0;
  const resolved = entries.map((e) => {
    if (e.kind === 'single') return e;
    if (e.bucket.items.length >= 2) {
      dupGroupCount++;
      dupItemCount += e.bucket.items.length;
      return { kind: 'group', key: e.bucket.key, items: e.bucket.items, sample: e.bucket.items[0] };
    }
    return { kind: 'single', item: e.bucket.items[0] };
  });
  return { entries: resolved, dupGroupCount, dupItemCount };
}

const TAB_STATUSES = { pending: ['pending'], applied: ['applied'], rejected: ['rejected', 'undone'] };

/** 현재 탭에서 유형 필터와 검색을 통과해 실제로 보이는 제안과, 가려진 건수 */
function getVisibleProposals() {
  const statuses = TAB_STATUSES[state.filter] || [];
  const inTab = (state.proposals || []).filter((p) => statuses.includes(p.status));
  const query = String(state.proposalQuery || '').trim();
  const visible = inTab.filter((p) => matchesProposalCategory(p) && matchesProposalQuery(p, query));
  return { pids: visible.map((p) => Number(p.pid)), hiddenCount: inTab.length - visible.length };
}

/** 선택한 제안을 지금 보이는 것과 필터·검색에 가려진 것으로 나눈다 */
function splitSelection() {
  const shown = new Set(getVisibleProposals().pids);
  const all = [...state.selectedPids];
  return { all, visible: all.filter((pid) => shown.has(pid)), hiddenCount: all.filter((pid) => !shown.has(pid)).length };
}

/** 일괄 버튼은 항상 지금 보이는 제안만 가리킨다. 선택이 있으면 같은 자리에 선택 작업을 보여 준다 */
function renderBulkActions() {
  const mismatch = isDocumentMismatched();
  const { pids, hiddenCount } = getVisibleProposals();
  const scope = hiddenCount ? `보이는 ${pids.length}건` : '모두';
  const selCount = state.selectedPids.size;
  const showSel = state.filter === 'pending' && selCount > 0;

  $('bulkActions').classList.toggle('hidden', state.filter !== 'pending' || !pids.length || showSel);
  $('applyAllBtn').textContent = `${scope} 반영`;
  $('applyAllBtn').disabled = state.busy || mismatch;
  $('rejectAllBtn').textContent = `${scope} 거절`;
  $('rejectAllBtn').disabled = state.busy;

  const isApplied = state.filter === 'applied';
  $('revertBulkActions').classList.toggle('hidden', !(isApplied || state.filter === 'rejected') || !pids.length);
  $('revertAllBtn').textContent = `${scope} ${isApplied ? '되돌리기' : '다시 열기'}`;
  $('revertAllBtn').disabled = state.busy || (isApplied && mismatch);

  $('selectionActionBar').classList.toggle('hidden', !showSel);
  $('selectionInlineMeta').classList.toggle('hidden', !showSel);
  $('proposalCountInfo').classList.toggle('hidden', showSel);
  if (showSel) {
    const hiddenSel = splitSelection().hiddenCount;
    $('applySelectedBtn').textContent = `선택 ${selCount}건 반영`;
    $('applySelectedBtn').disabled = state.busy || mismatch;
    $('rejectSelectedBtn').disabled = state.busy;
    $('selectionActionCount').textContent = hiddenSel ? `${selCount}건 선택 · ${hiddenSel}건 가려짐` : `${selCount}건 선택`;
    $('clearSelectedPidsBtn').disabled = state.busy;
  }
}

/** 목록 범위가 바뀌면 이전 범위로 띄운 일괄 작업 확인은 닫는다 */
function dismissBulkConfirm() {
  if (pendingConfirm?.targetElId === 'bulkConfirmBar') hideAllInlineConfirms();
}

function updateProposalCounts() {
  const proposals = state.proposals || [];
  const memos = state.memos || [];
  const pending = proposals.filter((p) => p.status === 'pending');
  const applied = proposals.filter((p) => p.status === 'applied');
  const rejected = proposals.filter((p) => p.status === 'rejected' || p.status === 'undone');

  // 대기 상태가 아닌 제안은 체크 선택 집합에서 자동 정리
  const pendingPidSet = new Set(pending.map((p) => Number(p.pid)));
  for (const pid of [...state.selectedPids]) {
    if (!pendingPidSet.has(pid)) state.selectedPids.delete(pid);
  }

  $('cntPending').textContent = pending.length;
  $('cntApplied').textContent = applied.length;
  $('cntRejected').textContent = rejected.length;
  $('cntMemos').textContent = memos.length;

  // 상태나 내용이 바뀐 제안의 지난 실패 표시는 지운다
  for (const [pid, f] of [...state.proposalFailures]) {
    const p = proposals.find((x) => Number(x.pid) === pid);
    if (!p || p.status !== f.status || (p.editedAt || '') !== f.editedAt) state.proposalFailures.delete(pid);
  }

  const mismatch = isDocumentMismatched();
  renderBulkActions();

  const memoBulk = $('memoBulkActions');
  if (memoBulk) {
    memoBulk.classList.toggle('hidden', state.filter !== 'memos' || memos.length === 0);
    $('deleteAllMemosBtn').disabled = state.busy || mismatch;
  }

  return { pending, applied, rejected, memos };
}

function renderSearchBarState() {
  const wrap = $('proposalSearchWrap');
  const btn = $('toggleSearchBtn');
  const open = Boolean(state.searchOpen || String(state.proposalQuery || '').trim());
  if (wrap) wrap.classList.toggle('hidden', !open);
  if (btn) {
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-expanded', String(open));
  }
}

// 체크박스 변경 시 전체 innerHTML 재렌더링 없이 선택 상태·포커스만 즉시 동기화
function matchesProposalCategory(p, cats = state.categoryFilters) {
  if (!cats || cats.size === 0) return true;
  return cats.has(classifyProposalCategory(p));
}

function syncSelectionDom() {
  const { pending } = updateProposalCounts();
  const query = String(state.proposalQuery || '').trim();
  const visiblePending = state.filter === 'pending'
    ? pending.filter((p) => matchesProposalCategory(p) && matchesProposalQuery(p, query))
    : [];

  const selectAllWrap = $('selectAllWrap');
  const selectAllCb = $('selectAllVisibleCb');
  if (selectAllWrap && selectAllCb) {
    const showSelectAll = state.filter === 'pending' && visiblePending.length > 0;
    selectAllWrap.classList.toggle('hidden', !showSelectAll);
    if (showSelectAll) {
      const visSelectedCount = visiblePending.filter((p) => state.selectedPids.has(Number(p.pid))).length;
      selectAllCb.checked = visSelectedCount === visiblePending.length;
      selectAllCb.indeterminate = visSelectedCount > 0 && visSelectedCount < visiblePending.length;
      selectAllCb.disabled = state.busy;
    }
  }

  const container = $('proposalList');
  if (!container) return;

  container.querySelectorAll('.prop-select-cb').forEach((cb) => {
    const pid = Number(cb.dataset.pid);
    const checked = state.selectedPids.has(pid);
    if (cb.checked !== checked) cb.checked = checked;
    const singleCard = cb.closest('.proposal-card:not(.is-group)');
    if (singleCard) singleCard.classList.toggle('is-checked', checked);
  });

  container.querySelectorAll('.group-select-cb').forEach((cb) => {
    const pids = String(cb.dataset.pids || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const cnt = pids.filter((pid) => state.selectedPids.has(pid)).length;
    const all = pids.length > 0 && cnt === pids.length;
    const partial = cnt > 0 && cnt < pids.length;
    cb.checked = all;
    cb.indeterminate = partial;
    const card = cb.closest('.proposal-card.is-group');
    if (card) card.classList.toggle('is-checked', all);
  });
}

function renderOnboardingEmptyHtml(hasHwp) {
  return `
    <div class="empty-state onboarding-state">
      <div class="empty-icon">${SVG_DOC_CHECK}</div>
      <div class="empty-title">한글 문서를 불러와 AI 검토를 시작하세요</div>
      <ol class="onboarding-steps">
        <li>한글에서 문서를 열고 <strong>[문서 불러오기]</strong>를 누릅니다.</li>
        <li>필요하면 참고 자료를 추가한 뒤 <strong>[AI 검토 요청]</strong>을 실행합니다.</li>
        <li>도착한 제안을 항목별로 확인·수정해 원하는 내용만 <strong>[반영]</strong>합니다.</li>
      </ol>
      <div class="onboarding-actions">
        <button type="button" class="btn btn-sm ${hasHwp ? 'btn-primary' : 'btn-secondary'}" data-onboard-action="sync" ${hasHwp ? '' : 'disabled'}>문서 불러오기</button>
        <button type="button" class="btn btn-sm ${hasHwp ? 'btn-secondary' : 'btn-primary'}" data-onboard-action="open-file">.hwpx 직접 열기</button>
        <button type="button" class="btn btn-sm btn-secondary" data-onboard-action="reviews">저장된 검토</button>
      </div>
      <div class="empty-safety-note">한글에 반영하기 전 원본을 <code>data/backups/</code>에 자동 백업합니다.</div>
    </div>`;
}

/** 지금 문서의 원본 백업이 실제로 있는지 */
function hasDocBackup() {
  const sess = state.session;
  return Boolean(sess?.docId && sess.lastBackupPath && sess.lastBackupDocId === sess.docId);
}

/** 이번 반영에서 백업이 처음 생겼을 때 알림에 붙일 문구. 되돌리는 방법은 반영 방식에 맞춘다 */
function firstBackupNote(hadBackup) {
  if (hadBackup || !hasDocBackup()) return '';
  return $('applyModeSelect').value === 'reload'
    ? ' 원본은 자동 백업했습니다. 취소하려면 반영 탭에서 되돌리세요.'
    : ' 원본은 자동 백업했습니다. 한글에서 Ctrl+Z로도 취소할 수 있습니다.';
}

function renderCompletionCardHtml(appliedCount, rejectedCount) {
  const sess = state.session;
  const isManual = sess.syncMethod === 'manual-upload';
  const connected = !isManual && Boolean(getActiveHwpInstance());
  const pending = sess.hwpPending;
  const canRetry = connected && Boolean(pending) && !isDocumentMismatched();
  let nextStep;
  if (pending) {
    nextStep = canRetry
      ? '한글에 다시 적용한 뒤 문서를 확인하고 저장해 주세요.'
      : '검토한 원본 문서를 한글에 연결한 뒤 다시 적용해 주세요.';
  } else if (!appliedCount) {
    nextStep = '반영한 수정이 없어 문서는 바뀌지 않았습니다.';
  } else if (!connected) {
    nextStep = `${isManual ? '연 파일은 그대로 있습니다. ' : '한글에 연결되어 있지 않습니다. '}하단의 <strong>[.hwpx 저장]</strong>을 눌러 수정본을 내려받으세요.`;
  } else if (isDocumentMismatched()) {
    nextStep = '지금 한글에 다른 문서가 열려 있습니다. 검토한 문서를 열어 내용을 확인한 뒤 저장해 주세요.';
  } else {
    nextStep = '한글 문서에서 내용을 확인한 뒤 <strong>Ctrl+S</strong>로 저장해 마무리하세요.';
  }
  const backupLine = appliedCount > 0 && hasDocBackup() ? ' 반영 전 원본은 <code>data/backups/</code>에 백업했습니다.' : '';
  return `
    <div class="completion-card${pending ? ' is-pending' : ''}">
      <div class="completion-head" role="status">${pending ? pendingLabel(pending) : SVG_CHECK_CIRCLE + '<span>모든 수정 제안을 검토했습니다</span>'}</div>
      <div class="completion-stats">제안 반영 <strong>${appliedCount}건</strong> · 거절 <strong>${rejectedCount}건</strong></div>
      <div class="completion-note">${nextStep}${backupLine}</div>
      <div class="completion-actions">
        ${canRetry ? `<button type="button" class="btn btn-xs btn-primary" id="completionRetryBtn" ${state.busy ? 'disabled' : ''}>한글에 다시 적용</button>` : ''}
        <button type="button" class="btn btn-xs ${canRetry ? 'btn-secondary' : 'btn-primary'}" id="startNewReviewBtn">새 검토 시작</button>
        ${appliedCount > 0 ? '<button type="button" class="btn btn-xs btn-secondary" id="viewAppliedTabBtn">반영 목록 보기</button>' : ''}
      </div>
    </div>`;
}

const ACTION_LABELS = { apply: '반영', reject: '거절', undo: '되돌리기', reopen: '다시 열기' };

/** 일괄 처리에서 실패한 제안에 이유를 붙인다. 묶음 카드에서는 번호도 함께 적는다 */
function renderProposalFailures(items) {
  return items.map((p) => {
    const f = state.proposalFailures.get(Number(p.pid));
    if (!f) return '';
    const who = items.length > 1 ? `#${p.pid} ` : '';
    return `<div class="proposal-failure">${who}${ACTION_LABELS[f.action]} 실패: ${escapeHtml(f.reason)}</div>`;
  }).join('');
}

/** 목록을 다시 그려도 키보드 위치가 사라지지 않게 한다. 보던 카드가 없어졌으면 그 자리에 온 카드로 옮긴다 */
/**
 * 화면을 다시 그려도 보던 카드가 움직이지 않게 한다.
 * 그리기 전에 부르고, 돌려받은 함수를 그린 뒤에 부른다.
 */
function holdListPosition() {
  const list = $('proposalList');
  const scroller = $('mainScroll');
  const tab = `${state.session?.docId || ''}|${state.filter}`;
  const query = String(state.proposalQuery || '').trim();
  const cats = [...state.categoryFilters].sort().join();
  const prev = renderCache.listView;
  renderCache.listView = { tab, query, cats };
  const first = list.querySelector('.proposal-card');
  const activeKey = document.activeElement?.closest?.('#proposalList .proposal-card')?.dataset.cardKey;
  // 탭이나 문서를 바꾸거나 검색·유형을 새로 정하면 목록을 처음부터 본다. 해제할 때는 보던 카드를 이어서 본다
  const sameView = prev?.tab === tab && (prev.query === query || !query) && (prev.cats === cats || !cats);
  const cleared = sameView && (prev.query !== query || prev.cats !== cats);
  if (!sameView || !first || (scroller.scrollTop <= 0 && !activeKey && !cleared)) return () => {};

  const css = getComputedStyle(first);
  const frame = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
    .reduce((sum, k) => sum + parseFloat(css[k]), 0);
  const area = scroller.getBoundingClientRect();
  // 고정된 도구 줄에 가려진 카드는 보이는 것으로 치지 않는다
  const top = Math.max(area.top, $('proposalsStickyHead').getBoundingClientRect().bottom);
  const cards = [...list.querySelectorAll('.proposal-card')].map((el) => {
    const r = el.getBoundingClientRect();
    return {
      key: el.dataset.cardKey,
      top: r.top,
      visible: r.bottom > top && r.top < area.bottom,
      height: el.classList.contains('is-editing') ? 0 : r.height - frame,
      membersTop: el.querySelector('.group-members')?.scrollTop || 0,
    };
  });

  return () => {
    if (renderCache.listView.tab !== tab) return;
    const next = new Map([...list.querySelectorAll('.proposal-card')].map((c) => [c.dataset.cardKey, c]));
    if (!first.isConnected) {
      for (const { key, height, membersTop } of cards) {
        const el = next.get(key);
        if (!el) continue;
        // 화면 밖 카드는 그리지 않으므로(content-visibility) 알고 있던 높이를 넘겨준다
        if (height > 0) el.style.containIntrinsicHeight = `auto ${height}px`;
        const members = membersTop && el.querySelector('.group-members');
        if (members) members.scrollTop = membersTop;
      }
    }
    // 다루던 카드, 첫 줄부터 보이던 카드, 일부만 보이던 카드 순으로 기준을 잡는다
    const visible = cards.filter((c) => c.visible).sort((x, y) => (x.top < top) - (y.top < top));
    const active = visible.find((c) => c.key === activeKey);
    let anchor = active ? (next.has(active.key) ? active : null) : visible.find((c) => next.has(c.key));
    if (!anchor) {
      // 처리한 카드가 사라졌으면 다음 카드가 그 자리로 오게 한다
      const gone = active || visible[0];
      if (!gone) return;
      const at = cards.indexOf(gone);
      const near = cards.slice(at + 1).find((c) => next.has(c.key)) || cards.slice(0, at).reverse().find((c) => next.has(c.key));
      if (!near) return;
      anchor = { key: near.key, top: Math.max(gone.top, top) };
    }
    const el = next.get(anchor.key);
    const align = () => {
      const moved = el.getBoundingClientRect().top - anchor.top;
      // 움직이지 않았는데 값을 쓰면 진행 중인 부드러운 스크롤이 멈춘다
      if (Math.abs(moved) >= 0.5) scroller.scrollTop += moved;
    };
    align();
    // 처음 그리는 카드는 화면에 들어온 뒤에야 높이가 정해지므로 몇 프레임 동안 다시 맞춘다
    const known = new Set(cards.map((c) => c.key));
    if ([...next.keys()].every((key) => known.has(key))) return;
    let frames = 4;
    const settle = () => {
      if (!el.isConnected) return;
      align();
      if (--frames > 0) requestAnimationFrame(settle);
    };
    requestAnimationFrame(settle);
  };
}

/** 목록 위쪽이나 상단 영역의 높이가 바뀌는 그리기를 감싼다 */
function keepListPosition(draw) {
  const release = holdListPosition();
  draw();
  release();
}

function renderProposals() {
  const list = $('proposalList');
  const active = document.activeElement;
  if (active === list || !list.contains(active)) {
    keepListPosition(renderProposalList);
    return;
  }
  const controlId = (el) => el.id || [el.className, el.dataset.action, el.dataset.pid].join('|');
  const card = active.closest('.proposal-card');
  const index = card ? [...list.querySelectorAll('.proposal-card')].indexOf(card) : 0;
  const control = controlId(active);
  const caret = active.tagName === 'TEXTAREA' ? [active.selectionStart, active.selectionEnd] : null;
  const byKeyboard = active.matches(':focus-visible');

  keepListPosition(renderProposalList);
  if (active.isConnected && !active.disabled) return;

  const cards = [...list.querySelectorAll('.proposal-card')];
  const same = card ? cards.find((c) => c.dataset.cardKey === card.dataset.cardKey) : null;
  const twin = same && [...same.querySelectorAll('button, input, textarea')].find((el) => !el.disabled && controlId(el) === control);
  const target = twin || same || cards[Math.min(index, cards.length - 1)];
  // 같은 카드에 머물거나 마우스로 누른 때에는 포커스 때문에 화면이 움직이지 않게 한다
  if (target) target.focus({ preventScroll: Boolean(same) || !byKeyboard });
  else focusFirst($('startNewReviewBtn'), getActiveTab());
  if (caret && twin) twin.setSelectionRange(...caret);
}

/** 직접 연 문서에서 위치 보기를 쓸 수 없는 이유와 연결하는 방법을 알린다 */
function renderConnectHint(hasHwp, itemCount, appliedCount) {
  const sess = state.session;
  const show = Boolean(sess?.docId && sess.syncMethod === 'manual-upload' && hasHwp && itemCount > 0);
  $('connectHint').classList.toggle('hidden', !show);
  if (!show) return;
  const stem = (name) => String(name || '').replace(/\.hwpx?$/i, '').toLowerCase();
  const inst = getActiveHwpInstance();
  // 서버가 이어서 연결해 주는 조건과 같게 본다. 다르면 새 검토가 만들어져 지금 제안이 사라진다
  const same = Boolean(inst.docPath) && (sess.sourcePath
    ? sess.sourcePath.toLowerCase() === inst.docPath.toLowerCase()
    : stem(sess.sourceName) === stem(inst.docName || inst.docPath.split(/[\\/]/).pop()));
  // 연결하면 한글의 현재 내용이 기준이 되므로, 여기서만 반영한 수정이 있으면 권하지 않는다
  const canConnect = same && !appliedCount;
  $('connectHintText').textContent = canConnect
    ? '이름이 같은 문서가 한글에 열려 있습니다. 연결하면 위치 보기와 한글 반영을 쓸 수 있습니다.'
    : appliedCount
      ? '직접 연 문서라 한글에서 위치를 볼 수 없습니다. 반영한 내용은 [.hwpx 저장]으로 내려받으세요.'
      : '직접 연 문서라 한글에서 위치를 볼 수 없습니다. 같은 문서를 한글에서 열면 연결할 수 있습니다.';
  $('connectHwpBtn').classList.toggle('hidden', !canConnect);
  $('connectHwpBtn').disabled = state.busy;
}

/** 이 제안들이 한글에 형광펜으로 표시돼 있는지 */
const hasHighlight = (pids) => pids.some((pid) => state.session?.highlights?.pids.includes(Number(pid)));

/** 반영 탭에서 남은 형광펜 수를 알리고 한 번에 지우게 한다 */
function renderHighlightHint(mismatch) {
  const total = state.session?.highlights?.total || 0;
  $('highlightHint').classList.toggle('hidden', state.filter !== 'applied' || !total);
  $('highlightHintText').textContent = `한글에 형광펜으로 표시한 곳이 ${total}군데 있습니다.`;
  $('clearHighlightsBtn').disabled = state.busy || mismatch;
}

/** 한글에 칠한 형광펜을 지운다. pids 가 없으면 모두 */
async function clearHighlights(pids = null) {
  if (!state.session?.docId || state.busy) return;
  state.busy = true;
  renderProposals();
  let notice;
  try {
    const res = await api(`/api/sidebar/docs/${state.session.docId}/highlights/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pids ? { pids } : {}),
    });
    setDocumentSession(res.session);
    notice = res.missed
      ? [`형광펜 ${res.cleared}군데를 지웠습니다. ${res.missed}군데는 한글에서 위치를 확인하지 못했습니다. [다시 불러오기] 후 다시 지워 주세요.`, 'info', 0]
      : [`형광펜 ${res.cleared}군데를 지웠습니다.`, 'success', 3000];
  } catch (e) {
    notice = [e.message, 'error'];
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
    if (isFocusLost()) focusFirst(getActiveTab());
    showAlert(...notice);
  }
}

/** 대기 중인 제안이 하나도 없을 때, 마지막 검토가 어떻게 끝났는지 알린다. 알릴 것이 없으면 빈 글 */
function renderLastReviewHtml() {
  const req = getLatestRequest();
  const box = (title, desc = '') => `<div class="empty-state"><div class="empty-title">${title}</div>${desc}</div>`;
  const line = (text) => `<div class="empty-desc">${text}</div>`;
  if (!req) return box('아직 검토하지 않았습니다', line('위에서 검토할 내용을 정하고 [AI 검토 요청]을 눌러 주세요.'));
  if (isWrongRunner(req)) return box('검토가 멈춰 있습니다', line('위 안내에 따라 취소한 뒤 새로 요청해 주세요.'));
  if (isRequestRunning(req)) return box('AI가 검토하고 있습니다', line('제안이 도착하면 여기에 표시됩니다.'));
  if (req.status === 'cancelled') return box('검토를 취소했습니다', line('취소하기 전에 도착한 제안이 없습니다.'));
  if (req.status !== 'done') return box('검토를 마치지 못했습니다', line('도착한 제안이 없습니다. 다시 요청해 주세요.'));
  if ((state.proposals || []).some((p) => Number(p.rid) === Number(req.rid))) return '';

  const sent = Number(state.lastSubmission?.rid) === Number(req.rid) ? state.lastSubmission.payload : null;
  const selection = sent
    ? Boolean(sent.selectedText)
    : Boolean(req.target?.ref) || String(req.instruction || '').startsWith('[검토 대상 선택 영역]');
  const summary = String(req.summaryBy === 'auto' ? '' : req.summary || req.aiSummary || req.noChangesReason || '')
    .replace(/^문서 변경 없음:\s*/, '').trim();
  return box('검토를 마쳤습니다. 새로 제안할 수정이 없습니다', [
    line(`검토 범위: ${selection ? '선택 영역' : '문서 전체'}`),
    summary ? `<div class="empty-desc review-summary">${escapeHtml(summary)}</div>` : '',
    state.memos?.length ? line(`메모 탭에 의견 ${state.memos.length}건이 있습니다.`) : '',
  ].join(''));
}

function renderProposalList() {
  const { pending, applied, rejected, memos } = updateProposalCounts();
  const hasHwp = Boolean(getActiveHwpInstance());
  // 직접 연 문서는 어느 한글 창이 원본인지 알 수 없어 위치를 찾지 않는다
  const canLocate = hasHwp && state.session?.syncMethod !== 'manual-upload';
  const mismatch = isDocumentMismatched();
  const container = $('proposalList');
  const query = String(state.proposalQuery || '').trim();

  // 도구 바(검색 · 같은 수정 묶기 · 예외 규칙) 상태 갱신
  const totalInTab = state.filter === 'memos'
    ? memos.length
    : (state.filter === 'pending' ? pending.length : state.filter === 'applied' ? applied.length : rejected.length);
  const toolbar = $('proposalToolbar');
  if (toolbar) {
    const showToolbar = Boolean(state.session?.docId) && (totalInTab > 0 || query.length > 0 || (state.exceptions?.length || 0) > 0);
    toolbar.classList.toggle('hidden', !showToolbar);
  }
  renderSearchBarState();
  const clearSearchBtn = $('clearProposalSearchBtn');
  if (clearSearchBtn) clearSearchBtn.classList.toggle('hidden', !query);

  const rawList = state.filter === 'pending' ? pending : state.filter === 'applied' ? applied : rejected;
  const tabGroupedStats = state.filter !== 'memos' ? buildGroupedPendingEntries(rawList) : null;
  const groupBtn = $('groupDuplicatesBtn');
  if (groupBtn) {
    const hasDups = Boolean(tabGroupedStats && tabGroupedStats.dupGroupCount > 0);
    groupBtn.classList.toggle('hidden', state.filter === 'memos' || !hasDups);
    groupBtn.setAttribute('aria-pressed', String(Boolean(state.groupDuplicates)));
    if (hasDups) {
      groupBtn.textContent = state.groupDuplicates
        ? `묶음 ${tabGroupedStats.dupGroupCount}`
        : `묶기 (${tabGroupedStats.dupGroupCount})`;
    }
  }

  const countInfo = $('proposalCountInfo');
  const filteredMemos = state.filter === 'memos' ? memos.filter((m) => matchesMemoQuery(m, query)) : [];

  // 카테고리 필터 칩 바 갱신 (2개 이상의 카테고리가 있을 때만 노출, 복수 선택 지원)
  const catRow = $('categoryFilterRow');
  const focusedCat = catRow.contains(document.activeElement) ? document.activeElement.dataset.cat : '';
  if (catRow) {
    if (state.filter === 'memos' || !rawList.length) {
      state.categoryFilters.clear();
      if (renderCache.categoryFilterSig !== 'hidden') {
        catRow.classList.add('hidden');
        catRow.innerHTML = '';
        renderCache.categoryFilterSig = 'hidden';
      }
    } else {
      const catCounts = {};
      for (const p of rawList) {
        const cid = classifyProposalCategory(p);
        catCounts[cid] = (catCounts[cid] || 0) + 1;
      }
      const presentCats = PROPOSAL_CATEGORIES.filter((c) => (catCounts[c.id] || 0) > 0);
      for (const cid of [...state.categoryFilters]) {
        if (!catCounts[cid]) state.categoryFilters.delete(cid);
      }
      if (presentCats.length < 2) {
        state.categoryFilters.clear();
        if (renderCache.categoryFilterSig !== 'hidden') {
          catRow.classList.add('hidden');
          catRow.innerHTML = '';
          renderCache.categoryFilterSig = 'hidden';
        }
      } else {
        const selectedCats = [...state.categoryFilters].sort();
        const isAllCats = selectedCats.length === 0;
        const catSig = JSON.stringify([selectedCats, rawList.length, presentCats.map((c) => [c.id, catCounts[c.id]])]);
        if (renderCache.categoryFilterSig !== catSig) {
          renderCache.categoryFilterSig = catSig;
          catRow.classList.remove('hidden');
          catRow.innerHTML = [
            `<button type="button" class="cat-chip ${isAllCats ? 'active' : ''}" data-cat="all" aria-pressed="${isAllCats}">전체 ${rawList.length}</button>`,
            ...presentCats.map((c) => {
              const active = state.categoryFilters.has(c.id);
              return `<button type="button" class="cat-chip ${active ? 'active' : ''}" data-cat="${c.id}" aria-pressed="${active}">${escapeHtml(c.label)} ${catCounts[c.id]}</button>`;
            }),
          ].join('');
        }
      }
    }
  }

  if (focusedCat && !catRow.contains(document.activeElement)) {
    const chip = catRow.querySelector(`[data-cat="${focusedCat}"]`) || catRow.querySelector('.cat-chip');
    (chip || getActiveTab()).focus({ preventScroll: true });
  }

  renderConnectHint(hasHwp, totalInTab, applied.length);
  renderHighlightHint(mismatch);

  // 사라진 유형의 필터가 위에서 정리됐을 수 있으므로 버튼 범위를 다시 맞춘다
  renderBulkActions();

  const filteredList = state.filter === 'memos'
    ? []
    : rawList.filter((p) => matchesProposalCategory(p) && matchesProposalQuery(p, query));
  const useGrouping = state.filter !== 'memos' && state.groupDuplicates;
  const displayGrouped = useGrouping ? buildGroupedPendingEntries(filteredList) : null;

  // 표시 항목 전체 선택 체크박스 상태 동기화
  const selectAllWrap = $('selectAllWrap');
  const selectAllCb = $('selectAllVisibleCb');
  if (selectAllWrap && selectAllCb) {
    const showSelectAll = state.filter === 'pending' && filteredList.length > 0;
    selectAllWrap.classList.toggle('hidden', !showSelectAll);
    if (showSelectAll) {
      const visSelectedCount = filteredList.filter((p) => state.selectedPids.has(Number(p.pid))).length;
      selectAllCb.checked = visSelectedCount === filteredList.length;
      selectAllCb.indeterminate = visSelectedCount > 0 && visSelectedCount < filteredList.length;
      selectAllCb.disabled = state.busy;
    }
  }

  const hasCategoryFilter = state.categoryFilters.size > 0;
  if (countInfo) {
    if (state.filter === 'memos') {
      countInfo.textContent = query ? `${filteredMemos.length}/${memos.length}건` : `${memos.length}건`;
    } else if (useGrouping && displayGrouped && displayGrouped.dupGroupCount > 0) {
      countInfo.textContent = (query || hasCategoryFilter)
        ? `${displayGrouped.entries.length}개 (${filteredList.length}건)`
        : `${displayGrouped.entries.length}개 · ${filteredList.length}건`;
    } else {
      countInfo.textContent = (query || hasCategoryFilter)
        ? `${filteredList.length}/${rawList.length}건`
        : (rawList.length ? `${rawList.length}건` : '');
    }
  }

  const editKey = state.editingProposal
    ? `${state.editingProposal.pid}:${state.editingProposal.field}`
    : '';
  const busyPropKey = state.busyProposal
    ? `${state.busyProposal.pid}:${state.busyProposal.action}`
    : '';
  const visibleData = state.filter === 'memos'
    ? filteredMemos.map((m) => [m.id, m.number, m.ref, m.author, m.by, m.text, m.quote, m.anchorText])
    : filteredList.map((p) => [
        p.pid,
        p.status,
        p.type,
        p.ref,
        p.afterRef,
        p.find,
        p.original,
        p.before,
        p.replace,
        p.text,
        p.paragraphs,
        p.summary,
        p.description,
        p.reason,
        p.editedAt,
        state.proposalFailures.get(Number(p.pid))?.reason,
      ]);

  const proposalsSig = JSON.stringify([
    state.session?.hwpPending,
    state.session?.highlights,
    state.session?.lastBackupPath,
    state.session?.lastBackupDocId,
    state.session?.syncMethod,
    hasHwp,
    state.filter,
    state.session?.docId || '',
    canLocate,
    mismatch,
    state.busy,
    busyPropKey,
    state.locatedPid,
    editKey,
    query,
    [...state.categoryFilters].sort(),
    useGrouping,
    [...state.expandedGroups].sort(),
    [...state.groupLocateCursor.entries()],
    applied.length,
    rejected.length,
    visibleData,
    visibleData.length ? '' : renderLastReviewHtml(), // 요청 상태·연결된 AI가 바뀌면 빈 화면 문구도 바뀐다
  ]);
  if (renderCache.proposalsSig === proposalsSig) {
    syncSelectionDom();
    return;
  }
  renderCache.proposalsSig = proposalsSig;

  if (state.filter === 'memos') {
    if (!memos.length) {
      container.innerHTML = `<div class="empty-state"><div class="empty-title">검토 메모가 없습니다</div><div class="empty-desc">확인이 필요한 사항이 있으면 AI가 이곳에 메모를 남깁니다.</div></div>`;
      return;
    }
    if (!filteredMemos.length) {
      container.innerHTML = `<div class="empty-state"><div class="empty-title">"${escapeHtml(query)}"와 일치하는 메모가 없습니다</div><div class="empty-desc">다른 검색어로 찾아보거나 검색어를 지워 주세요.</div></div>`;
      return;
    }
    const dis = state.busy ? 'disabled' : '';
    container.innerHTML = filteredMemos
      .map((m) => {
        const refLabel = m.ref ? formatRefLabel(m.ref) : '';
        const locateSnippet = getMemoLocateSnippet(m);
        const subject = [m.number != null ? `메모 #${m.number}` : '메모', refLabel].filter(Boolean).join(', ');
        return `
      <article class="proposal-card" tabindex="-1" data-card-key="m${escapeHtml(m.id ?? '')}" aria-label="${escapeHtml(subject)}">
        <div class="proposal-head">
          <div class="proposal-tags">
            <span class="badge badge-type">메모${m.number != null ? ` #${escapeHtml(m.number)}` : ''}</span>
            ${refLabel ? `<span class="meta-ref" title="${escapeHtml(m.ref)}">${escapeHtml(refLabel)}</span>` : ''}
          </div>
          <span class="hint">${escapeHtml(m.author || m.by || 'AI')}</span>
        </div>
        <div class="memo-text">${escapeHtml(m.text || '')}</div>
        <div class="proposal-actions">
          <div class="proposal-actions-left">
            ${locateSnippet && canLocate ? `<button type="button" class="btn btn-xs btn-ghost locate-btn" data-ref="${escapeHtml(m.ref || '')}" data-text="${escapeHtml(locateSnippet)}" data-alt-text="" ${ariaFor('한글에서 위치 보기', subject)}>한글에서 위치 보기</button>` : ''}
          </div>
          <div class="proposal-actions-right">
            ${m.id ? `<button type="button" class="btn btn-xs btn-danger-ghost memo-delete-btn" data-memo-id="${escapeHtml(m.id)}" ${ariaFor('삭제', subject)} ${dis || (mismatch ? 'disabled' : '')}>삭제</button>` : ''}
          </div>
        </div>
      </article>`;
      })
      .join('');
    return;
  }

  if (!rawList.length) {
    if (!state.session?.docId) {
      container.innerHTML = renderOnboardingEmptyHtml(hasHwp);
    } else if (state.filter === 'pending') {
      const last = renderLastReviewHtml();
      const handled = applied.length > 0 || rejected.length > 0;
      container.innerHTML = `${last}${handled && !isRequestRunning() ? renderCompletionCardHtml(applied.length, rejected.length) : ''}`
        || '<div class="empty-state"><div class="empty-title">대기 중인 수정 제안이 없습니다</div></div>';
    } else {
      const msg = state.filter === 'applied' ? '아직 반영된 제안이 없습니다' : '거절하거나 되돌린 제안이 없습니다';
      const desc =
        state.filter === 'applied'
          ? '대기 탭에서 원하는 항목의 [반영] 버튼을 눌러 적용해 보세요.'
          : '';
      container.innerHTML = `<div class="empty-state"><div class="empty-title">${msg}</div>${desc ? `<div class="empty-desc">${desc}</div>` : ''}</div>`;
    }
    return;
  }

  if (!filteredList.length) {
    const emptyTitle = query
      ? `"${escapeHtml(query)}"와 일치하는 제안이 없습니다`
      : '선택한 유형에 해당하는 제안이 없습니다';
    const emptyDesc = query
      ? '문구, 문단 번호 또는 #번호로 검색하거나 필터·검색어를 지워 주세요.'
      : '다른 유형을 선택하거나 [전체]를 눌러 모든 제안을 확인해 주세요.';
    container.innerHTML = `<div class="empty-state"><div class="empty-title">${emptyTitle}</div><div class="empty-desc">${emptyDesc}</div></div>`;
    return;
  }

  const unmarkButton = (pids, subject) => (hasHighlight(pids)
    ? `<button type="button" class="btn btn-xs btn-ghost prop-unmark" data-pids="${pids.join(',')}" ${ariaFor('형광펜 지우기', subject)} ${state.busy || mismatch ? 'disabled' : ''}>형광펜 지우기</button>`
    : '');

  const renderSingleCard = (p) => {
    const badgeInfo = getProposalBadgeInfo(p);
    const rawRef = p.ref || p.afterRef || '';
    const refLabel = formatRefLabel(rawRef);
    const loc = getLocateSnippets(p);

    const extraStatusBadge = p.status === 'undone'
      ? '<span class="badge badge-undone">되돌림</span>'
      : '';
    const editedTag = p.editedAt ? '<span class="badge badge-edited">수정됨</span>' : '';

    const isThisBusy = state.busyProposal && Number(state.busyProposal.pid) === Number(p.pid);
    const dis = state.busy ? 'disabled' : '';
    const applyDis = state.busy || mismatch ? 'disabled' : '';
    const isEditing = state.editingProposal && Number(state.editingProposal.pid) === Number(p.pid);

    const subject = `제안 #${p.pid}`;
    let actionButtons = '';
    if (isEditing) {
      const editApplyText = isThisBusy ? '반영 중...' : '수정 후 반영';
      actionButtons = `
        <button type="button" class="btn btn-xs btn-ghost prop-edit-cancel" ${ariaFor('취소', `${subject} 수정`)} ${dis}>취소</button>
        <button type="button" class="btn btn-xs btn-secondary prop-edit-save" data-pid="${p.pid}" ${ariaFor('저장', `${subject} 수정`)} ${dis}>저장</button>
        <button type="button" class="btn btn-xs btn-success prop-edit-apply" data-pid="${p.pid}" ${ariaFor(editApplyText, subject)} ${applyDis}>${editApplyText}</button>
      `;
    } else if (p.status === 'pending') {
      const editLabel = state.editDrafts.has(draftKey(p.pid)) ? '이어서 수정' : '수정';
      const editBtn = isEditableProposal(p)
        ? `<button type="button" class="btn btn-xs btn-secondary prop-edit-start" data-pid="${p.pid}" ${ariaFor(editLabel, subject)} ${dis}>${editLabel}</button>`
        : '';
      const rejectText = isThisBusy && state.busyProposal.action === 'reject' ? '거절 중...' : '거절';
      const applyText = isThisBusy && state.busyProposal.action === 'apply' ? '반영 중...' : '반영';
      actionButtons = `
        ${editBtn}
        <button type="button" class="btn btn-xs btn-ghost prop-action" data-pid="${p.pid}" data-action="reject" ${ariaFor(rejectText, subject)} ${dis}>${rejectText}</button>
        <button type="button" class="btn btn-xs btn-success prop-action" data-pid="${p.pid}" data-action="apply" ${ariaFor(applyText, subject)} ${applyDis}>${applyText}</button>
      `;
    } else if (p.status === 'applied') {
      const undoText = isThisBusy && state.busyProposal.action === 'undo' ? '되돌리는 중...' : '되돌리기';
      actionButtons = `<button type="button" class="btn btn-xs btn-secondary prop-action" data-pid="${p.pid}" data-action="undo" ${ariaFor(undoText, subject)} ${applyDis}>${undoText}</button>`;
    } else {
      const reopenText = isThisBusy && state.busyProposal.action === 'reopen' ? '여는 중...' : '다시 열기';
      actionButtons = `<button type="button" class="btn btn-xs btn-secondary prop-action" data-pid="${p.pid}" data-action="reopen" ${ariaFor(reopenText, subject)} ${dis}>${reopenText}</button>`;
    }

    const canExcept = p.status === 'pending' && p.type === 'replace' && !isEditing && Boolean(p.find ?? p.original);
    const exceptBtn = canExcept
      ? `<button type="button" class="btn btn-xs btn-ghost prop-except-btn" data-pids="${p.pid}" data-find="${escapeHtml(p.find ?? p.original ?? '')}" data-replace="${escapeHtml(p.replace ?? '')}" title="이 표기를 예외로 등록하고 앞으로 수정 제안하지 않습니다" ${ariaFor('표기 예외', subject)} ${dis}>표기 예외</button>`
      : '';

    const isNonTextDupReason = !['replace', 'insert', 'delete', 'delete_paragraphs'].includes(p.type)
      && !p.summary && !p.description && Boolean(p.reason);
    const isLocated = state.locatedPid != null && Number(state.locatedPid) === Number(p.pid);
    const isChecked = p.status === 'pending' && state.selectedPids.has(Number(p.pid));
    const checkHtml = p.status === 'pending' && !isEditing
      ? `<label class="card-check-wrap" title="일괄 반영·거절할 항목으로 체크"><input type="checkbox" class="prop-select-cb" data-pid="${p.pid}" aria-label="제안 #${p.pid} 선택" ${isChecked ? 'checked' : ''} ${dis} /></label>`
      : '';

    const explanation = !isEditing ? buildProposalExplanation(p, { isNonTextDupReason }) : '';

    return `
      <article class="proposal-card status-${escapeHtml(p.status)}${isEditing ? ' is-editing' : ''}${isLocated ? ' is-located' : ''}${isChecked ? ' is-checked' : ''}" tabindex="-1" data-card-key="p${p.pid}" aria-label="${escapeHtml([`제안 #${p.pid}`, badgeInfo.label, refLabel].filter(Boolean).join(', '))}">
        <div class="proposal-head">
          <div class="proposal-tags">
            ${checkHtml}
            <span class="badge ${badgeInfo.badgeClass}">${escapeHtml(badgeInfo.label)}</span>
            ${refLabel ? `<span class="meta-ref" title="${escapeHtml(rawRef)}">${escapeHtml(refLabel)}</span>` : ''}
            ${extraStatusBadge}
            ${editedTag}
          </div>
          <span class="hint">#${p.pid}</span>
        </div>
        ${renderProposalDiff(p)}
        ${explanation ? `<div class="proposal-reason">${escapeHtml(explanation)}</div>` : ''}
        ${renderProposalFailures([p])}
        <div class="proposal-actions">
          <div class="proposal-actions-left">
            ${loc.primary && canLocate ? `<button type="button" class="btn btn-xs btn-ghost locate-btn" data-pid="${p.pid}" data-ref="${escapeHtml(rawRef)}" data-text="${escapeHtml(loc.primary)}" data-alt-text="${escapeHtml(loc.fallback)}" ${ariaFor('한글에서 위치 보기', subject)}>한글에서 위치 보기</button>` : ''}
            ${exceptBtn}
            ${p.status === 'applied' ? unmarkButton([p.pid], subject) : ''}
          </div>
          <div class="proposal-actions-right">
            ${actionButtons}
          </div>
        </div>
      </article>
    `;
  };

  const renderGroupCard = (entry) => {
    const { key, items, sample } = entry;
    const pids = items.map((x) => Number(x.pid));
    const pidsCsv = pids.join(',');
    const firstRef = formatRefLabel(sample.ref || sample.afterRef || '');
    const locSummary = firstRef ? `${firstRef} 외 ${items.length - 1}곳` : `${items.length}곳`;
    const isExpanded = state.expandedGroups.has(key);
    const dis = state.busy ? 'disabled' : '';
    const applyDis = state.busy || mismatch ? 'disabled' : '';
    const findStr = String(sample.find ?? sample.original ?? '');
    const repStr = String(sample.replace ?? '');
    const patternText = findStr || repStr;
    const subject = `동일 패턴 "${patternText.length > 20 ? `${patternText.slice(0, 20)}…` : patternText}"`;
    const isPendingTab = state.filter === 'pending';
    const isAppliedTab = state.filter === 'applied';
    const cardStatusClass = isPendingTab ? 'status-pending' : isAppliedTab ? 'status-applied' : 'status-rejected';

    const checkedInGroup = isPendingTab ? pids.filter((pid) => state.selectedPids.has(pid)).length : 0;
    const allGroupChecked = isPendingTab && checkedInGroup === pids.length;
    const partialGroupChecked = isPendingTab && checkedInGroup > 0 && checkedInGroup < pids.length;
    const groupLocIdx = state.groupLocateCursor.get(key) || 0;
    const nextLocNum = (groupLocIdx % items.length) + 1;

    const membersHtml = isExpanded
      ? `<div class="group-members">${items.map((m) => {
          const mRawRef = m.ref || m.afterRef || '';
          const mRef = formatRefLabel(mRawRef) || `#${m.pid}`;
          const mLoc = getLocateSnippets(m);
          const mLocated = state.locatedPid != null && Number(state.locatedPid) === Number(m.pid);
          const mChecked = isPendingTab && state.selectedPids.has(Number(m.pid));
          const mSubject = `제안 #${m.pid}`;
          const mActions = isPendingTab
            ? `<button type="button" class="btn btn-xs btn-ghost prop-action" data-pid="${m.pid}" data-action="reject" ${ariaFor('거절', mSubject)} ${dis}>거절</button>
               <button type="button" class="btn btn-xs btn-success prop-action" data-pid="${m.pid}" data-action="apply" ${ariaFor('반영', mSubject)} ${applyDis}>반영</button>`
            : isAppliedTab
              ? `<button type="button" class="btn btn-xs btn-secondary prop-action" data-pid="${m.pid}" data-action="undo" ${ariaFor('되돌리기', mSubject)} ${applyDis}>되돌리기</button>`
              : `<button type="button" class="btn btn-xs btn-secondary prop-action" data-pid="${m.pid}" data-action="reopen" ${ariaFor('다시 열기', mSubject)} ${dis}>다시 열기</button>`;
          return `
            <div class="group-member-row${mLocated ? ' is-located' : ''}">
              <div class="group-member-info">
                ${isPendingTab ? `<label class="card-check-wrap" title="제안 #${m.pid} 선택"><input type="checkbox" class="prop-select-cb" data-pid="${m.pid}" aria-label="제안 #${m.pid} 선택" ${mChecked ? 'checked' : ''} ${dis} /></label>` : ''}
                <span class="group-member-pid">#${m.pid}</span>
                <span class="group-member-ref" title="${escapeHtml(mRawRef)}">${escapeHtml(mRef)}</span>
              </div>
              <div class="group-member-btns">
                ${mLoc.primary && canLocate ? `<button type="button" class="btn btn-xs btn-ghost locate-btn" data-pid="${m.pid}" data-ref="${escapeHtml(mRawRef)}" data-text="${escapeHtml(mLoc.primary)}" data-alt-text="${escapeHtml(mLoc.fallback)}" ${ariaFor('위치 보기', mSubject)}>위치 보기</button>` : ''}
                ${isAppliedTab ? unmarkButton([m.pid], mSubject) : ''}
                ${mActions}
              </div>
            </div>`;
        }).join('')}</div>`
      : '';

    const groupExplanation = buildProposalExplanation(sample);
    const groupBadgeInfo = getProposalBadgeInfo(sample);
    const groupCheckHtml = isPendingTab
      ? `<label class="card-check-wrap" title="이 묶음 ${items.length}건 모두 선택"><input type="checkbox" class="group-select-cb" data-pids="${pidsCsv}" aria-label="${escapeHtml(`${subject} ${items.length}건 전체 선택`)}" ${allGroupChecked ? 'checked' : ''} data-indeterminate="${partialGroupChecked ? '1' : '0'}" ${dis} /></label>`
      : '';
    const expandText = `적용 위치 ${items.length}곳 ${isExpanded ? '접기' : '펼치기'}`;
    const cycleText = `한글에서 위치 보기 ${nextLocNum}/${items.length}`;
    const groupFooterLeft = isPendingTab
      ? `<button type="button" class="btn btn-xs btn-ghost prop-except-btn" data-pids="${pidsCsv}" data-find="${escapeHtml(findStr)}" data-replace="${escapeHtml(repStr)}" title="이 표기를 예외로 등록하고 일치하는 ${items.length}건을 모두 제외합니다" ${ariaFor('표기 예외', subject)} ${dis}>표기 예외</button>`
      : isAppliedTab ? unmarkButton(pids, subject) : '';
    const groupFooterRight = isPendingTab
      ? `<button type="button" class="btn btn-xs btn-ghost prop-group-action" data-pids="${pidsCsv}" data-action="reject" ${ariaFor(`${items.length}건 거절`, subject)} ${dis}>${items.length}건 거절</button>
         <button type="button" class="btn btn-xs btn-success prop-group-action" data-pids="${pidsCsv}" data-action="apply" ${ariaFor(`${items.length}건 반영`, subject)} ${applyDis}>${items.length}건 반영</button>`
      : isAppliedTab
        ? `<button type="button" class="btn btn-xs btn-secondary prop-group-action" data-pids="${pidsCsv}" data-action="undo" ${ariaFor(`${items.length}건 되돌리기`, subject)} ${applyDis}>${items.length}건 되돌리기</button>`
        : `<button type="button" class="btn btn-xs btn-secondary prop-group-action" data-pids="${pidsCsv}" data-action="reopen" ${ariaFor(`${items.length}건 다시 열기`, subject)} ${dis}>${items.length}건 다시 열기</button>`;

    return `
      <article class="proposal-card is-group ${cardStatusClass}${allGroupChecked ? ' is-checked' : ''}" tabindex="-1" data-card-key="g${escapeHtml(key)}" aria-label="${escapeHtml(`${subject} ${items.length}건, ${groupBadgeInfo.label}, ${locSummary}`)}">
        <div class="proposal-head">
          <div class="proposal-tags">
            ${groupCheckHtml}
            <span class="badge ${groupBadgeInfo.badgeClass}">${escapeHtml(groupBadgeInfo.label)}</span>
            <span class="badge badge-group">동일 패턴 ${items.length}건</span>
            <span class="meta-ref" title="${escapeHtml(locSummary)}">${escapeHtml(locSummary)}</span>
          </div>
          <span class="hint">#${items[0].pid}…</span>
        </div>
        ${renderProposalDiff(sample)}
        ${groupExplanation ? `<div class="proposal-reason">${escapeHtml(groupExplanation)}</div>` : ''}
        ${renderProposalFailures(items)}
        <div class="group-expand-row">
          <div class="group-expand-head">
            <button type="button" class="group-expand-btn" data-group-key="${escapeHtml(key)}" aria-expanded="${isExpanded}" ${ariaFor(expandText, subject)}>
              ${isExpanded ? SVG_CHEVRON_DOWN : SVG_CHEVRON_RIGHT}
              <span>${expandText}</span>
            </button>
          </div>
          ${membersHtml}
        </div>
        <div class="proposal-actions">
          <div class="proposal-actions-left">
            ${canLocate ? `<button type="button" class="btn btn-xs btn-ghost group-locate-cycle-btn" data-group-key="${escapeHtml(key)}" data-pids="${pidsCsv}" title="누를 때마다 다음 적용 위치로 이동합니다" ${ariaFor(cycleText, subject)}>${cycleText}</button>` : ''}
            ${groupFooterLeft}
          </div>
          <div class="proposal-actions-right">
            ${groupFooterRight}
          </div>
        </div>
      </article>
    `;
  };

  if (useGrouping && displayGrouped) {
    container.innerHTML = displayGrouped.entries
      .map((entry) => (entry.kind === 'group' ? renderGroupCard(entry) : renderSingleCard(entry.item)))
      .join('');
    syncSelectionDom();
    return;
  }

  container.innerHTML = filteredList.map(renderSingleCard).join('');
  syncSelectionDom();
}

function scheduleNextPoll() {
  clearTimeout(pollTimer);
  pollTimer = null;
  if (document.hidden) return;
  pollTimer = setTimeout(() => {
    pollState({ background: true });
  }, POLL_INTERVAL_MS);
}

async function pollState({ background = false } = {}) {
  if (background && (state.busy || document.hidden)) {
    scheduleNextPoll();
    return;
  }
  if (pollInFlight) {
    if (!background) pollQueued = true;
    return;
  }
  pollInFlight = true;
  clearTimeout(pollTimer);
  pollTimer = null;
  try {
    const beforePoll = state.session;
    const s = await api('/api/sidebar/state');
    if (beforePoll !== state.session) return;
    state.hwp = s.hwp;
    setDocumentSession(s.session);
    state.codex = s.codex;
    if (Array.isArray(s.aiProviders) && s.aiProviders.length) {
      state.aiProviders = s.aiProviders.map((p) => {
        const fb = AI_PROVIDER_FALLBACK.find((x) => x.id === p.id);
        return {
          ...p,
          models: Array.isArray(p.models) && p.models.length ? p.models : (fb?.models || []),
        };
      });
    }
    if (s.aiSettings) state.aiSettings = s.aiSettings;
    state.core = s.core || null;
    state.dock = s.dock;
    if (s.app) state.app = s.app;
    if (s.update) state.update = s.update;
    if (Array.isArray(s.exceptions)) state.exceptions = s.exceptions;

    if (state.session?.docId) {
      const snap = await api(`/api/sidebar/docs/${state.session.docId}/snapshot-state`);
      if (state.session !== s.session) return;
      state.doc = snap.doc;
      state.requests = snap.requests || [];
      state.proposals = snap.proposals || [];
      state.memos = snap.memos || [];
      state.attachments = snap.attachments || [];
      state.activity = Array.isArray(snap.activity)
        ? snap.activity
        : (Array.isArray(snap.activity?.items) ? snap.activity.items : []);
    } else {
      state.doc = null;
      state.requests = [];
      state.proposals = [];
      state.memos = [];
      state.attachments = [];
      state.activity = [];
    }
    state.pollFailCount = 0;
    renderHeader();
    renderUpdateUI();
    keepListPosition(renderActiveRequest);
    renderExceptionsDrawer();
    if (state.editingProposal && !state.proposals.some((p) =>
      p.pid === state.editingProposal.pid && isEditableProposal(p))) {
      state.editingProposal = null;
    }
    if (!state.editingProposal) {
      restorePendingDraft();
      renderProposals();
    } else {
      updateProposalCounts();
    }
  } catch (e) {
    state.pollFailCount++;
    if (state.pollFailCount === 2) {
      announceStatus('사이드바 프로그램과 연결이 끊어졌습니다.');
      renderHeader();
    }
    console.error(e);
  } finally {
    pollInFlight = false;
    if (pollQueued) {
      pollQueued = false;
      pollState();
    } else {
      scheduleNextPoll();
    }
  }
}

/** 다른 문서나 검토로 바뀔 때 이전 목록에 딸린 화면 상태를 비운다 */
function resetDocViewState() {
  state.editingProposal = null;
  state.selectedPids.clear();
  state.proposalFailures.clear();
  state.expandedGroups.clear();
  state.groupLocateCursor.clear();
  state.categoryFilters.clear();
  state.composerExpandedOverride = null;
}

function fmtReviewDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

async function loadReviews() {
  const box = $('reviewList');
  if (!box.childElementCount) box.innerHTML = '<div class="hint">저장된 검토를 불러오는 중...</div>';
  try {
    const { reviews } = await api('/api/sidebar/reviews');
    box.innerHTML = reviews.length
      ? reviews.map((r) => {
          const isOpen = r.docId === state.session?.docId;
          const counts = [`대기 ${r.pending}`, `반영 ${r.applied}`, `거절 ${r.closed}`].join(' · ');
          return `
            <div class="review-item" role="listitem">
              <div class="review-item-body">
                <div class="review-item-name"${r.sourcePath ? ` title="${escapeHtml(r.sourcePath)}"` : ''}>${escapeHtml(r.name)}</div>
                <div class="review-item-meta">${escapeHtml(fmtReviewDate(r.updatedAt))} · ${r.running ? '검토 중 · ' : ''}${counts}</div>
              </div>
              ${isOpen
                ? '<span class="badge badge-type">열려 있음</span>'
                : `<button type="button" class="btn btn-xs btn-secondary review-open-btn" data-doc-id="${escapeHtml(r.docId)}" ${ariaFor('열기', `${r.name} 검토, ${fmtReviewDate(r.updatedAt)}`)}>열기</button>`}
            </div>`;
        }).join('')
      : '<div class="hint">아직 저장된 검토가 없습니다. AI 검토를 마치면 이곳에 나타납니다.</div>';
  } catch (e) {
    box.innerHTML = `<div class="hint">저장된 검토를 불러오지 못했습니다: ${escapeHtml(e.message)}</div>`;
  }
}

function requestOpenReview(docId) {
  if (state.busy) return undefined;
  if (!state.session?.hwpPending) return openReview(docId);
  return showInlineConfirm({
    containerId: 'reviewOpenConfirm',
    message: '지금 문서에 아직 한글로 적용하지 못한 수정이 있습니다. 다른 검토를 열면 다시 적용할 수 없습니다. 계속할까요?',
    confirmLabel: '검토 열기',
    danger: true,
    onConfirm: () => openReview(docId),
  });
}

async function openReview(docId) {
  if (state.busy) return;
  const ctrl = new AbortController();
  state.busy = true;
  renderHeader();
  renderProposals();
  for (const btn of $('reviewList').querySelectorAll('.review-open-btn')) {
    btn.disabled = true;
    if (btn.dataset.docId === docId) {
      btn.textContent = '여는 중...';
      btn.setAttribute('aria-label', btn.getAttribute('aria-label').replace(/^열기/, '여는 중...'));
    }
  }
  // 한글이 큰 문서를 여는 데 오래 걸릴 수 있어 기다리다 그만둘 수 있게 한다
  showAlert('저장된 검토와 한글 문서를 여는 중입니다. 큰 문서는 시간이 걸릴 수 있습니다.', 'info', 0, { label: '취소', onClick: () => ctrl.abort() });
  $('alertActionBtn').focus();
  try {
    const res = await api('/api/sidebar/reviews/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docId }),
      signal: ctrl.signal,
    });
    setDocumentSession(res.session);
    state.filter = 'pending';
    setDrawerOpen('reviewsDrawer', false);
    await pollState();
    showAlert(res.connected
      ? `"${res.session.sourceName}" 검토를 열고 한글 문서에 연결했습니다.${settledNote(res.settled)}`
      : `"${res.session.sourceName}" 검토 내용만 열었습니다. ${res.reason}`,
    res.connected && !settledNote(res.settled) ? 'success' : 'info', res.connected && !settledNote(res.settled) ? 4000 : 15000);
  } catch (e) {
    if (ctrl.signal.aborted) showAlert('검토 열기를 취소했습니다. 한글에서는 문서가 그대로 열릴 수 있습니다.', 'info');
    else showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
  }
  if ($('reviewsDrawer').classList.contains('hidden')) {
    focusFirst(getActiveTab());
  } else {
    await loadReviews();
    focusFirst([...$('reviewList').querySelectorAll('.review-open-btn')].find((b) => b.dataset.docId === docId));
  }
}

/** 다시 불러온 한글 본문에 맞춰 상태가 바뀐 제안을 알리는 문구 */
function settledNote(settled) {
  const back = settled?.returned || [];
  const kept = settled?.kept || [];
  const parts = [];
  if (back.length) parts.push(` 한글 본문에 없는 제안 ${back.length}건(${summarizePids([...back].sort((a, b) => a - b))})을 대기로 되돌렸습니다. 다시 반영할 수 있습니다.`);
  if (kept.length) parts.push(` 한글 본문에 남아 있는 제안 ${kept.length}건(${summarizePids([...kept].sort((a, b) => a - b))})은 반영 상태로 맞췄습니다.`);
  return parts.join('');
}

async function syncFromHangul({ newSession = false } = {}) {
  if (!newSession && state.session?.hwpPending && !window.confirm(
    '한글에 아직 적용되지 않은 수정이 있습니다.\n지금 다시 불러오면 한글의 현재 내용이 기준이 되고, 한글에 없는 제안은 대기 목록으로 돌아옵니다.\n\n계속할까요?'
  )) return;
  state.busy = true;
  $('syncBtn').disabled = true;
  $('syncBtn').textContent = '불러오는 중...';
  try {
    const saveFirst = $('saveFirstCheck').checked;
    const res = await api('/api/sidebar/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        index: state.selectedInstanceIndex,
        hwnd: getActiveHwpInstance()?.hwnd || 0,
        saveFirst,
        newSession,
      }),
    });
    setDocumentSession(res.session);
    const settled = settledNote(res.settled);
    const methodLabel = SYNC_METHOD_LABELS[res.session.syncMethod] || '문서 동기화 완료';
    const resetNote = res.sessionReset && res.resetReason === 'sections-changed'
      ? ' · 구역 구조가 달라 새 검토 세션으로 열었습니다'
      : '';
    const prev = res.previousReview;
    if (prev) {
      showAlert(`"${res.session.sourceName}" 문서를 불러왔습니다. 이 문서의 지난 검토에 대기 제안 ${prev.pending}건이 남아 있습니다.`, 'success', 15000, {
        label: '지난 검토 열기',
        onClick: () => openReview(prev.docId),
      });
    } else {
      showAlert(`"${res.session.sourceName}" 문서를 불러왔습니다 (${methodLabel}${resetNote}).${settled}`, settled ? 'info' : 'success', settled ? 15000 : undefined);
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    $('syncBtn').disabled = false;
    renderHeader();
    renderProposals();
  }
}

async function captureSelection({ silentEmpty = false } = {}) {
  if (state.session?.syncMethod === 'manual-upload' || isDocumentMismatched()) return false;
  const sequence = ++captureSequence;
  const windowKey = selectionWindowKey();
  const btn = $('captureSelectionBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await api('/api/sidebar/hwp/selection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        index: state.selectedInstanceIndex,
        docId: state.session?.docId || null,
      }),
    });
    if (sequence !== captureSequence || windowKey !== selectionWindowKey()) return false;
    if (!res.hasSelection || !res.text) {
      if (!silentEmpty) {
        showAlert('한글에서 드래그된 영역이 없습니다. 한글 본문에서 문장을 드래그한 뒤 다시 눌러 주세요.', 'info', 4500);
      }
      return false;
    }
    state.selection = {
      source: res.selectionSource || { docId: state.session?.docId, syncedAt: state.session?.syncedAt },
      windowKey,
      text: res.text,
      matched: Boolean(res.matched),
      target: res.target || null,
      charCount: res.charCount || res.text.length,
      lineCount: res.lineCount || 1,
    };
    state.scope = 'selection';
    renderHeader();
    if (!state.session?.docId) {
      showAlert('선택 영역을 가져왔습니다. 상단에서 [문서 불러오기] 후 검토를 요청해 주세요.', 'info', 5500);
    } else if (res.matched) {
      showAlert(`선택 영역(${formatTargetRef(res.target)})을 불러왔습니다.`, 'success', 3500);
    } else {
      showAlert('선택 텍스트를 가져왔습니다. 최근 수정본이라면 [다시 불러오기] 후 가져오면 더 정확합니다.', 'info', 5500);
    }
    $('instructionInput').focus();
    return true;
  } catch (e) {
    showAlert(e.message, 'error');
    return false;
  } finally {
    renderHeader();
  }
}

async function ensureDocForAttachment() {
  if (state.session?.docId) return state.session.docId;
  if (getActiveHwpInstance()) {
    const saveFirst = $('saveFirstCheck').checked;
    const res = await api('/api/sidebar/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ index: state.selectedInstanceIndex, saveFirst }),
    });
    setDocumentSession(res.session);
    return state.session.docId;
  }
  throw new Error('먼저 한글 문서를 열거나 [.hwpx 직접 열기]로 문서를 불러와 주세요.');
}

const BIG_ATTACHMENT_BYTES = 128 * 1024 * 1024;
/** 큰 한글 파일은 그림을 줄이느라 수십 초 걸리므로 무엇을 하는 중인지 먼저 알린다 */
function announceBigAttachments(files) {
  const big = files.filter((f) => f.size > BIG_ATTACHMENT_BYTES && /\.hwpx$/i.test(f.name));
  if (big.length) showAlert(`큰 한글 파일의 그림을 줄여 첨부하는 중입니다. 1분쯤 걸릴 수 있습니다. (${big.map((f) => f.name).join(', ')})`, 'info', 0);
}

async function uploadAttachmentFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length || state.busy) return;
  state.busy = true;
  renderHeader();
  try {
    const docId = await ensureDocForAttachment();
    let okCount = 0;
    const failed = [];
    const notices = [];
    for (const file of files) {
      try {
        announceBigAttachments([file]);
        const res = await api(`/api/sidebar/docs/${docId}/attachments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-file-name': encodeURIComponent(file.name),
          },
          body: file,
        });
        for (const a of res.added || []) {
          state.knownAids.add(a.aid);
          state.selectedAids.add(a.aid);
        }
        if (res.notice) notices.push(`${file.name}: ${res.notice}`);
        okCount++;
      } catch (err) {
        failed.push(`${file.name}: ${err.message}`);
      }
    }
    await pollState();
    if (notices.length) {
      showAlert([...notices, ...failed].join('\n'), 'info', 0);
    } else if (okCount && !failed.length) {
      showAlert(`참고 자료 ${okCount}건을 추가했습니다. [자료 대조]를 눌러 검토를 시작해 보세요.`, 'success', 4500);
    } else if (okCount && failed.length) {
      showAlert(`참고 자료 ${okCount}건 추가 완료 (실패 ${failed.length}건: ${failed[0]})`, 'info', 6500);
    } else {
      showAlert(failed[0] || '참고 자료 추가에 실패했습니다.', 'error');
    }
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function scanAndOpenPath(explicitPath = '') {
  const filePath = String(explicitPath || '').trim();
  if (!filePath) return showAlert('참고할 파일 또는 폴더 경로를 선택해 주세요.', 'error');
  if (state.busy) return;

  state.busy = true;
  renderHeader();
  try {
    const scan = await api('/api/sidebar/hwp/scan-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath }),
    });

    if (!scan.isDirectory && scan.file) {
      const docId = await ensureDocForAttachment();
      announceBigAttachments([scan.file]);
      const res = await api(`/api/sidebar/docs/${docId}/attachments/from-files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: [scan.file] }),
      });
      for (const a of res.added || []) {
        if (a?.aid) {
          state.knownAids.add(a.aid);
          state.selectedAids.add(a.aid);
        }
      }
      await pollState();
      if (res.notices?.length) showAlert(res.notices.join('\n'), 'info', 0);
      else showAlert(`참고 자료를 추가했습니다 (${scan.file.name}).`, 'success', 4000);
      return;
    }

    const allFiles = collectVisibleTreeFiles(scan.tree, 'all', []);
    const remainingSlots = Math.max(0, 100 - (state.attachments?.length || 0));
    state.folderScan = {
      rootPath: scan.rootPath,
      rootName: scan.rootName,
      tree: scan.tree,
      totalFiles: scan.totalFiles,
      folderCount: scan.folderCount,
      extCounts: scan.extCounts || {},
      truncated: Boolean(scan.truncated),
      filterExt: 'all',
      checkedPaths: new Set(allFiles.slice(0, remainingSlots).map((f) => f.fullPath)),
      collapsedDirs: new Set(),
    };
    renderFolderPicker();
    showAlert(`"${scan.rootName}"에서 ${scan.totalFiles}개 파일을 찾았습니다. 필요한 파일을 골라 추가해 주세요.`, 'info', 5000);
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function confirmAddFolderFiles() {
  const scan = state.folderScan;
  if (!scan || !scan.checkedPaths.size || state.busy) return;

  const allFiles = collectVisibleTreeFiles(scan.tree, 'all', []);
  const chosen = allFiles
    .filter((f) => scan.checkedPaths.has(f.fullPath))
    .map((f) => ({ fullPath: f.fullPath, relPath: f.relPath, name: f.name, size: f.size }));

  if (!chosen.length) return showAlert('추가할 파일을 하나 이상 선택해 주세요.', 'error');

  state.busy = true;
  renderHeader();
  try {
    const docId = await ensureDocForAttachment();
    announceBigAttachments(chosen);
    const res = await api(`/api/sidebar/docs/${docId}/attachments/from-files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootPath: scan.rootPath,
        rootName: scan.rootName,
        files: chosen,
      }),
    });
    for (const a of res.added || []) {
      if (a?.aid) {
        state.knownAids.add(a.aid);
        state.selectedAids.add(a.aid);
      }
    }
    state.folderScan = null;
    renderFolderPicker();
    await pollState();
    const addedCount = (res.added || []).length;
    const truncMsg = res.truncated ? ' (문서당 최대 100건 한도 적용)' : '';
    const failed = (res.errors || []).map((e) => `${e.file}: ${e.error}`);
    const details = [...(res.notices || []), ...failed];
    showAlert([`폴더 구조를 유지해 참고 자료 ${addedCount}건을 추가했습니다.${truncMsg}`, ...details].join('\n'), details.length ? 'info' : 'success', details.length ? 0 : 4500);
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function pickAttachmentPathFromExplorer() {
  if (state.busy) return;
  const pickBtn = $('pickPathBtn');
  if (pickBtn) pickBtn.disabled = true;
  try {
    const res = await api('/api/sidebar/hwp/pick-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (res.cancelled || !res.path) return;
    await scanAndOpenPath(res.path);
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    if (pickBtn) pickBtn.disabled = false;
    renderHeader();
  }
}

async function removeAttachment(aid) {
  if (!state.session?.docId || !aid || state.busy) return;
  state.busy = true;
  renderHeader();
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/attachments/${encodeURIComponent(aid)}`, {
      method: 'DELETE',
    });
    state.selectedAids.delete(aid);
    state.knownAids.delete(aid);
    await pollState();
    showAlert('참고 자료를 제거했습니다.', 'info', 2500);
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function removeAttachmentsBatch(aids, label = '') {
  if (!state.session?.docId || state.busy) return;
  const list = Array.isArray(aids) ? aids.filter(Boolean) : [];
  state.busy = true;
  renderHeader();
  try {
    const res = await api(`/api/sidebar/docs/${state.session.docId}/attachments`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(list.length ? { aids: list } : {}),
    });
    for (const aid of res.deleted || []) {
      state.selectedAids.delete(aid);
      state.knownAids.delete(aid);
    }
    await pollState();
    const n = (res.deleted || []).length;
    showAlert(label ? `${label} (${n}건)을 제거했습니다.` : `참고 자료 ${n}건을 제거했습니다.`, 'info', 3000);
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
  }
}

function draftKey(pid) {
  return JSON.stringify([state.session?.docId, Number(pid)]);
}

function hasUnsavedEdit(pids) {
  const pid = pids.find((id) => state.editDrafts.has(draftKey(id)));
  if (pid == null) return false;
  showAlert(`제안 #${pid}에 저장하지 않은 수정이 있습니다. 먼저 수정 내용을 저장하거나 취소해 주세요.`, 'info');
  return true;
}

function discardCurrentDraft() {
  if (state.editingProposal) state.editDrafts.delete(draftKey(state.editingProposal.pid));
  state.editingProposal = null;
}

function restorePendingDraft() {
  if (state.filter !== 'pending' || state.editingProposal || !state.editDrafts.size) return;
  for (const draft of [...state.editDrafts.values()].reverse()) {
    if (draft.docId !== state.session?.docId) continue;
    const p = state.proposals.find((item) => Number(item.pid) === Number(draft.pid));
    if (p && isEditableProposal(p) && draft.original === (p[draft.field] ?? '') && draft.ref === p.ref) {
      state.editingProposal = draft;
      return;
    }
  }
}

function startEditProposal(pid) {
  const p = (state.proposals || []).find((x) => Number(x.pid) === Number(pid));
  if (!p || !isEditableProposal(p)) return;
  const field = p.type === 'insert' ? 'text' : 'replace';
  const value = p.type === 'insert' ? (p.text || '') : (p.replace ?? '');
  const draft = state.editDrafts.get(draftKey(pid));
  state.editingProposal = draft && draft.original === value && draft.ref === p.ref
    ? draft
    : { docId: state.session.docId, pid: p.pid, ref: p.ref, field, value, original: value };
  renderProposals();
  const ta = $('proposalEditTextarea');
  if (ta) {
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);
    // 입력란과 저장 버튼이 화면 아래로 가려질 때만, 가려진 만큼 올린다
    const scroller = $('mainScroll');
    const hidden = ta.closest('.proposal-card').getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom + 8;
    if (hidden > 0) scroller.scrollTop += hidden;
  }
}

async function saveEditedProposal(pid, { applyAfter = false } = {}) {
  if (!state.session?.docId || !state.editingProposal || state.busy) return;
  if (applyAfter && isDocumentMismatched()) {
    return showAlert('열린 한글 문서가 불러온 문서와 달라 반영할 수 없습니다.', 'error');
  }
  const ta = $('proposalEditTextarea');
  const nextVal = ta ? ta.value : state.editingProposal.value;
  const editing = state.editingProposal;
  const key = draftKey(pid);
  const field = editing.field;
  const p = (state.proposals || []).find((x) => Number(x.pid) === Number(pid));
  const unchanged = p && ((field === 'replace' ? (p.replace ?? '') : (p.text ?? '')) === nextVal);

  state.busy = true;
  state.busyProposal = applyAfter ? { pid: Number(pid), action: 'apply' } : null;
  renderProposals();
  try {
    if (!unchanged) {
      await api(`/api/sidebar/docs/${state.session.docId}/proposals/${pid}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: nextVal }),
      });
    }

    if (applyAfter) {
      await api(`/api/sidebar/docs/${state.session.docId}/proposals/${pid}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      state.editDrafts.delete(key);
      if (state.editingProposal === editing) state.editingProposal = null;
      const shouldSyncHwp = Boolean(getActiveHwpInstance() && state.session.syncMethod !== 'manual-upload');
      if (shouldSyncHwp) {
        try {
          const locate = buildPostApplyLocate(p, { action: 'apply', overrideText: nextVal });
          const patches = [buildTextPatchFromProposal(p, { action: 'apply', overrideText: nextVal })].filter(Boolean);
          const pushed = await pushCurrentDocToHangul({ skipBackupIfExists: true, locate, patches });
          const note = hwpPendingNote();
          showAlert(note || `제안 #${pid}을 수정 후 한글 문서에 바로 반영했습니다.${highlightNote(pushed)}`, note ? 'info' : 'success', note ? 8000 : 3500);
        } catch (hwpErr) {
          showAlert(`제안 #${pid} 수정·반영은 저장되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error');
        }
      } else {
        showAlert(`제안 #${pid}을 수정 후 반영했습니다. 하단 [.hwpx 저장]으로 내려받을 수 있습니다.`, 'success', 4000);
      }
    } else {
      state.editDrafts.delete(key);
      if (state.editingProposal === editing) state.editingProposal = null;
      showAlert(`제안 #${pid} 내용을 저장했습니다.`, 'success', 2500);
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    state.busyProposal = null;
    renderHeader();
    renderProposals();
  }
}

async function submitReview() {
  if (isRequestRunning()) return;
  if (!state.session?.docId) return showAlert('먼저 상단에서 [문서 불러오기]를 눌러 주세요.', 'error');
  const instruction = $('instructionInput').value.trim();
  const instrErr = $('instructionError');
  if (!instruction) {
    if (instrErr) {
      instrErr.textContent = 'AI에게 맡길 검토 지시 내용을 입력해 주세요.';
      instrErr.classList.remove('hidden');
    }
    $('instructionInput').focus();
    return;
  }
  if (instrErr) instrErr.classList.add('hidden');
  if (state.scope === 'selection' && !state.selection?.text) {
    return showAlert('먼저 한글에서 영역을 드래그한 뒤 [다시 가져오기]를 눌러 주세요.', 'error');
  }

  if (state.activePresetId === 'compare' && !state.selectedAids.size) {
    updatePresetAttachHint();
    $('presetAttachHint').scrollIntoView({ block: 'nearest' });
    focusFirst(document.querySelector('#attachList .attach-toggle'), $('attachFileBtn'));
    return showAlert(state.attachments?.length ? '대조할 참고 자료를 하나 이상 선택해 주세요.' : '대조할 참고 자료를 먼저 추가해 주세요.', 'error');
  }

  state.busy = true;
  $('reviewBtn').disabled = true;
  try {
    const selectedAttachments = [...state.selectedAids];
    const preserveStructure = Boolean($('preserveStructureCheck')?.checked);
    const focusCategories = [...state.focusCategories];
    const payload = {
      instruction,
      ...getCurrentAiChoice(),
      preserveStructure,
      focusCategories,
      ...(selectedAttachments.length ? { attachments: selectedAttachments } : {}),
    };
    if (state.scope === 'selection' && state.selection?.text) {
      if (state.selection.target) payload.target = state.selection.target;
      payload.selectedText = state.selection.text;
      payload.selectionSource = state.selection.source;
    }
    await sendReview({
      docId: state.session.docId,
      docName: state.session.sourceName || state.session.title || '',
      attachmentNames: (state.attachments || []).filter((a) => state.selectedAids.has(a.aid)).map((a) => a.origName || a.name),
      payload,
    });
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
  }
}

/** 외부 전송을 확인받을 때 보여 줄 내용. 실제로 보낼 요청에서 뽑는다 */
function describeReview({ docName, attachmentNames, payload }) {
  const names = attachmentNames.slice(0, 3).join(', ');
  const more = attachmentNames.length > 3 ? ` 외 ${attachmentNames.length - 3}건` : '';
  const text = payload.selectedText ? payload.selectedText.replace(/\s+/g, ' ').trim() : '';
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
  return [
    ['보낼 곳', getProviderInfo(payload.provider).shortLabel],
    ['문서', docName || '이름 없는 문서'],
    ['범위', text ? `선택 영역 "${cut(text, 40)}"` : '문서 전체'],
    ['참고 자료', attachmentNames.length ? `${names}${more}` : '없음'],
    ['지시', cut(payload.instruction.replace(/\s+/g, ' '), 80)],
  ];
}

/** 만들어 둔 요청을 그대로 보낸다. 전송 확인과 재요청에서도 같은 내용을 쓴다 */
async function sendReview(submission, { acknowledgeTransfer = '' } = {}) {
  const { docId, payload } = submission;
  const source = payload.selectionSource;
  if (source && (source.docId !== docId || source.syncedAt !== state.session?.syncedAt
      || state.session?.syncMethod === 'manual-upload' || isDocumentMismatched())) {
    return showAlert('검토 문서가 바뀌었습니다. 선택 영역을 다시 가져와 주세요.', 'error');
  }
  if (state.session?.docId !== docId) return showAlert('그사이 다른 문서로 바뀌어 요청을 보내지 않았습니다.', 'error');
  state.busy = true;
  renderHeader();
  try {
    const res = await api(`/api/sidebar/docs/${docId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, ...(acknowledgeTransfer ? { acknowledgeTransfer } : {}) }),
    });
    state.lastSubmission = { ...submission, rid: res.request?.rid };
    state.lastSubmittedInstruction = payload.instruction;
    state.dismissedSummaryRid = null;
    state.composerExpandedOverride = null;
    const scopeMsg = payload.selectedText ? '선택 영역 기준으로 ' : '';
    const refMsg = payload.attachments?.length ? `참고 자료 ${payload.attachments.length}건과 함께 ` : '';
    showAlert(`${refMsg}${scopeMsg}AI 검토를 시작했습니다. 완료되면 아래에 수정 제안이 표시됩니다.`, 'success');
    state.filter = 'pending';
    updateTabUI();
    await pollState();
  } catch (e) {
    if (e.code !== 'AI_TRANSFER_NOTICE') return showAlert(e.message, 'error');
    // 확인창은 작성 칸 안에 있으므로 접혀 있으면 펼치고, 지난 알림이 가리지 않게 닫는다
    hideAlert();
    state.composerExpandedOverride = true;
    renderComposerCollapse();
    showInlineConfirm({
      containerId: 'transferConfirm',
      message: `${e.message} 이 안내는 AI 서비스마다 한 번만 표시됩니다.`,
      details: describeReview(submission),
      confirmLabel: '이 내용으로 보내기',
      opener: $('reviewBtn'),
      onConfirm: () => sendReview(submission, { acknowledgeTransfer: e.payload.provider }),
    });
    $('transferConfirm').scrollIntoView({ block: 'nearest' });
  } finally {
    state.busy = false;
    renderHeader();
  }
}

/** 실패한 요청의 내용을 지금 고른 AI로 다시 보낸다. 실행기는 자기 앞으로 온 요청만 맡으므로 예전 AI 지정을 남기지 않는다 */
function retryLastReview() {
  if (isRequestRunning() || state.busy || !canRetryLastReview()) return;
  const last = state.lastSubmission;
  sendReview({ ...last, payload: { ...last.payload, ...getCurrentAiChoice() } });
}

function canRetryLastReview() {
  const last = state.lastSubmission;
  const latest = getLatestRequest();
  return Boolean(last && last.docId === state.session?.docId && latest && Number(last.rid) === Number(latest.rid));
}

function buildTextPatchFromProposal(proposal, { action = 'apply', overrideText = null } = {}) {
  if (!proposal) return null;
  const undo = action === 'undo' ? { undo: true } : {};
  if (proposal.type !== 'replace') return { nonText: true, type: proposal.type, pid: Number(proposal.pid), ...undo };
  const ref = String(proposal.ref || proposal.afterRef || '').trim();
  const before = String(proposal.find ?? proposal.original ?? proposal.before ?? '');
  const after = overrideText != null ? String(overrideText) : String(proposal.replace ?? '');
  if (action === 'undo') {
    return { type: 'replace', pid: Number(proposal.pid), ref, find: after, replace: before, ...undo };
  }
  return { type: 'replace', pid: Number(proposal.pid), ref, find: before, replace: after };
}

async function pushCurrentDocToHangul({ skipBackupIfExists = true, locate = null, patches = null, allowOverwrite = false, textOnly = false } = {}) {
  const mode = $('applyModeSelect').value;
  const kind = $('trackedCheck').checked ? 'tracked' : 'working';
  const cleanPatches = Array.isArray(patches) ? patches.filter(Boolean) : null;
  const send = () => api(`/api/sidebar/docs/${state.session.docId}/push-to-hwp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode,
      kind,
      skipBackupIfExists,
      ...(locate ? { locate } : {}),
      ...(cleanPatches && cleanPatches.length ? { patches: cleanPatches } : {}),
      ...(allowOverwrite ? { allowOverwrite: true } : {}),
      ...(textOnly ? { textOnly: true } : {}),
      highlight: $('highlightCheck').checked,
    }),
  });
  let res;
  try {
    res = await send();
  } catch (e) {
    if (e.code !== 'HWP_CONFIRM' || allowOverwrite || textOnly) throw e;
    const canSplit = mode === 'replace' && kind === 'working';
    const ok = window.confirm(
      `이 수정은 한글 본문 전체를 바꿔서 적용합니다.\n불러온 뒤 한글에서 글자색·굵기 같은 서식만 직접 바꾼 곳이 있으면 원래대로 돌아갑니다.\n(현재 본문은 백업됩니다)\n\n계속할까요?${canSplit ? '\n[취소]를 누르면 글자만 바꾸면 되는 수정만 적용합니다.' : ''}`
    );
    if (!ok && !canSplit) throw e;
    // 제안 목록은 서버가 이미 기억하고 있어 다시 보내지 않는다
    return pushCurrentDocToHangul({ skipBackupIfExists, locate, allowOverwrite: ok, textOnly: !ok });
  }
  if (res.session) setDocumentSession(res.session);
  return res;
}

/** 고친 곳을 형광펜으로 표시했는지 완료 알림에 덧붙일 문구 */
function highlightNote({ applied } = {}) {
  if (applied?.highlightMissed) return ` 형광펜은 ${applied.highlightMissed}군데에 표시하지 못했습니다.`;
  return applied?.highlighted ? ' 고친 곳은 형광펜으로 표시했습니다. 반영 탭에서 지울 수 있습니다.' : '';
}

function pendingLabel(pending) {
  const count = pending.pids?.length;
  return count ? `한글 적용 대기 ${count}건` : '한글 적용 대기';
}

function hwpPendingNote() {
  const pending = state.session?.hwpPending;
  if (!pending) return '';
  return `${pendingLabel(pending)}. 문서 상태에서 다시 적용해 주세요.`;
}

async function retryPushToHangul() {
  if (!state.session?.docId || state.busy) return;
  if (isDocumentMismatched()) {
    return showAlert('먼저 한글에서 원래 검토 문서를 활성화한 뒤 다시 시도해 주세요.', 'error');
  }
  const btn = $('retryPushBtn');
  state.busy = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = '적용 중...';
  }
  try {
    await pushCurrentDocToHangul({ skipBackupIfExists: true });
    const note = hwpPendingNote();
    showAlert(note || '남아 있던 수정을 한글 문서에 모두 적용했습니다.', note ? 'info' : 'success', note ? 8000 : 3500);
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
    await pollState();
  } finally {
    state.busy = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = '한글에 다시 적용';
    }
    renderHeader();
    renderProposals();
    if (isFocusLost()) focusFirst($('retryPushBtn'), $('hwpPendingRetryBtn'), getActiveTab());
  }
}

async function handleProposalAction(pid, action) {
  if (!state.session?.docId || state.busy) return;
  if ((action === 'apply' || action === 'reject') && hasUnsavedEdit([pid])) return;
  const shouldSyncHwp = (action === 'apply' || action === 'undo')
    && Boolean(getActiveHwpInstance() && state.session.syncMethod !== 'manual-upload');

  if (shouldSyncHwp && isDocumentMismatched()) {
    return showAlert('열린 한글 문서가 불러온 문서와 달라 반영할 수 없습니다.', 'error');
  }

  state.busy = true;
  state.busyProposal = { pid: Number(pid), action };
  renderProposals();
  try {
    const targetProp = (state.proposals || []).find((x) => Number(x.pid) === Number(pid)) || null;
    await api(`/api/sidebar/docs/${state.session.docId}/proposals/${pid}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    state.selectedPids.delete(Number(pid));
    if (action === 'undo') state.proposalFailures.clear();

    const label = { apply: '반영', reject: '거절', undo: '되돌리기', reopen: '다시 열기' }[action] || action;
    if (shouldSyncHwp) {
      try {
        const hadBackup = hasDocBackup();
        const locate = buildPostApplyLocate(targetProp, { action });
        const patches = [buildTextPatchFromProposal(targetProp, { action })].filter(Boolean);
        const pushed = await pushCurrentDocToHangul({ skipBackupIfExists: true, locate, patches });
        const backupNote = action === 'apply' ? highlightNote(pushed) + firstBackupNote(hadBackup) : '';
        const note = hwpPendingNote();
        showAlert(note || `제안 #${pid} ${label} 후 한글 문서에 적용했습니다.${backupNote}`, note ? 'info' : 'success', note ? 8000 : 3800);
      } catch (hwpErr) {
        showAlert(`제안 #${pid} ${label}은 저장되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error');
      }
    } else if (action === 'reject') {
      showAlert(`제안 #${pid}을 거절했습니다.`, 'info', 6000, {
        label: '되돌리기',
        onClick: () => handleProposalAction(pid, 'reopen'),
      });
    } else {
      showAlert(`제안 #${pid} ${label} 완료`, 'success', 2500);
    }
    await pollState();
  } catch (e) {
    showAlert(readableEngineError(e.message), 'error');
  } finally {
    state.busy = false;
    state.busyProposal = null;
    renderHeader();
    renderProposals();
  }
}

/** 엔진 오류 문구의 내부 위치 표기(s0/p3/n0)와 이 화면에 없는 '이력' 안내를 바꾼다 */
function readableEngineError(msg) {
  return String(msg || '알 수 없는 오류')
    .replace(/( — |\. )이력(?: 탭)?에서[^.]*?(?:복구|선택|확인)하세요\.?$/, (_, sep) => `${sep}[다시 불러오기]를 누르면 반영 상태를 한글 본문과 맞춥니다.`)
    .replace(/(?:문단 )?\b(s\d+\/p\d+(?:\/n\d+)*)/g, (_, ref) => formatRefLabel(ref));
}

function summarizePids(pids) {
  const head = pids.slice(0, 5).map((pid) => `#${pid}`).join(', ');
  return pids.length > 5 ? `${head} 외 ${pids.length - 5}건` : head;
}

async function handleBatchProposalAction(pids, action) {
  if (!state.session?.docId || state.busy) return;
  const cleanPids = [...new Set((Array.isArray(pids) ? pids : []).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];
  if (!cleanPids.length) return;
  if ((action === 'apply' || action === 'reject') && hasUnsavedEdit(cleanPids)) return;
  const shouldSyncHwp = (action === 'apply' || action === 'undo')
    && Boolean(getActiveHwpInstance() && state.session.syncMethod !== 'manual-upload');

  if (shouldSyncHwp && isDocumentMismatched()) {
    return showAlert('열린 한글 문서가 불러온 문서와 달라 반영할 수 없습니다.', 'error');
  }

  let notice = null;
  state.busy = true;
  renderProposals();
  try {
    const res = await api(`/api/sidebar/docs/${state.session.docId}/proposals/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pids: cleanPids, action }),
    });
    const docId = state.session.docId;
    const failed = Array.isArray(res.failed) ? res.failed : [];
    const donePids = Array.isArray(res.done) ? res.done.map(Number) : [];
    const doneCount = donePids.length;
    for (const pid of cleanPids) state.selectedPids.delete(pid);
    // 문서가 바뀌면 지난 실패 이유는 더 맞지 않을 수 있다
    state.proposalFailures.clear();
    for (const f of failed) {
      const p = (state.proposals || []).find((x) => Number(x.pid) === Number(f.pid));
      if (p) state.proposalFailures.set(Number(f.pid), { action, reason: readableEngineError(f.error), status: p.status, editedAt: p.editedAt || '' });
    }
    const verb = ACTION_LABELS[action];
    const failNote = failed.length
      ? ` ${failed.length}건은 ${verb}에 실패했습니다(${summarizePids(failed.map((f) => f.pid))}). 카드에서 이유를 확인해 주세요.`
      : '';
    // 반영과 거절은 알림에서 바로 대기 상태로 되돌릴 수 있다
    const revert = doneCount > 0 && (action === 'apply' || action === 'reject')
      ? {
          label: failed.length ? `${doneCount}건 되돌리기` : '되돌리기',
          onClick: () => {
            if (state.session?.docId !== docId) return undefined;
            return action === 'apply'
              ? handleBatchProposalAction(donePids, 'undo')
              : reopenProposalsBatch(donePids, `제안 ${doneCount}건의 거절을 되돌렸습니다.`);
          },
        }
      : null;
    const report = (msg, { type = 'success', duration = 3500 } = {}) => {
      // 실패가 섞였으면 읽고 닫을 때까지 남긴다
      notice = [`${msg}${failNote}`, failed.length ? 'error' : type, failed.length ? 0 : (revert ? 8000 : duration), revert];
    };

    if (!doneCount) {
      report(failed.length ? '처리된 제안이 없습니다.' : '이미 처리된 제안이라 바뀐 내용이 없습니다.', { type: 'info' });
    } else if (shouldSyncHwp) {
      const doneSet = new Set(donePids);
      const doneProps = (state.proposals || []).filter((x) => doneSet.has(Number(x.pid)));
      const patches = doneProps.map((p) => buildTextPatchFromProposal(p, { action })).filter(Boolean);
      try {
        const hadBackup = hasDocBackup();
        const locate = buildPostApplyLocate(doneProps[0] || null, { action });
        const pushed = await pushCurrentDocToHangul({ skipBackupIfExists: true, locate, patches });
        const pendingNote = hwpPendingNote();
        const backupNote = action === 'apply' ? highlightNote(pushed) + firstBackupNote(hadBackup) : '';
        const what = action === 'undo' ? '되돌리고' : '반영하고';
        report(pendingNote ? `제안 ${doneCount}건 처리 · ${pendingNote}` : `제안 ${doneCount}건을 ${what} 한글 문서에 적용했습니다.${backupNote}`, pendingNote ? { type: 'info', duration: 8000 } : { duration: 4000 });
      } catch (hwpErr) {
        notice = [`제안 ${doneCount}건의 ${verb} 결과는 저장했지만 한글 문서에 적용하지 못했습니다: ${hwpErr.message}${failNote}`, 'error'];
      }
    } else {
      const past = { apply: '반영했습니다', reject: '거절했습니다', undo: '되돌려 대기 목록으로 옮겼습니다', reopen: '다시 대기 목록으로 열었습니다' }[action];
      report(`제안 ${doneCount}건을 ${past}.`, { type: action === 'reject' ? 'info' : 'success' });
    }
    await pollState();
  } catch (e) {
    notice = [e.message, 'error'];
  } finally {
    state.busy = false;
    renderHeader();
    renderExceptionsDrawer();
    renderProposals();
    if (isFocusLost()) focusFirst(getActiveTab());
    // 처리 중에는 되돌리기가 눌리지 않으므로 끝난 뒤에 알린다
    if (notice) showAlert(...notice);
  }
}

async function reopenProposalsBatch(pids, successMsg = '') {
  if (!state.session?.docId || state.busy || !pids?.length) return;
  state.busy = true;
  renderProposals();
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/proposals/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pids, action: 'reopen' }),
    });
    showAlert(successMsg || `제안 ${pids.length}건을 다시 대기 목록으로 복구했습니다.`, 'success', 3200);
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
    renderExceptionsDrawer();
    renderProposals();
  }
}

function confirmOrRunBatch(pids, action, label) {
  const count = pids.length;
  if (count < 5) {
    return handleBatchProposalAction(pids, action);
  }
  const modeLabel = $('applyModeSelect')?.value === 'reload' ? '파일 다시 열기' : '본문 교체';
  const hasHwp = Boolean(getActiveHwpInstance() && state.session?.syncMethod !== 'manual-upload');
  let msg = '';
  let confirmLabel = '';
  let confirmBtnClass = 'btn-secondary';

  if (action === 'apply') {
    msg = `${label} ${count}건을${hasHwp ? ` [${modeLabel}] 방식으로 한글에` : ''} 한 번에 반영할까요?`;
    confirmLabel = `${count}건 반영`;
    confirmBtnClass = 'btn-success';
  } else if (action === 'undo') {
    msg = `${label} ${count}건을 한 번에 되돌리고${hasHwp ? ' 한글 문서에 적용할까요?' : ' 대기 목록으로 복구할까요?'}`;
    confirmLabel = `${count}건 되돌리기`;
  } else if (action === 'reopen') {
    msg = `${label} ${count}건을 모두 다시 대기 목록으로 열까요?`;
    confirmLabel = `${count}건 다시 열기`;
  } else {
    msg = `${label} ${count}건을 한 번에 거절할까요?`;
    confirmLabel = `${count}건 거절`;
  }
  showInlineConfirm({
    containerId: 'bulkConfirmBar',
    message: msg,
    confirmLabel,
    confirmBtnClass,
    onConfirm: () => handleBatchProposalAction(pids, action),
  });
}

async function registerPairException({ find, replace, pids = [] }) {
  if (state.busy) return;
  const findStr = String(find ?? '');
  const repStr = String(replace ?? '');
  if (!findStr) return;

  state.busy = true;
  renderProposals();
  try {
    const res = await api('/api/sidebar/exceptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'pair', find: findStr, replace: repStr }),
    });
    if (Array.isArray(res.exceptions)) state.exceptions = res.exceptions;

    // 현재 문서의 일치하는 대기 제안 모두 찾아 일괄 거절
    const matching = (state.proposals || [])
      .filter((p) => p.status === 'pending' && p.type === 'replace' && String(p.find ?? p.original ?? '') === findStr && String(p.replace ?? '') === repStr)
      .map((p) => Number(p.pid));
    const targetPids = [...new Set([...matching, ...pids.map(Number).filter((n) => Number.isInteger(n) && n > 0)])];

    let excludedCount = 0;
    if (state.session?.docId && targetPids.length) {
      const batchRes = await api(`/api/sidebar/docs/${state.session.docId}/proposals/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pids: targetPids, action: 'reject' }),
      });
      excludedCount = batchRes.processed ?? targetPids.length;
    }

    const shortFind = findStr.length > 18 ? `${findStr.slice(0, 18)}…` : findStr;
    const msg = excludedCount > 0
      ? `「${shortFind}」 표기를 예외 규칙에 등록하고 일치하는 대기 제안 ${excludedCount}건을 제외했습니다.`
      : `「${shortFind}」 표기를 예외 규칙에 등록했습니다. 다음 AI 검토부터 수정 제안에서 제외됩니다.`;
    const createdRuleId = !res.existed ? res.rule?.id : null;
    showAlert(msg, 'success', 6500, (createdRuleId || excludedCount > 0) ? {
      label: '실행 취소',
      onClick: async () => {
        if (createdRuleId) {
          await api(`/api/sidebar/exceptions/${encodeURIComponent(createdRuleId)}`, { method: 'DELETE' }).catch(() => {});
        }
        if (excludedCount > 0 && targetPids.length && state.session?.docId) {
          await api(`/api/sidebar/docs/${state.session.docId}/proposals/batch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pids: targetPids, action: 'reopen' }),
          }).catch(() => {});
        }
        showAlert('예외 등록과 제외를 되돌렸습니다.', 'info', 3000);
        await pollState();
      },
    } : null);
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
    renderExceptionsDrawer();
    renderProposals();
  }
}

async function addCustomException() {
  const input = $('exceptionCustomInput');
  const note = String(input?.value || '').trim();
  if (!note) {
    input?.focus();
    return showAlert('예외 규칙 내용을 입력해 주세요.', 'error');
  }
  if (state.busy) return;
  state.busy = true;
  renderExceptionsDrawer();
  try {
    const res = await api('/api/sidebar/exceptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'custom', note }),
    });
    if (Array.isArray(res.exceptions)) state.exceptions = res.exceptions;
    if (input) input.value = '';
    showAlert(res.existed ? '이미 등록된 예외 규칙입니다.' : '예외 규칙을 추가했습니다. 다음 AI 검토부터 반영됩니다.', 'success', 3200);
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderExceptionsDrawer();
  }
}

async function deleteException(excId) {
  if (!excId || state.busy) return;
  state.busy = true;
  renderExceptionsDrawer();
  try {
    const res = await api(`/api/sidebar/exceptions/${encodeURIComponent(excId)}`, { method: 'DELETE' });
    if (Array.isArray(res.exceptions)) state.exceptions = res.exceptions;
    showAlert('예외 규칙을 삭제했습니다.', 'info', 2500);
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderExceptionsDrawer();
  }
}

async function applyExceptionsToPending() {
  if (!state.session?.docId || state.busy) return;
  const pids = findMatchingPendingForAllExceptions(state.exceptions, state.proposals);
  if (!pids.length) return;
  await handleBatchProposalAction(pids, 'reject');
}

/** 지금 보이는 제안 전체를 확인받고 처리한다. 가려진 제안은 건드리지 않는다 */
function confirmVisibleBatch(action) {
  const { pids, hiddenCount } = getVisibleProposals();
  if (!pids.length || state.busy) return;
  const n = pids.length;
  const hasHwp = Boolean(getActiveHwpInstance() && state.session?.syncMethod !== 'manual-upload');
  const modeLabel = $('applyModeSelect').value === 'reload' ? '파일 다시 열기' : '본문 교체';
  const what = hiddenCount ? `지금 보이는 제안 ${n}건만` : `제안 ${n}건을 모두`;
  const ask = {
    apply: `${hasHwp ? `[${modeLabel}] 방식으로 한글에 ` : ''}반영할까요?`,
    reject: '거절할까요?',
    undo: `되돌려 대기 목록으로 옮길까요?${hasHwp ? ' 한글 문서에도 적용됩니다.' : ''}`,
    reopen: '다시 대기 목록으로 열까요?',
  }[action];
  showInlineConfirm({
    containerId: 'bulkConfirmBar',
    message: `${what} ${ask}${hiddenCount ? ` 필터·검색에 가려진 ${hiddenCount}건은 그대로 둡니다.` : ''}`,
    confirmLabel: `${n}건 ${ACTION_LABELS[action]}`,
    confirmBtnClass: action === 'apply' ? 'btn-success' : 'btn-secondary',
    onConfirm: () => handleBatchProposalAction(pids, action),
  });
}

/** 선택한 제안을 처리한다. 가려진 선택이 섞여 있으면 건수와 무관하게 확인받는다 */
function runSelectedBatch(action) {
  const { all, visible, hiddenCount } = splitSelection();
  if (!all.length) return undefined;
  if (!hiddenCount) return confirmOrRunBatch(all, action, '선택한 제안');
  const verb = ACTION_LABELS[action];
  return showInlineConfirm({
    containerId: 'bulkConfirmBar',
    message: `선택한 제안 ${all.length}건 중 ${hiddenCount}건은 필터·검색에 가려져 지금 보이지 않습니다. 함께 ${verb}할까요?`,
    confirmLabel: `${all.length}건 모두 ${verb}`,
    confirmBtnClass: action === 'apply' ? 'btn-success' : 'btn-secondary',
    extraAction: visible.length
      ? { label: `보이는 ${visible.length}건만`, onClick: () => handleBatchProposalAction(visible, action) }
      : null,
    onConfirm: () => handleBatchProposalAction(all, action),
  });
}

async function deleteMemo(memoId) {
  if (!state.session?.docId || !memoId || state.busy) return;
  const shouldSyncHwp = Boolean(getActiveHwpInstance() && state.session.syncMethod !== 'manual-upload');
  if (shouldSyncHwp && isDocumentMismatched()) {
    return showAlert('열린 한글 문서가 불러온 문서와 달라 메모를 반영할 수 없습니다.', 'error');
  }

  state.busy = true;
  renderProposals();
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/memos/${encodeURIComponent(memoId)}`, {
      method: 'DELETE',
    });
    if (shouldSyncHwp) {
      try {
        await pushCurrentDocToHangul({ skipBackupIfExists: true });
        showAlert('메모를 삭제하고 한글 문서에 바로 반영했습니다.', 'success', 3000);
      } catch (hwpErr) {
        showAlert(`메모는 삭제되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error');
      }
    } else {
      showAlert('메모를 삭제했습니다.', 'success', 2500);
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
  }
}

async function deleteAllMemos() {
  if (!state.session?.docId || state.busy) return;
  const list = (state.memos || []).filter((m) => m.id);
  if (!list.length) return;
  const shouldSyncHwp = Boolean(getActiveHwpInstance() && state.session.syncMethod !== 'manual-upload');
  if (shouldSyncHwp && isDocumentMismatched()) {
    return showAlert('열린 한글 문서가 불러온 문서와 달라 메모를 삭제 반영할 수 없습니다.', 'error');
  }

  state.busy = true;
  renderProposals();
  try {
    for (const m of list) {
      await api(`/api/sidebar/docs/${state.session.docId}/memos/${encodeURIComponent(m.id)}`, {
        method: 'DELETE',
      });
    }
    if (shouldSyncHwp) {
      try {
        await pushCurrentDocToHangul({ skipBackupIfExists: true });
        showAlert(`메모 ${list.length}건을 모두 삭제하고 한글 문서에 반영했습니다.`, 'success', 3500);
      } catch (hwpErr) {
        showAlert(`메모는 삭제되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error');
      }
    } else {
      showAlert(`메모 ${list.length}건을 모두 삭제했습니다.`, 'success', 2500);
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
  }
}

function updateTabUI() {
  let activeTabId = 'tabPending';
  document.querySelectorAll('#filterTabs .tab').forEach((btn) => {
    const active = btn.dataset.filter === state.filter;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.setAttribute('tabindex', active ? '0' : '-1');
    if (active && btn.id) activeTabId = btn.id;
  });
  $('proposalList')?.setAttribute('aria-labelledby', activeTabId);
}

function getFocusSummaryLabel(omitWhenAll = false) {
  const chosen = ALL_FOCUS_IDS.filter((id) => state.focusCategories.has(id));
  if (!chosen.length || chosen.length === ALL_FOCUS_IDS.length) {
    return omitWhenAll ? '' : `전체 ${ALL_FOCUS_IDS.length}개 항목`;
  }
  if (chosen.length === 1) return `${FOCUS_LABELS[chosen[0]]}만`;
  return `${FOCUS_LABELS[chosen[0]]} 외 ${chosen.length - 1}개`;
}

function renderFocusScopeUI() {
  document.querySelectorAll('#focusChipRow .focus-chip').forEach((btn) => {
    const id = btn.dataset.focusId;
    const active = state.focusCategories.has(id);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const sumEl = $('focusScopeSummary');
  if (sumEl) sumEl.textContent = getFocusSummaryLabel(false);
  const allBtn = $('focusSelectAllBtn');
  if (allBtn) {
    allBtn.classList.toggle('hidden', state.focusCategories.size === ALL_FOCUS_IDS.length);
  }
}

function updatePresetUI() {
  document.querySelectorAll('.preset-chip[data-preset]').forEach((btn) => {
    const active = btn.dataset.preset === state.activePresetId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  updatePresetAttachHint();
}

/** 참고 자료 없이 요청하게 되는 상황을 미리 알린다 */
function updatePresetAttachHint() {
  const total = state.attachments?.length || 0;
  const comparing = state.activePresetId === 'compare';
  let html = '';
  if (!total && comparing) {
    html = '참고 자료가 아직 없습니다. 위 <strong>+ 파일</strong> 또는 <strong>+ 폴더</strong>로 대조할 자료를 먼저 추가해 주세요.';
  } else if (total && !state.selectedAids.size) {
    html = comparing
      ? '선택한 참고 자료가 없습니다. 위 목록에서 대조할 자료를 선택해 주세요.'
      : '선택한 참고 자료가 없어 문서만 보고 검토합니다.';
  }
  const hint = $('presetAttachHint');
  if (hint.dataset.html !== html) {
    hint.dataset.html = html;
    hint.innerHTML = html;
  }
  hint.classList.toggle('hidden', !html);
}

let drawerOpener = null;

function setDrawerOpen(drawerId, open) {
  const drawers = ['settingsDrawer', 'helpDrawer', 'reviewsDrawer', 'exceptionsDrawer'];
  const drawer = $(drawerId);
  const wasOpen = !drawer.classList.contains('hidden');
  const active = document.activeElement;
  const hadFocus = drawer.contains(active) || isFocusLost();
  for (const id of drawers) {
    const el = $(id);
    if (!el) continue;
    if (open) el.classList.toggle('hidden', id !== drawerId);
    else if (id === drawerId) el.classList.add('hidden');
  }
  if (open && drawerId === 'settingsDrawer') {
    hydrateSettingsFromState({ force: true });
    $('allowShellCheck').checked = state.aiSettings?.allowShell === true;
    loadStorageUsage();
  }
  if (open && drawerId === 'exceptionsDrawer') renderExceptionsDrawer();
  if (open && drawerId === 'reviewsDrawer') loadReviews();

  const settingsOpen = !$('settingsDrawer')?.classList.contains('hidden');
  const helpOpen = !$('helpDrawer')?.classList.contains('hidden');
  const excOpen = !$('exceptionsDrawer')?.classList.contains('hidden');
  $('settingsBtn')?.setAttribute('aria-expanded', String(settingsOpen));
  $('codexChip')?.setAttribute('aria-expanded', String(settingsOpen));
  $('helpToggleBtn')?.setAttribute('aria-expanded', String(helpOpen));
  $('reviewsBtn').setAttribute('aria-expanded', String(!$('reviewsDrawer').classList.contains('hidden')));
  $('openExceptionsBtn')?.setAttribute('aria-expanded', String(excOpen));

  if (open && !wasOpen) {
    drawerOpener = active;
    drawer.focus();
  } else if (!open && wasOpen && hadFocus) {
    focusFirst(drawerOpener, document.querySelector(`[aria-controls="${drawerId}"]`));
  }
}

// ── Event Listeners ──
$('syncBtn').addEventListener('click', () => syncFromHangul({ newSession: false }));
$('resyncMismatchBtn').addEventListener('click', () => syncFromHangul({ newSession: true }));
$('retryPushBtn').addEventListener('click', retryPushToHangul);
$('hwpPendingRetryBtn').addEventListener('click', retryPushToHangul);
$('connectHwpBtn').addEventListener('click', () => syncFromHangul({ newSession: false }));
$('dismissRetryBtn').addEventListener('click', () => {
  state.hwpPendingDismissedAt = state.session?.hwpPending?.at || 0;
  renderHeader();
  focusFirst($('hwpPendingRetryBtn'));
});
$('refreshHwpBtn').addEventListener('click', async () => {
  await pollState();
  showAlert('한글 창 연결 상태를 새로 확인했습니다.', 'info', 2500);
});
$('reconnectServerBtn').addEventListener('click', () => pollState());
$('applyModeSelect').addEventListener('change', savePrefs);
$('trackedCheck').addEventListener('change', savePrefs);
$('highlightCheck').addEventListener('change', savePrefs);
$('clearHighlightsBtn').addEventListener('click', () => clearHighlights());
$('saveFirstCheck').addEventListener('change', savePrefs);
$('singleKeysCheck').addEventListener('change', savePrefs);
$('reviewBtn').addEventListener('click', () => submitReview());
$('retryReviewBtn').addEventListener('click', retryLastReview);
$('editRetryBtn').addEventListener('click', () => {
  if (state.lastSubmittedInstruction && !$('instructionInput').value.trim()) {
    $('instructionInput').value = state.lastSubmittedInstruction;
  }
  state.composerExpandedOverride = true;
  renderComposerCollapse();
  $('instructionInput').focus();
});
// 전송 확인을 기다리는 동안 요청 내용을 바꾸면 확인창의 내용과 달라지므로 닫는다
for (const type of ['input', 'click']) {
  $('composerBody').addEventListener(type, (e) => {
    if (pendingConfirm?.targetElId !== 'transferConfirm' || e.target.closest('#transferConfirm')) return;
    if (type === 'input' || e.target.closest('button')) hideAllInlineConfirms();
  });
}

$('hwpInstanceSelect').addEventListener('change', (e) => {
  clearCapturedSelection();
  state.selectedInstanceIndex = Number(e.target.value) || 0;
  renderHeader();
  renderProposals();
});

// 컴포저 접기/펼치기
$('composerToggleBtn').addEventListener('click', () => {
  state.composerExpandedOverride = true;
  renderComposerCollapse();
  $('instructionInput').focus();
});
$('collapseComposerBtn').addEventListener('click', () => {
  state.composerExpandedOverride = false;
  renderComposerCollapse();
});

// 수동 .hwpx 다운로드
$('downloadHwpxBtn').addEventListener('click', () => {
  if (!state.session?.docId) return;
  const kind = $('trackedCheck').checked ? 'tracked' : 'working';
  window.location.href = `/api/sidebar/docs/${encodeURIComponent(state.session.docId)}/download?kind=${kind}`;
});

// 일괄 작업 인라인 2단계 확인
$('applyAllBtn').addEventListener('click', () => confirmVisibleBatch('apply'));
$('rejectAllBtn').addEventListener('click', () => confirmVisibleBatch('reject'));
$('revertAllBtn').addEventListener('click', () => confirmVisibleBatch(state.filter === 'applied' ? 'undo' : 'reopen'));

$('deleteAllMemosBtn').addEventListener('click', () => {
  const count = (state.memos || []).filter((m) => m.id).length;
  if (!count) return;
  showInlineConfirm({
    containerId: 'bulkConfirmBar',
    message: `검토 메모 ${count}건을 모두 삭제할까요? 삭제한 메모는 되돌릴 수 없습니다.`,
    confirmLabel: `메모 ${count}건 삭제`,
    confirmBtnClass: 'btn-danger-ghost',
    danger: true,
    onConfirm: () => deleteAllMemos(),
  });
});

// 키보드 접근 가능한 파일 입력 버튼
$('manualFileBtn').addEventListener('click', () => $('manualFileInput').click());
$('attachFileBtn').addEventListener('click', () => $('attachFileInput').click());

$('attachFileInput').addEventListener('change', async (e) => {
  const files = e.target.files;
  if (files?.length) await uploadAttachmentFiles(files);
  e.target.value = '';
});

$('pickPathBtn').addEventListener('click', pickAttachmentPathFromExplorer);
$('clearAllAttachBtn').addEventListener('click', () => {
  const count = state.attachments?.length || 0;
  if (!count) return;
  showInlineConfirm({
    containerId: 'attachConfirmBar',
    message: `첨부된 참고 자료 ${count}건을 모두 제거할까요?`,
    confirmLabel: `${count}건 전체 삭제`,
    confirmBtnClass: 'btn-danger-ghost',
    danger: true,
    onConfirm: () => removeAttachmentsBatch([], '참고 자료 전체'),
  });
});

// 폴더 트리 선택 패널 이벤트
$('closeFolderPickerBtn').addEventListener('click', () => {
  state.folderScan = null;
  renderFolderPicker();
  renderAttachments();
});

$('folderExtFilters').addEventListener('click', (e) => {
  const chip = e.target.closest('.fp-ext-chip');
  if (!chip || !state.folderScan) return;
  state.folderScan.filterExt = chip.dataset.ext;
  renderFolderPicker();
});

$('folderCheckVisibleBtn').addEventListener('click', () => {
  const scan = state.folderScan;
  if (!scan) return;
  for (const f of collectVisibleTreeFiles(scan.tree, scan.filterExt, [])) {
    scan.checkedPaths.add(f.fullPath);
  }
  renderFolderPicker();
});

$('folderUncheckVisibleBtn').addEventListener('click', () => {
  const scan = state.folderScan;
  if (!scan) return;
  for (const f of collectVisibleTreeFiles(scan.tree, scan.filterExt, [])) {
    scan.checkedPaths.delete(f.fullPath);
  }
  renderFolderPicker();
});

$('folderSelectOnlyVisibleBtn').addEventListener('click', () => {
  const scan = state.folderScan;
  if (!scan) return;
  const visibleSet = new Set(collectVisibleTreeFiles(scan.tree, scan.filterExt, []).map((f) => f.fullPath));
  scan.checkedPaths = new Set([...scan.checkedPaths].filter((p) => visibleSet.has(p)));
  renderFolderPicker();
});

$('folderTreeList').addEventListener('click', (e) => {
  const toggle = e.target.closest('.fp-dir-toggle');
  if (!toggle || !state.folderScan) return;
  const dirKey = toggle.dataset.dir;
  if (state.folderScan.collapsedDirs.has(dirKey)) state.folderScan.collapsedDirs.delete(dirKey);
  else state.folderScan.collapsedDirs.add(dirKey);
  renderFolderPicker();
});

$('folderTreeList').addEventListener('change', (e) => {
  const scan = state.folderScan;
  if (!scan) return;
  const fileCb = e.target.closest('.fp-file-cb');
  if (fileCb) {
    if (fileCb.checked) scan.checkedPaths.add(fileCb.dataset.path);
    else scan.checkedPaths.delete(fileCb.dataset.path);
    renderFolderPicker();
    return;
  }
  const dirCb = e.target.closest('.fp-dir-cb');
  if (dirCb) {
    const dirNode = findDirNode(scan.tree, dirCb.dataset.dir);
    if (dirNode) {
      for (const f of collectVisibleTreeFiles(dirNode, scan.filterExt, [])) {
        if (dirCb.checked) scan.checkedPaths.add(f.fullPath);
        else scan.checkedPaths.delete(f.fullPath);
      }
      renderFolderPicker();
    }
  }
});

$('confirmFolderFilesBtn').addEventListener('click', confirmAddFolderFiles);

// 첨부된 목록 필터 + 폴더 트리 이벤트
$('attachFilterBar').addEventListener('click', (e) => {
  const chip = e.target.closest('.att-ext-chip');
  if (!chip) return;
  state.attachExtFilter = chip.dataset.ext;
  renderAttachments();
});

$('attachList').addEventListener('change', (e) => {
  const cb = e.target.closest('.attach-toggle');
  if (cb) {
    const aid = cb.dataset.aid;
    if (cb.checked) state.selectedAids.add(aid);
    else state.selectedAids.delete(aid);
    renderAttachments();
    return;
  }
  const dirCb = e.target.closest('.attach-dir-cb');
  if (dirCb) {
    const aids = String(dirCb.dataset.aids || '').split(',').filter(Boolean);
    for (const aid of aids) {
      if (dirCb.checked) state.selectedAids.add(aid);
      else state.selectedAids.delete(aid);
    }
    renderAttachments();
  }
});

$('attachList').addEventListener('click', async (e) => {
  const dirToggle = e.target.closest('.attach-dir-toggle');
  if (dirToggle) {
    const key = dirToggle.dataset.dir;
    if (state.attachCollapsedDirs.has(key)) state.attachCollapsedDirs.delete(key);
    else state.attachCollapsedDirs.add(key);
    renderAttachments();
    return;
  }
  const dirDel = e.target.closest('.attach-dir-del-btn');
  if (dirDel) {
    const aids = String(dirDel.dataset.aids || '').split(',').filter(Boolean);
    const dirName = dirDel.dataset.dirName || '폴더';
    showInlineConfirm({
      containerId: 'attachConfirmBar',
      message: `폴더 "${dirName}"의 참고 자료 ${aids.length}건을 제거할까요?`,
      confirmLabel: '폴더 제거',
      confirmBtnClass: 'btn-danger-ghost',
      danger: true,
      onConfirm: () => removeAttachmentsBatch(aids, `폴더 "${dirName}"`),
    });
    return;
  }
  const del = e.target.closest('.attach-del-btn');
  if (!del) return;
  await removeAttachment(del.dataset.aid);
});

const promptCard = $('promptCard');
if (promptCard) {
  promptCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    promptCard.classList.add('drag-over');
  });
  promptCard.addEventListener('dragleave', (e) => {
    if (!promptCard.contains(e.relatedTarget)) {
      promptCard.classList.remove('drag-over');
    }
  });
  promptCard.addEventListener('drop', async (e) => {
    e.preventDefault();
    promptCard.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) {
      await uploadAttachmentFiles(e.dataTransfer.files);
    }
  });
}

$('captureSelectionBtn').addEventListener('click', () => captureSelection());
$('recaptureSelectionBtn').addEventListener('click', () => captureSelection());
$('clearSelectionBtn').addEventListener('click', () => {
  clearCapturedSelection();
  state.scope = 'document';
  renderHeader();
});

$('scopeToggle').addEventListener('click', async (e) => {
  const btn = e.target.closest('.scope-btn');
  if (!btn) return;
  const nextScope = btn.dataset.scope;
  if (nextScope === 'document') captureSequence++;
  state.scope = nextScope;
  renderHeader();
  if (nextScope === 'selection' && !state.selection?.text && getActiveHwpInstance()?.hasSelection) {
    await captureSelection({ silentEmpty: true });
  }
});

$('manualFileInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const res = await api('/api/sidebar/upload-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
      body: buf,
    });
    setDocumentSession(res.session);
    showAlert(`"${file.name}" 파일을 열었습니다.`, 'success');
    await pollState();
  } catch (err) {
    showAlert(err.message, 'error');
  } finally {
    e.target.value = '';
  }
});

// 프리셋 덮어쓰기 보호 + 활성 표시 + 자료 대조 무첨부 안내
const ALL_PRESET_PROMPTS = new Set(
  [...document.querySelectorAll('.preset-chip[data-prompt]')].map((b) => b.dataset.prompt.trim())
);

document.querySelectorAll('.preset-chip[data-prompt]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = $('instructionInput');
    const current = input.value.trim();
    const nextPrompt = btn.dataset.prompt;
    const presetId = btn.dataset.preset || '';
    const presetFocus = String(btn.dataset.focus || '')
      .split(',')
      .map((s) => s.trim())
      .filter((id) => ALL_FOCUS_IDS.includes(id));

    const applyPreset = (mode) => {
      input.value = mode === 'append' && current ? `${current}\n${nextPrompt}` : nextPrompt;
      state.activePresetId = presetId;
      state.lastPresetPrompt = nextPrompt;
      if (presetFocus.length) {
        if (mode === 'append') {
          for (const id of presetFocus) state.focusCategories.add(id);
        } else {
          state.focusCategories = new Set(presetFocus);
        }
        renderFocusScopeUI();
      }
      updatePresetUI();
      input.focus();
    };

    if (current && !ALL_PRESET_PROMPTS.has(current) && current !== state.lastPresetPrompt) {
      showInlineConfirm({
        containerId: 'presetConflictBar',
        message: '작성 중인 지시문이 있습니다. 선택한 유형으로 바꿀까요?',
        confirmLabel: '덮어쓰기',
        confirmBtnClass: 'btn-primary',
        extraAction: { label: '뒤에 이어붙이기', onClick: () => applyPreset('append') },
        onConfirm: () => applyPreset('replace'),
      });
      return;
    }
    applyPreset('replace');
  });
});

$('instructionInput').addEventListener('input', (e) => {
  $('instructionError')?.classList.add('hidden');
  const v = e.target.value.trim();
  if (state.activePresetId && !ALL_PRESET_PROMPTS.has(v)) {
    state.activePresetId = '';
    updatePresetUI();
  }
});

// 검토 포함 항목 개별 토글 및 전체 선택
$('focusChipRow')?.addEventListener('click', (e) => {
  const chip = e.target.closest('.focus-chip');
  if (!chip) return;
  const id = chip.dataset.focusId;
  if (!ALL_FOCUS_IDS.includes(id)) return;
  if (state.focusCategories.has(id)) {
    if (state.focusCategories.size <= 1) {
      showAlert('최소 1개 이상의 검토 항목을 선택해 주세요.', 'info', 2500);
      return;
    }
    state.focusCategories.delete(id);
  } else {
    state.focusCategories.add(id);
  }
  renderFocusScopeUI();
  renderComposerCollapse();
});

$('focusSelectAllBtn')?.addEventListener('click', () => {
  state.focusCategories = new Set(ALL_FOCUS_IDS);
  renderFocusScopeUI();
  renderComposerCollapse();
});

$('instructionInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
    e.preventDefault();
    if (!$('reviewBtn').disabled) submitReview();
  }
});

$('closeSummaryBtn').addEventListener('click', () => {
  const latest = getLatestRequest();
  if (latest) state.dismissedSummaryRid = latest.rid;
  $('summaryCard').classList.add('hidden');
});

$('filterTabs').addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  if (state.editingProposal) {
    state.editingProposal = null;
  }
  hideAllInlineConfirms();
  state.filter = tab.dataset.filter;
  restorePendingDraft();
  state.categoryFilters.clear();
  updateTabUI();
  renderProposals();
});

$('filterTabs').addEventListener('keydown', (e) => {
  const tabs = [...document.querySelectorAll('#filterTabs .tab')];
  const curIdx = tabs.indexOf(document.activeElement);
  if (curIdx === -1) return;
  let nextIdx = -1;
  if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % tabs.length;
  else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = tabs.length - 1;
  if (nextIdx >= 0) {
    e.preventDefault();
    tabs[nextIdx].focus();
    tabs[nextIdx].click();
  }
});

$('proposalList').addEventListener('input', (e) => {
  if (e.target.id === 'proposalEditTextarea' && state.editingProposal) {
    const draft = state.editingProposal;
    draft.value = e.target.value;
    const key = draftKey(draft.pid);
    state.editDrafts.delete(key);
    if (draft.value !== draft.original) state.editDrafts.set(key, draft);
  }
});

$('proposalList').addEventListener('keydown', (e) => {
  if (e.target.id === 'proposalEditTextarea' && state.editingProposal) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      saveEditedProposal(state.editingProposal.pid, { applyAfter: false });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      discardCurrentDraft();
      renderProposals();
    }
  }
});

$('proposalList').addEventListener('change', (e) => {
  dismissBulkConfirm();
  const singleCb = e.target.closest('.prop-select-cb');
  if (singleCb) {
    const pid = Number(singleCb.dataset.pid);
    if (Number.isInteger(pid) && pid > 0) {
      if (singleCb.checked) state.selectedPids.add(pid);
      else state.selectedPids.delete(pid);
      syncSelectionDom();
    }
    return;
  }
  const groupCb = e.target.closest('.group-select-cb');
  if (groupCb) {
    const pids = String(groupCb.dataset.pids || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    for (const pid of pids) {
      if (groupCb.checked) state.selectedPids.add(pid);
      else state.selectedPids.delete(pid);
    }
    syncSelectionDom();
  }
});

$('proposalList').addEventListener('click', async (e) => {
  const onboardBtn = e.target.closest('[data-onboard-action]');
  if (onboardBtn) {
    if (onboardBtn.dataset.onboardAction === 'sync') syncFromHangul({ newSession: false });
    else if (onboardBtn.dataset.onboardAction === 'open-file') $('manualFileInput').click();
    else if (onboardBtn.dataset.onboardAction === 'reviews') setDrawerOpen('reviewsDrawer', true);
    return;
  }
  if (e.target.closest('#completionRetryBtn')) {
    retryPushToHangul();
    return;
  }
  if (e.target.closest('#startNewReviewBtn')) {
    state.composerExpandedOverride = true;
    renderComposerCollapse();
    $('instructionInput').focus();
    return;
  }
  if (e.target.closest('#viewAppliedTabBtn')) {
    state.filter = 'applied';
    updateTabUI();
    renderProposals();
    return;
  }
  const editStart = e.target.closest('.prop-edit-start');
  if (editStart) {
    startEditProposal(editStart.dataset.pid);
    return;
  }
  const editCancel = e.target.closest('.prop-edit-cancel');
  if (editCancel) {
    discardCurrentDraft();
    renderProposals();
    return;
  }
  const editSave = e.target.closest('.prop-edit-save');
  if (editSave) {
    await saveEditedProposal(editSave.dataset.pid, { applyAfter: false });
    return;
  }
  const editApply = e.target.closest('.prop-edit-apply');
  if (editApply) {
    await saveEditedProposal(editApply.dataset.pid, { applyAfter: true });
    return;
  }
  const actBtn = e.target.closest('.prop-action');
  if (actBtn) {
    await handleProposalAction(actBtn.dataset.pid, actBtn.dataset.action);
    return;
  }
  const groupExpandBtn = e.target.closest('.group-expand-btn');
  if (groupExpandBtn) {
    const key = groupExpandBtn.dataset.groupKey;
    if (key) {
      if (state.expandedGroups.has(key)) state.expandedGroups.delete(key);
      else state.expandedGroups.add(key);
      renderProposals();
    }
    return;
  }
  const unmarkBtn = e.target.closest('.prop-unmark');
  if (unmarkBtn) return clearHighlights(unmarkBtn.dataset.pids.split(',').map(Number));

  const groupActBtn = e.target.closest('.prop-group-action');
  if (groupActBtn) {
    const pids = String(groupActBtn.dataset.pids || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const action = groupActBtn.dataset.action;
    if (pids.length && ['apply', 'reject', 'undo', 'reopen'].includes(action)) {
      await confirmOrRunBatch(pids, action, '동일 패턴 제안');
    }
    return;
  }
  const exceptBtn = e.target.closest('.prop-except-btn');
  if (exceptBtn) {
    const pids = String(exceptBtn.dataset.pids || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    await registerPairException({
      find: exceptBtn.dataset.find || '',
      replace: exceptBtn.dataset.replace || '',
      pids,
    });
    return;
  }
  const delMemoBtn = e.target.closest('.memo-delete-btn');
  if (delMemoBtn) {
    const memoId = delMemoBtn.dataset.memoId;
    showInlineConfirm({
      containerId: 'bulkConfirmBar',
      message: '이 검토 메모를 삭제할까요? 삭제한 메모는 되돌릴 수 없습니다.',
      confirmLabel: '메모 삭제',
      confirmBtnClass: 'btn-danger-ghost',
      danger: true,
      onConfirm: () => deleteMemo(memoId),
    });
    return;
  }
  const cycleLocBtn = e.target.closest('.group-locate-cycle-btn');
  if (cycleLocBtn) {
    const key = cycleLocBtn.dataset.groupKey || '';
    const pids = String(cycleLocBtn.dataset.pids || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (!pids.length) return;
    const idx = (state.groupLocateCursor.get(key) || 0) % pids.length;
    const pid = pids[idx];
    const p = (state.proposals || []).find((x) => Number(x.pid) === pid);
    if (!p) return;
    const loc = getLocateSnippets(p);
    const rawRef = p.ref || p.afterRef || '';
    try {
      const res = await api('/api/sidebar/hwp/locate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: loc.primary,
          altText: loc.fallback,
          ref: rawRef,
          docId: state.session?.docId || '',
          index: state.selectedInstanceIndex,
        }),
      });
      state.groupLocateCursor.set(key, (idx + 1) % pids.length);
      if (res.found === false) {
        showAlert(`한글 문서에서 ${idx + 1}/${pids.length}번째 위치를 찾지 못했습니다.`, 'info', 3000);
      } else {
        state.locatedPid = pid;
      }
      renderProposals();
    } catch (err) {
      showAlert(err.message, 'error');
    }
    return;
  }
  const locBtn = e.target.closest('.locate-btn');
  if (locBtn) {
    const pid = locBtn.dataset.pid ? Number(locBtn.dataset.pid) : null;
    try {
      const res = await api('/api/sidebar/hwp/locate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: locBtn.dataset.text || '',
          altText: locBtn.dataset.altText || '',
          ref: locBtn.dataset.ref || '',
          docId: state.session?.docId || '',
          index: state.selectedInstanceIndex,
        }),
      });
      if (res.found === false) {
        showAlert('한글 문서에서 해당 문장을 찾지 못했습니다.', 'info', 3000);
      } else if (pid != null) {
        state.locatedPid = pid;
        renderProposals();
      }
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }
});

async function submitQuestionAnswer({ choice = null, text = null } = {}) {
  const latest = getLatestRequest();
  const q = getPendingQuestion(latest);
  if (!latest || !state.session?.docId || !q) return;

  const payload = { questionId: q.id };
  if (choice != null) {
    payload.choice = choice;
  } else {
    const clean = String(text || '').trim();
    if (!clean) return;
    const options = Array.isArray(q.options) ? q.options : [];
    if (options.includes(clean)) payload.choice = clean;
    else payload.text = clean;
  }

  state.busy = true;
  $('answerBtn').disabled = true;
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/requests/${latest.rid}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    $('answerInput').value = '';
    renderedQuestionId = null;
    showAlert('답변을 보냈습니다. AI가 검토를 이어갑니다.', 'success');
    await pollState();
  } catch (e) {
    // 실패 시 비활성화된 선택지 버튼 복구
    $('questionChoices')?.querySelectorAll('.choice-btn').forEach((b) => {
      b.disabled = false;
    });
    showAlert(e.message, 'error');
  } finally {
    state.busy = false;
    $('answerBtn').disabled = false;
    renderHeader();
  }
}

$('questionChoices').addEventListener('click', async (e) => {
  const btn = e.target.closest('.choice-btn');
  if (!btn || state.busy) return;
  $('questionChoices').querySelectorAll('.choice-btn').forEach((b) => { b.disabled = true; });
  await submitQuestionAnswer({ choice: btn.dataset.choice });
});

$('answerBtn').addEventListener('click', async () => {
  const answer = $('answerInput').value.trim();
  if (!answer || state.busy) return;
  await submitQuestionAnswer({ text: answer });
});

$('answerInput').addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    const answer = $('answerInput').value.trim();
    if (answer && !state.busy) await submitQuestionAnswer({ text: answer });
  }
});

$('cancelReqBtn').addEventListener('click', () => {
  const latest = getLatestRequest();
  if (!latest || !state.session?.docId) return;
  showInlineConfirm({
    containerId: 'cancelReqConfirm',
    message: '진행 중인 AI 검토 요청을 취소할까요?',
    confirmLabel: '검토 취소',
    confirmBtnClass: 'btn-danger-ghost',
    danger: true,
    onConfirm: async () => {
      try {
        await api(`/api/sidebar/docs/${state.session.docId}/requests/${latest.rid}/cancel`, { method: 'POST' });
        showAlert('검토 요청을 취소했습니다.', 'info');
        await pollState();
      } catch (e) {
        showAlert(e.message, 'error');
      }
    },
  });
});

// Settings, Help & Dock
const toggleSettings = () => {
  const isHidden = $('settingsDrawer').classList.contains('hidden');
  setDrawerOpen('settingsDrawer', isHidden);
};
$('settingsBtn').addEventListener('click', toggleSettings);
$('codexChip').addEventListener('click', toggleSettings);
$('closeSettingsBtn').addEventListener('click', () => setDrawerOpen('settingsDrawer', false));

$('helpToggleBtn').addEventListener('click', () => {
  const isHidden = $('helpDrawer').classList.contains('hidden');
  setDrawerOpen('helpDrawer', isHidden);
});
$('closeHelpBtn').addEventListener('click', () => setDrawerOpen('helpDrawer', false));
$('reviewsBtn').addEventListener('click', () => setDrawerOpen('reviewsDrawer', $('reviewsDrawer').classList.contains('hidden')));
$('closeReviewsBtn').addEventListener('click', () => setDrawerOpen('reviewsDrawer', false));
$('reviewList').addEventListener('click', (e) => {
  const btn = e.target.closest('.review-open-btn');
  if (btn) requestOpenReview(btn.dataset.docId);
});

// 표기·문법 예외 규칙 드로어
const toggleExceptionsDrawer = () => {
  const isHidden = $('exceptionsDrawer').classList.contains('hidden');
  setDrawerOpen('exceptionsDrawer', isHidden);
  if (isHidden) $('exceptionCustomInput')?.focus();
};
$('openExceptionsBtn')?.addEventListener('click', toggleExceptionsDrawer);
$('openExceptionsFromComposerBtn')?.addEventListener('click', () => {
  setDrawerOpen('exceptionsDrawer', true);
  $('exceptionCustomInput')?.focus();
});
$('closeExceptionsBtn')?.addEventListener('click', () => setDrawerOpen('exceptionsDrawer', false));
$('addExceptionBtn')?.addEventListener('click', addCustomException);
$('exceptionCustomInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    addCustomException();
  }
});
$('applyExceptionsToPendingBtn')?.addEventListener('click', applyExceptionsToPending);
$('exceptionList')?.addEventListener('click', async (e) => {
  const del = e.target.closest('.exc-del-btn');
  if (!del) return;
  await deleteException(del.dataset.excId);
});

// 제안 검색 토글 · 필터 및 동일 수정 묶기 토글
$('toggleSearchBtn')?.addEventListener('click', () => {
  if (state.searchOpen && !state.proposalQuery) {
    state.searchOpen = false;
    renderSearchBarState();
  } else {
    state.searchOpen = true;
    renderSearchBarState();
    $('proposalSearchInput')?.focus();
  }
});
$('proposalSearchInput')?.addEventListener('input', (e) => {
  dismissBulkConfirm();
  state.proposalQuery = e.target.value;
  renderProposals();
});
$('proposalSearchInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    dismissBulkConfirm();
    if (state.proposalQuery) {
      state.proposalQuery = '';
      e.target.value = '';
      renderProposals();
    } else {
      state.searchOpen = false;
      renderSearchBarState();
      $('toggleSearchBtn')?.focus();
    }
  }
});
$('clearProposalSearchBtn')?.addEventListener('click', () => {
  dismissBulkConfirm();
  state.proposalQuery = '';
  if ($('proposalSearchInput')) $('proposalSearchInput').value = '';
  renderProposals();
  $('proposalSearchInput')?.focus();
});
$('groupDuplicatesBtn')?.addEventListener('click', () => {
  state.groupDuplicates = !state.groupDuplicates;
  savePrefs();
  renderProposals();
});

$('categoryFilterRow')?.addEventListener('click', (e) => {
  const chip = e.target.closest('.cat-chip');
  if (!chip) return;
  dismissBulkConfirm();
  const nextCat = chip.dataset.cat || 'all';
  if (nextCat === 'all') {
    state.categoryFilters.clear();
  } else if (state.categoryFilters.has(nextCat)) {
    state.categoryFilters.delete(nextCat);
  } else {
    state.categoryFilters.add(nextCat);
  }
  renderProposals();
  if (state.categoryFilters.size) $('mainScroll').scrollTo({ top: 0, behavior: 'auto' });
});

// 설정 드로어 내 문서 불러오기 보조 링크
$('settingsRefreshHwpBtn')?.addEventListener('click', async () => {
  await pollState();
  showAlert('한글 창 연결 상태를 새로 확인했습니다.', 'info', 2500);
});
$('settingsManualFileBtn')?.addEventListener('click', () => $('manualFileInput')?.click());

// 다중 체크 선택 (전체 선택 · 선택 해제 · 선택 항목 일괄 반영/거절)
$('selectAllVisibleCb')?.addEventListener('change', (e) => {
  dismissBulkConfirm();
  const checked = Boolean(e.target.checked);
  const query = String(state.proposalQuery || '').trim();
  const visiblePending = (state.proposals || [])
    .filter((p) => p.status === 'pending' && matchesProposalCategory(p) && matchesProposalQuery(p, query));
  for (const p of visiblePending) {
    const pid = Number(p.pid);
    if (checked) state.selectedPids.add(pid);
    else state.selectedPids.delete(pid);
  }
  syncSelectionDom();
});

$('clearSelectedPidsBtn')?.addEventListener('click', () => {
  dismissBulkConfirm();
  state.selectedPids.clear();
  syncSelectionDom();
});

$('applySelectedBtn').addEventListener('click', () => runSelectedBatch('apply'));
$('rejectSelectedBtn').addEventListener('click', () => runSelectedBatch('reject'));

// 긴 목록 탐색: 스티키 헤더 그림자 + 맨 위로 플로팅 버튼
const mainScrollEl = $('mainScroll');
const scrollTopBtn = $('scrollTopBtn');
const stickyHeadEl = $('proposalsStickyHead');
if (mainScrollEl) {
  const onMainScroll = () => {
    const top = mainScrollEl.scrollTop;
    if (scrollTopBtn) scrollTopBtn.classList.toggle('hidden', top < 280);
    if (stickyHeadEl) stickyHeadEl.classList.toggle('is-stuck', top > 12);
  };
  mainScrollEl.addEventListener('scroll', onMainScroll, { passive: true });
}
scrollTopBtn?.addEventListener('click', () => {
  mainScrollEl?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
});

$('dockToggleBtn').addEventListener('click', async () => {
  try {
    const nextEnabled = !state.dock?.enabled;
    const res = await api('/api/sidebar/dock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: nextEnabled }),
    });
    state.dock = res.dock;
    renderHeader();
    showAlert(res.dock?.enabled ? '한글 창 자동 도킹을 켰습니다.' : '한글 창 자동 도킹을 껐습니다.', 'info', 2500);
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

$('saveDockBtn').addEventListener('click', async () => {
  const btn = $('saveDockBtn');
  btn.disabled = true;
  btn.textContent = '적용 중...';
  try {
    const res = await api('/api/sidebar/dock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        side: $('dockSideSelect').value,
        width: Number($('dockWidthInput').value) || 440,
      }),
    });
    state.dock = res.dock;
    showAlert('도킹 설정을 적용했습니다.', 'success', 2500);
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '적용';
  }
});

// AI 연결 프로바이더 · 모델 · 추론 강도 선택 이벤트
$('aiProviderToggle')?.addEventListener('click', (e) => {
  const btn = e.target.closest('.provider-btn');
  if (!btn) return;
  const nextProvider = btn.dataset.provider;
  if (!nextProvider || nextProvider === state.settingsDraftProvider) return;
  captureCurrentSettingsDraft();
  state.settingsDraftProvider = nextProvider;
  renderAiSettingsPanel({ forceValues: true });
});

$('aiProviderToggle')?.addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  const btns = [...$('aiProviderToggle').querySelectorAll('.provider-btn')];
  const cur = btns.indexOf(document.activeElement);
  if (!step || cur < 0) return;
  e.preventDefault();
  const next = btns[(cur + step + btns.length) % btns.length];
  next.click();
  next.focus();
});

async function persistAiModelEffortDraft() {
  const { provider, model, effort, cliPath } = getSelectedSettingsFormValues();
  try {
    const res = await api('/api/sidebar/ai-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, model, effort, cliPath }),
    });
    if (res.aiSettings) state.aiSettings = res.aiSettings;
    if (Array.isArray(res.aiProviders) && res.aiProviders.length) state.aiProviders = res.aiProviders;
    if (res.codex) state.codex = res.codex;
    renderAiSettingsPanel({ forceValues: false });
  } catch {
    // 구버전 서버 실행 중이거나 일시 오류 시 현재 세션 드래프트 유지
  }
}

$('aiCliPathToggleBtn')?.addEventListener('click', () => {
  const row = $('aiCliPathRow');
  const btn = $('aiCliPathToggleBtn');
  if (!row) return;
  const nextOpen = row.classList.contains('hidden');
  row.classList.toggle('hidden', !nextOpen);
  if (btn) {
    btn.setAttribute('aria-expanded', String(nextOpen));
    btn.textContent = nextOpen ? '경로 숨기기' : '경로 지정';
  }
  const providerId = state.settingsDraftProvider || getActiveProviderId();
  const cur = getDraftProfile(providerId);
  state.settingsDraftProfiles[providerId] = { ...cur, cliPathOpen: nextOpen };
  if (nextOpen) $('aiCliPathInput')?.focus();
});

$('aiCliPathInput')?.addEventListener('input', () => {
  captureCurrentSettingsDraft();
});
$('aiCliPathInput')?.addEventListener('change', () => {
  captureCurrentSettingsDraft();
  persistAiModelEffortDraft();
});

$('aiModelSelect')?.addEventListener('change', () => {
  const modelSel = $('aiModelSelect');
  const customRow = $('customModelRow');
  const customInput = $('codexModelInput');
  const isCustom = modelSel.value === '__custom__';
  customRow?.classList.toggle('hidden', !isCustom);
  captureCurrentSettingsDraft();
  renderAiSettingsPanel({ forceValues: false });
  if (isCustom) {
    customInput?.focus();
  } else {
    persistAiModelEffortDraft();
  }
});

$('codexModelInput')?.addEventListener('input', () => {
  captureCurrentSettingsDraft();
});
$('codexModelInput')?.addEventListener('change', () => {
  captureCurrentSettingsDraft();
  persistAiModelEffortDraft();
});

$('codexEffortSelect')?.addEventListener('change', () => {
  captureCurrentSettingsDraft();
  persistAiModelEffortDraft();
});

async function switchAiProvider({ provider, model, effort, cliPath } = {}) {
  const prevProvider = getActiveProviderId();
  const targetInfo = getProviderInfo(provider);
  const restartBtn = $('codexRestartBtn');
  if (restartBtn) {
    restartBtn.disabled = true;
    restartBtn.textContent = provider !== prevProvider ? '전환 중...' : '재시작 중...';
  }
  try {
    const body = { provider };
    if (model !== undefined) body.model = model;
    if (effort !== undefined) body.effort = effort;
    if (cliPath !== undefined) body.cliPath = cliPath;
    const res = await api('/api/sidebar/codex/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    state.codex = res.codex;
    if (res.aiSettings) state.aiSettings = res.aiSettings;
    if (Array.isArray(res.aiProviders) && res.aiProviders.length) state.aiProviders = res.aiProviders;
    state.settingsDraftProvider = res.codex?.provider || provider;
    delete state.settingsDraftProfiles[state.settingsDraftProvider];
    renderHeader();
    renderAiSettingsPanel({ forceValues: true });
    const verb = provider !== prevProvider ? `${targetInfo.label}로 AI 연결을 전환했습니다.` : `${targetInfo.label} 실행기를 재시작했습니다.`;
    showAlert(verb, 'success', 3200);
    // 새 프로바이더의 모델 목록(codex debug models / agy models)이 보고되면 빠르게 반영되도록 2.5초 뒤 한 번 갱신
    if (provider !== prevProvider) {
      setTimeout(() => { pollState({ background: true }); }, 2500);
    }
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    if (restartBtn) restartBtn.disabled = false;
    renderHeader();
    renderAiSettingsPanel({ forceValues: false });
  }
}

$('codexCheckBtn').addEventListener('click', async () => {
  const btn = $('codexCheckBtn');
  btn.disabled = true;
  btn.textContent = '점검 중...';
  try {
    const { provider, model, effort, cliPath } = getSelectedSettingsFormValues();
    const info = getProviderInfo(provider);
    const res = await api('/api/sidebar/codex/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, model, effort, cliPath }),
    });
    state.codex = res.codex;
    renderHeader();
    showAlert(`${info.label} 연결이 정상입니다.`, 'success');
  } catch (e) {
    const info = getProviderInfo(state.settingsDraftProvider || getActiveProviderId());
    showAlert(`${info.label} 점검 실패: ${e.message}`, 'error');
    pollState().catch(() => {});
  } finally {
    btn.disabled = false;
    btn.textContent = '연결 점검';
  }
});

$('codexRestartBtn').addEventListener('click', () => {
  const { provider, model, effort, cliPath } = getSelectedSettingsFormValues();
  const isSwitch = provider !== getActiveProviderId();
  const info = getProviderInfo(provider);
  const run = () => switchAiProvider({ provider, model, effort, cliPath, source: 'settings' });
  if (isRequestRunning()) {
    showInlineConfirm({
      containerId: 'codexStopConfirm',
      message: isSwitch
        ? `진행 중인 AI 검토가 중단되고 ${info.label}로 전환됩니다. 계속할까요?`
        : '진행 중인 AI 검토가 중단됩니다. 실행기를 재시작할까요?',
      confirmLabel: isSwitch ? `${info.shortLabel}로 전환` : '재시작',
      confirmBtnClass: 'btn-danger-ghost',
      danger: true,
      onConfirm: run,
    });
    return;
  }
  run();
});

async function executeCodexStop() {
  const btn = $('codexStopBtn');
  btn.disabled = true;
  btn.textContent = '중지 중...';
  try {
    const res = await api('/api/sidebar/codex/stop', { method: 'POST' });
    state.codex = res.codex;
    if (res.aiSettings) state.aiSettings = res.aiSettings;
    renderHeader();
    renderAiSettingsPanel({ forceValues: false });
    showAlert('AI 실행기를 중지했습니다.', 'info');
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '중지';
  }
}

$('codexStopBtn').addEventListener('click', () => {
  if (isRequestRunning()) {
    showInlineConfirm({
      containerId: 'codexStopConfirm',
      message: '진행 중인 AI 검토가 중단됩니다. 실행기를 중지할까요?',
      confirmLabel: '실행기 중지',
      confirmBtnClass: 'btn-danger-ghost',
      danger: true,
      onConfirm: executeCodexStop,
    });
    return;
  }
  executeCodexStop();
});

$('registerDllBtn').addEventListener('click', async () => {
  const dllPath = $('secDllInput').value.trim();
  if (!dllPath) return showAlert('보안 모듈 DLL 경로를 입력해 주세요.', 'error');
  const btn = $('registerDllBtn');
  btn.disabled = true;
  btn.textContent = '등록 중...';
  try {
    await api('/api/sidebar/hwp/register-module', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dllPath }),
    });
    showAlert('보안 모듈을 등록했습니다.', 'success');
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '등록';
  }
});

async function setAllowShell(allow) {
  const box = $('allowShellCheck');
  box.disabled = true;
  try {
    const res = await api('/api/sidebar/ai-shell', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allow }),
    });
    state.aiSettings = res.aiSettings;
    state.codex = res.codex;
    showAlert(allow ? 'Claude·Gemini의 명령 실행을 허용했습니다.' : 'Claude·Gemini의 명령 실행을 막았습니다.', 'success');
  } catch (e) {
    showAlert(e.message, 'error');
  } finally {
    box.disabled = false;
    box.checked = state.aiSettings?.allowShell === true;
  }
}

$('allowShellCheck').addEventListener('change', () => {
  const box = $('allowShellCheck');
  const allow = box.checked;
  box.checked = !allow;
  if (isRequestRunning()) return showAlert('AI 검토가 끝난 뒤에 바꿀 수 있습니다.', 'error');
  if (!allow) return setAllowShell(false);
  showInlineConfirm({
    containerId: 'allowShellConfirm',
    message: '허용하면 AI가 내 계정 권한으로 이 PC의 파일을 읽고 바꾸거나 프로그램을 실행할 수 있습니다. 문서나 참고 자료에 숨은 지시문이 있으면 악용될 수 있습니다.',
    confirmLabel: '허용',
    confirmBtnClass: 'btn-danger-ghost',
    danger: true,
    onConfirm: () => setAllowShell(true),
  });
});

const fmtStorage = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)}GB` : fmtSize(bytes) || '0MB');

function renderStorageUsage(s) {
  const total = s.documents.bytes + s.backups.bytes + s.work.bytes;
  $('storageHint').textContent = `전체 ${fmtStorage(total)} · 검토 기록 ${s.documents.count}건 ${fmtStorage(s.documents.bytes)} · 한글 백업 ${s.backups.count}개 ${fmtStorage(s.backups.bytes)} · 임시 파일 ${fmtStorage(s.work.bytes)}`;
  const { documents, backups } = s.removable;
  const any = documents.count + backups.count > 0;
  $('storagePlanHint').textContent = any
    ? `정리하면 검토 기록 ${documents.count}건, 백업 ${backups.count}개를 지워 ${fmtStorage(documents.bytes + backups.bytes)}를 비웁니다.`
    : '이 기간에 해당하는 정리할 자료가 없습니다.';
  $('storageCleanBtn').disabled = !any;
}

let storageLoadSeq = 0;
async function loadStorageUsage() {
  const seq = ++storageLoadSeq;
  $('storageCleanBtn').disabled = true;
  $('storagePlanHint').textContent = '';
  try {
    const res = await api(`/api/sidebar/storage?days=${$('storageDaysSelect').value}`);
    if (seq !== storageLoadSeq) return;
    state.storage = res.storage;
    renderStorageUsage(res.storage);
  } catch (e) {
    if (seq === storageLoadSeq) $('storageHint').textContent = `사용량을 확인하지 못했습니다: ${e.message}`;
  }
}

$('storageDaysSelect').addEventListener('change', () => {
  hideAllInlineConfirms();
  loadStorageUsage();
});

$('storageCleanBtn').addEventListener('click', () => {
  const { days, removable } = state.storage;
  showInlineConfirm({
    containerId: 'storageConfirm',
    message: `검토 기록 ${removable.documents.count}건(제안·메모·참고 자료 포함)과 백업 ${removable.backups.count}개를 완전히 지웁니다. 되돌릴 수 없습니다. 지금 문서와 최근 7일 백업, 문서마다 최신 백업 3개는 남고, 한글 원본 파일은 건드리지 않습니다.`,
    confirmLabel: '완전히 지우기',
    confirmBtnClass: 'btn-danger-ghost',
    danger: true,
    onConfirm: async () => {
      ++storageLoadSeq;
      $('storageCleanBtn').disabled = true;
      $('storagePlanHint').textContent = '정리하는 중...';
      try {
        const res = await api('/api/sidebar/storage/cleanup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ days }),
        });
        state.storage = res.storage;
        renderStorageUsage(res.storage);
        const { documents, backups, failed } = res.removed;
        const failNote = failed.length ? ` 검토 기록 ${failed.length}건은 지우지 못했습니다.` : '';
        showAlert(`${fmtStorage(documents.bytes + backups.bytes)}를 비웠습니다.${failNote}`, failed.length ? 'info' : 'success');
      } catch (e) {
        showAlert(e.message, 'error');
        loadStorageUsage();
      }
    },
  });
});

let updateProgressTimer = null;

function renderUpdateUI() {
  keepListPosition(drawUpdateUI);
}

function drawUpdateUI() {
  const app = state.app;
  const upd = state.update;
  const versionBadge = $('appVersionBadge');
  const statusHint = $('updateStatusHint');
  const checkBtn = $('checkUpdateBtn');
  const installSettingsBtn = $('installUpdateSettingsBtn');
  const openReleaseBtn = $('openReleaseBtn');
  const banner = $('updateBanner');
  const bannerTitle = $('updateBannerTitle');
  const bannerDesc = $('updateBannerDesc');
  const bannerInstallBtn = $('installUpdateBannerBtn');
  if (!versionBadge || !statusHint || !banner) return;

  const ver = app?.version || upd?.currentVersion || '0.1.0';
  const modeLabel = app?.installed ? '설치형' : '포터블';
  versionBadge.textContent = `v${ver} · ${modeLabel}`;

  const isBusy = upd?.status === 'checking' || upd?.status === 'downloading' || upd?.status === 'installing';
  if (checkBtn) {
    checkBtn.disabled = isBusy || !upd?.configured;
    checkBtn.textContent = upd?.status === 'checking' ? '확인 중...' : '업데이트 확인';
  }
  if (openReleaseBtn) {
    openReleaseBtn.classList.toggle('hidden', !upd?.configured || !upd?.releaseUrl);
  }

  let hintText = '';
  if (!upd || !upd.configured) {
    hintText = 'GitHub 저장소가 연결되면 새 버전 업데이트를 자동으로 확인합니다.';
  } else if (upd.status === 'checking') {
    hintText = 'GitHub Releases에서 최신 버전을 확인하고 있습니다...';
  } else if (upd.status === 'downloading') {
    const pct = upd.progress?.percent;
    hintText = pct != null
      ? `v${upd.latestVersion} 설치 파일을 다운로드하고 있습니다... (${pct}%)`
      : `v${upd.latestVersion} 설치 파일을 다운로드하고 있습니다...`;
  } else if (upd.status === 'installing') {
    hintText = upd.installed
      ? `v${upd.latestVersion} 설치를 시작했습니다. 잠시 후 새 버전으로 자동 재실행됩니다.`
      : `v${upd.latestVersion} 설치 마법사를 실행했습니다. 화면 안내에 따라 설치해 주세요.`;
  } else if (upd.hasUpdate) {
    hintText = `새 버전 v${upd.latestVersion}을(를) 사용할 수 있습니다. (현재 v${ver})`;
  } else if (upd.status === 'error') {
    hintText = `업데이트 확인 실패: ${upd.error || '네트워크 상태를 확인해 주세요.'}`;
  } else if (upd.checkedAt) {
    hintText = `최신 버전(v${ver})을 사용 중입니다.`;
  } else {
    hintText = `현재 v${ver} · 업데이트 확인을 눌러 새 버전을 조회할 수 있습니다.`;
  }
  statusHint.textContent = hintText;

  const canInstall = Boolean(upd?.hasUpdate && upd?.installerAsset?.downloadUrl);
  if (installSettingsBtn) {
    installSettingsBtn.classList.toggle('hidden', !upd?.hasUpdate);
    installSettingsBtn.disabled = upd?.status === 'downloading' || upd?.status === 'installing';
    installSettingsBtn.textContent = upd?.status === 'downloading'
      ? (upd.progress?.percent != null ? `받는 중 ${upd.progress.percent}%` : '다운로드 중...')
      : (upd?.status === 'installing' ? '설치 중...' : (canInstall ? `v${upd.latestVersion} 업데이트` : '릴리스 페이지 열기'));
  }

  const showBanner = Boolean(
    upd?.configured
    && upd?.hasUpdate
    && state.dismissedUpdateVersion !== upd.latestVersion
  );
  banner.classList.toggle('hidden', !showBanner);
  if (showBanner) {
    bannerTitle.textContent = `새 버전 v${upd.latestVersion} 업데이트 가능`;
    if (upd.status === 'downloading') {
      const pct = upd.progress?.percent;
      bannerDesc.textContent = pct != null
        ? `설치 파일을 다운로드하고 있습니다... (${pct}%)`
        : '설치 파일을 다운로드하고 있습니다...';
    } else if (upd.status === 'installing') {
      bannerDesc.textContent = upd.installed
        ? '업데이트를 설치하고 잠시 후 자동으로 다시 실행됩니다.'
        : '설치 마법사를 실행했습니다. 안내에 따라 진행해 주세요.';
    } else if (upd.error) {
      bannerDesc.textContent = upd.error;
    } else {
      const firstLine = (upd.notes || '').split('\n').map((s) => s.replace(/^[-*#>\s]+/, '').trim()).find(Boolean);
      bannerDesc.textContent = firstLine || '클릭 한 번으로 설정·백업을 유지한 채 최신 버전으로 업데이트합니다.';
    }
    if (bannerInstallBtn) {
      bannerInstallBtn.disabled = upd.status === 'downloading' || upd.status === 'installing';
      bannerInstallBtn.textContent = upd.status === 'downloading'
        ? (upd.progress?.percent != null ? `${upd.progress.percent}%` : '받는 중...')
        : (upd.status === 'installing' ? '설치 중...' : (canInstall ? '지금 업데이트' : '릴리스 보기'));
    }
  }
}

async function handleCheckUpdate() {
  try {
    state.update = { ...(state.update || {}), status: 'checking', error: null };
    renderUpdateUI();
    const res = await api('/api/sidebar/update/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true }),
    });
    state.update = res.update;
    if (res.update?.hasUpdate) {
      state.dismissedUpdateVersion = '';
      showAlert(`새 버전 v${res.update.latestVersion}을(를) 찾았습니다.`, 'success');
    } else if (res.update?.status === 'error') {
      showAlert(res.update.error || '업데이트 확인에 실패했습니다.', 'error');
    } else {
      showAlert('현재 최신 버전을 사용 중입니다.', 'success');
    }
    renderUpdateUI();
  } catch (e) {
    showAlert(e.message, 'error');
    renderUpdateUI();
  }
}

async function handleOpenRelease() {
  try {
    await api('/api/sidebar/update/open-release', { method: 'POST' });
  } catch (e) {
    showAlert(e.message, 'error');
  }
}

async function handleInstallUpdate() {
  const upd = state.update;
  if (!upd?.hasUpdate) return;
  if (!upd?.installerAsset?.downloadUrl) {
    return handleOpenRelease();
  }
  clearInterval(updateProgressTimer);
  updateProgressTimer = setInterval(async () => {
    try {
      const st = await api('/api/sidebar/update/status');
      if (st?.update) {
        state.update = st.update;
        renderUpdateUI();
      }
    } catch {}
  }, 450);

  try {
    state.update = { ...upd, status: 'downloading', error: null, progress: { downloadedBytes: 0, totalBytes: upd.installerAsset.size || 0, percent: 0 } };
    renderUpdateUI();
    const res = await api('/api/sidebar/update/install', { method: 'POST' });
    if (res?.update) state.update = res.update;
    renderUpdateUI();
    if (res?.silent) {
      showAlert('업데이트 설치를 시작했습니다. 잠시 후 자동으로 다시 열립니다.', 'success');
    } else {
      showAlert('설치 마법사를 실행했습니다. 화면 안내에 따라 설치해 주세요.', 'success');
    }
  } catch (e) {
    showAlert(e.message, 'error');
    try {
      const st = await api('/api/sidebar/update/status');
      if (st?.update) state.update = st.update;
    } catch {}
    renderUpdateUI();
  } finally {
    clearInterval(updateProgressTimer);
    updateProgressTimer = null;
  }
}

$('checkUpdateBtn')?.addEventListener('click', handleCheckUpdate);
$('installUpdateSettingsBtn')?.addEventListener('click', handleInstallUpdate);
$('installUpdateBannerBtn')?.addEventListener('click', handleInstallUpdate);
$('openReleaseBtn')?.addEventListener('click', handleOpenRelease);
$('dismissUpdateBannerBtn')?.addEventListener('click', () => {
  if (state.update?.latestVersion) {
    state.dismissedUpdateVersion = state.update.latestVersion;
  }
  $('updateBanner')?.classList.add('hidden');
});
$('openBackupDirBtn')?.addEventListener('click', async () => {
  try {
    await api('/api/sidebar/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'backups' }),
    });
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

$('openLogDirBtn').addEventListener('click', async () => {
  try {
    await api('/api/sidebar/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'logs' }),
    });
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

$('alertCloseBtn').addEventListener('click', hideAlert);
$('alertActionBtn')?.addEventListener('click', async () => {
  const fn = alertActionHandler;
  hideAlert();
  if (typeof fn === 'function') await fn();
});

function getFocusedCard() {
  return document.activeElement?.closest('#proposalList .proposal-card') || null;
}

function moveCardFocus(step) {
  const cards = [...document.querySelectorAll('#proposalList .proposal-card')];
  const next = Math.max(0, Math.min(cards.length - 1, cards.indexOf(getFocusedCard()) + step));
  cards[next]?.focus({ preventScroll: true });
  cards[next]?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
}

// 전역 단축키 (Esc 닫기 · / 검색 · J/K 카드 이동 · X 체크 · Enter 한글 위치 보기)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (pendingConfirm) {
      closeInlineConfirm();
      return;
    }
    if (isMultiMode()) {
      const drawer = document.querySelector('.drawer:not(.hidden)');
      if (drawer) setDrawerOpen(drawer.id, false);
      else multiView.closeTop();
      return;
    }
    if (state.editingProposal) {
      discardCurrentDraft();
      renderProposals();
      return;
    }
    if (state.folderScan) {
      state.folderScan = null;
      renderFolderPicker();
      renderAttachments();
      return;
    }
    if (!$('settingsDrawer').classList.contains('hidden')) {
      setDrawerOpen('settingsDrawer', false);
      return;
    }
    if (!$('helpDrawer').classList.contains('hidden')) {
      setDrawerOpen('helpDrawer', false);
      return;
    }
    if (!$('reviewsDrawer').classList.contains('hidden')) {
      setDrawerOpen('reviewsDrawer', false);
      return;
    }
    if (!$('exceptionsDrawer').classList.contains('hidden')) {
      setDrawerOpen('exceptionsDrawer', false);
      return;
    }
    if (state.searchOpen) {
      state.searchOpen = false;
      state.proposalQuery = '';
      if ($('proposalSearchInput')) $('proposalSearchInput').value = '';
      renderProposals();
    }
    return;
  }

  // 탐색 단축키는 단일파일 모드의 제안 카드용이다
  if (isMultiMode()) return;

  // 입력 필드·조합 중·수정 키 조합 시 탐색 단축키 무시
  const tag = (e.target?.tagName || '').toLowerCase();
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
    return;
  }
  const anyDrawerOpen = ['settingsDrawer', 'helpDrawer', 'reviewsDrawer', 'exceptionsDrawer'].some(
    (id) => !$(id)?.classList.contains('hidden')
  );
  if (anyDrawerOpen) return;

  const card = getFocusedCard();
  if (e.key === 'Enter' && card && e.target === card) {
    const loc = card.querySelector('.group-locate-cycle-btn, .locate-btn');
    if (loc) {
      e.preventDefault();
      loc.click();
    }
    return;
  }

  // 한 글자 단축키는 도움말에서 끌 수 있다
  if (!$('singleKeysCheck').checked) return;
  const key = e.key.toLowerCase();
  if (key === '/') {
    if (!$('proposalToolbar')?.classList.contains('hidden')) {
      e.preventDefault();
      state.searchOpen = true;
      renderSearchBarState();
      $('proposalSearchInput')?.focus();
    }
  } else if (key === 'j' || key === 'k') {
    e.preventDefault();
    moveCardFocus(key === 'j' ? 1 : -1);
  } else if (key === 'x') {
    const cb = card?.querySelector('.prop-select-cb, .group-select-cb');
    if (cb) {
      e.preventDefault();
      cb.click();
    }
  }
});

// ───────── 단일파일 / 다중파일 모드 ─────────
const MODE_KEY = 'hwp_ai_sidebar_mode';
const isMultiMode = () => $('app').dataset.mode === 'multi';
const multiView = createMultiView({
  api,
  showAlert,
  showInlineConfirm,
  dismissConfirm() {
    if (pendingConfirm?.targetElId === 'multiConfirm') hideAllInlineConfirms();
  },
  escapeHtml,
  fmtSize,
  fmtElapsed,
  renderDiff: renderStackedDiffHtml,
  isActive: isMultiMode,
  getAi() {
    const id = getActiveProviderId();
    const { model, effort } = getSavedProfile(id);
    return { id, model, effort, label: getProviderInfo(id).shortLabel };
  },
});

function setMode(mode) {
  if (pendingConfirm) hideAllInlineConfirms();
  // 저장된 검토와 예외 규칙은 단일파일 모드의 문서에 딸린 창이다
  for (const id of ['reviewsDrawer', 'exceptionsDrawer']) if (!$(id).classList.contains('hidden')) setDrawerOpen(id, false);
  $('app').dataset.mode = mode;
  for (const btn of $('modeToggle').children) {
    btn.classList.toggle('active', btn.dataset.mode === mode);
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  }
  try { localStorage.setItem(MODE_KEY, mode); } catch {}
  if (mode === 'multi') multiView.refresh();
}

$('modeToggle').addEventListener('click', (e) => {
  const { mode } = e.target.closest('.scope-btn')?.dataset || {};
  if (mode && mode !== $('app').dataset.mode) setMode(mode);
});

// 초기 로드 + 직렬화된 가시성 기반 2초 폴링
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(pollTimer);
    pollTimer = null;
  } else {
    pollState({ background: true });
    if (isMultiMode()) multiView.refresh();
  }
});
loadPrefs();
if (localStorage.getItem(MODE_KEY) === 'multi') setMode('multi');
renderFocusScopeUI();
pollState();
