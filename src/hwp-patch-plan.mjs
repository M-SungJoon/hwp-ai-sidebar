// 한글 본문 직접 치환 계획 — 순수 계산만 담당한다(한글·서버 호출 없음).
//
// mirror = 지금 한글 창에 들어 있는 문단 텍스트(마지막 동기화·반영 기준)
// core   = 문서 엔진의 현재 문단 텍스트(제안 반영 후)
// 두 텍스트를 맞추는 데 필요한 치환만 계산하고, 뒤쪽 문단부터 처리하도록 정렬한다.
// 뒤에서부터 고치면 일부가 실패해도 앞쪽 대상의 '몇 번째 출현' 계산이 어긋나지 않는다.

export const MAX_PATCH_LEN = 200;
const NEIGHBOR_LEN = 10;
const MAX_SEARCH_NODES = 5000;

/** 공백·제어 문자를 뺀 비교용 텍스트(한글이 내보내는 특수 공백 차이를 무시) */
export function compactText(s) {
  return String(s ?? '').replace(/[\s\u0000-\u001F\u00A0\u2000-\u200B\u202F\u205F\u3000\uFEFF]+/g, '');
}

function allIndexesOf(text, needle) {
  const out = [];
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) out.push(i);
  return out;
}

/** base 에 ops 를 차례로 적용해 target 이 되는 치환 위치를 찾는다. 없으면 null */
export function resolvePositions(base, target, ops) {
  let nodes = 0;
  const walk = (cur, i) => {
    if (i === ops.length) return cur === target ? [] : null;
    if (++nodes > MAX_SEARCH_NODES) return null;
    const { find, replace } = ops[i];
    if (!find) return null;
    for (const pos of allIndexesOf(cur, find)) {
      const rest = walk(cur.slice(0, pos) + replace + cur.slice(pos + find.length), i + 1);
      if (rest) return [pos, ...rest];
    }
    return null;
  };
  return walk(base, 0);
}

/** 차례로 적용한 위치를 원래(base) 좌표로 바꾼다. 앞 치환이 넣은 글자를 다시 고치면 null */
function toBasePositions(base, ops, positions) {
  let origin = Array.from({ length: base.length }, (_, i) => i);
  const out = [];
  for (let i = 0; i < ops.length; i++) {
    const { find, replace } = ops[i];
    const span = origin.slice(positions[i], positions[i] + find.length);
    if (span.some((o, k) => o < 0 || o !== span[0] + k)) return null;
    out.push(span[0]);
    origin = [
      ...origin.slice(0, positions[i]),
      ...new Array(replace.length).fill(-1),
      ...origin.slice(positions[i] + find.length),
    ];
  }
  return out;
}

/** 두 텍스트의 다른 구간만 한 번에 바꾸는 치환 */
function diffSpan(base, target) {
  let start = 0;
  while (start < base.length && start < target.length && base[start] === target[start]) start++;
  let endB = base.length;
  let endT = target.length;
  while (endB > start && endT > start && base[endB - 1] === target[endT - 1]) { endB--; endT--; }
  if (endB === start) {
    // 순수 삽입은 찾을 글자가 없으므로 옆 글자 하나를 포함한다
    if (start > 0) start--;
    else if (endB < base.length) { endB++; endT++; }
    else return null;
  }
  return { pos: start, find: base.slice(start, endB), replace: target.slice(start, endT) };
}

const tableOf = (ref) => /^(s\d+\/p\d+)\/n\d+/.exec(String(ref || ''))?.[1] || ''; // 표 칸의 ref 는 s0/p4/n7 꼴
const unsupported = (e) => !e.find || e.find.length > MAX_PATCH_LEN || /[\r\n]/.test(e.find + e.replace);

/** 두 문서의 문단 구성이 같은지(같아야 텍스트 치환만으로 맞출 수 있다) */
export function sameStructure(a, b) {
  return a.length === b.length && a.every((p, i) => p.ref === b[i].ref);
}

/**
 * mirror 와 core 의 다른 문단을 모두 치환 목록으로 만든다. 무엇이 다른지는 텍스트 비교로만 정하고,
 * ops(사용자가 반영한 제안)는 치환 범위를 제안 단위로 나누고 이름을 붙이는 데만 쓴다.
 *
 * @param buildPlan (mirror, {ref, find, matchIndex, limitEnd}) => 위치 탐색 계획
 * @returns {{ items, needsFull }}
 *   items     한글에서 실행할 치환(문서 뒤쪽부터). item.ops = 이 치환이 해결하는 제안
 *   needsFull 텍스트 치환만으로는 맞출 수 없음(줄바꿈 변경, 200자 초과 등)
 */
export function planHwpPatches({ mirror, core, ops = [], buildPlan }) {
  if (!sameStructure(mirror, core)) return { items: [], needsFull: true };
  const opsByRef = new Map();
  for (const op of ops) {
    if (!opsByRef.has(op.ref)) opsByRef.set(op.ref, []);
    opsByRef.get(op.ref).push(op);
  }

  const items = [];
  for (let idx = mirror.length - 1; idx >= 0; idx--) {
    const base = mirror[idx].text;
    const target = core[idx].text;
    if (base === target) continue;
    const ref = mirror[idx].ref;
    const refOps = opsByRef.get(ref) || [];

    let edits = null;
    const positions = refOps.length ? resolvePositions(base, target, refOps) : null;
    const basePositions = positions && toBasePositions(base, refOps, positions);
    if (basePositions) {
      edits = refOps.map((op, i) => ({ ops: [op], pos: basePositions[i], find: op.find, replace: op.replace }));
    }
    if (!edits || edits.some(unsupported)) {
      const span = diffSpan(base, target);
      if (!span || unsupported(span)) return { items: [], needsFull: true };
      edits = [{ ops: refOps, ...span }];
    }

    const prev = idx > 0 && tableOf(ref) && tableOf(mirror[idx - 1].ref) === tableOf(ref) ? mirror[idx - 1] : null;
    edits.sort((a, b) => b.pos - a.pos);
    let limitEnd = base.length;
    for (const e of edits) {
      const end = e.pos + e.find.length;
      items.push({
        ...buildPlan(mirror, { ref, find: e.find, matchIndex: e.pos, limitEnd }),
        ref,
        index: idx,
        pos: e.pos,
        ops: e.ops,
        find: e.find,
        replace: e.replace,
        before: compactText(base.slice(0, e.pos)).slice(-NEIGHBOR_LEN),
        after: compactText(base.slice(end, limitEnd)).slice(0, NEIGHBOR_LEN),
        atEnd: limitEnd === base.length && compactText(base.slice(end)).length <= NEIGHBOR_LEN,
        hasPrev: Boolean(prev),
        prev: prev ? compactText(prev.text) : '',
      });
      limitEnd = e.pos;
    }
  }
  return { items, needsFull: false };
}

/** 성공한 치환을 mirror 에 반영한 새 배열. items 는 planHwpPatches 가 돌려준 순서(뒤쪽부터)여야 한다 */
export function applyItemsToMirror(mirror, doneItems) {
  const next = mirror.slice();
  for (const it of doneItems) {
    const text = String(next[it.index].text ?? '');
    next[it.index] = { ...next[it.index], text: text.slice(0, it.pos) + it.replace + text.slice(it.pos + it.find.length) };
  }
  return next;
}
