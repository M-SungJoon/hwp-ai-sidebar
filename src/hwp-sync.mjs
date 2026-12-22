// 문서 엔진의 내용을 한글 창에 맞추는 상태 관리.
//
// 한글에 지금 들어 있는 텍스트(mirror)를 기억해 두고, 반영할 때마다 엔진 문서와 비교해 다른 부분만 보낸다.
// 그래서 앞선 반영이 실패했거나 일부만 됐어도 다음 반영·재시도 때 빠진 것만 다시 보내고,
// 이미 들어간 것은 다시 보내지 않는다.

import { planHwpPatches, applyItemsToMirror } from './hwp-patch-plan.mjs';

const RESYNC = '문서를 [다시 불러오기] 한 뒤 다시 반영해 주세요.';

function fail(message, code) {
  const err = new Error(message);
  err.status = 409;
  err.code = code;
  return err;
}

const toParagraphs = (list) => list.map((p) => ({ ref: String(p?.ref || ''), text: String(p?.text ?? '') }));
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * @param loadCore  (docId) => { paragraphs, nonText: 반영된 비텍스트 제안 번호[], memoIds }
 * @param bridge    { patch({patches,target,...}), apply({target,...}), docState(target) }
 * @param buildPlan 위치 탐색 계획 함수
 * @param persist   (state|null) => void. 미반영 내용이 있는 동안만 상태를 받고, 없어지면 null 을 받는다
 */
export function createHwpSync({ loadCore, bridge, buildPlan, persist = () => {}, lateWaitMs = 5000 }) {
  let st = null;
  let queue = Promise.resolve();

  /** 불러오기와 반영이 겹치지 않도록 한 번에 하나씩 실행 */
  function exclusive(fn) {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  }

  async function readCore(docId) {
    const core = await loadCore(docId);
    return { ...core, paragraphs: toParagraphs(core.paragraphs) };
  }

  /** 한글에서 막 불러온 상태를 기준으로 삼는다 */
  async function begin({ docId, target, textHash = '', formatHash = '', clean = false }) {
    clear();
    const core = await readCore(docId);
    st = {
      docId,
      target,
      mirror: core.paragraphs,
      nonText: core.nonText,
      memoIds: core.memoIds,
      textHash,
      formatHash, // 서식까지 포함한 지문. 큰 문서는 빈 문자열
      clean,
      ops: [],
      userEdited: false, // 불러온 뒤 한글에서 직접 고친 내용이 있음
      tracked: false, // 변경추적본을 넣은 상태라 텍스트 비교가 맞지 않음
      unverified: false, // 오류로 끝나 어디까지 들어갔는지 모름
      inFlight: null, // 시간 초과 뒤에도 한글에서 진행 중인 작업
      pending: null,
    };
  }

  function clear() {
    st = null;
    persist(null);
  }

  /** 프로그램이 꺼져도 미반영 내용을 잃지 않도록 저장한다. busy 는 한글 명령을 보내기 직전 */
  function save(cur, busy = false) {
    if (st !== cur) return;
    if (!busy && !cur.pending && !cur.inFlight && !cur.unverified) return persist(null);
    const { inFlight, pending, ...rest } = cur;
    persist({ ...rest, pids: pending?.pids || cur.ops.map((op) => op.pid) });
  }

  /** 지난 실행에서 남은 상태를 되살린다. 그 사이 한글이 바뀌었을 수 있어 첫 반영 때 텍스트를 대조한다 */
  function restore(saved) {
    st = { ...saved, unverified: true, inFlight: null, pending: null };
    setPending(st, '지난 실행에서 한글에 적용되지 않은 수정이 남아 있습니다.', saved.pids || []);
  }

  function setPending(cur, message, pids) {
    const list = [...new Set(pids.filter((x) => x != null))];
    const names = list.length ? ` (제안 ${list.map((pid) => `#${pid}`).join(', ')})` : '';
    cur.pending = { message: `${message}${names}`, pids: list, at: Date.now() };
  }

  function absorbPatch(cur, items, res) {
    const done = [];
    const missed = [];
    items.forEach((it, i) => (res.results?.[i]?.ok ? done : missed).push(it));
    cur.mirror = applyItemsToMirror(cur.mirror, done);
    if (cur.textHash && res.hashBefore && res.hashBefore !== cur.textHash) cur.userEdited = true;
    if (cur.formatHash && res.formatBefore && res.formatBefore !== cur.formatHash) cur.userEdited = true;
    // 치환 전 서식을 대조하지 못했으면 치환 뒤 지문도 기준으로 쓸 수 없다
    cur.formatHash = cur.formatHash && res.formatBefore ? res.formatHash || '' : '';
    cur.textHash = res.textHash || '';
    if (done.length) cur.clean = false;
    cur.ops = missed.flatMap((it) => it.ops);
    cur.pending = null;
    if (missed.length) {
      const pids = cur.ops.map((op) => op.pid);
      setPending(cur, `한글에서 위치를 정확히 확인하지 못해 ${missed.length}곳을 바꾸지 않았습니다.`, pids);
    }
    return { ...res, appliedCount: done.length, failedCount: missed.length };
  }

  function absorbFull(cur, core, { mode, kind }, res) {
    Object.assign(cur, {
      mirror: core.paragraphs,
      nonText: core.nonText,
      memoIds: core.memoIds,
      textHash: res.textHash || '',
      formatHash: res.formatHash || '',
      clean: mode === 'reload',
      tracked: kind === 'tracked',
      userEdited: false,
      ops: [],
      pending: null,
    });
    return res;
  }

  /** 한글 명령을 실행하고, 실패·시간 초과 때 실제로 무엇이 바뀌었는지 놓치지 않게 기록한다 */
  async function run(cur, command, absorb) {
    const noteError = (err) => {
      if (err.code === 'HWP_EDITED') cur.userEdited = true;
      else if (!['HWP_EXPIRED', 'HWP_CONFIRM', 'HWP_REOPENED'].includes(err.code)) cur.unverified = true;
    };
    save(cur, true);
    try {
      return absorb(await command());
    } catch (err) {
      if (err.code === 'HWP_TIMEOUT' && err.late) {
        cur.inFlight = err.late.then(absorb, noteError).finally(() => {
          cur.inFlight = null;
          save(cur);
        });
      } else {
        noteError(err);
      }
      if (!err.status) err.status = 409;
      throw err;
    }
  }

  async function settle(cur) {
    if (cur.inFlight) {
      let timer;
      await Promise.race([cur.inFlight, new Promise((r) => { timer = setTimeout(r, lateWaitMs); })]);
      clearTimeout(timer);
      if (cur.inFlight) throw fail('한글이 이전 반영을 아직 처리하고 있습니다. 한글에 열린 승인창이나 대화상자를 닫고 잠시 뒤 다시 시도해 주세요.', 'HWP_BUSY');
    }
    if (cur.unverified) {
      const now = await bridge.docState(cur.target);
      if (!cur.textHash || now.textHash !== cur.textHash) {
        throw fail(`이전 반영이 중간에 끊겨 한글에 어디까지 들어갔는지 확인할 수 없습니다. 중복 반영을 막기 위해 중단했습니다. ${RESYNC}`, 'HWP_UNVERIFIED');
      }
      cur.unverified = false;
    }
  }

  /**
   * @param patches 이번에 반영한 제안 [{pid, ref, find, replace}] (재시도면 비움)
   * @param allowOverwrite 서식 변경 여부를 확인할 수 없어도 본문 전체를 바꾸는 데 사용자가 동의함
   * @param prepareFull () => 전체 반영에 필요한 옵션 { inPath, locate }
   */
  async function push({ docId, patches = [], mode = 'replace', kind = 'working', backup = {}, allowOverwrite = false, prepareFull }) {
    const cur = st;
    if (!cur || cur.docId !== docId) throw fail(`한글에서 불러온 문서가 아니어서 반영할 수 없습니다. ${RESYNC}`, 'HWP_NOT_SYNCED');
    for (const p of patches) {
      if (!p || p.nonText || !p.ref || typeof p.find !== 'string' || typeof p.replace !== 'string') continue;
      cur.ops.push({ pid: p.pid ?? null, ref: String(p.ref), find: p.find, replace: p.replace });
    }

    try {
      await settle(cur);
      const core = await readCore(docId);
      let full = mode === 'reload' || kind === 'tracked' || cur.tracked
        || !sameSet(core.nonText, cur.nonText)
        || cur.memoIds.some((id) => !core.memoIds.includes(id));
      let items = [];
      if (!full) {
        const plan = planHwpPatches({ mirror: cur.mirror, core: core.paragraphs, ops: cur.ops, buildPlan });
        full = plan.needsFull;
        items = plan.items;
      }

      if (full) {
        if (cur.userEdited) {
          throw fail(`불러온 뒤 한글에서 직접 수정한 내용이 있어, 덮어쓰지 않도록 본문 전체 반영을 중단했습니다. ${RESYNC}`, 'HWP_EDITED');
        }
        if (!cur.clean && !cur.formatHash && !allowOverwrite) {
          throw fail('본문 전체를 바꾸는 반영입니다. 한글에서 직접 바꾼 서식이 있으면 되돌아가므로 확인이 필요합니다.', 'HWP_CONFIRM');
        }
        const extra = await prepareFull();
        return await run(cur, () => bridge.apply({
          ...extra, ...backup, mode, target: cur.target, expectedTextHash: cur.textHash,
          ...(allowOverwrite ? {} : { expectedFormatHash: cur.formatHash, expectedClean: cur.clean }),
        }), (res) => absorbFull(cur, core, { mode, kind }, res));
      }

      if (!items.length) {
        cur.ops = [];
        cur.pending = null;
        return { ok: true, mode: 'patch-text', appliedCount: 0, failedCount: 0 };
      }
      const res = await run(cur, () => bridge.patch({
        ...backup,
        target: cur.target,
        expectedTextHash: cur.textHash,
        patches: items.map(({ ops, index, pos, ref, ...rest }) => rest),
      }), (r) => absorbPatch(cur, items, r));
      if (!res.appliedCount) throw fail(`한글에서 위치를 정확히 확인하지 못해 ${res.failedCount}곳을 바꾸지 않았습니다.`, 'HWP_NOT_FOUND');
      return res;
    } catch (err) {
      if (err.code !== 'HWP_NOT_FOUND') setPending(cur, err.message, cur.ops.map((op) => op.pid));
      throw err;
    } finally {
      save(cur);
    }
  }

  return {
    exclusive,
    begin,
    push: (args) => exclusive(() => push(args)),
    clear,
    restore,
    setHwnd(hwnd) { if (st && hwnd) st.target = { ...st.target, hwnd }; },
    get pending() { return st?.pending || null; },
    get docId() { return st?.docId || null; },
  };
}
