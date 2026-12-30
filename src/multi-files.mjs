// 다중파일 모드의 파일 다루기: 지정한 폴더 안 목록, 폴더 밖을 막는 경로 확인, 떨어진 작업자에서 읽기와 고치기.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

export const MULTI_EXTS = new Set(['.hwpx', '.hwp', '.pdf', '.docx', '.doc', '.xlsx', '.xlsm', '.pptx', '.csv', '.tsv', '.txt', '.md']);
const MAX_LISTED = 500;
const MAX_ENTRIES = 20_000;
const MAX_DEPTH = 8;
const MiB = 1024 * 1024;
const MAX_FILE_BYTES = 100 * MiB;
// 한글 문서의 용량은 거의 그림이고 여기서는 글만 읽으므로 크게 받는다. 고칠 때 원본에 저장해야 하니 그림을 줄이거나 나누지 않는다
const MAX_HANGUL_BYTES = 1024 * MiB;
const WORKER_TIMEOUT_MS = 90_000;
// 고칠 때는 문서를 두 번 열어 견주므로 읽을 때보다 메모리와 시간이 더 든다
const EDIT_TIMEOUT_MS = 180_000;
const READ_HEAP_MB = 1024;
const EDIT_HEAP_MB = 4096;
const SKIP_DIRS = new Set(['node_modules', '$recycle.bin', 'system volume information', '__pycache__']);
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tif', '.tiff'];
const UNREADABLE = {
  '.xls': '.xls는 읽지 못합니다. 엑셀에서 .xlsx로 저장하면 연결할 수 있습니다.',
  '.ppt': '.ppt는 읽지 못합니다. 파워포인트에서 .pptx로 저장하면 연결할 수 있습니다.',
  ...Object.fromEntries(IMAGE_EXTS.map((ext) => [ext, '그림 속 글자는 읽지 못합니다.'])),
};

const fault = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

/** 읽지 않을 크기면 그 까닭을, 읽을 수 있으면 빈 글을 돌려준다 */
export function sizeProblem(ext, size) {
  const hangul = ext === '.hwp' || ext === '.hwpx';
  if (size <= (hangul ? MAX_HANGUL_BYTES : MAX_FILE_BYTES)) return '';
  return hangul ? '1GB가 넘는 한글 파일은 읽지 않습니다.' : '100MB가 넘는 파일은 읽지 않습니다. 필요한 부분만 따로 저장해 연결해 주세요.';
}

/** full 이 root 자신이거나 그 안에 있는지. 두 경로 모두 정리된 절대 경로여야 한다 */
export function isInside(root, full) {
  const rel = path.relative(root, full);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** 사용자가 지정한 폴더를 실제 경로로 */
export function resolveRoot(input) {
  const raw = String(input || '').trim().replace(/^["']+|["']+$/g, '');
  if (!raw) throw fault(400, '폴더 경로를 입력해 주세요.');
  if (!path.isAbsolute(raw)) throw fault(400, '드라이브부터 시작하는 전체 경로를 입력해 주세요. 예: D:\\문서\\보고서');
  let real;
  let stat;
  try {
    real = fs.realpathSync(path.resolve(raw));
    stat = fs.statSync(real);
  } catch {
    throw fault(404, `폴더를 찾을 수 없습니다: ${raw}`);
  }
  if (!stat.isDirectory()) throw fault(400, '파일이 아니라 폴더 경로를 입력해 주세요.');
  return real;
}

/** 폴더 안의 파일 하나를 실제 경로로. 폴더 밖을 가리키거나(.. · 링크) 지원하지 않으면 거절한다 */
export function resolveInside(root, rel) {
  const outside = () => fault(403, '지정한 폴더 밖의 파일은 읽을 수 없습니다.', 'OUTSIDE_FOLDER');
  const name = String(rel || '');
  if (!name || path.isAbsolute(name) || /[\0:]/.test(name)) throw outside();
  const full = path.resolve(root, name);
  if (!isInside(root, full)) throw outside();
  if (!MULTI_EXTS.has(path.extname(full).toLowerCase())) throw fault(400, '지원하지 않는 파일 형식입니다.');
  let real;
  let stat;
  try {
    real = fs.realpathSync(full);
    stat = fs.statSync(real);
  } catch {
    throw fault(404, '파일을 찾을 수 없습니다. 옮기거나 지웠는지 확인해 주세요.');
  }
  if (!isInside(fs.realpathSync(root), real)) throw outside();
  if (!stat.isFile()) throw fault(400, '파일이 아닙니다.');
  const tooBig = sizeProblem(path.extname(full).toLowerCase(), stat.size);
  if (tooBig) throw fault(413, tooBig);
  return { full: real, size: stat.size, mtimeMs: stat.mtimeMs };
}

/** 폴더와 하위 폴더의 파일 목록. 링크는 따라가지 않는다 */
export async function listFolder(root) {
  const files = [];
  let entries = 0;
  let others = 0;
  let truncated = false;
  const walk = async (dir, rel, depth) => {
    let list;
    try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    list.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
    const dirs = [];
    for (const ent of list) {
      if (++entries > MAX_ENTRIES || files.length >= MAX_LISTED) { truncated = true; return; }
      if (ent.name.startsWith('~$') || ent.name.startsWith('.')) continue;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name.toLowerCase())) continue;
        if (depth < MAX_DEPTH) dirs.push(ent.name);
        else truncated = true;
        continue;
      }
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      const reason = UNREADABLE[ext] || '';
      if (!MULTI_EXTS.has(ext) && !reason) { others++; continue; }
      let size = 0;
      try { size = (await fs.promises.stat(path.join(dir, ent.name))).size; } catch { /* 그 사이 없어진 파일 */ }
      files.push({ rel: rel ? `${rel}/${ent.name}` : ent.name, dir: rel, name: ent.name, ext, size, reason: reason || sizeProblem(ext, size) });
    }
    for (const name of dirs) await walk(path.join(dir, name), rel ? `${rel}/${name}` : name, depth + 1);
  };
  await walk(root, '', 0);
  return { root, name: path.basename(root) || root, files, others, truncated };
}

function runWorker(workerData, { heapMb = READ_HEAP_MB, timeoutMs = WORKER_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./multi-worker.mjs', import.meta.url), { workerData, resourceLimits: { maxOldGenerationSizeMb: heapMb } });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, fault(422, '파일을 여는 데 시간이 너무 오래 걸려 멈췄습니다.', 'UNREADABLE')), timeoutMs);
    worker.on('message', (m) => {
      if (m.ok) return finish(resolve, m.result);
      if (m.error === '파일을 처리하지 못했습니다.') console.error('[multi] 파일 처리 오류:', m.detail);
      return finish(reject, fault(m.code === 'MOVED' ? 409 : 422, m.error, m.code));
    });
    worker.on('error', (err) => {
      console.error('[multi] 파일 작업자 오류:', err.message);
      finish(reject, fault(422, '파일이 너무 크거나 손상되어 읽지 못했습니다.', 'UNREADABLE'));
    });
    worker.on('exit', () => finish(reject, fault(422, '파일을 읽지 못했습니다.', 'UNREADABLE')));
  });
}

export const hashOf = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

export function readBytes(full) {
  try {
    return fs.readFileSync(full);
  } catch (err) {
    if (err.code === 'ENOENT') throw fault(404, '파일을 찾을 수 없습니다. 옮기거나 지웠는지 확인해 주세요.');
    if (['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) throw fault(423, '다른 프로그램이 사용 중이거나 읽기 권한이 없습니다.');
    throw fault(422, '파일을 읽지 못했습니다.');
  }
}

export const isHwpBinary = (b) => b.length > 8 && b.readUInt32BE(0) === 0xd0cf11e0;

/** 한글로 열기 전에 암호·DRM 을 걸러낸다. 열면 보이지 않는 창에서 암호를 기다리며 멈춘다 */
export function assertOpenableHwp(bytes) {
  const at = bytes.indexOf('HWP Document File');
  if (at < 0 || at + 40 > bytes.length) throw fault(422, '한글 문서 형식이 아닙니다. 문서보안(DRM)이 적용된 파일일 수 있습니다.', 'UNREADABLE');
  const flags = bytes.readUInt32LE(at + 36);
  if (flags & 0b10) throw fault(422, '암호가 걸린 한글 문서입니다. 암호를 풀어 저장한 뒤 다시 연결해 주세요.', 'UNREADABLE');
  if (flags & 0b10000) throw fault(422, '문서보안(DRM)이 적용된 한글 문서입니다.', 'UNREADABLE');
  return { locked: Boolean(flags & 0b100) }; // 배포용 문서는 읽을 수만 있다
}

/**
 * → { units, paras, fixable, locked }. paras = 한글 문서의 모든 문단, locked = 고칠 수 없는 배포용 문서
 * @param convertHwp async (HWP 내용) => HWPX 내용
 */
export async function readUnits(bytes, name, convertHwp) {
  const ext = path.extname(name).toLowerCase();
  const hangul = ext === '.hwp' || ext === '.hwpx';
  let locked = false;
  if (hangul && isHwpBinary(bytes)) {
    ({ locked } = assertOpenableHwp(bytes));
    try {
      bytes = await convertHwp(bytes);
    } catch (err) {
      throw fault(422, `HWP를 읽으려면 한글로 변환해야 하는데 실패했습니다. ${err.message}`, 'UNREADABLE');
    }
  }
  const out = await runWorker({ kind: 'read', bytes, name, ext });
  return { ...out, fixable: hangul && !locked, locked };
}

/** 문단 하나의 글을 바꾼다. target = { ref, paraText, start, before } → { bytes, ref, paraText, start } */
export const editHwpx = (bytes, target, after) => runWorker({ kind: 'edit', bytes, target, after }, { heapMb: EDIT_HEAP_MB, timeoutMs: EDIT_TIMEOUT_MS });

/** 같은 폴더에 다 쓴 뒤 이름을 바꿔 넣는다. 도중에 멈춰도 원본이 반만 써진 채 남지 않는다 */
export function replaceFile(full, bytes) {
  const tmp = path.join(path.dirname(full), `~${crypto.randomBytes(4).toString('hex')}_${path.basename(full)}.tmp`);
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx' });
    fs.renameSync(tmp, full);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    if (['EBUSY', 'EPERM', 'EACCES', 'EROFS'].includes(err.code)) {
      throw fault(423, '파일에 쓸 수 없습니다. 다른 프로그램에서 열려 있으면 닫고, 읽기 전용 파일인지 확인해 주세요.');
    }
    throw fault(500, `파일을 저장하지 못했습니다: ${err.code || err.message}`);
  }
}
