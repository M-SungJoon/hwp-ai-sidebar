// 다중파일 모드: 폴더에서 고른 파일들을 서로 대조하고, 사용자가 고른 곳만 한글 파일(HWPX·HWP)에 반영한다.
// 검토와 위치 보기는 파일을 읽기만 한다. 파일을 바꾸는 것은 fix·undo 뿐이고, 바꾸기 전에 백업을 남긴다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { editHwpx, hashOf, isHwpBinary, listFolder, readBytes, readUnits, replaceFile, resolveInside, resolveRoot } from './multi-files.mjs';
import { patchEntry, selectEntry } from './multi-hangul.mjs';
import { FINDINGS_SCHEMA, REVIEW_SYSTEM, buildReviewPrompt, evidenceSpot, fixSuggestions, oneLine, onlyChanged, parseFindings, planEdit, pickUnits, verifyFindings } from './multi-units.mjs';

export const MAX_FILES = 20;
const MAX_INSTRUCTION = 2000;
const MAX_FIX_CHARS = 2000;

const fault = (status, message, code, extra = {}) => Object.assign(new Error(message), { status, ...(code ? { code } : {}), ...extra });
const pathKey = (p) => path.resolve(p).toLowerCase();
const two = (n) => String(n).padStart(2, '0');
const stampOf = (d) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}_${String(d.getMilliseconds()).padStart(3, '0')}`;

/**
 * @param askAi (요청) => 답 글
 * @param hangul 한글로 하는 일(multi-hangul.mjs 의 createMultiHangul)
 * @param companyOf (provider) => 글을 받는 회사 이름
 */
export function createMultiReview({ stateFile, backupDir, askAi, hangul, companyOf, exceptions = () => '', maxChars }) {
  let saved = { root: '', files: [], ack: {}, review: null };
  try { saved = { ...saved, ...JSON.parse(fs.readFileSync(stateFile, 'utf-8')) }; } catch { /* 처음이거나 깨진 기록 */ }
  const loaded = new Map(); // rel → { status, sig, units, paras, fixable, locked, error }
  const inFlight = new Map(); // 읽는 중인 파일. 목록 읽기와 검토가 겹쳐도 HWP 를 두 번 변환하지 않는다
  let run = null;
  let pendingTransfer = null;
  let writing = Promise.resolve();

  function persist() {
    fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(saved), 'utf-8');
    fs.renameSync(`${stateFile}.tmp`, stateFile);
  }

  const busy = () => run?.status === 'running';
  const assertIdle = () => { if (busy()) throw fault(409, '검토하는 동안에는 바꿀 수 없습니다. 끝난 뒤 다시 하거나 검토를 취소해 주세요.', 'BUSY'); };

  /** 파일 하나를 읽어 둔다. 읽은 뒤 바뀌지 않았으면 다시 읽지 않는다 */
  async function load(root, file) {
    try {
      const at = resolveInside(root, file.rel);
      const sig = `${at.full}:${at.size}:${at.mtimeMs}`;
      const old = loaded.get(file.rel);
      if (old?.status === 'ok' && old.sig === sig) return old;
      if (!inFlight.has(sig)) {
        const reading = readUnits(readBytes(at.full), file.name, hangul.convert);
        inFlight.set(sig, reading);
        reading.catch(() => {}).finally(() => inFlight.delete(sig));
      }
      const doc = await inFlight.get(sig);
      const { units } = doc;
      const next = { status: 'ok', sig, ...doc, full: at.full, chars: units.reduce((n, u) => n + u.text.length, 0) };
      if (saved.root === root) loaded.set(file.rel, next);
      return next;
    } catch (err) {
      const next = { status: 'error', error: err.message };
      if (saved.root === root) loaded.set(file.rel, next);
      return next;
    }
  }

  async function loadAll() {
    const { root, files } = saved;
    for (const f of files) {
      if (saved.root !== root) return;
      if (saved.files.includes(f)) await load(root, f);
    }
  }

  // 지난번에 연결한 파일은 다중파일 화면을 처음 열 때 읽는다. 단일파일만 쓰는데 HWP 를 변환하느라 한글을 띄우지 않는다
  let resumed = false;
  function sameSelection(review) {
    const paths = new Set([...review.files, ...review.skipped].map((f) => f.rel));
    return review.root === saved.root && paths.size === saved.files.length && saved.files.every((f) => paths.has(f.rel));
  }

  function view() {
    if (!resumed) { resumed = true; loadAll(); }
    const review = saved.review;
    const nameOf = (id) => review.files.find((f) => f.id === id)?.name || '';
    return {
      root: saved.root,
      maxFiles: MAX_FILES,
      files: saved.files.map(({ rel, name, ext }) => {
        const l = loaded.get(rel);
        return { rel, name, ext, status: l?.status || 'reading', error: l?.error || '', chars: l?.chars || 0, fixable: Boolean(l?.fixable) };
      }),
      run: run && { status: run.status, startedAt: run.startedAt, error: run.error, code: run.code, provider: run.provider, fileCount: run.fileCount },
      review: review && {
        previous: !sameSelection(review),
        id: review.id, at: review.at, root: review.root, provider: review.provider, more: review.more, dropped: review.dropped, skipped: review.skipped,
        files: review.files,
        findings: review.findings.map((f) => ({
          id: f.id, kind: f.kind, category: f.category, title: f.title, reason: f.reason, done: Boolean(f.done),
          evidence: f.evidence.map((e, i) => ({
            fileId: e.fileId, name: nameOf(e.fileId), label: e.label, quote: e.quote, value: e.value, valueStart: e.valueStart,
            original: e.edit?.text || '',
            suggestions: fixSuggestions(f, i, nameOf),
            applied: e.applied ? { at: e.applied.at, text: e.applied.text, value: e.applied.value ?? null } : null,
          })),
        })),
      },
    };
  }

  async function scan(input) {
    const list = await listFolder(resolveRoot(input));
    if (!list.files.length) throw fault(404, '이 폴더와 하위 폴더에 읽을 수 있는 문서가 없습니다. 한글·PDF·워드·엑셀·파워포인트·텍스트 파일을 지원합니다.');
    return list;
  }

  /** 연결할 파일 전체를 정한다. 빠진 파일은 연결이 풀린다 */
  function link(input, rels) {
    assertIdle();
    const list = [...new Set((Array.isArray(rels) ? rels : []).map((r) => String(r || '').replace(/\\/g, '/')))].filter(Boolean);
    if (list.length > MAX_FILES) throw fault(400, `한 번에 ${MAX_FILES}개까지 연결할 수 있습니다. 지금 ${list.length}개를 골랐습니다.`);
    const root = list.length || input ? resolveRoot(input) : saved.root;
    for (const rel of list) {
      // 폴더 밖을 가리키는 요청은 통째로 거절하고, 그 밖의 문제는 목록에서 파일별로 알린다
      try { resolveInside(root, rel); } catch (err) { if (err.status === 403) throw err; }
    }
    pendingTransfer = null;
    if (root !== saved.root) loaded.clear();
    const old = new Map(root === saved.root ? saved.files.map((f) => [f.rel, f]) : []);
    resumed = true;
    saved.root = root;
    saved.files = list.map((rel) => old.get(rel) || { rel, name: path.posix.basename(rel), ext: path.extname(rel).toLowerCase() });
    for (const rel of [...loaded.keys()]) if (!list.includes(rel)) loaded.delete(rel);
    // 읽지 못한 파일은 다시 골랐을 때 다시 읽어 본다
    for (const [rel, l] of loaded) if (l.status === 'error') loaded.delete(rel);
    persist();
    loadAll();
    return view();
  }

  async function start({ provider, model = '', effort = '', cliPath = '', instruction = '', acknowledge }) {
    assertIdle();
    const mine = { status: 'running', startedAt: new Date().toISOString(), provider, error: '', code: '', fileCount: 0, abort: new AbortController() };
    const previous = run;
    run = mine;
    try {
      const { root } = saved;
      const all = [];
      for (const f of saved.files) all.push({ f, l: await load(root, f) });
      const ready = all.filter((x) => x.l.status === 'ok');
      const skipped = all.filter((x) => x.l.status !== 'ok').map((x) => ({ rel: x.f.rel, name: x.f.name, error: x.l.error }));
      if (ready.length < 2) throw fault(400, '서로 대조하려면 읽을 수 있는 파일이 두 개 이상 필요합니다.');

      // 이 AI 회사로 처음 나가는 파일이 있으면 무엇이 나가는지 보여 주고 확인받는다
      const company = companyOf(provider);
      const known = new Set(saved.ack[provider] || []);
      const fresh = ready.filter((x) => !known.has(pathKey(x.l.full)));
      // 확인창을 열 때의 전송 대상 전체를 기억한다. 같은 상대경로라도 다른 폴더의 파일은 별도 확인한다.
      const scope = JSON.stringify([provider, root, ready.map(({ f, l }) => [f.rel, l.full])]);
      const confirmed = pendingTransfer && pendingTransfer.id === acknowledge && pendingTransfer.scope === scope;
      pendingTransfer = null;
      if (!confirmed && (fresh.length || acknowledge != null)) {
        pendingTransfer = { id: crypto.randomUUID(), scope };
        throw fault(409, `검토를 요청하면 아래 파일의 내용이 인터넷을 통해 ${company}에 전송됩니다. 외부로 보내도 되는 문서인지 확인해 주세요.`, 'AI_TRANSFER_NOTICE', {
          payload: {
            provider, company, root, confirmationId: pendingTransfer.id,
            files: fresh.map((x) => ({ rel: x.f.rel, name: x.f.name })),
            targets: ready.map(({ f }) => f.rel), alreadySent: ready.length - fresh.length,
          },
        });
      }
      if (mine.abort.signal.aborted) throw fault(409, '검토를 취소했습니다.', 'ABORTED');
      if (fresh.length) {
        saved.ack = { ...saved.ack, [provider]: [...known, ...fresh.map((x) => pathKey(x.l.full))].slice(-500) };
        persist();
      }

      const files = pickUnits(ready.map(({ f, l }, i) => ({ id: `F${i + 1}`, ...f, units: l.units, fixable: l.fixable, locked: l.locked })), maxChars);
      mine.fileCount = files.length;
      mine.done = execute(mine, { root, files, skipped, provider, model, effort, cliPath, instruction: String(instruction || '').trim().slice(0, MAX_INSTRUCTION) });
    } catch (err) {
      run = previous;
      throw err;
    }
    return view();
  }

  async function execute(mine, { root, files, skipped, provider, model, effort, cliPath, instruction }) {
    try {
      const prompt = buildReviewPrompt(files, { tag: crypto.randomBytes(6).toString('hex'), instruction, exceptions: exceptions() });
      const answer = await askAi({ provider, model, effort, cliPath, system: REVIEW_SYSTEM, prompt, schema: FINDINGS_SCHEMA, signal: mine.abort.signal });
      if (mine.abort.signal.aborted) throw fault(409, '검토를 취소했습니다.', 'ABORTED');
      const { findings, more } = parseFindings(answer);
      const checked = verifyFindings(findings, files);
      saved.review = {
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        root,
        provider,
        more: more || findings.length > checked.findings.length + checked.dropped,
        dropped: checked.dropped,
        skipped,
        files: files.map(({ id, rel, name, ext, fixable, locked, partial, percent, lastLabel }) => ({ id, rel, name, ext, fixable, locked, partial, percent, lastLabel })),
        findings: checked.findings.map((f, i) => ({ id: i + 1, ...f })),
      };
      persist();
      mine.status = 'done';
    } catch (err) {
      mine.status = err.code === 'ABORTED' ? 'cancelled' : 'failed';
      mine.error = err.message;
      mine.code = err.code || '';
      if (mine.status === 'failed') console.error(`[multi] 검토 실패 (${mine.code || '?'})`);
    }
  }

  function cancel() {
    if (busy()) {
      run.abort.abort();
      run.status = 'cancelled';
    }
    return view();
  }

  function dismissRun() {
    if (!busy()) run = null;
    return view();
  }

  function pick({ reviewId, findingId, index }) {
    const { review } = saved;
    if (!review || review.id !== reviewId) throw fault(409, '검토 결과가 바뀌었습니다. 새 결과에서 다시 골라 주세요.', 'STALE_REVIEW');
    const finding = review.findings.find((f) => f.id === Number(findingId));
    const evidence = finding?.evidence[Number(index)];
    if (!evidence) throw fault(404, '고칠 항목을 찾을 수 없습니다.');
    return { evidence, file: review.files.find((f) => f.id === evidence.fileId), root: review.root };
  }

  /**
   * 이 파일이 열린 한글 창. 열려 있지 않으면 null.
   * 한글에 열린 파일을 밖에서 바꾸면 한글이 저장할 때 덮어써 고친 내용이 사라지므로, 열려 있으면 그 창에서 고친다
   */
  async function windowOf(full, name) {
    let inst = null;
    let open;
    try {
      open = await hangul.openDocs();
      if (open.paths.some((p) => p && pathKey(p) === pathKey(full))) inst = await hangul.focus(full);
    } catch {
      throw fault(409, '한글에서 이 파일이 열려 있는지 확인하지 못했습니다. 한글에 안내창이 떠 있으면 닫고 다시 시도해 주세요.', 'HWP_UNKNOWN');
    }
    if (inst?.isModified) throw fault(409, `한글에서 "${name}"에 저장하지 않은 수정이 있습니다. 한글에서 저장한 뒤 다시 시도해 주세요.`, 'HWP_MODIFIED');
    if (!inst && [...open.paths.filter(Boolean).filter((p) => pathKey(p) === pathKey(full)), ...open.titles.filter((t) => t.toLowerCase().includes(name.toLowerCase()))].length) {
      throw fault(409, `한글에서 "${name}" 파일이 열려 있지만 연결하지 못했습니다. 한글에서 저장하고 닫은 뒤 다시 시도해 주세요.`, 'FILE_OPEN');
    }
    return inst;
  }

  /** 읽어 둔 문서. 파일이 그사이 바뀌었으면 다시 읽는다 */
  async function docOf(root, file) {
    const doc = await load(root, file);
    if (doc.status !== 'ok') throw fault(422, doc.error);
    return doc;
  }

  /** 문단 하나의 글을 바꿔 파일에 쓴다. target = { ref, paraText, start, before } */
  async function edit({ at, root, file, inst }, target, text) {
    const before = readBytes(at.full);
    if (!inst && !isHwpBinary(before)) {
      const { bytes, ...place } = await editHwpx(before, target, text);
      const backupPath = backup(at.full, before);
      writeBack(at, root, file.rel, bytes);
      return { ...place, backupPath, hashBefore: hashOf(before), hashAfter: hashOf(bytes) };
    }
    const { paras } = await docOf(root, file);
    const { index, start, next } = planEdit(paras, target, text);
    const entry = patchEntry(paras, index, next);
    let backupPath;
    let after;
    if (inst) {
      backupPath = backup(at.full, before);
      await hangul.patchOpen(inst, entry);
      if (!onlyChanged(paras, (await docOf(root, file)).paras, index, next)) {
        throw fault(409, `한글 창에서 고친 결과가 예상과 다릅니다. 한글에서 확인해 주세요. 고치기 전 파일: ${backupPath}`, 'EDIT_FAILED');
      }
      after = readBytes(at.full);
    } else {
      const made = await hangul.patch(before, entry);
      if (!onlyChanged(paras, (await readUnits(made.hwpx, 'check.hwpx')).paras, index, next)) {
        throw fault(409, '고친 결과가 예상과 달라 파일을 바꾸지 않았습니다. 한글에서 직접 고쳐 주세요.', 'EDIT_FAILED');
      }
      backupPath = backup(at.full, before);
      after = made.hwp;
      writeBack(at, root, file.rel, after);
    }
    return { ref: paras[index].ref, paraText: oneLine(next), start, backupPath, hashBefore: hashOf(before), hashAfter: hashOf(after) };
  }

  function backup(full, bytes) {
    fs.mkdirSync(backupDir, { recursive: true });
    const ext = path.extname(full);
    const to = path.join(backupDir, `${path.basename(full, ext)}_backup_${stampOf(new Date())}${ext}`);
    fs.writeFileSync(to, bytes, { flag: 'wx' });
    return to;
  }

  /** 읽은 뒤 바꾸기까지 사이에 다른 프로그램이 저장했으면 덮어쓰지 않는다 */
  function writeBack(at, root, rel, bytes) {
    const now = resolveInside(root, rel);
    if (now.full !== at.full || now.size !== at.size || now.mtimeMs !== at.mtimeMs) {
      throw fault(409, '그사이 파일이 바뀌어 반영하지 않았습니다. 다시 시도해 주세요.', 'MOVED');
    }
    replaceFile(at.full, bytes);
  }

  /** 파일을 바꾸는 일은 하나씩 차례로 한다 */
  function exclusive(fn) {
    const next = writing.then(fn, fn);
    writing = next.catch(() => {});
    return next;
  }

  function pickForWrite(req) {
    const target = pick(req);
    if (!sameSelection(saved.review) && req.confirmedRoot !== target.root) {
      throw fault(409, '연결한 파일이 달라졌습니다. 이전 검토 폴더를 확인해 주세요.', 'PREVIOUS_REVIEW');
    }
    return target;
  }

  const fix = (req) => exclusive(async () => {
    assertIdle();
    const { evidence, file, root } = pickForWrite(req);
    if (evidence.applied) throw fault(409, '이미 반영한 항목입니다.');
    if (!evidence.edit) throw fault(400, file.fixable ? '여러 문단에 걸친 글이라 바로 고칠 수 없습니다. 한글에서 직접 고쳐 주세요.'
      : file.locked ? '배포용 문서라 고칠 수 없습니다.'
        : file.ext === '.hwp' ? '다시 검토하면 HWP 파일도 바로 고칠 수 있습니다.' : '한글 파일(HWPX·HWP)만 바로 고칠 수 있습니다.');
    const text = oneLine(req.text).trim();
    if (!text) throw fault(400, '고칠 문구를 입력해 주세요.');
    if (text.length > MAX_FIX_CHARS) throw fault(400, `고칠 문구는 ${MAX_FIX_CHARS}자까지 입력할 수 있습니다.`);
    if (text === evidence.edit.text) throw fault(400, '원문과 같습니다. 고칠 문구를 바꿔 주세요.');
    const at = resolveInside(root, file.rel);
    const inst = await windowOf(at.full, file.name);
    const { ref, paraText, start, text: original } = evidence.edit;
    const finding = saved.review.findings.find((f) => f.id === Number(req.findingId));
    const candidate = fixSuggestions(finding, Number(req.index)).find((s) => s.text === text);
    const done = await edit({ at, root, file, inst }, { ref, paraText, start, before: original }, text);
    evidence.applied = { at: new Date().toISOString(), text, value: candidate?.value ?? null, ...done };
    persist();
    return { backupPath: done.backupPath, view: view() };
  });

  const undo = (req) => exclusive(async () => {
    assertIdle();
    const { evidence, file, root } = pickForWrite(req);
    const { applied } = evidence;
    if (!applied) throw fault(409, '반영하지 않은 항목입니다.');
    const at = resolveInside(root, file.rel);
    const inst = await windowOf(at.full, file.name);
    // 닫힌 파일이 반영한 뒤 그대로면 백업을 그대로 돌려놓고, 그 뒤 다른 곳이 바뀌었으면 이 문구만 되돌린다
    let restored = null;
    if (!inst && hashOf(readBytes(at.full)) === applied.hashAfter) {
      try { restored = fs.readFileSync(applied.backupPath); } catch { /* 백업을 정리했으면 아래로 */ }
      if (restored && hashOf(restored) !== applied.hashBefore) restored = null;
    }
    if (restored) writeBack(at, root, file.rel, restored);
    else await edit({ at, root, file, inst }, { ref: applied.ref, paraText: applied.paraText, start: applied.start, before: applied.text }, evidence.edit.text);
    evidence.applied = null;
    persist();
    return { view: view() };
  });

  /** 근거의 위치를 한글에서 보여 준다. 열려 있지 않으면 연다. 파일은 바꾸지 않는다 */
  const locate = (req) => exclusive(async () => {
    const { evidence, file, root } = pick(req);
    if (!['.hwp', '.hwpx'].includes(file.ext)) throw fault(400, '한글 파일만 한글에서 위치를 볼 수 있습니다.');
    const at = resolveInside(root, file.rel);
    const doc = await docOf(root, file);
    const spot = evidenceSpot(doc, evidence);
    const entry = spot && selectEntry(doc.paras, spot);
    const inst = await hangul.show(at.full);
    return { found: Boolean(entry) && await hangul.select(inst, entry) };
  });

  function setDone({ reviewId, findingId, done }) {
    assertIdle();
    const finding = saved.review?.id === reviewId && saved.review.findings.find((f) => f.id === Number(findingId));
    if (!finding) throw fault(409, '검토 결과가 바뀌었습니다. 새 결과에서 다시 골라 주세요.', 'STALE_REVIEW');
    finding.done = done === true;
    persist();
    return view();
  }

  return {
    view, scan, link, start, cancel, dismissRun, fix, undo, locate, setDone,
    /** 진행 중인 검토가 끝나기를 기다린다 */
    settled: () => run?.done,
    async stop() { cancel(); await Promise.allSettled([run?.done, writing]); },
  };
}
