// 문서 엔진의 내용을 한글 창에 맞추는 상태 관리.
//
// 한글에 지금 들어 있는 텍스트(mirror)를 기억해 두고, 반영할 때마다 엔진 문서와 비교해 다른 부분만 보낸다.
// 그래서 앞선 반영이 실패했거나 일부만 됐어도 다음 반영·재시도 때 빠진 것만 다시 보내고,
// 이미 들어간 것은 다시 보내지 않는다.

import { planHwpPatches, applyItemsToMirror } from './hwp-patch-plan.mjs';
import { marksToDrop, marksAfterPatch, marksAfterFull, matchFound, planMarks, splitMark } from './highlights.mjs';

const RESYNC = '문서를 [다시 불러오기] 한 뒤 다시 반영해 주세요.';
const EDITED = '불러온 뒤 한글에서 직접 고친 내용을 덮어쓰지 않으려고, 본문 전체를 바꿔야 하는 수정은 넣지 않았습니다.';

function fail(message, code) {
  const err = new Error(message);
  err.status = 409;
  err.code = code;
  return err;
}

const toParagraphs = (list) => list.map((p) => ({ ref: String(p?.ref || ''), text: String(p?.text ?? '') }));
const missingNonText = (cur, core) => core.nonText.filter((pid) => !cur.nonText.includes(pid));
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * @param loadCore  (docId) => { paragraphs, nonText: 반영된 비텍스트 제안 번호[], memoIds, owners: 제안이 만든 문단, notes: Map(제안 번호 → 메모 글) }
 * @param bridge    { patch({patches,target,...}), apply({target,...}), docState(target), mark({marks,erase,target}) }
 * @param buildPlan 위치 탐색 계획 함수
 * @param persist   (state|null) => void. 미반영 내용이 있는 동안만 상태를 받고, 없어지면 null 을 받는다
 * @param highlights { get(docId), set(docId, marks) } 형광펜과 메모로 표시한 곳의 기록
 */
export function createHwpSync({ loadCore, bridge, buildPlan, persist = () => {}, highlights = { get: () => [], set() {} }, lateWaitMs = 5000 }) {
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

  /** 한글에서 막 불러온 상태를 기준으로 삼는다. found = 불러온 파일에 남아 있던 형광펜과 메모 */
  async function begin({ docId, target, textHash = '', formatHash = '', clean = false, found = [] }) {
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
      marks: matchFound(found, core.paragraphs, highlights.get(docId)), // 한글에 해 둔 표시(형광펜·메모)
      toPaint: [], // 아직 하지 않은 표시
      highlight: false,
      memo: false,
      undone: [], // 이번에 되돌리는 제안
      userEdited: false, // 불러온 뒤 한글에서 직접 고친 내용이 있음
      tracked: false, // 변경추적본을 넣은 상태라 텍스트 비교가 맞지 않음
      unverified: false, // 오류로 끝나 어디까지 들어갔는지 모름
      inFlight: null, // 시간 초과 뒤에도 한글에서 진행 중인 작업
      pending: null,
    };
    highlights.set(docId, st.marks);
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
    st = { marks: [], toPaint: [], undone: [], ...saved, unverified: true, inFlight: null, pending: null };
    setPending(st, '지난 실행에서 한글에 적용되지 않은 수정이 남아 있습니다.', saved.pids || []);
  }

  function setPending(cur, message, pids) {
    const list = [...new Set(pids.filter((x) => x != null))];
    const names = list.length ? ` (제안 ${list.map((pid) => `#${pid}`).join(', ')})` : '';
    cur.pending = { message: `${message}${names}`, pids: list, at: Date.now() };
  }

  /** rest = 본문 전체를 바꿔야 해서 보내지 않은 것 { ops, pids, why } */
  function absorbPatch(cur, items, res, rest = null, { memoNotes, dropped = [] } = {}) {
    const done = [];
    const missed = [];
    items.forEach((it, i) => (res.results?.[i]?.ok ? done : missed).push(it));
    const next = applyItemsToMirror(cur.mirror, done);
    const { kept, fresh } = marksAfterPatch({ marks: cur.marks, items: done, next, highlight: cur.highlight, memo: cur.memo, notes: memoNotes, dropped });
    cur.mirror = next;
    cur.marks = kept;
    cur.toPaint = fresh;
    if (cur.textHash && res.hashBefore && res.hashBefore !== cur.textHash) cur.userEdited = true;
    if (cur.formatHash && res.formatBefore && res.formatBefore !== cur.formatHash) cur.userEdited = true;
    // 치환 전 서식을 대조하지 못했으면 치환 뒤 지문도 기준으로 쓸 수 없다
    cur.formatHash = cur.formatHash && res.formatBefore ? res.formatHash || '' : '';
    cur.textHash = res.textHash || '';
    if (done.length) cur.clean = false;
    const missedOps = missed.flatMap((it) => it.ops);
    cur.ops = [...(rest?.ops || []), ...missedOps];
    cur.pending = null;
    const notes = [];
    if (rest) notes.push(rest.why);
    const late = items.filter((_, i) => res.results?.[i]?.reason === 'deadline').length;
    if (missed.length > late) notes.push(`한글에서 위치를 정확히 확인하지 못해 ${missed.length - late}곳을 바꾸지 않았습니다.`);
    if (late) notes.push(`시간이 모자라 ${late}곳은 아직 넣지 못했습니다. [한글에 다시 적용]을 누르면 이어서 넣습니다.`);
    if (notes.length) setPending(cur, notes.join(' '), [...cur.ops.map((op) => op.pid), ...(rest?.pids || [])]);
    return { ...res, appliedCount: done.length, failedCount: missed.length };
  }

  function absorbFull(cur, core, { mode, kind }, res) {
    const pids = new Set([...core.nonText.filter((pid) => !cur.nonText.includes(pid)), ...cur.ops.filter((op) => !op.undo).map((op) => op.pid)]);
    const toPaint = kind === 'tracked' || cur.tracked ? [] : marksAfterFull({
      marks: cur.marks, mirror: cur.mirror, core, ops: cur.ops, pids, undone: new Set(cur.undone), buildPlan, highlight: cur.highlight, memo: cur.memo,
    });
    Object.assign(cur, {
      marks: [],
      toPaint,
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

  /** 다시 불러오기 전에: 엔진에는 있지만 한글에 보내지 못한 것이 확실한 제안 번호 */
  async function unsent(docId) {
    const cur = st;
    if (!cur || cur.docId !== docId || cur.unverified || cur.inFlight) return [];
    const core = await readCore(docId);
    return [...new Set([...(cur.pending?.pids || []), ...missingNonText(cur, core)])];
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

  /** 형광펜과 메모를 넣거나 지운다. 글은 바뀌지 않으므로 실패해도 반영 결과에는 영향이 없다. @returns { done, missed } */
  async function drawMarks(cur, marks, erase) {
    const missed = await sendMarks(cur, marks, erase);
    const done = marks.filter((m) => !missed.includes(m));
    const split = missed.map((mark) => ({ mark, parts: splitMark(mark) })).filter((x) => x.parts.length);
    if (!split.length) return { done, missed };
    const lost = await sendMarks(cur, split.flatMap((x) => x.parts), erase);
    // 나눠 칠한 것은 나눈 채로 기억하고, 지우기는 모두 지웠을 때만 지운 것으로 본다
    const solved = split.filter((x) => (erase ? x.parts.every((p) => !lost.includes(p)) : x.parts.some((p) => !lost.includes(p))));
    return {
      done: [...done, ...solved.flatMap((x) => (erase ? [x.mark] : x.parts.filter((p) => !lost.includes(p))))],
      missed: missed.filter((m) => !solved.some((x) => x.mark === m)),
    };
  }

  async function sendMarks(cur, marks, erase) {
    // 지울 메모는 자리가 아니라 적힌 글로 찾는다
    const byText = erase ? marks.filter((m) => m.memo) : [];
    const { planned, missing } = planMarks(cur.mirror, marks.filter((m) => !byText.includes(m)), buildPlan);
    planned.push(...byText.map((mark) => ({ mark, entry: { memo: mark.memo } })));
    const hasMemo = planned.some((x) => x.entry.memo);
    if (!planned.length) return missing;
    let results = null;
    cur.clean = false; // 형광펜만 바꿔도 한글은 저장하지 않은 문서로 본다
    try {
      const res = await bridge.mark({ target: cur.target, erase, marks: planned.map((x) => x.entry) });
      ({ results } = res);
      if (cur.formatHash && res.formatBefore && res.formatBefore !== cur.formatHash) cur.userEdited = true;
      cur.formatHash = cur.formatHash && res.formatBefore ? res.formatHash || '' : '';
      if (hasMemo) {
        if (cur.textHash && res.hashBefore && res.hashBefore !== cur.textHash) cur.userEdited = true;
        cur.textHash = res.textHash || '';
      }
    } catch (err) {
      cur.formatHash = ''; // 어디까지 칠했는지 몰라 서식 지문을 기준으로 쓸 수 없다
      if (hasMemo) cur.textHash = '';
      console.error(`[hwp-sync] 형광펜·메모 ${erase ? '지우기' : '표시'} 실패:`, err.message);
      // 시간 초과는 한글이 이어서 처리한다
      if (err.code === 'HWP_TIMEOUT') results = planned.map(() => ({ ok: true }));
    }
    if (!erase) planned.forEach((x, i) => { if (results?.[i]?.place) x.mark.place = results[i].place; });
    // 메모를 달거나 지우면 표 칸의 번호가 밀려 적어 둔 자리를 믿을 수 없다. 본문(리스트 0) 문단은 그대로다
    if (hasMemo) for (const m of [...cur.marks, ...marks]) if (m.place && !m.place.startsWith('0/')) delete m.place;
    return [...missing, ...planned.filter((_, i) => !results?.[i]?.ok).map((x) => x.mark)];
  }

  /** 반영이 끝난 뒤 새로 고친 곳을 칠하고 결과에 적는다 */
  async function paint(cur, res) {
    const list = cur.toPaint;
    cur.toPaint = [];
    let missed = [];
    if (list.length) {
      const drawn = await drawMarks(cur, list, false);
      missed = drawn.missed;
      cur.marks = [...cur.marks, ...drawn.done];
    }
    highlights.set(cur.docId, cur.marks);
    const count = (marks, memo) => marks.filter((m) => Boolean(m.memo) === memo).length;
    return {
      ...res,
      highlighted: count(list, false) - count(missed, false),
      highlightMissed: count(missed, false),
      memoed: count(list, true) - count(missed, true),
      memoMissed: count(missed, true),
    };
  }

  /** 표시한 형광펜과 메모를 지운다. pids 가 없으면 모두 */
  async function clearMarks({ docId, pids = null }) {
    const cur = st;
    if (!cur || cur.docId !== docId) throw fail(`한글에서 불러온 문서가 아니어서 표시를 지울 수 없습니다. ${RESYNC}`, 'HWP_NOT_SYNCED');
    if (cur.inFlight) await settle(cur);
    const targets = cur.marks.filter((m) => !pids || pids.includes(m.pid));
    const { missed } = await drawMarks(cur, targets, true);
    cur.marks = cur.marks.filter((m) => !targets.includes(m) || missed.includes(m));
    highlights.set(docId, cur.marks);
    return { cleared: targets.length - missed.length, missed: missed.length };
  }

  async function sendPatches(cur, items, backup, notes, rest) {
    // 되돌리거나 다시 고칠 글의 표시는 먼저 지운다. 나중에 지우면 넓혀 칠한 옆 글자에 남는다
    const undone = new Set(cur.undone);
    const drop = marksToDrop(cur.marks, items, undone);
    if (drop.length) {
      await drawMarks(cur, drop, true);
      cur.marks = cur.marks.filter((m) => !drop.includes(m));
    }
    return paint(cur, await run(cur, () => bridge.patch({
      ...backup,
      target: cur.target,
      expectedTextHash: cur.textHash,
      patches: items.map(({ ops, index, pos, ref, ...item }) => item),
    }), (r) => absorbPatch(cur, items, r, rest, { memoNotes: notes, dropped: drop.filter((m) => !undone.has(m.pid)) })));
  }

  /** 본문 전체를 바꿀 수 없을 때: 글자만 바꿔 넣을 수 있는 수정은 보내고, 나머지만 남겨 어느 제안인지 알린다 */
  async function pushTextOnly(cur, core, backup) {
    const { items, left } = planHwpPatches({ mirror: cur.mirror, core: core.paragraphs, ops: cur.ops, buildPlan, partial: true });
    const why = cur.userEdited ? `${EDITED} ${RESYNC}` : '본문 전체를 바꿔야 하는 수정은 넣지 않았습니다.';
    if (!items.length) throw fail(why, cur.userEdited ? 'HWP_EDITED' : 'HWP_TEXT_ONLY');
    const rest = { ops: left, pids: missingNonText(cur, core), why };
    const res = await sendPatches(cur, items, backup, core.notes, rest);
    if (!res.appliedCount) throw fail(`한글에서 위치를 정확히 확인하지 못해 ${res.failedCount}곳을 바꾸지 않았습니다.`, 'HWP_NOT_FOUND');
    return res;
  }

  /**
   * @param patches 이번에 반영한 제안 [{pid, ref, find, replace}] (재시도면 비움)
   * @param allowOverwrite 서식 변경 여부를 확인할 수 없어도 본문 전체를 바꾸는 데 사용자가 동의함
   * @param textOnly 본문 전체는 바꾸지 않고 글자만 바꿔 넣을 수 있는 수정만 보냄(사용자가 전체 교체를 거절함)
   * @param highlight 고친 곳을 형광펜으로 표시
   * @param memo 고친 곳에 변경 전·후를 적은 메모를 붙임
   * @param prepareFull () => 전체 반영에 필요한 옵션 { inPath, locate }
   */
  async function push({ docId, patches = [], mode = 'replace', kind = 'working', backup = {}, allowOverwrite = false, textOnly = false, highlight = false, memo = false, prepareFull }) {
    const cur = st;
    if (!cur || cur.docId !== docId) throw fail(`한글에서 불러온 문서가 아니어서 반영할 수 없습니다. ${RESYNC}`, 'HWP_NOT_SYNCED');
    cur.highlight = highlight && kind !== 'tracked';
    cur.memo = memo && kind !== 'tracked';
    cur.undone = patches.filter((p) => p?.undo && p.pid != null).map((p) => Number(p.pid));
    for (const p of patches) {
      if (!p || p.nonText || !p.ref || typeof p.find !== 'string' || typeof p.replace !== 'string') continue;
      cur.ops.push({ pid: p.pid ?? null, ref: String(p.ref), find: p.find, replace: p.replace, ...(p.undo ? { undo: true } : {}) });
    }

    let core = null;
    try {
      await settle(cur);
      core = await readCore(docId);
      let full = mode === 'reload' || kind === 'tracked' || cur.tracked
        || !sameSet(core.nonText, cur.nonText)
        || cur.memoIds.some((id) => !core.memoIds.includes(id));
      let items = [];
      if (!full) {
        const plan = planHwpPatches({ mirror: cur.mirror, core: core.paragraphs, ops: cur.ops, buildPlan });
        full = plan.needsFull;
        items = plan.items;
      }

      const canSplit = mode !== 'reload' && kind !== 'tracked' && !cur.tracked;
      if (full && canSplit && (cur.userEdited || textOnly)) return await pushTextOnly(cur, core, backup);
      if (full) {
        if (cur.userEdited) throw fail(`${EDITED} ${RESYNC}`, 'HWP_EDITED');
        if (!cur.clean && !cur.formatHash && !allowOverwrite) {
          throw fail('본문 전체를 바꾸는 반영입니다. 한글에서 직접 바꾼 서식이 있으면 되돌아가므로 확인이 필요합니다.', 'HWP_CONFIRM');
        }
        const extra = await prepareFull();
        try {
          return await paint(cur, await run(cur, () => bridge.apply({
            ...extra, ...backup, mode, target: cur.target, expectedTextHash: cur.textHash,
            ...(allowOverwrite ? {} : { expectedFormatHash: cur.formatHash, expectedClean: cur.clean }),
          }), (res) => absorbFull(cur, core, { mode, kind }, res)));
        } catch (err) {
          if (err.code !== 'HWP_EDITED' || !canSplit) throw err;
          return await pushTextOnly(cur, core, backup);
        }
      }

      if (!items.length) {
        cur.ops = [];
        cur.pending = null;
        return { ok: true, mode: 'patch-text', appliedCount: 0, failedCount: 0 };
      }
      const res = await sendPatches(cur, items, backup, core.notes);
      if (!res.appliedCount) throw fail(`한글에서 위치를 정확히 확인하지 못해 ${res.failedCount}곳을 바꾸지 않았습니다.`, 'HWP_NOT_FOUND');
      return res;
    } catch (err) {
      if (err.code !== 'HWP_NOT_FOUND') setPending(cur, err.message, [...cur.ops.map((op) => op.pid), ...(core ? missingNonText(cur, core) : [])]);
      throw err;
    } finally {
      save(cur);
    }
  }

  return {
    exclusive,
    begin,
    /** 지금 한글에 들어 있는 본문. 아직 넣지 못한 수정은 들어 있지 않다. 불러온 문서가 아니면 null */
    mirrorOf: (docId) => (st && st.docId === docId && !st.inFlight && !st.unverified ? st.mirror : null),
    unsent,
    push: (args) => exclusive(() => push(args)),
    clearMarks: (args) => exclusive(() => clearMarks(args)),
    clear,
    restore,
    setHwnd(hwnd) { if (st && hwnd) st.target = { ...st.target, hwnd }; },
    get pending() { return st?.pending || null; },
    get docId() { return st?.docId || null; },
    get marks() { return st?.marks || []; },
  };
}
