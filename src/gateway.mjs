import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  getHwpStatus,
  snapshotHwpDocument,
  applyHwpxToHwp,
  patchTextInHwp,
  locateTextInHwp,
  getHwpSelection,
  getHwpDocState,
  registerSecurityModule,
  stopHwpBridge,
} from './hwp-bridge.mjs';
import { createHwpSync } from './hwp-sync.mjs';
import { createStorage } from './storage.mjs';
import {
  CodexWorkerManager,
  AI_PROVIDERS,
  AI_PROVIDER_ORDER,
  normalizeProvider,
  getProviderMeta,
  sanitizeEffort,
  detectProviderCli,
} from './codex-manager.mjs';
import {
  ROOT,
  CORE_ROOT,
  APP_VERSION,
  GITHUB_REPO,
  IS_INSTALLED,
  DATA_DIR,
  COWORK_DATA_DIR,
  SNAPSHOT_DIR,
  OUT_DIR,
  BACKUP_DIR,
  CONFIG_PATH,
  DOCK_STATE_PATH,
  HWP_PENDING_PATH,
  EXCEPTIONS_PATH,
  AI_SETTINGS_PATH,
  ensureDataDirs,
} from './app-paths.mjs';
import { UpdateManager, cleanupOldUpdateFiles } from './updater.mjs';

const SIDEBAR_PORT = Number(process.env.SIDEBAR_PORT || 18787);

ensureDataDirs();

function ensureConfig() {
  if (fs.existsSync(CONFIG_PATH)) {
    const existing = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    if (existing?.users?.[0]?.token) {
      if (existing.dataDir !== COWORK_DATA_DIR) {
        existing.dataDir = COWORK_DATA_DIR;
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(existing, null, 2), 'utf-8');
      }
      return existing;
    }
  }
  const token = 'hwp_local_' + crypto.randomBytes(18).toString('hex');
  const cfg = {
    host: '127.0.0.1',
    port: 0,
    dataDir: COWORK_DATA_DIR,
    personal: { app: true },
    users: [{ name: '사용자', role: 'admin', token }],
    ai: { enabled: false },
    office: { enabled: false },
    tutorial: { enabled: false },
    examples: { seed: false },
    documents: {
      defaultEditMode: 'live',
      defaultAiApply: 'manual',
    },
    allowAgentApply: false,
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf-8');
  return cfg;
}

function readDockState() {
  const defaults = { enabled: true, side: 'right', width: 440, targetHwnd: 0, targetDocName: '' };
  if (!fs.existsSync(DOCK_STATE_PATH)) {
    fs.writeFileSync(DOCK_STATE_PATH, JSON.stringify(defaults, null, 2), 'utf-8');
    return defaults;
  }
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(DOCK_STATE_PATH, 'utf-8')) };
  } catch {
    return defaults;
  }
}

function writeDockState(patch) {
  const next = { ...readDockState(), ...patch };
  fs.writeFileSync(DOCK_STATE_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

function readExceptions() {
  if (!fs.existsSync(EXCEPTIONS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(EXCEPTIONS_PATH, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r) => r && typeof r === 'object' && r.id);
  } catch {
    return [];
  }
}

function writeExceptions(list) {
  const clean = Array.isArray(list) ? list : [];
  fs.writeFileSync(EXCEPTIONS_PATH, JSON.stringify(clean, null, 2), 'utf-8');
  return clean;
}

function defaultAiSettings() {
  const profiles = {};
  for (const id of AI_PROVIDER_ORDER) {
    profiles[id] = { model: '', effort: AI_PROVIDERS[id].defaultEffort, cliPath: '' };
  }
  return { provider: 'codex', profiles, allowShell: false, transferAck: {} };
}

function normalizeAiSettings(raw) {
  const base = defaultAiSettings();
  if (!raw || typeof raw !== 'object') return base;
  const provider = normalizeProvider(raw.provider);
  const profiles = { ...base.profiles };
  const rawProfiles = raw.profiles && typeof raw.profiles === 'object' ? raw.profiles : {};
  for (const id of AI_PROVIDER_ORDER) {
    const p = rawProfiles[id];
    if (p && typeof p === 'object') {
      profiles[id] = {
        model: String(p.model ?? '').trim(),
        effort: sanitizeEffort(id, p.effort, { allowEmpty: true }),
        cliPath: String(p.cliPath ?? '').trim(),
      };
    }
  }
  const transferAck = {};
  for (const id of AI_PROVIDER_ORDER) {
    if (typeof raw.transferAck?.[id] === 'string') transferAck[id] = raw.transferAck[id];
  }
  return { provider, profiles, allowShell: raw.allowShell === true, transferAck };
}

function readAiSettings() {
  if (!fs.existsSync(AI_SETTINGS_PATH)) {
    const defaults = defaultAiSettings();
    try { fs.writeFileSync(AI_SETTINGS_PATH, JSON.stringify(defaults, null, 2), 'utf-8'); } catch {}
    return defaults;
  }
  try {
    return normalizeAiSettings(JSON.parse(fs.readFileSync(AI_SETTINGS_PATH, 'utf-8')));
  } catch {
    return defaultAiSettings();
  }
}

function writeAiSettings({ provider, model, effort, cliPath, allowShell, transferAck } = {}) {
  const cur = readAiSettings();
  const nextProvider = provider !== undefined ? normalizeProvider(provider) : cur.provider;
  const profiles = { ...cur.profiles };
  const prevProfile = profiles[nextProvider] || { model: '', effort: getProviderMeta(nextProvider).defaultEffort, cliPath: '' };
  if (model !== undefined || effort !== undefined || cliPath !== undefined) {
    profiles[nextProvider] = {
      model: model !== undefined ? String(model ?? '').trim() : prevProfile.model,
      effort: effort !== undefined ? sanitizeEffort(nextProvider, effort, { allowEmpty: true }) : prevProfile.effort,
      cliPath: cliPath !== undefined ? String(cliPath ?? '').trim() : prevProfile.cliPath,
    };
  }
  const next = {
    provider: nextProvider,
    profiles,
    allowShell: typeof allowShell === 'boolean' ? allowShell : cur.allowShell,
    transferAck: { ...cur.transferAck, ...(transferAck || {}) },
  };
  fs.writeFileSync(AI_SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

const FOCUS_CATEGORY_SPECS = {
  numbers: {
    label: '수치·표 계산',
    include: '본문과 표에 나오는 숫자, 합계·평균·증감·거리감쇠식 등 계산값, 날짜·시간, 기준 초과 여부의 오류와 상호 불일치',
    exclude: '수치·계산값·날짜·시간 변경 제안 금지',
  },
  sentence: {
    label: '문장·논리',
    include: '문장 흐름, 논리적 모순, 중복·불명확한 서술, 공문서 격식·어조 개선 및 누락된 핵심 설명 보완',
    exclude: '문체 다듬기, 어순·어조 변경, 불필요한 문장 재작성 금지',
  },
  word: {
    label: '용어·오탈자',
    include: '명백한 오탈자, 잘못된 단어·조사, 전문 용어·고유명사의 오류 교정',
    exclude: '단순 오탈자·조사 수정이나 단어·용어 표기 통일 제안 금지',
  },
  symbol: {
    label: '기호·단위',
    include: '물결표(～/∼/~)·가운뎃점(·)·하이픈·구두점 및 물리/계측 단위 표기(㏈/μ㎩, ㎧, ㎐ 등)의 일관성 통일',
    exclude: '물결표·가운뎃점·구두점·단위 기호(㏈/μ㎩, ㎧ 등) 표기 통일 제안 금지',
  },
  spacing: {
    label: '띄어쓰기·문법',
    include: '띄어쓰기, 불필요한 공백·특수 공백(고정폭·전각 공백) 정리 및 기본 맞춤법 교정',
    exclude: '띄어쓰기, 공백·특수 공백 정리 및 단순 맞춤법 교정 제안 금지',
  },
};
const ALL_FOCUS_CATEGORY_IDS = Object.keys(FOCUS_CATEGORY_SPECS);

export function buildFocusScopePromptBlock(focusCategories) {
  if (!Array.isArray(focusCategories) || !focusCategories.length) return '';
  const selected = new Set(focusCategories.map((x) => String(x || '').trim()).filter((id) => Boolean(FOCUS_CATEGORY_SPECS[id])));
  if (!selected.size || selected.size === ALL_FOCUS_CATEGORY_IDS.length) return '';

  const includeLines = ALL_FOCUS_CATEGORY_IDS
    .filter((id) => selected.has(id))
    .map((id) => `- ${FOCUS_CATEGORY_SPECS[id].label}: ${FOCUS_CATEGORY_SPECS[id].include}`);
  const excludeLines = ALL_FOCUS_CATEGORY_IDS
    .filter((id) => !selected.has(id))
    .map((id) => `- ${FOCUS_CATEGORY_SPECS[id].label}: ${FOCUS_CATEGORY_SPECS[id].exclude}`);

  return '\n\n[검토 범위 제한 — 선택한 포함 항목만 수정 제안하고, 제외 항목은 절대 수정 제안하지 마세요]\n'
    + '■ 포함(검토 대상):\n' + includeLines.join('\n')
    + '\n■ 제외(수정 제안 금지):\n' + excludeLines.join('\n')
    + '\n※ 제외 항목에 해당하는 사소한 표기·띄어쓰기·기호·오탈자·문체 수정은 제안 목록에 넣지 말고, 오직 선택한 포함 항목에 해당하는 실질적 사항만 제안하세요.';
}

function formatExceptionsPromptBlock(rules) {
  if (!Array.isArray(rules) || !rules.length) return '';
  const lines = [];
  for (const r of rules) {
    if (r.kind === 'pair' && r.find) {
      const extra = r.note ? ` (${r.note})` : '';
      if (r.replace != null && r.replace !== '') {
        lines.push(`- "${r.find}" → "${r.replace}"로 수정하지 말고 원문 표기("${r.find}")를 그대로 유지하세요.${extra}`);
      } else {
        lines.push(`- "${r.find}" 표기는 작성자가 의도한 형식이므로 수정 제안하지 마세요.${extra}`);
      }
    } else if (r.note) {
      lines.push(`- ${r.note}`);
    }
  }
  if (!lines.length) return '';
  return '\n\n[사용자 표기·문법 예외 규칙 — 아래 표기는 작성자가 의도한 형식이므로 수정 제안하지 마세요]\n' + lines.join('\n');
}

function startCoreServer(cfg, { onUnexpectedExit } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(CORE_ROOT, 'server', 'index.js')], {
      cwd: CORE_ROOT,
      env: {
        ...process.env,
        HWPX_COWORK_CONFIG: CONFIG_PATH,
        HWPX_COWORK_DATA_DIR: COWORK_DATA_DIR,
        HWPX_COWORK_HOST: '127.0.0.1',
        HWPX_COWORK_PORT: '0',
        HWPX_COWORK_AI: 'off',
        HWPX_COWORK_HANGUL_CHECK: '0',
        HWPX_COWORK_LAYOUT_CHECK: '0',
        HWPX_COWORK_PAGE_ESTIMATE: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let settled = false;
    let bootLogs = '';
    let recentStderr = '';
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('hwpx-cowork 코어 서버 시작 시간 초과:\n' + bootLogs));
      }
    }, 20_000);

    const onLine = (text) => {
      bootLogs += text;
      const m = /LISTENING\s+(\d+)/.exec(text) || /http:\/\/127\.0\.0\.1:(\d+)/.exec(text) || /http:\/\/localhost:(\d+)/.exec(text);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, port: Number(m[1]) });
      }
    };

    child.stdout.on('data', (d) => onLine(String(d)));
    child.stderr.on('data', (d) => {
      const s = String(d);
      bootLogs += s;
      recentStderr = (recentStderr + s).slice(-2000);
      if (process.env.DEBUG_CORE === '1') process.stderr.write(s);
    });
    child.on('exit', (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`hwpx-cowork 코어 서버가 종료되었습니다 (code=${code}):\n${bootLogs}`));
      } else if (typeof onUnexpectedExit === 'function') {
        onUnexpectedExit({ child, code, signal, stderr: recentStderr.trim() });
      }
    });
  });
}

function decodeNumericEntities(s) {
  return String(s ?? '')
    .replace(/&#(\d+);/g, (m, code) => {
      const n = Number(code);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10FFFF) return m;
      try { return String.fromCodePoint(n); } catch { return m; }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      const n = parseInt(hex, 16);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10FFFF) return m;
      try { return String.fromCodePoint(n); } catch { return m; }
    });
}

function cleanSelText(s) {
  return decodeNumericEntities(s)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function cpLen(s) {
  return Array.from(String(s ?? '')).length;
}

function cpOffsetFromUtf16(str, utf16Idx) {
  return Array.from(str.slice(0, Math.max(0, utf16Idx))).length;
}

function compactNorm(s) {
  return cleanSelText(s).replace(/\s+/g, '');
}

function bodyParaDistance(ref, paraHint) {
  if (paraHint == null || paraHint < 0) return 50000;
  const m = /^s0\/p(\d+)$/.exec(String(ref || ''));
  return m ? Math.abs(Number(m[1]) - paraHint) : 50000;
}

function findSubstringRange(paraText, needle) {
  const raw = String(paraText ?? '');
  const cleanNeedle = cleanSelText(needle);
  if (!cleanNeedle) return null;

  let idx = raw.indexOf(cleanNeedle);
  if (idx !== -1) {
    return {
      exact: true,
      start: cpOffsetFromUtf16(raw, idx),
      end: cpOffsetFromUtf16(raw, idx + cleanNeedle.length),
    };
  }

  const trimmed = cleanNeedle.trim();
  if (trimmed && trimmed !== cleanNeedle) {
    idx = raw.indexOf(trimmed);
    if (idx !== -1) {
      return {
        exact: true,
        start: cpOffsetFromUtf16(raw, idx),
        end: cpOffsetFromUtf16(raw, idx + trimmed.length),
      };
    }
  }

  const cNeedle = compactNorm(cleanNeedle);
  if (cNeedle.length >= 2) {
    const chars = Array.from(raw);
    const map = [];
    let compact = '';
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (!/[\s\u0000-\u001F]/.test(ch)) {
        map.push(i);
        compact += ch;
      }
    }
    const cIdx = compact.indexOf(cNeedle);
    if (cIdx !== -1) {
      const startCp = map[cIdx];
      const endCp = map[cIdx + cNeedle.length - 1] + 1;
      return { exact: false, start: startCp, end: endCp };
    }
  }
  return null;
}

export function matchSelectionToTarget(paragraphs, selection) {
  if (!Array.isArray(paragraphs) || !paragraphs.length) return null;
  const text = cleanSelText(selection?.text || '').trim();
  if (!text) return null;

  const paraHint = selection?.start?.list === 0 && Number.isInteger(selection?.start?.para)
    ? selection.start.para
    : null;

  const rawLines = text.split('\n');
  const nonEmpty = rawLines.map((l) => l.trim()).filter((l) => l.length > 0);
  if (!nonEmpty.length) return null;

  // 1) Single-line / single-paragraph selection
  if (nonEmpty.length === 1) {
    const needle = rawLines.length === 1 ? text : nonEmpty[0];
    let best = null;
    for (const p of paragraphs) {
      const m = findSubstringRange(p.text, needle);
      if (!m) continue;
      const dist = bodyParaDistance(p.ref, paraHint);
      const score = (m.exact ? 0 : 10000) + dist;
      if (!best || score < best.score) {
        best = {
          score,
          target: { ref: p.ref, refs: [p.ref], start: m.start, end: m.end },
        };
      }
    }
    return best ? best.target : null;
  }

  // 2) Multi-paragraph selection
  const firstLine = nonEmpty[0];
  const lastLine = nonEmpty[nonEmpty.length - 1];
  let best = null;

  for (let i = 0; i < paragraphs.length; i++) {
    const startMatch = findSubstringRange(paragraphs[i].text, firstLine);
    if (!startMatch) continue;

    let pIdx = i;
    let matchedCount = 1;
    let exactPenalty = startMatch.exact ? 0 : 5000;
    let endMatch = startMatch;

    for (let li = 1; li < nonEmpty.length; li++) {
      const targetLine = nonEmpty[li];
      let foundAt = -1;
      let foundRange = null;
      const maxLookahead = Math.min(paragraphs.length - 1, pIdx + 4);
      for (let k = pIdx + 1; k <= maxLookahead; k++) {
        const r = findSubstringRange(paragraphs[k].text, targetLine);
        if (r) {
          foundAt = k;
          foundRange = r;
          break;
        }
      }
      if (foundAt === -1) break;
      pIdx = foundAt;
      endMatch = foundRange;
      if (!foundRange.exact) exactPenalty += 1000;
      matchedCount++;
    }

    if (matchedCount === nonEmpty.length && pIdx - i + 1 <= 100) {
      const refs = paragraphs.slice(i, pIdx + 1).map((p) => p.ref);
      const isSingle = refs.length === 1;
      const start = startMatch.start;
      const end = isSingle ? Math.max(start, endMatch.end) : endMatch.end;
      const dist = bodyParaDistance(refs[0], paraHint);
      const score = exactPenalty + dist + (pIdx - i - (nonEmpty.length - 1)) * 50;

      if (!best || score < best.score) {
        best = {
          score,
          target: { ref: refs[0], refs, start, end },
        };
      }
    }
  }

  return best ? best.target : null;
}

function countOccurrencesInText(haystack, needle) {
  if (!haystack || !needle) return 0;
  let count = 0;
  let idx = 0;
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count++;
    idx += Math.max(1, needle.length);
  }
  return count;
}

const GENERIC_ANCHOR_EXACT = new Set([
  '구분', '비고', '합계', '소계', '계', '평균', '최대', '최소', '주간', '야간', '심야',
  '기준초과', '기준이내', '초과', '만족', '적합', '부적합', '해당없음', '없음', '기타',
  '정온시설', '예측지점', '이격거리', '예측소음도', '환경목표기준', '목표기준', '소음도',
  '저감전', '저감후', '저감량', '단위', '항목', '내용', '위치', '지점', '층수', '비율',
  '시간', '날짜', '연도', '년도', '결과', '판정', '평가', '검토', '가설방음판넬', '방음벽',
]);

function normalizeCellCompare(str) {
  return String(str ?? '')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000\t\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericAnchorText(str) {
  const clean = normalizeCellCompare(str);
  if (!clean || clean.length < 3) return true;
  const compact = clean.replace(/\s+/g, '');
  if (GENERIC_ANCHOR_EXACT.has(compact)) return true;
  // 순수 숫자·단위·층수(1F, 10F, 1차, 2026년, 7.0×680 등) 제외
  if (/^[\d.,+\-×x*/~∼\-:%()\[\]\s]+(?:dB\(A\)|dB|m|km|cm|mm|F|층|차|회|년|월|일|시|분|초|%|개소)?$/i.test(clean)) {
    return true;
  }
  const letters = clean.match(/[가-힣A-Za-z]/g) || [];
  return letters.length < 2;
}

function extractAnchorSnippet(rawText, { maxLen = 36 } = {}) {
  const full = String(rawText ?? '');
  const firstLine = full.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) || '';
  if (!firstLine) return '';

  // 선두 글머리 기호 제거 (원문에 그대로 포함되는 부분 문자열만 반환)
  let stripped = firstLine.replace(/^[◦○●■□▪▫▸▹◆◇\-·•※\*]+\s*/, '').trim();
  if (!stripped) stripped = firstLine;

  // 특수 공백/탭은 한글 RepeatFind와 어긋날 수 있으므로 가장 긴 클린 구간 선택
  const specialSpaceRe = /[\u00A0\u2000-\u200B\u202F\u205F\u3000\t]+/;
  let cand = stripped;
  if (specialSpaceRe.test(cand)) {
    const parts = cand.split(specialSpaceRe).map((s) => s.trim()).filter((s) => s.length >= 4);
    if (!parts.length) return '';
    parts.sort((a, b) => b.length - a.length);
    cand = parts[0];
  }

  // 수식·인라인 개체가 끼기 쉬운 괄호/슬래시 앞의 충분한 문장이 있으면 우선 사용
  const ctrlIdx = cand.search(/[(\[/]/);
  if (ctrlIdx >= 10) {
    cand = cand.slice(0, ctrlIdx).trim();
  }

  if (cand.length > maxLen) {
    let cut = cand.slice(0, maxLen);
    const lastSp = cut.lastIndexOf(' ');
    if (lastSp >= 12) cut = cut.slice(0, lastSp);
    cand = cut.trim();
  }

  if (cand.length < 3 || isGenericAnchorText(cand)) return '';
  if (!full.includes(cand)) return '';
  return cand;
}

function countNeedleMatchesInRange(paragraphs, startIdx, startEndOffset, endIdx, endOffset, needle, { exactCell = false } = {}) {
  if (!needle) return 1;
  const normNeedle = exactCell ? normalizeCellCompare(needle) : '';
  let count = 0;

  for (let i = Math.max(0, startIdx); i < endIdx; i++) {
    const t = String(paragraphs[i]?.text ?? '');
    if (!t) continue;
    if (exactCell) {
      if (i > startIdx && normalizeCellCompare(t) === normNeedle) {
        count++;
      }
    } else if (i === startIdx) {
      if (startEndOffset < t.length) {
        count += countOccurrencesInText(t.slice(startEndOffset), needle);
      }
    } else {
      count += countOccurrencesInText(t, needle);
    }
  }

  if (exactCell) {
    return count + 1;
  }
  const endText = String(paragraphs[endIdx]?.text ?? '');
  const sliceStart = startIdx === endIdx ? Math.min(startEndOffset, endOffset) : 0;
  count += countOccurrencesInText(endText.slice(sliceStart, Math.max(sliceStart, endOffset)), needle);
  return Math.max(1, count + 1);
}

function countSnippetOccurrencesUpTo(paragraphs, idx, snippet) {
  let count = 0;
  for (let i = 0; i < idx; i++) {
    count += countOccurrencesInText(String(paragraphs[i]?.text ?? ''), snippet);
  }
  const curText = String(paragraphs[idx]?.text ?? '');
  const pos = curText.indexOf(snippet);
  if (pos > 0) count += countOccurrencesInText(curText.slice(0, pos), snippet);
  return count + 1;
}

export function buildLocatePlanFromParagraphs(paragraphs, { text = '', ref = '', matchIndex = null, limitEnd = null } = {}) {
  // matchIndex 가 있으면(본문 치환) 문단 안의 정확한 위치가 정해져 있으므로 문구를 다듬지 않고 그대로 쓴다
  const isExact = matchIndex != null;
  const rawNeedle = isExact
    ? String(text)
    : (String(text || '').split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) || '');
  const needle = isExact ? rawNeedle : rawNeedle.slice(0, 80);
  const cleanRef = String(ref || '').trim();
  const basePlan = {
    text: needle,
    context: '',
    anchor: '',
    occurrence: 1,
    contextOccurrence: 1,
    inContextOccurrence: 1,
    anchorOccurrence: 1,
    hop1: '',
    hop1Occurrence: 1,
    hop2: '',
    hop2Occurrence: 1,
    hop2DocOccurrence: 1,
    afterHopsOccurrence: 1,
    afterHop1Occurrence: 1,
    exactCell: false,
  };
  if (!Array.isArray(paragraphs) || !paragraphs.length || !cleanRef) return basePlan;

  const targetIdx = paragraphs.findIndex((p) => String(p?.ref || '') === cleanRef);
  if (targetIdx < 0) return basePlan;

  const paraText = String(paragraphs[targetIdx]?.text ?? '');
  if (!paraText) return basePlan;

  // 문단 안에서 대상 문구(needle) 위치 파악
  const effectiveNeedle = needle;
  const matchIdx = isExact ? matchIndex : (effectiveNeedle ? paraText.indexOf(effectiveNeedle) : -1);

  // needle이 없으면 문단 첫 줄을 문맥으로 사용
  if (!effectiveNeedle || matchIdx === -1) {
    const firstLine = paraText.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) || '';
    if (!firstLine) return basePlan;
    const ctx = firstLine.slice(0, 56);
    let ctxOcc = 0;
    for (let i = 0; i <= targetIdx; i++) {
      ctxOcc += countOccurrencesInText(String(paragraphs[i]?.text ?? ''), ctx);
    }
    return {
      ...basePlan,
      text: effectiveNeedle || ctx,
      context: ctx,
      contextOccurrence: Math.max(1, ctxOcc),
    };
  }

  // 같은 줄 안에서 앞뒤 문맥(최대 ~48자) 추출 (줄바꿈을 넘지 않아 한글 RepeatFind와 100% 일치)
  const lineStart = paraText.lastIndexOf('\n', matchIdx - 1) + 1;
  const nextNl = paraText.indexOf('\n', matchIdx + effectiveNeedle.length);
  // limitEnd 뒤쪽은 같은 문단의 다른 치환으로 이미 바뀌었을 수 있어 문맥에 넣지 않는다
  const lineEnd = Math.min(nextNl === -1 ? paraText.length : nextNl, limitEnd ?? paraText.length);
  const line = paraText.slice(lineStart, lineEnd);
  const relIdx = matchIdx - lineStart;

  const pad = effectiveNeedle.length <= 6 ? 18 : 14;
  let cStart = Math.max(0, relIdx - pad);
  // 단어/구두점 중간(예: "/㎩...")에서 잘리지 않도록 공백 경계로 살짝 조정
  if (cStart > 0 && cStart < relIdx) {
    const nextSp = line.indexOf(' ', cStart);
    if (nextSp !== -1 && nextSp < relIdx && (relIdx - nextSp) >= 4) {
      cStart = nextSp + 1;
    }
  }
  let cEnd = Math.min(line.length, relIdx + effectiveNeedle.length + pad);
  let context = line.slice(cStart, cEnd).trim();
  if (context.length > 64) {
    cStart = Math.max(0, relIdx - 10);
    cEnd = Math.min(line.length, cStart + 64);
    context = line.slice(cStart, cEnd).trim();
  }
  if (!context.includes(effectiveNeedle)) {
    context = effectiveNeedle;
  }
  if (isExact && line.indexOf(context, Math.max(0, cStart - 2)) > relIdx) context = effectiveNeedle;

  // 수식 등 인라인 개체가 대상 문구 안에 끼어 있을 때를 대비한 문단 선두/직전 앵커 계산
  const lineTrim = line.trim();
  let anchor = '';
  let anchorOccurrence = 1;
  if (lineTrim.length >= 4 && lineTrim !== context && lineTrim !== effectiveNeedle) {
    anchor = lineTrim.slice(0, 40).trim();
  }

  // 문맥 안에서 대상 문구가 몇 번째 출현인지 계산
  const ctxRelStart = line.indexOf(context, Math.max(0, cStart - 2));
  const needleOffsetInCtx = ctxRelStart >= 0 ? Math.max(0, relIdx - ctxRelStart) : context.indexOf(effectiveNeedle);
  const inContextOccurrence = needleOffsetInCtx > 0
    ? countOccurrencesInText(context.slice(0, needleOffsetInCtx), effectiveNeedle) + 1
    : 1;

  const exactCell = normalizeCellCompare(paraText) === normalizeCellCompare(effectiveNeedle) && effectiveNeedle.length <= 40;

  // 문서 처음부터 대상 문단까지의 누적 출현 횟수(1-based) 계산
  let occurrence = 0;
  let contextOccurrence = 0;
  let anchorOcc = 0;
  const normNeedle = exactCell ? normalizeCellCompare(effectiveNeedle) : '';
  for (let i = 0; i < targetIdx; i++) {
    const t = String(paragraphs[i]?.text ?? '');
    if (!t) continue;
    if (exactCell) {
      if (normalizeCellCompare(t) === normNeedle) occurrence++;
    } else {
      occurrence += countOccurrencesInText(t, effectiveNeedle);
    }
    if (context && context.length > effectiveNeedle.length) {
      contextOccurrence += countOccurrencesInText(t, context);
    }
    if (anchor) {
      anchorOcc += countOccurrencesInText(t, anchor);
    }
  }
  occurrence += exactCell ? 1 : (countOccurrencesInText(paraText.slice(0, matchIdx), effectiveNeedle) + 1);
  if (context && context.length > effectiveNeedle.length) {
    const ctxAbsStart = lineStart + Math.max(0, ctxRelStart);
    contextOccurrence += countOccurrencesInText(paraText.slice(0, ctxAbsStart), context) + 1;
  } else {
    context = '';
    contextOccurrence = 1;
  }
  if (anchor) {
    anchorOccurrence = Math.max(1, anchorOcc + 1);
  }

  // 표 셀(예: "55", "23.8")이나 반복 문맥은 직전 고유 문단(표 제목/본문) + 같은 표의 행 제목 2단계 앵커 계산
  let hop1 = '';
  let hop1Occurrence = 1;
  let hop2 = '';
  let hop2Occurrence = 1;
  let hop2DocOccurrence = 1;
  let afterHopsOccurrence = 1;
  let afterHop1Occurrence = 1;

  const needsHops = !context || contextOccurrence > 1 || effectiveNeedle.length <= 6;
  if (needsHops && targetIdx > 0) {
    const tableMatch = /^(s\d+\/p\d+)\/n\d+/.exec(cleanRef);
    if (tableMatch) {
      const tablePrefix = `${tableMatch[1]}/`;
      let tableStartIdx = targetIdx;
      while (tableStartIdx > 0) {
        const prevRef = String(paragraphs[tableStartIdx - 1]?.ref || '');
        if (prevRef.startsWith(tablePrefix) || prevRef === tableMatch[1]) {
          tableStartIdx--;
        } else {
          break;
        }
      }

      // 1) 표 직전의 고유 본문/표 제목 앵커(hop1)를 먼저 탐색해 대상 표로 정확히 진입
      let bestTable = null;
      let nonTableScanned = 0;
      for (let k = tableStartIdx - 1; k >= 0 && nonTableScanned < 18; k--) {
        const r = String(paragraphs[k]?.ref || '');
        if (/\/n\d+/.test(r)) continue;
        nonTableScanned++;
        const snippet = extractAnchorSnippet(paragraphs[k]?.text, { maxLen: 36 });
        if (!snippet || snippet === effectiveNeedle) continue;
        const docOcc = countSnippetOccurrencesUpTo(paragraphs, k, snippet);
        const dist = tableStartIdx - k;
        const score = (docOcc - 1) * 80 + dist + (snippet.length < 8 ? 15 : 0);
        if (!bestTable || score < bestTable.score) {
          bestTable = { idx: k, snippet, docOcc, score };
          if (docOcc === 1 && dist <= 5) break;
        }
      }

      // 2) 같은 표 안에서 대상 셀과 가장 가까운 행 제목/지점명 앵커(hop2) 탐색
      let bestRow = null;
      const rowScanFloor = Math.max(tableStartIdx, targetIdx - 48);
      const hop1EndOffPre = bestTable
        ? String(paragraphs[bestTable.idx]?.text ?? '').indexOf(bestTable.snippet) + bestTable.snippet.length
        : 0;
      for (let k = targetIdx - 1; k >= rowScanFloor; k--) {
        const snippet = extractAnchorSnippet(paragraphs[k]?.text, { maxLen: 34 });
        if (!snippet || snippet === effectiveNeedle) continue;
        const docOcc = countSnippetOccurrencesUpTo(paragraphs, k, snippet);
        const rowText = String(paragraphs[k]?.text ?? '');
        const rowPos = Math.max(0, rowText.indexOf(snippet));
        const localOcc = bestTable
          ? countNeedleMatchesInRange(paragraphs, bestTable.idx, hop1EndOffPre, k, rowPos, snippet, { exactCell: false })
          : docOcc;
        const dist = targetIdx - k;
        // hop1이 있으면 표 내부 유일성(localOcc)과 거리(dist)를 최우선, 없으면 문서 전체 유일성(docOcc) 우선
        const score = bestTable
          ? (localOcc - 1) * 60 + dist * 2 + Math.min(docOcc, 10) + (snippet.length < 5 ? 20 : 0)
          : (docOcc - 1) * 40 + dist + (snippet.length < 5 ? 25 : 0);
        if (!bestRow || score < bestRow.score) {
          bestRow = { idx: k, snippet, docOcc, localOcc, rowPos, score };
          if (localOcc === 1 && dist <= 10) break;
        }
      }

      const useHop1 = Boolean(
        bestTable && (!bestRow || bestRow.docOcc > 1) && (!bestRow || bestTable.docOcc <= bestRow.docOcc || bestTable.docOcc <= 3)
      );
      if (useHop1) {
        hop1 = bestTable.snippet;
        hop1Occurrence = bestTable.docOcc;
        afterHop1Occurrence = countNeedleMatchesInRange(
          paragraphs, bestTable.idx, hop1EndOffPre, targetIdx, matchIdx, effectiveNeedle, { exactCell }
        );
        if (bestRow) {
          hop2 = bestRow.snippet;
          hop2DocOccurrence = bestRow.docOcc;
          hop2Occurrence = bestRow.localOcc;
          afterHopsOccurrence = countNeedleMatchesInRange(
            paragraphs, bestRow.idx, bestRow.rowPos + hop2.length, targetIdx, matchIdx, effectiveNeedle, { exactCell }
          );
        } else {
          afterHopsOccurrence = afterHop1Occurrence;
        }
      } else if (bestRow) {
        hop2 = bestRow.snippet;
        hop2Occurrence = bestRow.docOcc;
        hop2DocOccurrence = bestRow.docOcc;
        afterHopsOccurrence = countNeedleMatchesInRange(
          paragraphs, bestRow.idx, bestRow.rowPos + hop2.length, targetIdx, matchIdx, effectiveNeedle, { exactCell }
        );
      }
    } else {
      // 일반 본문 문단: 직전 고유 문단을 hop1 앵커로 사용
      let bestPrev = null;
      const scanFloor = Math.max(0, targetIdx - 18);
      for (let k = targetIdx - 1; k >= scanFloor; k--) {
        if (/\/n\d+/.test(String(paragraphs[k]?.ref || ''))) continue;
        const snippet = extractAnchorSnippet(paragraphs[k]?.text, { maxLen: 36 });
        if (!snippet || snippet === effectiveNeedle) continue;
        const docOcc = countSnippetOccurrencesUpTo(paragraphs, k, snippet);
        const dist = targetIdx - k;
        const score = (docOcc - 1) * 80 + dist;
        if (!bestPrev || score < bestPrev.score) {
          bestPrev = { idx: k, snippet, docOcc, score };
          if (docOcc === 1 && dist <= 4) break;
        }
      }
      if (bestPrev) {
        hop1 = bestPrev.snippet;
        hop1Occurrence = bestPrev.docOcc;
        const hop1EndOff = String(paragraphs[bestPrev.idx]?.text ?? '').indexOf(hop1) + hop1.length;
        afterHopsOccurrence = countNeedleMatchesInRange(
          paragraphs, bestPrev.idx, hop1EndOff, targetIdx, matchIdx, effectiveNeedle, { exactCell }
        );
        afterHop1Occurrence = afterHopsOccurrence;
      }
    }
  }

  return {
    text: effectiveNeedle,
    context,
    anchor,
    occurrence: Math.max(1, occurrence),
    contextOccurrence: Math.max(1, contextOccurrence),
    inContextOccurrence: Math.max(1, inContextOccurrence),
    anchorOccurrence,
    hop1,
    hop1Occurrence: Math.max(1, hop1Occurrence),
    hop2,
    hop2Occurrence: Math.max(1, hop2Occurrence),
    hop2DocOccurrence: Math.max(1, hop2DocOccurrence),
    afterHopsOccurrence: Math.max(1, afterHopsOccurrence),
    afterHop1Occurrence: Math.max(1, afterHop1Occurrence),
    exactCell,
  };
}

const ATTACH_EXT_SET = new Set([
  '.hwp', '.hwpx',
  '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx',
  '.csv', '.tsv', '.txt', '.md', '.json', '.html', '.htm',
  '.pdf',
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg',
]);

const SKIP_DIR_NAMES = new Set([
  '.git', 'node_modules', '__pycache__', '.venv', 'venv',
  'dist', 'build', '$recycle.bin', 'system volume information',
]);

const PICK_PATH_PS1 = path.join(ROOT, 'scripts', 'pick-path.ps1');

function pickLocalPath(initialDir = '') {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(PICK_PATH_PS1)) {
      return reject(new Error('scripts/pick-path.ps1 파일이 없습니다.'));
    }
    const args = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', PICK_PATH_PS1];
    if (initialDir && fs.existsSync(initialDir)) {
      args.push('-InitialDir', initialDir);
    }
    const child = spawn('powershell.exe', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error('탐색기 선택 시간이 초과되었습니다.'));
    }, 180_000);

    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`탐색기 실행 오류: ${err.message}`));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      const raw = stdout.trim().split(/\r?\n/).pop() || '';
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed.ok === false) return reject(new Error(parsed.error || '경로 선택 실패'));
          return resolve(parsed);
        } catch {}
      }
      reject(new Error(stderr.trim() || `탐색기 종료 오류 (code=${code ?? 'null'})`));
    });
  });
}

export function buildFolderTree(rootDir, maxFiles = 300) {
  const extCounts = {};
  const skipped = [];
  let totalFiles = 0;
  let folderCount = 0;
  let truncated = false;

  const walk = (dirPath, relDir, depth) => {
    if (depth > 12) return null;
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return null;
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name, 'ko');
    });

    const children = [];
    for (const ent of entries) {
      if (ent.name.startsWith('~$') || ent.name.startsWith('.')) continue;
      const lower = ent.name.toLowerCase();
      const full = path.join(dirPath, ent.name);
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;

      if (ent.isDirectory()) {
        if (SKIP_DIR_NAMES.has(lower)) continue;
        const sub = walk(full, rel, depth + 1);
        if (sub && sub.children.length > 0) {
          folderCount++;
          children.push(sub);
        }
      } else if (ent.isFile()) {
        if (lower === 'thumbs.db' || lower === 'desktop.ini') continue;
        const ext = path.extname(ent.name).toLowerCase();
        if (!ATTACH_EXT_SET.has(ext)) {
          skipped.push(rel);
          continue;
        }
        if (totalFiles >= maxFiles) {
          truncated = true;
          continue;
        }
        let size = 0;
        try { size = fs.statSync(full).size; } catch {}
        totalFiles++;
        extCounts[ext] = (extCounts[ext] || 0) + 1;
        children.push({
          kind: 'file',
          name: ent.name,
          fullPath: full,
          relPath: rel,
          ext,
          size,
        });
      }
    }

    return {
      kind: 'dir',
      name: relDir ? path.basename(dirPath) : (path.basename(dirPath) || dirPath),
      fullPath: dirPath,
      relPath: relDir,
      children,
    };
  };

  const tree = walk(rootDir, '', 0) || {
    kind: 'dir',
    name: path.basename(rootDir) || rootDir,
    fullPath: rootDir,
    relPath: '',
    children: [],
  };

  return {
    rootPath: rootDir,
    rootName: path.basename(rootDir) || rootDir,
    tree,
    totalFiles,
    folderCount,
    extCounts,
    skipped,
    truncated,
  };
}

export function collectFilesRecursive(rootDir, maxFiles = 60) {
  const files = [];
  const skipped = [];
  let folderCount = 0;
  let truncated = false;

  const walk = (dirPath, depth) => {
    if (depth > 12) return;
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'ko'));

    for (const ent of entries) {
      if (ent.name.startsWith('~$') || ent.name.startsWith('.')) continue;
      const lower = ent.name.toLowerCase();
      const full = path.join(dirPath, ent.name);

      if (ent.isDirectory()) {
        if (SKIP_DIR_NAMES.has(lower)) continue;
        folderCount++;
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        if (lower === 'thumbs.db' || lower === 'desktop.ini') continue;
        const ext = path.extname(ent.name).toLowerCase();
        const relPath = path.relative(rootDir, full);
        if (!ATTACH_EXT_SET.has(ext)) {
          skipped.push(relPath);
          continue;
        }
        if (files.length >= maxFiles) {
          truncated = true;
          continue;
        }
        files.push({ fullPath: full, relPath, fileName: ent.name });
      }
    }
  };

  walk(rootDir, 0);
  return { files, skipped, folderCount, truncated };
}

function formatNestedAttachmentName(relPath, fallbackName) {
  const normalized = String(relPath || '').replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  if (slashIdx <= 0) return fallbackName;
  const subDir = normalized.slice(0, slashIdx).replace(/\//g, ' › ');
  return `[${subDir}] ${fallbackName}`;
}

export async function startGateway({ autoStartCodex = true, port = SIDEBAR_PORT, onRequestShutdown = null } = {}) {
  ensureDataDirs();
  cleanupOldUpdateFiles();
  const cfg = ensureConfig();
  const token = cfg.users[0].token;
  // 시작 시점에는 아직 연결된 한글 문서가 없으므로 별도 창 모드로 초기화
  writeDockState({ targetHwnd: 0, targetDocName: '' });

  const updater = new UpdateManager();
  if (GITHUB_REPO && process.env.HWP_SIDEBAR_DISABLE_UPDATE_CHECK !== '1') {
    setTimeout(() => {
      updater.check().catch(() => {});
    }, 2500).unref();
  }

  const coreState = {
    child: null,
    port: 0,
    alive: false,
    restarts: 0,
    lastError: null,
    restartingPromise: null,
    shuttingDown: false,
  };

  let codex = null;

  const getCoreBase = () => `http://127.0.0.1:${coreState.port}`;
  const getMcpUrl = () => `${getCoreBase()}/mcp`;

  function handleCoreExit({ child, code, signal, stderr }) {
    if (coreState.child !== child) return;
    coreState.alive = false;
    if (coreState.shuttingDown) return;
    const reason = `코어 문서 엔진이 비정상 종료되었습니다 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
    coreState.lastError = stderr ? `${reason}: ${stderr.slice(-240)}` : reason;
    console.error(`[gateway] ${coreState.lastError}`);
    // 백그라운드 자동 복구 시도
    ensureCoreReady().catch((e) => {
      coreState.lastError = e.message;
      console.error(`[gateway] 코어 서버 자동 복구 실패: ${e.message}`);
    });
  }

  async function bootCore({ isRestart = false } = {}) {
    const started = await startCoreServer(cfg, { onUnexpectedExit: handleCoreExit });
    coreState.child = started.child;
    coreState.port = started.port;
    coreState.alive = true;
    coreState.lastError = null;
    if (isRestart) {
      coreState.restarts++;
      console.error(`[gateway] 코어 문서 엔진 자동 복구 완료 (port=${coreState.port}, restarts=${coreState.restarts})`);
      if (codex) {
        const wasRunning = codex.status === 'running' || codex.status === 'starting' || Boolean(codex.proc);
        codex.mcpUrl = getMcpUrl();
        if (wasRunning) {
          await codex.stop().catch(() => {});
          codex.start({ provider: codex.provider, model: codex.model, effort: codex.effort, cliPath: codex.cliPath });
        }
      }
    }
    return started;
  }

  async function ensureCoreReady() {
    if (coreState.alive && coreState.port > 0) return;
    if (coreState.shuttingDown) throw new Error('서버가 종료 중입니다.');
    if (!coreState.restartingPromise) {
      coreState.restartingPromise = bootCore({ isRestart: true }).finally(() => {
        coreState.restartingPromise = null;
      });
    }
    await coreState.restartingPromise;
  }

  await bootCore({ isRestart: false });

  const initialAi = readAiSettings();
  const initialProfile = initialAi.profiles[initialAi.provider] || { model: '', effort: 'medium', cliPath: '' };
  codex = new CodexWorkerManager({
    mcpUrl: getMcpUrl(),
    token,
    provider: initialAi.provider,
    model: initialProfile.model,
    effort: initialProfile.effort,
    cliPath: initialProfile.cliPath,
    allowShell: initialAi.allowShell,
  });
  if (autoStartCodex) {
    codex.start({
      provider: initialAi.provider,
      model: initialProfile.model,
      effort: initialProfile.effort,
      cliPath: initialProfile.cliPath,
    });
  }

  // 현재 한글 창과 매핑된 hwpxcowork 문서 세션 상태
  const session = {
    docId: null,
    title: '',
    sourcePath: '',
    sourceName: '',
    sourceExt: '',
    syncMethod: '',
    syncedAt: null,
    instanceIndex: 0,
    hwnd: 0,
    lastBackupPath: '',
    lastBackupDocId: '',
    lastBackupSourcePath: '',
    lastAppliedAt: null,
  };

  const hwpSync = createHwpSync({
    persist: (sync) => {
      try {
        if (!sync) return fs.rmSync(HWP_PENDING_PATH, { force: true });
        const tmp = `${HWP_PENDING_PATH}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ session, sync }), 'utf-8');
        fs.renameSync(tmp, HWP_PENDING_PATH);
      } catch (err) {
        console.error('[hwp-sync] 미반영 상태 저장 실패:', err.message);
      }
    },
    buildPlan: (paragraphs, { find, ...rest }) => buildLocatePlanFromParagraphs(paragraphs, { text: find, ...rest }),
    bridge: { patch: patchTextInHwp, apply: applyHwpxToHwp, docState: getHwpDocState },
    loadCore: async (docId) => {
      const [paras, proposals, memos] = await Promise.all([
        coreFetch(`/api/docs/${docId}/paragraphs`),
        coreFetch(`/api/docs/${docId}/proposals`),
        coreFetch(`/api/docs/${docId}/memos`),
      ]);
      const list = (x, key) => (Array.isArray(x) ? x : (x?.[key] || []));
      return {
        paragraphs: list(paras, 'paragraphs'),
        nonText: list(proposals, 'proposals').filter((p) => p.status === 'applied' && p.type !== 'replace').map((p) => p.pid),
        memoIds: list(memos, 'memos').map((m) => m.id).filter((x) => x != null),
      };
    },
  });
  // 지난 실행에서 한글에 다 적용하지 못한 수정이 있으면 그 문서를 다시 연결한다
  async function restorePendingSync() {
    if (!fs.existsSync(HWP_PENDING_PATH)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(HWP_PENDING_PATH, 'utf-8'));
      await coreFetch(`/api/docs/${saved.sync.docId}`);
      Object.assign(session, saved.session);
      hwpSync.restore(saved.sync);
      writeDockState({ targetHwnd: session.hwnd, targetDocName: session.sourceName });
    } catch (err) {
      console.error('[hwp-sync] 미반영 상태를 복원하지 못했습니다:', err.message);
    }
  }

  const sessionView = () => ({ ...session, hwpPending: hwpSync.pending });
  // 불러온 문서가 있으면 그 한글 창(hwnd)만, 없으면 사용자가 고른 순번의 창을 사용
  const hwpTarget = (index) => ({ index: Number(index) || 0, hwnd: session.hwnd, expectedPath: session.sourcePath });

  async function coreFetch(apiPath, opts = {}) {
    const { rawResponse = false, _retried = false, ...fetchOpts } = opts;
    await ensureCoreReady();
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(fetchOpts.headers || {}),
    };
    let res;
    try {
      res = await fetch(`${getCoreBase()}${apiPath}`, { ...fetchOpts, headers });
    } catch (netErr) {
      const code = netErr?.cause?.code || netErr?.code || '';
      const detail = netErr?.cause?.message || netErr?.message || String(netErr);
      const isConnError = !coreState.alive
        || ['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(code);
      if (!_retried && isConnError && !coreState.shuttingDown) {
        try {
          if (code === 'ECONNREFUSED') coreState.alive = false;
          await ensureCoreReady();
          return await coreFetch(apiPath, { ...opts, _retried: true });
        } catch (recoverErr) {
          const err = new Error(`코어 문서 엔진 연결 실패(${code || detail}) — 자동 복구에도 실패했습니다: ${recoverErr.message}`);
          err.status = 503;
          throw err;
        }
      }
      const friendly = code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT'
        ? `코어 문서 엔진 응답 시간이 초과되었습니다(${code}). 대용량 문서는 처리 시간이 길어질 수 있습니다.`
        : `코어 문서 엔진 통신 오류(${code || detail}). 잠시 후 다시 시도해 주세요.`;
      const err = new Error(friendly);
      err.status = 502;
      throw err;
    }

    const ct = res.headers.get('content-type') || '';
    if (rawResponse) {
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(`코어 API 오류 (${res.status}): ${msg}`);
      }
      return res;
    }
    const payload = ct.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) {
      const msg = typeof payload === 'object' ? (payload.message || payload.error || JSON.stringify(payload)) : String(payload);
      const err = new Error(msg || `코어 API 오류 (${res.status})`);
      err.status = res.status;
      // 코어는 오류 코드를 error 칸에 싣는다({ error: 'SECTIONS', message })
      const errCode = payload && typeof payload === 'object' ? (payload.code || payload.error) : '';
      if (/^[A-Z][A-Z0-9_]*$/.test(String(errCode || ''))) err.code = String(errCode);
      throw err;
    }
    return payload;
  }

  const storage = createStorage({
    snapshotDir: SNAPSHOT_DIR,
    outDir: OUT_DIR,
    backupDir: BACKUP_DIR,
    docsDir: path.join(COWORK_DATA_DIR, 'docs'),
    deleteDoc: (id) => coreFetch(`/api/docs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    protectedDocs: () => [session.docId, hwpSync.docId],
  });

  const app = express();

  // 로컬 전용 Host / Origin / Sec-Fetch-Site CSRF 보호
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  app.use('/api/sidebar', (req, res, next) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (host && !allowedHosts.has(host)) {
      return res.status(403).json({ ok: false, error: '허용되지 않은 로컬 호스트 요청입니다.' });
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = String(req.headers.origin || '').toLowerCase();
      if (origin && !allowedOrigins.has(origin)) {
        return res.status(403).json({ ok: false, error: '외부 출처에서의 요청이 차단되었습니다.' });
      }
      const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
      if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        return res.status(403).json({ ok: false, error: '교차 출처 요청(CSRF)이 차단되었습니다.' });
      }
    }
    next();
  });

  app.use(express.json({ limit: '16mb' }));
  app.use(express.static(path.join(ROOT, 'ui')));

  await restorePendingSync();

  const wrap = (fn) => (req, res) =>
    Promise.resolve(fn(req, res)).catch((err) => {
      res.status(err.status || 500).json({ ok: false, error: err.message || String(err), ...(err.code ? { code: err.code } : {}) });
    });

  app.get('/api/sidebar/health', (req, res) => {
    res.json({ ok: true, port, corePort: coreState.port, coreAlive: coreState.alive, mcpUrl: getMcpUrl() });
  });

  async function fetchAiProvidersCatalog(aiSettings = readAiSettings()) {
    let coreKinds = null;
    try {
      const view = await coreFetch('/api/me/ai-run');
      if (Array.isArray(view?.kinds)) {
        coreKinds = new Map(view.kinds.map((k) => [k.id, k]));
      }
    } catch {
      coreKinds = null;
    }
    return AI_PROVIDER_ORDER.map((id) => {
      const meta = AI_PROVIDERS[id];
      const coreKind = coreKinds?.get(id);
      const liveModels = Array.isArray(coreKind?.models) && coreKind.models.length ? coreKind.models : null;
      const customCmd = aiSettings?.profiles?.[id]?.cliPath || '';
      const detectedCli = detectProviderCli(id, { customCommand: customCmd });
      return {
        id: meta.id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        loginHint: meta.loginHint,
        efforts: Array.isArray(coreKind?.efforts) && coreKind.efforts.length ? coreKind.efforts : [...meta.efforts],
        defaultEffort: meta.defaultEffort,
        models: liveModels || (Array.isArray(meta.defaultModels) ? meta.defaultModels : []),
        modelsFrom: liveModels ? (coreKind?.modelsFrom || 'live') : 'default',
        detectedCli: {
          found: detectedCli.found,
          command: detectedCli.command,
          source: detectedCli.source,
          sourceLabel: detectedCli.sourceLabel,
        },
      };
    });
  }

  app.get('/api/sidebar/state', wrap(async (req, res) => {
    let hwp = null;
    let hwpError = null;
    try {
      hwp = await getHwpStatus();
    } catch (e) {
      hwpError = e.message;
    }
    const aiSettings = readAiSettings();
    const aiProviders = await fetchAiProvidersCatalog(aiSettings);
    res.json({
      ok: true,
      hwp,
      hwpError,
      session: sessionView(),
      codex: codex.info(),
      aiProviders,
      aiSettings,
      core: {
        alive: coreState.alive,
        port: coreState.port,
        restarts: coreState.restarts,
        lastError: coreState.lastError,
      },
      exceptions: readExceptions(),
      dock: readDockState(),
      mcpUrl: getMcpUrl(),
      app: {
        version: APP_VERSION,
        repo: GITHUB_REPO,
        installed: IS_INSTALLED,
        dataDir: DATA_DIR,
        backupDir: BACKUP_DIR,
      },
      update: updater.getState(),
    });
  }));

  app.get('/api/sidebar/hwp/status', wrap(async (req, res) => {
    const hwp = await getHwpStatus();
    res.json(hwp);
  }));

  // 한글에서 현재 문서 스냅샷 추출 → hwpxcowork 문서 생성 또는 갱신
  app.post('/api/sidebar/sync', wrap((req, res) => hwpSync.exclusive(async () => {
    const { index = 0, hwnd = 0, saveFirst = false, newSession = false } = req.body || {};
    const stamp = Date.now();
    const snapPath = path.join(SNAPSHOT_DIR, `snap_${stamp}.hwpx`);
    const snap = await snapshotHwpDocument({ outPath: snapPath, index: Number(index) || 0, hwnd: Number(hwnd) || 0, saveFirst: Boolean(saveFirst) });
    const bytes = fs.readFileSync(snap.outPath);

    const fileName = (snap.sourceName || 'document').replace(/\.hwp$/i, '.hwpx');
    const encodedName = encodeURIComponent(fileName.endsWith('.hwpx') ? fileName : `${fileName}.hwpx`);

    let doc;
    let sessionReset = false;
    let resetReason = '';
    const createFreshDoc = async () => {
      const created = await coreFetch('/api/docs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodedName },
        body: bytes,
      });
      session.docId = created.id;
      return created;
    };

    if (session.docId && !newSession && session.sourcePath && session.sourcePath === snap.sourcePath) {
      try {
        doc = await coreFetch(`/api/docs/${session.docId}/upload`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodedName },
          body: bytes,
        });
      } catch (uploadErr) {
        const isSectionMismatch = uploadErr?.code === 'SECTIONS'
          || (uploadErr?.status === 409 && /구역 수가 다른 편집본|SECTIONS/i.test(String(uploadErr?.message || '')));
        const isDocMissing = uploadErr?.status === 404;
        if (!isSectionMismatch && !isDocMissing) throw uploadErr;
        // 구역 수가 달라 기존 문서에 덮어쓸 수 없는 경우(또는 이전 문서가 사라진 경우) 새 검토 세션으로 자동 전환
        doc = await createFreshDoc();
        sessionReset = true;
        resetReason = isSectionMismatch ? 'sections-changed' : 'doc-missing';
      }
    } else {
      doc = await createFreshDoc();
    }
    storage.discard(snap.outPath);

    session.title = doc.title || fileName;
    session.sourcePath = snap.sourcePath || '';
    session.sourceName = snap.sourceName || fileName;
    session.sourceExt = snap.sourceExt || '';
    session.syncMethod = snap.method;
    session.syncedAt = new Date().toISOString();
    session.instanceIndex = Number(index) || 0;
    session.hwnd = Number(snap.instance?.hwnd || 0);
    session.lastBackupPath = '';
    session.lastBackupDocId = '';
    session.lastBackupSourcePath = '';

    await hwpSync.begin({
      docId: session.docId,
      target: {
        index: session.instanceIndex,
        hwnd: session.hwnd,
        expectedPath: session.sourcePath,
        expectedName: snap.sourceName || '',
        expectedDocId: String(snap.instance?.docId || ''),
      },
      textHash: snap.textHash || '',
      formatHash: snap.formatHash || '',
      clean: snap.wasModified === false,
    });

    // 연결된 한글 문서 창(hwnd)에만 도킹되도록 고정
    writeDockState({ targetHwnd: session.hwnd, targetDocName: session.sourceName });

    res.json({ ok: true, session: sessionView(), snapshot: snap, doc, sessionReset, resetReason });
  })));

  // 테스트/수동 사용을 위해 로컬 .hwpx 파일 직접 업로드도 지원
  app.post('/api/sidebar/upload-local', express.raw({ type: '*/*', limit: '200mb' }), wrap(async (req, res) => {
    const fileName = decodeURIComponent(String(req.headers['x-file-name'] || 'document.hwpx'));
    const doc = await coreFetch('/api/docs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodeURIComponent(fileName) },
      body: req.body,
    });
    session.docId = doc.id;
    session.title = doc.title || fileName;
    session.sourcePath = '';
    session.sourceName = fileName;
    session.sourceExt = '.hwpx';
    session.syncMethod = 'manual-upload';
    session.syncedAt = new Date().toISOString();
    session.hwnd = 0;
    hwpSync.clear();
    writeDockState({ targetHwnd: 0, targetDocName: '' });
    res.json({ ok: true, session: sessionView(), doc });
  }));

  // AI 검토 요청 생성 (문서 전체 또는 한글 드래그 선택 영역 + 참고 자료 첨부 + 문장 구성 유지 옵션 지원)
  app.post('/api/sidebar/docs/:id/review', wrap(async (req, res) => {
    const {
      instruction,
      provider = '',
      model = '',
      effort = '',
      target = null,
      selectedText = '',
      attachments = [],
      preserveStructure = false,
      focusCategories = [],
    } = req.body || {};
    const cleanInstruction = String(instruction || '').trim();
    if (!cleanInstruction) {
      return res.status(400).json({ ok: false, error: '검토 지시 내용을 입력해 주세요.' });
    }
    const activeProvider = normalizeProvider(provider || codex.provider);
    // 문서 내용이 외부 AI 서비스로 나간다는 안내를 서비스마다 한 번 확인받는다
    if (!readAiSettings().transferAck[activeProvider]) {
      if (req.body?.acknowledgeTransfer !== activeProvider) {
        const { company } = getProviderMeta(activeProvider);
        return res.status(409).json({
          ok: false,
          code: 'AI_TRANSFER_NOTICE',
          provider: activeProvider,
          error: `검토를 요청하면 문서 본문, 지시 내용, 선택한 참고 자료가 인터넷을 통해 ${company}에 전송됩니다. 외부로 보내도 되는 문서인지 확인해 주세요.`,
        });
      }
      writeAiSettings({ transferAck: { [activeProvider]: new Date().toISOString() } });
    }
    const cleanModel = String(model || '').trim();
    let cleanEffort = sanitizeEffort(activeProvider, effort, { allowEmpty: true });

    // 모델별 허용 추론 강도(예: Antigravity 슬러그 고정 강도)와 충돌하지 않도록 자동 보정
    if (cleanModel && cleanEffort) {
      const providers = await fetchAiProvidersCatalog();
      const pInfo = providers.find((p) => p.id === activeProvider);
      const mInfo = pInfo?.models?.find((m) => m.id === cleanModel);
      if (Array.isArray(mInfo?.efforts) && mInfo.efforts.length && !mInfo.efforts.includes(cleanEffort)) {
        cleanEffort = mInfo.defaultEffort && mInfo.efforts.includes(mInfo.defaultEffort)
          ? mInfo.defaultEffort
          : mInfo.efforts[0];
      }
    }
    const cleanSelected = cleanSelText(selectedText).trim();
    const hasExplicitTarget = Boolean(target && target.ref);
    const cleanAids = Array.isArray(attachments)
      ? [...new Set(attachments.map((x) => String(x || '').trim()).filter(Boolean))]
      : [];

    const structureRule = preserveStructure
      ? '\n\n[작성 원칙: 본문 문장 구성 유지 + 참고 자료 기반 적극 검증·계산]\n'
        + '- 기존 문서의 문단 구성, 항목 체계, 글머리표, 문장 틀(표기 양식·어순)을 그대로 유지하고, 불필요한 문단 추가·삭제·병합·분리나 전면 재작성은 하지 마세요.\n'
        + '- 단, 단순 글자 치환에 머물지 말고 첨부된 참고 자료에서 직접 확인하거나 계산·도출할 수 있는 값(기간 증감 일수, 금액 증감액·차액·합계, 원↔천원 단위 환산, 지분율·비율 계산, 계약번호·발주처·과업명·변경 차수 등)은 직접 정확히 계산·검증해 기존 문장 틀에 맞춰 replace 제안으로 바로 반영하세요.\n'
        + '- 자료에서 계산·추론·확인이 가능한 내용을 불필요하게 "확인 필요"로 넘기거나 질문(ask)으로 멈추지 마세요. 참고 자료 어디에도 근거가 없고 계산으로도 도출할 수 없는 값에 한해서만 메모 또는 질문으로 확인을 요청하세요.'
      : '';

    const focusBlock = buildFocusScopePromptBlock(focusCategories);
    const exceptionsBlock = formatExceptionsPromptBlock(readExceptions());

    const buildBody = (useTarget) => {
      const reqTarget = useTarget
        ? {
            ref: String(target.ref),
            ...(Array.isArray(target.refs) && target.refs.length ? { refs: target.refs.map(String) } : {}),
            ...(target.start != null ? { start: Number(target.start) } : {}),
            ...(target.end != null ? { end: Number(target.end) } : {}),
          }
        : { scope: 'document' };

      const baseInstruction = !useTarget && cleanSelected
        ? `[검토 대상 선택 영역]\n"""\n${cleanSelected}\n"""\n\n위 선택 영역에 대해서만 다음 지시를 수행해 주세요:\n${cleanInstruction}`
        : cleanInstruction;
      const finalInstruction = `${baseInstruction}${focusBlock}${structureRule}${exceptionsBlock}`;

      const body = {
        kind: 'instruct',
        instruction: finalInstruction,
        target: reqTarget,
        route: 'agent',
        options: { count: 1 },
        ...(cleanAids.length ? { attachments: cleanAids } : {}),
      };
      body.options.runSettings = {
        kind: activeProvider,
        ...(cleanModel ? { model: cleanModel } : {}),
        ...(cleanEffort ? { effort: cleanEffort } : {}),
        ...(!cleanModel && !cleanEffort ? { pin: true } : {}),
      };
      return body;
    };

    let created;
    let targetMode = hasExplicitTarget ? 'range' : (cleanSelected ? 'quoted' : 'document');
    try {
      created = await coreFetch(`/api/docs/${req.params.id}/requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody(hasExplicitTarget)),
      });
    } catch (err) {
      if (hasExplicitTarget && cleanSelected) {
        targetMode = 'quoted';
        created = await coreFetch(`/api/docs/${req.params.id}/requests`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildBody(false)),
        });
      } else {
        throw err;
      }
    }
    res.json({ ok: true, request: created.request || created, hint: created.hint || '', targetMode });
  }));

  // 한글에서 현재 드래그한 선택 영역 가져오기 + 동기화된 문서 문단(ref) 자동 매칭
  app.post('/api/sidebar/hwp/selection', wrap(async (req, res) => {
    const { index = session.instanceIndex, docId = session.docId } = req.body || {};
    const sel = await getHwpSelection(hwpTarget(index));
    if (!sel.hasSelection || !sel.text) {
      return res.json({ ok: true, hasSelection: false, text: '', matched: false, target: null });
    }

    let target = null;
    if (docId) {
      try {
        const parasPayload = await coreFetch(`/api/docs/${docId}/paragraphs`);
        const paragraphs = Array.isArray(parasPayload) ? parasPayload : (parasPayload?.paragraphs || []);
        target = matchSelectionToTarget(paragraphs, sel);
      } catch {
        target = null;
      }
    }

    const decodedText = cleanSelText(sel.text);
    const lines = decodedText.split('\n');
    res.json({
      ok: true,
      hasSelection: true,
      text: decodedText,
      start: sel.start,
      end: sel.end,
      selectionMode: sel.selectionMode,
      matched: Boolean(target),
      target,
      charCount: cpLen(decodedText),
      lineCount: lines.length,
    });
  }));

  const attachmentMeta = new Map();

  // 문서의 요청, 제안, 메모, 참고 자료, 활동 로그 일괄 조회
  app.get('/api/sidebar/docs/:id/snapshot-state', wrap(async (req, res) => {
    const id = req.params.id;
    const [doc, requests, proposals, memos, rawAttachments] = await Promise.all([
      coreFetch(`/api/docs/${id}`),
      coreFetch(`/api/docs/${id}/requests`),
      coreFetch(`/api/docs/${id}/proposals`),
      coreFetch(`/api/docs/${id}/memos`),
      coreFetch(`/api/docs/${id}/attachments`).catch(() => []),
    ]);

    const attachments = (Array.isArray(rawAttachments) ? rawAttachments : []).map((a) => {
      const extra = attachmentMeta.get(`${id}:${a.aid}`) || {};
      return {
        ...a,
        sourcePath: extra.sourcePath || '',
        relPath: extra.relPath || '',
        rootPath: extra.rootPath || '',
        rootName: extra.rootName || '',
        origName: extra.origName || a.name,
      };
    });

    const latestReq = Array.isArray(requests) && requests.length ? requests[requests.length - 1] : null;
    let activity = [];
    if (latestReq?.rid != null) {
      try {
        const actPayload = await coreFetch(`/api/docs/${id}/requests/${latestReq.rid}/activity`);
        activity = Array.isArray(actPayload)
          ? actPayload
          : (Array.isArray(actPayload?.items) ? actPayload.items : []);
      } catch {
        activity = [];
      }
    }

    res.json({ ok: true, doc, requests, proposals, memos, attachments, activity, session });
  }));

  // 참고 자료(PDF·Excel·Word·PPT·HWP/HWPX·TXT·이미지 등) 업로드
  app.post('/api/sidebar/docs/:id/attachments', express.raw({ type: '*/*', limit: '100mb' }), wrap(async (req, res) => {
    const rawName = String(req.headers['x-file-name'] || 'reference.txt');
    let fileName;
    try {
      fileName = decodeURIComponent(rawName);
    } catch {
      fileName = rawName;
    }
    const attachment = await coreFetch(`/api/docs/${req.params.id}/attachments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(fileName),
      },
      body: req.body,
    });
    res.json({ ok: true, attachment });
  }));

  // Windows 탐색기에서 참고 자료 폴더/파일 선택
  app.post('/api/sidebar/hwp/pick-path', wrap(async (req, res) => {
    let initialDir = String(req.body?.initialDir || '').trim();
    if (!initialDir && session.sourcePath) {
      const parent = path.dirname(session.sourcePath);
      if (fs.existsSync(parent)) initialDir = parent;
    }
    const picked = await pickLocalPath(initialDir);
    res.json({ ok: true, ...picked });
  }));

  // 로컬 폴더의 하위 구조 및 파일 형식 스캔 (트리 구조 그대로 반환)
  app.post('/api/sidebar/hwp/scan-path', wrap(async (req, res) => {
    const rawInput = String(req.body?.filePath || '').trim().replace(/^["']+|["']+$/g, '');
    if (!rawInput) {
      return res.status(400).json({ ok: false, error: '확인할 파일 또는 폴더 경로를 입력해 주세요.' });
    }
    const resolved = path.resolve(rawInput);
    if (!fs.existsSync(resolved)) {
      return res.status(404).json({ ok: false, error: `경로를 찾을 수 없습니다: ${resolved}` });
    }
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      if (!ATTACH_EXT_SET.has(ext)) {
        return res.status(400).json({
          ok: false,
          error: `지원하지 않는 파일 형식입니다(${ext || '확장자 없음'}). PDF·Excel·Word·PPT·HWP/HWPX·CSV·TXT·MD·이미지를 지원합니다.`,
        });
      }
      return res.json({
        ok: true,
        isDirectory: false,
        file: {
          fullPath: resolved,
          relPath: path.basename(resolved),
          name: path.basename(resolved),
          ext,
          size: stat.size,
        },
      });
    }
    if (!stat.isDirectory()) {
      return res.status(400).json({ ok: false, error: '파일 또는 폴더 경로만 선택할 수 있습니다.' });
    }

    const scan = buildFolderTree(resolved, 300);
    if (!scan.totalFiles) {
      return res.status(400).json({
        ok: false,
        error: '선택한 폴더와 하위 폴더 안에 지원 파일(PDF·Excel·Word·PPT·HWP/HWPX·TXT·이미지)이 없습니다.',
      });
    }
    res.json({ ok: true, isDirectory: true, ...scan });
  }));

  // 트리에서 선택한 로컬 파일들을 폴더 구조 정보와 함께 일괄 참고 자료 등록
  app.post('/api/sidebar/docs/:id/attachments/from-files', wrap(async (req, res) => {
    const { rootPath = '', rootName = '', files = [] } = req.body || {};
    if (!Array.isArray(files) || !files.length) {
      return res.status(400).json({ ok: false, error: '추가할 파일을 하나 이상 선택해 주세요.' });
    }
    const existing = await coreFetch(`/api/docs/${req.params.id}/attachments`).catch(() => []);
    const remainingSlots = Math.max(0, 100 - (Array.isArray(existing) ? existing.length : 0));
    if (remainingSlots <= 0) {
      return res.status(409).json({ ok: false, error: '문서당 참고 자료는 최대 100개까지 첨부할 수 있습니다.' });
    }

    const toProcess = files.slice(0, remainingSlots);
    const truncated = files.length > remainingSlots;
    const added = [];
    const errors = [];

    for (const item of toProcess) {
      const fullPath = path.resolve(String(item?.fullPath || '').trim());
      if (!fullPath || !fs.existsSync(fullPath)) {
        errors.push({ file: item?.relPath || fullPath, error: '파일을 찾을 수 없습니다.' });
        continue;
      }
      const ext = path.extname(fullPath).toLowerCase();
      if (!ATTACH_EXT_SET.has(ext)) {
        errors.push({ file: path.basename(fullPath), error: `지원하지 않는 형식(${ext})` });
        continue;
      }
      try {
        const bytes = fs.readFileSync(fullPath);
        const origName = path.basename(fullPath);
        const relPath = String(item?.relPath || origName).replace(/\\/g, '/');
        const displayName = rootPath ? formatNestedAttachmentName(relPath, origName) : origName;
        const attachment = await coreFetch(`/api/docs/${req.params.id}/attachments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-file-name': encodeURIComponent(displayName),
          },
          body: bytes,
        });
        const meta = {
          sourcePath: fullPath,
          relPath,
          rootPath: String(rootPath || ''),
          rootName: String(rootName || (rootPath ? path.basename(rootPath) : '')),
          origName,
        };
        attachmentMeta.set(`${req.params.id}:${attachment.aid}`, meta);
        added.push({ ...attachment, ...meta });
      } catch (e) {
        errors.push({ file: item?.relPath || path.basename(fullPath), error: e.message });
      }
    }

    if (!added.length) {
      return res.status(400).json({ ok: false, error: errors[0]?.error || '참고 자료 등록에 실패했습니다.', errors });
    }
    res.json({ ok: true, added, errors, truncated });
  }));

  // 로컬 파일 또는 폴더 경로로 참고 자료 추가 (폴더 선택 시 하위 폴더·파일 재귀 탐색)
  app.post('/api/sidebar/docs/:id/attachments/from-path', wrap(async (req, res) => {
    const rawInput = String(req.body?.filePath || '').trim().replace(/^["']+|["']+$/g, '');
    if (!rawInput) {
      return res.status(400).json({ ok: false, error: '참고할 파일 또는 폴더 경로를 입력해 주세요.' });
    }
    const resolved = path.resolve(rawInput);
    if (!fs.existsSync(resolved)) {
      return res.status(404).json({ ok: false, error: `경로를 찾을 수 없습니다: ${resolved}` });
    }

    const stat = fs.statSync(resolved);
    let targets = [];
    let skipped = [];
    let folderCount = 0;
    let truncated = false;

    const existing = await coreFetch(`/api/docs/${req.params.id}/attachments`).catch(() => []);
    const remainingSlots = Math.max(0, 100 - (Array.isArray(existing) ? existing.length : 0));
    if (remainingSlots <= 0) {
      return res.status(409).json({ ok: false, error: '문서당 참고 자료는 최대 100개까지 첨부할 수 있습니다.' });
    }

    if (stat.isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      if (!ATTACH_EXT_SET.has(ext)) {
        return res.status(400).json({
          ok: false,
          error: `지원하지 않는 파일 형식입니다(${ext || '확장자 없음'}). PDF·Excel·Word·PPT·HWP/HWPX·CSV·TXT·MD·이미지를 지원합니다.`,
        });
      }
      targets.push({ fullPath: resolved, relPath: path.basename(resolved), fileName: path.basename(resolved) });
    } else if (stat.isDirectory()) {
      const scan = collectFilesRecursive(resolved, Math.min(remainingSlots, 60));
      targets = scan.files;
      skipped = scan.skipped;
      folderCount = scan.folderCount;
      truncated = scan.truncated;
      if (!targets.length) {
        return res.status(400).json({
          ok: false,
          error: '선택한 폴더와 하위 폴더 안에 불러올 수 있는 지원 파일(PDF·Excel·Word·PPT·HWP/HWPX·TXT·이미지)이 없습니다.',
        });
      }
    } else {
      return res.status(400).json({ ok: false, error: '파일 또는 폴더 경로만 추가할 수 있습니다.' });
    }

    const added = [];
    const errors = [];
    for (const item of targets) {
      try {
        const bytes = fs.readFileSync(item.fullPath);
        const displayName = stat.isDirectory()
          ? formatNestedAttachmentName(item.relPath, item.fileName)
          : item.fileName;
        const attachment = await coreFetch(`/api/docs/${req.params.id}/attachments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-file-name': encodeURIComponent(displayName),
          },
          body: bytes,
        });
        const meta = {
          sourcePath: item.fullPath,
          relPath: String(item.relPath || item.fileName).replace(/\\/g, '/'),
          rootPath: stat.isDirectory() ? resolved : '',
          rootName: stat.isDirectory() ? (path.basename(resolved) || resolved) : '',
          origName: item.fileName,
        };
        attachmentMeta.set(`${req.params.id}:${attachment.aid}`, meta);
        added.push({ ...attachment, ...meta });
      } catch (e) {
        errors.push({ file: item.relPath, error: e.message });
      }
    }

    if (!added.length) {
      const detail = errors[0]?.error || '참고 자료 등록에 실패했습니다.';
      return res.status(400).json({ ok: false, error: detail, errors });
    }

    res.json({
      ok: true,
      added,
      skipped,
      errors,
      isDirectory: stat.isDirectory(),
      rootPath: resolved,
      folderCount,
      truncated,
    });
  }));

  // 참고 자료 일괄 삭제 (특정 폴더/경로 또는 전체)
  app.delete('/api/sidebar/docs/:id/attachments', wrap(async (req, res) => {
    const id = req.params.id;
    let aids = Array.isArray(req.body?.aids)
      ? req.body.aids.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    if (!aids.length) {
      const current = await coreFetch(`/api/docs/${id}/attachments`).catch(() => []);
      aids = (Array.isArray(current) ? current : []).map((a) => a.aid).filter(Boolean);
    }
    const deleted = [];
    const errors = [];
    for (const aid of aids) {
      try {
        await coreFetch(`/api/docs/${id}/attachments/${encodeURIComponent(aid)}`, { method: 'DELETE' });
        attachmentMeta.delete(`${id}:${aid}`);
        deleted.push(aid);
      } catch (e) {
        errors.push({ aid, error: e.message });
      }
    }
    res.json({ ok: true, deleted, errors });
  }));

  // 참고 자료 삭제 (개별)
  app.delete('/api/sidebar/docs/:id/attachments/:aid', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/attachments/${encodeURIComponent(req.params.aid)}`, {
      method: 'DELETE',
    });
    attachmentMeta.delete(`${req.params.id}:${req.params.aid}`);
    res.json({ ok: true, result: out });
  }));

  // AI 질문(ask) 답변
  app.post('/api/sidebar/docs/:id/requests/:rid/answer', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/requests/${req.params.rid}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    res.json({ ok: true, result: out });
  }));

  // AI 요청 취소
  app.post('/api/sidebar/docs/:id/requests/:rid/cancel', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/requests/${req.params.rid}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    res.json({ ok: true, result: out });
  }));

  // 개별 제안 내용 수정 (대기 중인 제안의 replace / text 등)
  app.patch('/api/sidebar/docs/:id/proposals/:pid', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/proposals/${req.params.pid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    res.json({ ok: true, proposal: out });
  }));

  // 개별 제안 반영 / 거절 / 되돌리기(복구 후 대기로 복귀) / 다시 열기
  app.post('/api/sidebar/docs/:id/proposals/:pid/:action', wrap(async (req, res) => {
    const allowed = new Set(['apply', 'reject', 'undo', 'reopen']);
    if (!allowed.has(req.params.action)) {
      return res.status(400).json({ ok: false, error: '지원하지 않는 작업입니다.' });
    }
    let out = await coreFetch(`/api/docs/${req.params.id}/proposals/${req.params.pid}/${req.params.action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    if (req.params.action === 'undo' && req.body?.reopen !== false) {
      try {
        out = await coreFetch(`/api/docs/${req.params.id}/proposals/${req.params.pid}/reopen`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
      } catch {
        // 이미 대기 상태이거나 묶음 처리된 경우 무시
      }
    }
    res.json({ ok: true, result: out });
  }));

  // 선택 제안 묶음 일괄 반영 / 거절 / 되돌리기 / 다시 열기 (같은 요청은 단일 트랜잭션으로 처리해 대용량 문서도 빠르게 반영)
  app.post('/api/sidebar/docs/:id/proposals/batch', wrap(async (req, res) => {
    const id = req.params.id;
    const action = req.body?.action;
    if (!['apply', 'reject', 'undo', 'reopen'].includes(action)) {
      return res.status(400).json({ ok: false, error: '일괄 처리는 apply, reject, undo, reopen만 지원합니다.' });
    }
    const rawPids = Array.isArray(req.body?.pids) ? req.body.pids : [];
    const pids = [...new Set(rawPids.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];
    if (!pids.length) {
      return res.status(400).json({ ok: false, error: '처리할 제안 번호가 없습니다.' });
    }

    const statusOf = { apply: ['pending'], reject: ['pending'], undo: ['applied'], reopen: null }[action];
    const reopen = action === 'undo' && req.body?.reopen !== false;
    const allProposals = await coreFetch(`/api/docs/${id}/proposals`);
    const byPid = new Map((Array.isArray(allProposals) ? allProposals : []).map((p) => [Number(p.pid), p]));
    const targets = pids.filter((pid) => byPid.has(pid) && (!statusOf || statusOf.includes(byPid.get(pid).status)));
    let processed = 0;
    let failed = [];
    if (!targets.length) return res.json({ ok: true, action, requested: pids.length, processed, failed });

    const post = (apiPath, body = {}) => coreFetch(`/api/docs/${id}/${apiPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    try {
      const out = await post('proposal-batch', { action, pids: targets, reopen });
      processed = out.done.length;
      failed = out.failed;
    } catch (batchErr) {
      // 연결 오류·시간 초과는 이미 저장됐을 수 있으므로 다시 보내지 않는다. 코어가 거절한 묶음은 전부 취소된 상태라 한 건씩 처리한다
      if ([502, 503].includes(batchErr.status)) throw batchErr;
      console.error(`[proposal-batch] ${action} 묶음 처리 실패, 한 건씩 처리합니다: ${batchErr.message}`);
      const order = action === 'undo'
        ? [...targets].sort((a, b) => Number(byPid.get(b).appliedVersion || 0) - Number(byPid.get(a).appliedVersion || 0) || b - a)
        : targets;
      for (const pid of order) {
        try {
          await post(`proposals/${pid}/${action}`);
          if (reopen) await post(`proposals/${pid}/reopen`).catch(() => {});
          processed++;
        } catch (e) {
          failed.push({ pid, error: e.message });
        }
      }
    }

    res.json({ ok: true, action, requested: pids.length, processed, failed });
  }));

  // 사용자 표기·문법 예외 규칙 조회 / 등록 / 삭제
  app.get('/api/sidebar/exceptions', (req, res) => {
    res.json({ ok: true, exceptions: readExceptions() });
  });

  app.post('/api/sidebar/exceptions', wrap(async (req, res) => {
    const kind = req.body?.kind === 'pair' ? 'pair' : 'custom';
    const find = String(req.body?.find ?? '');
    const replace = String(req.body?.replace ?? '');
    const note = String(req.body?.note ?? '').trim();

    if (kind === 'pair' && !find) {
      return res.status(400).json({ ok: false, error: '예외로 등록할 원문 표기가 없습니다.' });
    }
    if (kind === 'custom' && !note) {
      return res.status(400).json({ ok: false, error: '예외 규칙 내용을 입력해 주세요.' });
    }

    const list = readExceptions();
    const existing = list.find((r) => (
      kind === 'pair'
        ? r.kind === 'pair' && r.find === find && String(r.replace ?? '') === replace
        : r.kind === 'custom' && r.note === note
    ));
    if (existing) {
      return res.json({ ok: true, rule: existing, existed: true, exceptions: list });
    }

    const rule = {
      id: 'exc_' + crypto.randomBytes(6).toString('hex'),
      kind,
      ...(kind === 'pair' ? { find, replace } : {}),
      note,
      createdAt: new Date().toISOString(),
    };
    list.unshift(rule);
    writeExceptions(list);
    res.json({ ok: true, rule, existed: false, exceptions: list });
  }));

  app.delete('/api/sidebar/exceptions/:excId', (req, res) => {
    const targetId = String(req.params.excId || '');
    const list = readExceptions();
    const next = list.filter((r) => r.id !== targetId);
    writeExceptions(next);
    res.json({ ok: true, removed: list.length - next.length, exceptions: next });
  });

  // 남은 제안 일괄 반영/거절
  app.post('/api/sidebar/docs/:id/requests/:rid/resolve', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/requests/${req.params.rid}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    res.json({ ok: true, result: out });
  }));

  // 메모 삭제 (개별)
  app.delete('/api/sidebar/docs/:id/memos/:memoId', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/memos/${encodeURIComponent(req.params.memoId)}`, {
      method: 'DELETE',
    });
    res.json({ ok: true, result: out });
  }));

  // 승인 반영된 내용을 한글 문서에 적용. 한글에 아직 없는 변경만 골라 텍스트 치환하고(서식·스타일 보존),
  // 텍스트 치환으로 맞출 수 없으면 본문 전체를 교체한다. patches 없이 호출하면 남은 변경을 다시 시도한다.
  app.post('/api/sidebar/docs/:id/push-to-hwp', wrap(async (req, res) => {
    const { skipBackupIfExists = false, locate = null, patches = null } = req.body || {};
    const docId = req.params.id;
    const mode = req.body?.mode === 'reload' ? 'reload' : 'replace';
    const kind = req.body?.kind === 'tracked' ? 'tracked' : 'working';

    const hasExistingBackup = Boolean(
      skipBackupIfExists
      && session.lastBackupDocId === docId
      && session.lastBackupSourcePath === session.sourcePath
      && session.lastBackupPath
      && fs.existsSync(session.lastBackupPath)
    );

    let fullPath = '';
    const prepareFull = async () => {
      const resp = await coreFetch(`/api/docs/${docId}/file?kind=${kind}`, { rawResponse: true });
      const inPath = path.join(OUT_DIR, `applied_${docId}_${Date.now()}.hwpx`);
      fs.writeFileSync(inPath, Buffer.from(await resp.arrayBuffer()));
      fullPath = inPath;

      let locatePlan = null;
      if (locate && (locate.text || locate.ref)) {
        try {
          const parasPayload = await coreFetch(`/api/docs/${docId}/paragraphs`);
          const paragraphs = Array.isArray(parasPayload) ? parasPayload : (parasPayload?.paragraphs || []);
          locatePlan = buildLocatePlanFromParagraphs(paragraphs, { text: locate.text || '', ref: locate.ref || '' });
          if (!locatePlan.text && !locatePlan.context && locate.altText) {
            locatePlan = buildLocatePlanFromParagraphs(paragraphs, { text: locate.altText, ref: locate.ref || '' });
          }
        } catch {
          const fallbackText = String(locate.text || locate.altText || '').trim().slice(0, 80);
          if (fallbackText) locatePlan = { text: fallbackText, context: '', occurrence: 1, contextOccurrence: 1, inContextOccurrence: 1 };
        }
      }
      return { inPath, locate: locatePlan };
    };

    const applied = await hwpSync.push({
      docId,
      patches: Array.isArray(patches) ? patches : [],
      mode,
      kind,
      allowOverwrite: req.body?.allowOverwrite === true,
      backup: { backupDir: BACKUP_DIR, skipBackup: hasExistingBackup },
      prepareFull,
    });

    // [파일 다시 열기]는 한글이 이 파일을 열어 둘 수 있어 남긴다
    if (fullPath && mode === 'replace') storage.discard(fullPath);

    if (applied.backupPath) {
      session.lastBackupPath = applied.backupPath;
      session.lastBackupDocId = docId;
      session.lastBackupSourcePath = session.sourcePath || '';
    }
    // 같은 문서를 새 창에서 다시 연 경우 이후 작업도 그 창을 따라간다
    if (applied.hwnd && Number(applied.hwnd) !== session.hwnd) {
      session.hwnd = Number(applied.hwnd);
      hwpSync.setHwnd(session.hwnd);
      writeDockState({ targetHwnd: session.hwnd, targetDocName: session.sourceName });
    }
    session.lastAppliedAt = new Date().toISOString();
    res.json({ ok: true, applied, session: sessionView() });
  }));

  // 반영된 HWPX 파일 직접 다운로드 (한글 미연결 시 백업 수단)
  app.get('/api/sidebar/docs/:id/download', wrap(async (req, res) => {
    const kind = req.query.kind === 'tracked' ? 'tracked' : 'working';
    const resp = await coreFetch(`/api/docs/${req.params.id}/file?kind=${kind}`, { rawResponse: true });
    const buf = Buffer.from(await resp.arrayBuffer());
    const name = `${(session.title || 'document').replace(/\.hwpx$/i, '')}_${kind === 'tracked' ? '변경추적' : 'AI반영'}.hwpx`;
    res.setHeader('Content-Type', 'application/vnd.hancom.hwpx');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.send(buf);
  }));

  // 제안 텍스트(+문단 ref 기반 문맥·출현 순번)로 한글 본문 정확한 위치 이동 및 하이라이트
  app.post('/api/sidebar/hwp/locate', wrap(async (req, res) => {
    const {
      text = '',
      altText = '',
      ref = '',
      docId = session.docId,
      index = session.instanceIndex,
    } = req.body || {};
    const primary = String(text || '').trim();
    const fallback = String(altText || '').trim();
    const cleanRef = String(ref || '').trim();
    if (!primary && !fallback && !cleanRef) {
      return res.status(400).json({ ok: false, error: '찾을 문장이 없습니다.' });
    }

    let paragraphs = null;
    if (docId && cleanRef) {
      try {
        const parasPayload = await coreFetch(`/api/docs/${docId}/paragraphs`);
        paragraphs = Array.isArray(parasPayload) ? parasPayload : (parasPayload?.paragraphs || []);
      } catch {
        paragraphs = null;
      }
    }

    const plan = buildLocatePlanFromParagraphs(paragraphs, { text: primary || fallback, ref: cleanRef });
    let result = await locateTextInHwp({ ...plan, target: hwpTarget(index) });
    if (result?.found === false && fallback && fallback !== primary) {
      const altPlan = buildLocatePlanFromParagraphs(paragraphs, { text: fallback, ref: cleanRef });
      result = await locateTextInHwp({ ...altPlan, target: hwpTarget(index) });
    }
    res.json({ ...result, plan });
  }));

  // 보안 모듈 DLL 등록
  app.post('/api/sidebar/hwp/register-module', wrap(async (req, res) => {
    const { dllPath } = req.body || {};
    if (!String(dllPath || '').trim()) return res.status(400).json({ ok: false, error: '보안 모듈 DLL 경로를 입력해 주세요.' });
    const result = await registerSecurityModule({ dllPath: String(dllPath).trim() });
    res.json(result);
  }));

  // AI 모델·추론 강도·실행 파일 경로 설정 즉시 저장 (실행기 재시작 없이 다음 검토 요청부터 적용)
  app.post('/api/sidebar/ai-settings', wrap(async (req, res) => {
    const body = req.body || {};
    const curSettings = readAiSettings();
    const targetProvider = normalizeProvider(body.provider || codex.provider || curSettings.provider);
    const savedProfile = curSettings.profiles[targetProvider] || { model: '', effort: getProviderMeta(targetProvider).defaultEffort, cliPath: '' };
    const nextModel = body.model !== undefined ? String(body.model ?? '').trim() : savedProfile.model;
    const nextEffort = body.effort !== undefined
      ? sanitizeEffort(targetProvider, body.effort, { allowEmpty: true })
      : savedProfile.effort;
    const nextCliPath = body.cliPath !== undefined ? String(body.cliPath ?? '').trim() : savedProfile.cliPath;
    const aiSettings = writeAiSettings({
      provider: curSettings.provider,
      model: targetProvider === curSettings.provider ? nextModel : undefined,
      effort: targetProvider === curSettings.provider ? nextEffort : undefined,
      cliPath: targetProvider === curSettings.provider ? nextCliPath : undefined,
    });
    if (targetProvider !== curSettings.provider) {
      const updated = {
        ...aiSettings,
        profiles: {
          ...aiSettings.profiles,
          [targetProvider]: { model: nextModel, effort: nextEffort, cliPath: nextCliPath },
        },
      };
      fs.writeFileSync(AI_SETTINGS_PATH, JSON.stringify(updated, null, 2), 'utf-8');
      const aiProviders = await fetchAiProvidersCatalog(updated);
      return res.json({ ok: true, codex: codex.info(), aiSettings: updated, aiProviders });
    }
    if (codex.provider === targetProvider) {
      codex.model = nextModel;
      codex.effort = nextEffort;
      codex.cliPath = nextCliPath;
    }
    const aiProviders = await fetchAiProvidersCatalog(aiSettings);
    res.json({ ok: true, codex: codex.info(), aiSettings, aiProviders });
  }));

  // Claude·Gemini 의 명령 실행 허용 여부. 실행 중이면 다시 시작해야 적용된다
  app.post('/api/sidebar/ai-shell', wrap(async (req, res) => {
    if (typeof req.body?.allow !== 'boolean') return res.status(400).json({ ok: false, error: '허용 여부가 필요합니다.' });
    const aiSettings = writeAiSettings({ allowShell: req.body.allow });
    codex.allowShell = aiSettings.allowShell;
    if (codex.info().running) {
      await codex.stop();
      codex.start();
    }
    res.json({ ok: true, aiSettings, codex: codex.info() });
  }));

  // 저장 공간: 사용량과 정리 대상 미리 보기 · 정리
  app.get('/api/sidebar/storage', wrap(async (req, res) => {
    res.json({ ok: true, storage: await storage.usage(Number(req.query.days ?? 30)) });
  }));

  let storageCleaning = false;
  app.post('/api/sidebar/storage/cleanup', wrap(async (req, res) => {
    if (typeof req.body?.days !== 'number') return res.status(400).json({ ok: false, error: '정리 기간이 필요합니다.' });
    if (storageCleaning) return res.status(409).json({ ok: false, error: '이미 정리하고 있습니다.' });
    storageCleaning = true;
    try {
      const removed = await storage.cleanup(req.body.days);
      res.json({ ok: true, removed, storage: await storage.usage(req.body.days) });
    } finally {
      storageCleaning = false;
    }
  }));

  // AI 실행기 워커 제어 (Codex · Claude Code · Gemini Antigravity)
  app.post('/api/sidebar/codex/start', wrap(async (req, res) => {
    const body = req.body || {};
    const curSettings = readAiSettings();
    const targetProvider = normalizeProvider(body.provider || codex.provider || curSettings.provider);
    const savedProfile = curSettings.profiles[targetProvider] || { model: '', effort: getProviderMeta(targetProvider).defaultEffort, cliPath: '' };
    const nextModel = body.model !== undefined ? String(body.model ?? '').trim() : savedProfile.model;
    const nextEffort = body.effort !== undefined
      ? sanitizeEffort(targetProvider, body.effort, { allowEmpty: true })
      : savedProfile.effort;
    const nextCliPath = body.cliPath !== undefined ? String(body.cliPath ?? '').trim() : savedProfile.cliPath;

    const aiSettings = writeAiSettings({ provider: targetProvider, model: nextModel, effort: nextEffort, cliPath: nextCliPath });
    await codex.stop();
    const info = codex.start({ provider: targetProvider, model: nextModel, effort: nextEffort, cliPath: nextCliPath });
    const aiProviders = await fetchAiProvidersCatalog(aiSettings);
    res.json({ ok: true, codex: info, aiSettings, aiProviders });
  }));

  app.post('/api/sidebar/codex/stop', wrap(async (req, res) => {
    res.json({ ok: true, codex: await codex.stop(), aiSettings: readAiSettings() });
  }));

  app.post('/api/sidebar/codex/check', wrap(async (req, res) => {
    const body = req.body || {};
    const curSettings = readAiSettings();
    const targetProvider = normalizeProvider(body.provider || codex.provider || curSettings.provider);
    const savedProfile = curSettings.profiles[targetProvider] || { model: '', effort: getProviderMeta(targetProvider).defaultEffort, cliPath: '' };
    const checkModel = body.model !== undefined ? String(body.model ?? '').trim() : savedProfile.model;
    const checkEffort = body.effort !== undefined
      ? sanitizeEffort(targetProvider, body.effort, { allowEmpty: true })
      : savedProfile.effort;
    const checkCliPath = body.cliPath !== undefined ? String(body.cliPath ?? '').trim() : savedProfile.cliPath;
    const check = await codex.check({ provider: targetProvider, model: checkModel, effort: checkEffort, cliPath: checkCliPath });
    res.json({ ok: check.ok, ...(check.error ? { error: check.error } : {}), check, codex: codex.info() });
  }));

  // 도킹 설정 제어
  app.get('/api/sidebar/dock', (req, res) => {
    res.json({ ok: true, dock: readDockState() });
  });

  app.post('/api/sidebar/dock', (req, res) => {
    const { enabled, side, width } = req.body || {};
    const patch = {};
    if (typeof enabled === 'boolean') patch.enabled = enabled;
    if (side === 'left' || side === 'right') patch.side = side;
    if (Number.isFinite(Number(width))) patch.width = Math.max(340, Math.min(720, Math.trunc(Number(width))));
    res.json({ ok: true, dock: writeDockState(patch) });
  });

  // 업데이트 확인 · 자동 다운로드 및 설치 (GitHub Releases)
  app.get('/api/sidebar/update/status', (req, res) => {
    res.json({ ok: true, update: updater.getState() });
  });

  app.post('/api/sidebar/update/check', wrap(async (req, res) => {
    const force = req.body?.force !== false;
    const update = await updater.check({ force });
    res.json({ ok: true, update });
  }));

  app.post('/api/sidebar/update/install', wrap(async (req, res) => {
    const result = await updater.downloadAndInstall({
      onBeforeInstall: () => {
        if (typeof onRequestShutdown === 'function') {
          onRequestShutdown();
        } else {
          setTimeout(() => { shutdown().finally(() => process.exit(0)); }, 600);
        }
      },
    });
    res.json(result);
  }));

  app.post('/api/sidebar/update/open-release', (req, res) => {
    const url = updater.getState().releaseUrl;
    if (!url || !/^https:\/\/github\.com\//i.test(url)) {
      return res.status(400).json({ ok: false, error: '열 수 있는 GitHub 릴리스 주소가 없습니다.' });
    }
    try {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
      res.json({ ok: true, url });
    } catch (e) {
      res.status(500).json({ ok: false, error: `브라우저 열기 실패: ${e.message}` });
    }
  });

  // 백업/데이터 폴더 탐색기로 열기
  app.post('/api/sidebar/open-folder', (req, res) => {
    const target = req.body?.target === 'data' ? DATA_DIR : BACKUP_DIR;
    try {
      fs.mkdirSync(target, { recursive: true });
      const child = spawn('explorer.exe', [target], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      res.json({ ok: true, path: target });
    } catch (e) {
      res.status(500).json({ ok: false, error: `폴더 열기 실패: ${e.message}` });
    }
  });

  // 설치 프로그램(업데이트 덮어쓰기)용 정상 종료 엔드포인트 (로컬호스트 전용)
  app.post('/api/sidebar/shutdown', (req, res) => {
    res.json({ ok: true, message: '정상 종료를 시작합니다.' });
    if (typeof onRequestShutdown === 'function') {
      onRequestShutdown();
    } else {
      setTimeout(() => { shutdown().finally(() => process.exit(0)); }, 200);
    }
  });

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  storage.sweep();

  async function shutdown() {
    coreState.shuttingDown = true;
    await codex.stop();
    await stopHwpBridge();
    try { coreState.child?.kill(); } catch {}
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }

  return {
    server,
    port,
    get corePort() { return coreState.port; },
    get mcpUrl() { return getMcpUrl(); },
    token,
    codex,
    shutdown,
    dockStatePath: DOCK_STATE_PATH,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const autoStart = process.env.AUTO_START_CODEX !== '0';
  const gw = await startGateway({ autoStartCodex: autoStart });
  console.log(`HWP_SIDEBAR_READY http://127.0.0.1:${gw.port} (core=${gw.corePort})`);
  const stop = async () => {
    await gw.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
