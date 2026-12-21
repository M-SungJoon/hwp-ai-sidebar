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
  locateTextInHwp,
  getHwpSelection,
  registerSecurityModule,
  stopHwpBridge,
} from './hwp-bridge.mjs';
import { CodexWorkerManager } from './codex-manager.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_ROOT = path.join(ROOT, 'vendor', 'hwpxcowork');
const DATA_DIR = path.join(ROOT, 'data');
const COWORK_DATA_DIR = path.join(DATA_DIR, 'cowork');
const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshots');
const OUT_DIR = path.join(DATA_DIR, 'out');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const CONFIG_PATH = path.join(DATA_DIR, 'cowork-config.json');
const DOCK_STATE_PATH = path.join(DATA_DIR, 'dock-state.json');

const SIDEBAR_PORT = Number(process.env.SIDEBAR_PORT || 18787);

for (const d of [DATA_DIR, COWORK_DATA_DIR, SNAPSHOT_DIR, OUT_DIR, BACKUP_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

function ensureConfig() {
  if (fs.existsSync(CONFIG_PATH)) {
    const existing = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    if (existing?.users?.[0]?.token) return existing;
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

function startCoreServer(cfg) {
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
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let settled = false;
    let bootLogs = '';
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
      if (process.env.DEBUG_CORE === '1') process.stderr.write(s);
    });
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`hwpx-cowork 코어 서버가 종료되었습니다 (code=${code}):\n${bootLogs}`));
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

export async function startGateway({ autoStartCodex = true, port = SIDEBAR_PORT } = {}) {
  const cfg = ensureConfig();
  const token = cfg.users[0].token;
  // 시작 시점에는 아직 연결된 한글 문서가 없으므로 별도 창 모드로 초기화
  writeDockState({ targetHwnd: 0, targetDocName: '' });

  const core = await startCoreServer(cfg);
  const coreBase = `http://127.0.0.1:${core.port}`;
  const mcpUrl = `${coreBase}/mcp`;

  const codex = new CodexWorkerManager({ mcpUrl, token });
  if (autoStartCodex) {
    codex.start({ effort: 'medium' });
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

  async function coreFetch(apiPath, opts = {}) {
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(opts.headers || {}),
    };
    const res = await fetch(`${coreBase}${apiPath}`, { ...opts, headers });
    const ct = res.headers.get('content-type') || '';
    if (opts.rawResponse) {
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
      throw err;
    }
    return payload;
  }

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

  const wrap = (fn) => (req, res) =>
    Promise.resolve(fn(req, res)).catch((err) => {
      res.status(err.status || 500).json({ ok: false, error: err.message || String(err) });
    });

  app.get('/api/sidebar/health', (req, res) => {
    res.json({ ok: true, port, corePort: core.port, mcpUrl });
  });

  app.get('/api/sidebar/state', wrap(async (req, res) => {
    let hwp = null;
    let hwpError = null;
    try {
      hwp = await getHwpStatus();
    } catch (e) {
      hwpError = e.message;
    }
    res.json({
      ok: true,
      hwp,
      hwpError,
      session,
      codex: codex.info(),
      dock: readDockState(),
      mcpUrl,
    });
  }));

  app.get('/api/sidebar/hwp/status', wrap(async (req, res) => {
    const hwp = await getHwpStatus();
    res.json(hwp);
  }));

  // 한글에서 현재 문서 스냅샷 추출 → hwpxcowork 문서 생성 또는 갱신
  app.post('/api/sidebar/sync', wrap(async (req, res) => {
    const { index = 0, saveFirst = false, newSession = false } = req.body || {};
    const stamp = Date.now();
    const snapPath = path.join(SNAPSHOT_DIR, `snap_${stamp}.hwpx`);
    const snap = await snapshotHwpDocument({ outPath: snapPath, index: Number(index) || 0, saveFirst: Boolean(saveFirst) });
    const bytes = fs.readFileSync(snap.outPath);

    const fileName = (snap.sourceName || 'document').replace(/\.hwp$/i, '.hwpx');
    const encodedName = encodeURIComponent(fileName.endsWith('.hwpx') ? fileName : `${fileName}.hwpx`);

    let doc;
    if (session.docId && !newSession && session.sourcePath && session.sourcePath === snap.sourcePath) {
      doc = await coreFetch(`/api/docs/${session.docId}/upload`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodedName },
        body: bytes,
      });
    } else {
      doc = await coreFetch('/api/docs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodedName },
        body: bytes,
      });
      session.docId = doc.id;
    }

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

    // 연결된 한글 문서 창(hwnd)에만 도킹되도록 고정
    writeDockState({ targetHwnd: session.hwnd, targetDocName: session.sourceName });

    res.json({ ok: true, session, snapshot: snap, doc });
  }));

  // 테스트/수동 사용을 위해 로컬 .hwpx 파일 직접 업로드도 지원
  app.post('/api/sidebar/upload-local', express.raw({ type: '*/*', limit: '50mb' }), wrap(async (req, res) => {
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
    writeDockState({ targetHwnd: 0, targetDocName: '' });
    res.json({ ok: true, session, doc });
  }));

  // AI 검토 요청 생성 (문서 전체 또는 한글 드래그 선택 영역 + 참고 자료 첨부 + 문장 구성 유지 옵션 지원)
  app.post('/api/sidebar/docs/:id/review', wrap(async (req, res) => {
    const {
      instruction,
      model = '',
      effort = '',
      target = null,
      selectedText = '',
      attachments = [],
      preserveStructure = false,
    } = req.body || {};
    const cleanInstruction = String(instruction || '').trim();
    if (!cleanInstruction) {
      return res.status(400).json({ ok: false, error: '검토 지시 내용을 입력해 주세요.' });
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
      const finalInstruction = `${baseInstruction}${structureRule}`;

      const body = {
        kind: 'instruct',
        instruction: finalInstruction,
        target: reqTarget,
        route: 'agent',
        options: { count: 1 },
        ...(cleanAids.length ? { attachments: cleanAids } : {}),
      };
      if (model || effort) {
        body.options.runSettings = {
          kind: 'codex',
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
        };
      }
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
    const sel = await getHwpSelection({ index: Number(index) || 0 });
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

  // 승인 반영된 HWPX를 한글 문서에 적용 (자동 백업 + 문서 동일성 검증 포함)
  app.post('/api/sidebar/docs/:id/push-to-hwp', wrap(async (req, res) => {
    const {
      mode = 'replace',
      kind = 'working',
      index = session.instanceIndex,
      skipBackupIfExists = false,
      force = false,
    } = req.body || {};
    const safeKind = kind === 'tracked' ? 'tracked' : 'working';
    const resp = await coreFetch(`/api/docs/${req.params.id}/file?kind=${safeKind}`, { rawResponse: true });
    const buf = Buffer.from(await resp.arrayBuffer());

    const outPath = path.join(OUT_DIR, `applied_${req.params.id}_${Date.now()}.hwpx`);
    fs.writeFileSync(outPath, buf);

    const hasExistingBackup = Boolean(
      skipBackupIfExists
      && session.lastBackupDocId === req.params.id
      && session.lastBackupSourcePath === session.sourcePath
      && session.lastBackupPath
      && fs.existsSync(session.lastBackupPath)
    );
    const applied = await applyHwpxToHwp({
      inPath: outPath,
      index: Number(index) || 0,
      mode: mode === 'reload' ? 'reload' : 'replace',
      backupDir: BACKUP_DIR,
      skipBackup: hasExistingBackup,
      expectedPath: session.sourcePath || '',
      expectedName: session.sourceName || '',
      force: Boolean(force),
    });

    if (applied.backupPath) {
      session.lastBackupPath = applied.backupPath;
      session.lastBackupDocId = req.params.id;
      session.lastBackupSourcePath = session.sourcePath || '';
    }
    session.lastAppliedAt = new Date().toISOString();

    res.json({ ok: true, applied, outPath, session });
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

  // 제안 텍스트로 한글 본문 위치 이동
  app.post('/api/sidebar/hwp/locate', wrap(async (req, res) => {
    const { text, index = session.instanceIndex } = req.body || {};
    if (!String(text || '').trim()) return res.status(400).json({ ok: false, error: '찾을 문장이 없습니다.' });
    const result = await locateTextInHwp({ text: String(text).trim(), index: Number(index) || 0 });
    res.json(result);
  }));

  // 보안 모듈 DLL 등록
  app.post('/api/sidebar/hwp/register-module', wrap(async (req, res) => {
    const { dllPath } = req.body || {};
    if (!String(dllPath || '').trim()) return res.status(400).json({ ok: false, error: '보안 모듈 DLL 경로를 입력해 주세요.' });
    const result = await registerSecurityModule({ dllPath: String(dllPath).trim() });
    res.json(result);
  }));

  // Codex 워커 제어
  app.post('/api/sidebar/codex/start', wrap(async (req, res) => {
    const { model = '', effort = 'medium' } = req.body || {};
    await codex.stop();
    res.json({ ok: true, codex: codex.start({ model, effort }) });
  }));

  app.post('/api/sidebar/codex/stop', wrap(async (req, res) => {
    res.json({ ok: true, codex: await codex.stop() });
  }));

  app.post('/api/sidebar/codex/check', wrap(async (req, res) => {
    const { model = '', effort = 'medium' } = req.body || {};
    const check = await codex.check({ model, effort });
    res.json({ ok: check.ok, check, codex: codex.info() });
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

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  async function shutdown() {
    await codex.stop();
    await stopHwpBridge();
    try { core.child.kill(); } catch {}
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }

  return { server, port, corePort: core.port, mcpUrl, token, codex, shutdown, dockStatePath: DOCK_STATE_PATH };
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
