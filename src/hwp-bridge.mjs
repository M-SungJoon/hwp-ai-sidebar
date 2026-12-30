import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { scriptArgs, isScriptBlocked, SCRIPT_BLOCKED_HELP } from './powershell.mjs';
import { HIGHLIGHT_COLOR } from './highlights.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_PS1 = path.join(ROOT, 'scripts', 'hwp-bridge-worker.ps1');

let workerProc = null;
let readyPromise = null;
let nextId = 1;
const pending = new Map();
let stderrTail = '';

function failAllPending(err) {
  for (const [, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(err);
    entry.lateReject?.(err);
  }
  pending.clear();
}

function startWorker() {
  if (readyPromise && workerProc && !workerProc.killed) {
    return readyPromise;
  }

  if (!fs.existsSync(WORKER_PS1)) {
    return Promise.reject(new Error('scripts/hwp-bridge-worker.ps1 파일이 없습니다.'));
  }

  stderrTail = '';
  const child = spawn('powershell.exe', scriptArgs('hwp-bridge-worker.ps1', ['--stdio']), { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  workerProc = child;

  readyPromise = new Promise((resolve, reject) => {
    let isReady = false;
    const bootTimer = setTimeout(() => {
      if (!isReady) {
        try { child.kill(); } catch {}
        reject(new Error(`한글 브리지 워커 초기화 시간 초과${stderrTail ? `: ${stderrTail.trim()}` : ''}`));
      }
    }, 20_000);

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }

      if (!isReady && msg.ready) {
        isReady = true;
        clearTimeout(bootTimer);
        resolve(child);
        return;
      }

      if (msg.id != null && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        const res = msg.result;
        if (!res || res.ok === false) {
          const err = new Error(res?.error || '한글 브리지 호출 실패');
          err.code = res?.code || 'HWP_REJECTED';
          entry.reject(err);
          entry.lateReject?.(err);
        } else {
          entry.resolve(res);
          entry.lateResolve?.(res);
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + String(chunk)).slice(-2000);
    });

    child.on('error', (err) => {
      clearTimeout(bootTimer);
      if (workerProc === child) {
        workerProc = null;
        readyPromise = null;
      }
      const wrapped = new Error(`한글 브리지 워커 실행 오류: ${err.message}`);
      if (!isReady) reject(wrapped);
      failAllPending(wrapped);
    });

    child.on('exit', (code) => {
      clearTimeout(bootTimer);
      rl.close();
      const unexpected = workerProc === child;
      if (unexpected) {
        workerProc = null;
        readyPromise = null;
      }
      const detail = isScriptBlocked(stderrTail) ? SCRIPT_BLOCKED_HELP : stderrTail.trim();
      const err = new Error(`한글 브리지 워커가 종료되었습니다 (code=${code ?? 'null'})${detail ? `: ${detail}` : ''}`);
      err.code = 'HWP_WORKER_EXIT';
      if (unexpected) console.error(`[hwp-bridge] ${err.message}`);
      if (!isReady) reject(err);
      failAllPending(err);
    });
  });

  return readyPromise;
}

/**
 * 워커에 명령을 보낸다. 시간 안에 시작하지 못한 명령은 워커가 실행하지 않고 버린다(deadline-ms).
 * 시간 초과 오류(HWP_TIMEOUT)의 late 는 이미 시작된 명령이 끝났을 때의 실제 결과를 알려 준다.
 */
async function runBridge(cmd, opts = {}, timeoutMs = 45_000) {
  const child = await startWorker();
  const id = nextId++;
  const sentOpts = { ...opts, 'deadline-ms': String(Date.now() + timeoutMs - Math.min(3000, timeoutMs / 5)) };

  return new Promise((resolve, reject) => {
    const entry = { resolve, reject, timer: null };
    entry.timer = setTimeout(() => {
      const err = new Error('한글이 응답하지 않습니다. 한글에 승인창이나 대화상자가 열려 있는지 확인해 주세요.');
      err.code = 'HWP_TIMEOUT';
      err.late = new Promise((lateResolve, lateReject) => {
        entry.lateResolve = lateResolve;
        entry.lateReject = lateReject;
      });
      err.late.catch(() => {});
      reject(err);
    }, timeoutMs);

    pending.set(id, entry);

    try {
      child.stdin.write(`${JSON.stringify({ id, cmd, opts: sentOpts })}\n`, 'utf8');
    } catch (err) {
      pending.delete(id);
      clearTimeout(entry.timer);
      reject(new Error(`한글 브리지 전송 오류: ${err.message}`));
    }
  });
}

/** 불러온 문서의 한글 창을 가리키는 옵션 */
function targetOpts({ index = 0, hwnd = 0, expectedPath = '', expectedName = '', expectedDocId = '', force = false } = {}) {
  return {
    index: String(index),
    ...(hwnd ? { hwnd: String(hwnd) } : {}),
    ...(expectedPath ? { 'expected-path': expectedPath } : {}),
    ...(expectedName ? { 'expected-name': expectedName } : {}),
    ...(expectedDocId ? { 'expected-doc-id': expectedDocId } : {}),
    ...(force ? { force: 'true' } : {}),
  };
}

export async function stopHwpBridge() {
  const child = workerProc;
  workerProc = null;
  readyPromise = null;
  if (!child || child.killed) return;
  try {
    child.stdin.write(`${JSON.stringify({ id: 0, cmd: 'exit' })}\n`, 'utf8');
    child.stdin.end();
  } catch {}
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      try { child.kill(); } catch {}
      resolve();
    }, 1500);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

export async function getHwpStatus() {
  return runBridge('status', {}, 15_000);
}

/** 한글에서 파일을 연다. 창이 뜰 때까지 기다리지 않는다 */
export async function openFileInHwp(filePath) {
  return runBridge('open-file', { path: filePath }, 15_000);
}

/** 창을 띄우지 않은 별도 한글로 HWP 사본을 HWPX 로 바꾼다. 사용자가 연 창은 건드리지 않는다. 한글을 처음 켤 때는 오래 걸린다 */
export async function convertHwpFile({ inPath, outPath }) {
  return runBridge('convert', { path: inPath, out: outPath }, 150_000);
}

/** 창을 띄우지 않은 별도 한글로 HWP 사본의 글을 고쳐 저장한다. checkPath = 저장한 파일을 다시 열어 바꾼 HWPX. → { found } */
export async function patchHwpFile({ inPath, outPath, checkPath, patches }) {
  return runBridge('patch-file', { in: inPath, out: outPath, check: checkPath, patches: JSON.stringify(patches) }, 180_000);
}

/** 이 파일이 열린 한글 창의 그 탭을 앞에 둔다. → { found, instance } */
export async function focusHwpFile(filePath) {
  return runBridge('focus-file', { path: filePath }, 15_000);
}

/** 계획한 자리(entry)의 글을 한글 창에서 선택해 보여 준다. → { found } */
export async function selectInHwp({ entry, target }) {
  return runBridge('select-text', { ...targetOpts(target), entry: JSON.stringify(entry) }, 45_000);
}

export async function getHwpDocState(target) {
  return runBridge('doc-state', targetOpts(target), 30_000);
}

export async function snapshotHwpDocument({ outPath, index = 0, hwnd = 0, saveFirst = false }) {
  const opts = { out: outPath, ...targetOpts({ index, hwnd }) };
  if (saveFirst) opts['save-first'] = 'true';
  return runBridge('snapshot', opts, 60_000);
}

export async function applyHwpxToHwp({
  inPath,
  target,
  mode = 'replace',
  backupDir,
  skipBackup = false,
  expectedTextHash = '',
  expectedFormatHash = '',
  expectedClean = false,
  locate = null,
}) {
  const opts = { in: inPath, mode, ...targetOpts(target) };
  if (expectedTextHash) opts['expected-text-hash'] = expectedTextHash;
  if (expectedFormatHash) opts['expected-format-hash'] = expectedFormatHash;
  if (expectedClean) opts['expected-clean'] = 'true';
  if (backupDir) opts['backup-dir'] = backupDir;
  if (skipBackup) opts['skip-backup'] = 'true';
  if (locate && (locate.text || locate.context || locate.anchor || locate.hop1 || locate.hop2)) {
    if (locate.text) opts['locate-text'] = String(locate.text);
    if (locate.context) opts['locate-context'] = String(locate.context);
    if (locate.anchor) opts['locate-anchor'] = String(locate.anchor);
    if (locate.occurrence > 1) opts['locate-occurrence'] = String(locate.occurrence);
    if (locate.contextOccurrence > 1) opts['locate-context-occurrence'] = String(locate.contextOccurrence);
    if (locate.inContextOccurrence > 1) opts['locate-in-context-occurrence'] = String(locate.inContextOccurrence);
    if (locate.anchorOccurrence > 1) opts['locate-anchor-occurrence'] = String(locate.anchorOccurrence);
    if (locate.hop1) opts['locate-hop1'] = String(locate.hop1);
    if (locate.hop1Occurrence > 1) opts['locate-hop1-occurrence'] = String(locate.hop1Occurrence);
    if (locate.hop2) opts['locate-hop2'] = String(locate.hop2);
    if (locate.hop2Occurrence > 1) opts['locate-hop2-occurrence'] = String(locate.hop2Occurrence);
    if (locate.hop2DocOccurrence > 1) opts['locate-hop2-doc-occurrence'] = String(locate.hop2DocOccurrence);
    if (locate.afterHopsOccurrence > 1) opts['locate-after-hops-occurrence'] = String(locate.afterHopsOccurrence);
    if (locate.afterHop1Occurrence > 1) opts['locate-after-hop1-occurrence'] = String(locate.afterHop1Occurrence);
    if (locate.exactCell) opts['locate-exact-cell'] = 'true';
  }
  return runBridge('apply', opts, 60_000);
}

export async function patchTextInHwp({
  patches = [],
  target,
  backupDir,
  skipBackup = false,
  expectedTextHash = '',
  save = false,
}) {
  const opts = {
    ...targetOpts(target),
    ...(save ? { save: 'true' } : {}),
    ...(expectedTextHash ? { 'expected-text-hash': expectedTextHash } : {}),
    patches: JSON.stringify(Array.isArray(patches) ? patches : []),
  };
  if (backupDir) opts['backup-dir'] = backupDir;
  if (skipBackup) opts['skip-backup'] = 'true';
  return runBridge('patch-text', opts, Math.min(240_000, 60_000 + patches.length * 500));
}

/** 고친 곳에 형광펜을 칠하고 메모를 달거나(erase=false) 지운다. 글은 바꾸지 않는다. memo 가 있는 항목은 메모, 없는 항목은 형광펜이다 */
export async function markInHwp({ marks = [], erase = false, target }) {
  const opts = { ...targetOpts(target), marks: JSON.stringify(marks), color: HIGHLIGHT_COLOR };
  if (erase) opts.erase = 'true';
  return runBridge('mark', opts, Math.min(480_000, 30_000 + marks.length * 500 + marks.filter((m) => m.memo).length * 500));
}

export async function locateTextInHwp({
  text = '',
  context = '',
  anchor = '',
  occurrence = 1,
  contextOccurrence = 1,
  inContextOccurrence = 1,
  anchorOccurrence = 1,
  hop1 = '',
  hop1Occurrence = 1,
  hop2 = '',
  hop2Occurrence = 1,
  hop2DocOccurrence = 1,
  afterHopsOccurrence = 1,
  afterHop1Occurrence = 1,
  exactCell = false,
  target,
}) {
  const opts = targetOpts(target);
  if (text) opts.text = String(text);
  if (context) opts.context = String(context);
  if (anchor) opts.anchor = String(anchor);
  if (occurrence > 1) opts.occurrence = String(occurrence);
  if (contextOccurrence > 1) opts['context-occurrence'] = String(contextOccurrence);
  if (inContextOccurrence > 1) opts['in-context-occurrence'] = String(inContextOccurrence);
  if (anchorOccurrence > 1) opts['anchor-occurrence'] = String(anchorOccurrence);
  if (hop1) opts.hop1 = String(hop1);
  if (hop1Occurrence > 1) opts['hop1-occurrence'] = String(hop1Occurrence);
  if (hop2) opts.hop2 = String(hop2);
  if (hop2Occurrence > 1) opts['hop2-occurrence'] = String(hop2Occurrence);
  if (hop2DocOccurrence > 1) opts['hop2-doc-occurrence'] = String(hop2DocOccurrence);
  if (afterHopsOccurrence > 1) opts['after-hops-occurrence'] = String(afterHopsOccurrence);
  if (afterHop1Occurrence > 1) opts['after-hop1-occurrence'] = String(afterHop1Occurrence);
  if (exactCell) opts['exact-cell'] = 'true';
  return runBridge('locate', opts, 15_000);
}

export async function getHwpSelection(target) {
  return runBridge('selection', targetOpts(target), 15_000);
}

export async function registerSecurityModule({ dllPath, name = 'HwpAiSidebarFilePathCheck' }) {
  return runBridge('register-module', { dll: dllPath, name }, 15_000);
}
