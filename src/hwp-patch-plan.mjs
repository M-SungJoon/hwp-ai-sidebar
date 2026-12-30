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

/**
 * 한글에서 바로 갈 수 있게 본문 문단의 번호(구역을 이어 센 것)와 그 문단 안에서 몇 번째 글인지 구한다. 표 칸 등은 번호가 없다.
 * @returns (index, pos, find) => { bodyPara, inParaOccurrence } | {}
 */
export function bodyLocator(paragraphs) {
  const numbers = new Map();
  paragraphs.forEach((p, i) => { if (/^s\d+\/p\d+$/.test(p.ref)) numbers.set(i, numbers.size); });
  return (index, pos, find) => {
    if (!numbers.has(index)) return {};
    let n = 1;
    for (let at = paragraphs[index].text.indexOf(find); at !== -1 && at < pos; at = paragraphs[index].text.indexOf(find, at + find.length)) n++;
    return { bodyPara: numbers.get(index), inParaOccurrence: n };
  };
}

const tableOf = (ref) => /^(s\d+\/p\d+)\/n\d+/.exec(String(ref || ''))?.[1] || ''; // 표 칸의 ref 는 s0/p4/n7 꼴
const unsupported = (e) => !e.find || e.find.length > MAX_PATCH_LEN || /[\r\n]/.test(e.find + e.replace);

/** 두 문서의 문단 구성이 같은지(같아야 텍스트 치환만으로 맞출 수 있다) */
export function sameStructure(a, b) {
  return a.length === b.length && a.every((p, i) => p.ref === b[i].ref);
}

const MAX_ALIGN_EDITS = 600;
const depthOf = (ref) => String(ref).split('/').length;

/**
 * 문단 수가 다른 두 문서의 문단 짝을 찾는다(Myers 최단 편집). 글이 같거나, 한 문단의 제안들(group)을 적용하면 정확히 같아지는 문단만 짝이다.
 * @returns Map(mirror 번호 → { to: core 번호, text: core 글, ops: 적용한 제안 })
 */
function alignParagraphs(mirror, core, groups) {
  const usable = groups.filter((g) => g.every((op) => !unsupported(op)))
    .map((ops) => ({ ops, grow: ops.reduce((n, op) => n + op.replace.length - op.find.length, 0) }));
  const cache = new Map();
  const match = (i, j) => {
    const [a, b] = [mirror[i], core[j]];
    if (depthOf(a.ref) !== depthOf(b.ref)) return null;
    if (a.text === b.text) return { text: b.text, ops: [] };
    const key = i * (core.length + 1) + j;
    if (!cache.has(key)) {
      const hit = usable.find(({ ops, grow }) => b.text.length - a.text.length === grow && a.text.includes(ops[0].find) && resolvePositions(a.text, b.text, ops));
      cache.set(key, hit ? { text: b.text, ops: hit.ops } : null);
    }
    return cache.get(key);
  };

  const [n, m] = [mirror.length, core.length];
  const trace = [];
  let v = new Map([[1, 0]]);
  let found = false;
  for (let d = 0; d <= Math.min(n + m, MAX_ALIGN_EDITS) && !found; d++) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? v.get(k + 1) : v.get(k - 1) + 1;
      while (x < n && x - k < m && x - k >= 0 && match(x, x - k)) x++;
      v.set(k, x);
      if (x >= n && x - k >= m) { found = true; break; }
    }
  }
  const pairs = new Map();
  if (!found) return pairs;
  let [x, y] = [n, m];
  for (let d = trace.length - 1; d >= 0; d--) {
    v = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? k + 1 : k - 1;
    const prevX = d ? v.get(prevK) : 0;
    const prevY = d ? prevX - prevK : 0;
    while (x > prevX && y > prevY) { x--; y--; pairs.set(x, { ...match(x, y), to: y }); }
    [x, y] = [prevX, prevY];
  }
  return pairs;
}

/** 고정폭 빈칸의 수. 한글은 이 글자를 자리로는 세지만 글로 내보낼 때는 뺀다 */
const fixedSpaces = (s) => s.split('\u2007').length - 1;

/**
 * 한글의 찾기를 쓰지 않고 문단의 자리로 바로 가기 위한 정보. 글이 같은 문단은 몇 번째인지로 가린다.
 * now = 지금 한글에 있을 문단 글(같은 문단의 앞선 수정이 들어간 것)
 */
export function paragraphPlaces(mirror) {
  const total = new Map();
  const order = mirror.map((p) => {
    const text = compactText(p.text);
    total.set(text, (total.get(text) || 0) + 1);
    return { text, nth: total.get(text) };
  });
  return (idx, pos, now = mirror[idx].text) => ({
    para: compactText(now),
    paraKey: order[idx].text,
    paraNth: order[idx].nth,
    paraTotal: total.get(order[idx].text),
    paraLength: now.length - fixedSpaces(now),
    offset: pos,
    offsetHidden: fixedSpaces(now.slice(0, pos)),
  });
}

/**
 * mirror 와 core 의 다른 문단을 모두 치환 목록으로 만든다. 무엇이 다른지는 텍스트 비교로만 정하고,
 * ops(사용자가 반영한 제안)는 치환 범위를 제안 단위로 나누고 이름을 붙이는 데만 쓴다.
 *
 * @param buildPlan (mirror, {ref, find, matchIndex, limitEnd}) => 위치 탐색 계획
 * @param partial true 면 맞출 수 없는 문단은 건너뛰고 나머지만 계획한다(본문 전체를 바꿀 수 없을 때)
 * @returns {{ items, needsFull, left }}
 *   items     한글에서 실행할 치환(문서 뒤쪽부터). item.ops = 이 치환이 해결하는 제안
 *   needsFull 텍스트 치환만으로는 맞출 수 없음(줄바꿈 변경, 200자 초과 등)
 *   left      partial 일 때 계획에 넣지 못한 제안
 *   pairs     partial 일 때 문단 짝 Map(mirror 번호 → core 번호)
 */
export function planHwpPatches({ mirror, core, ops = [], buildPlan, partial = false }) {
  const same = sameStructure(mirror, core);
  if (!same && !partial) return { items: [], needsFull: true };
  const opsByRef = new Map();
  for (const op of ops) {
    if (!opsByRef.has(op.ref)) opsByRef.set(op.ref, []);
    opsByRef.get(op.ref).push(op);
  }

  // 문단이 늘거나 줄었으면 짝을 찾아 견준다. 짝 문단은 글이 같거나 제안대로 고친 것이 확인된 것뿐이다
  const pairs = same ? null : alignParagraphs(mirror, core, [...opsByRef.values()]);

  const items = [];
  const locateBody = bodyLocator(mirror);
  const placeOf = paragraphPlaces(mirror);
  let needsFull = !same;
  for (let idx = mirror.length - 1; idx >= 0; idx--) {
    const base = mirror[idx].text;
    if (pairs && !pairs.has(idx)) continue;
    const target = pairs ? pairs.get(idx).text : core[idx].text;
    if (base === target) continue;
    const ref = mirror[idx].ref;
    const refOps = (pairs ? pairs.get(idx).ops : opsByRef.get(ref)) || [];

    let edits = null;
    const positions = refOps.length ? resolvePositions(base, target, refOps) : null;
    const basePositions = positions && toBasePositions(base, refOps, positions);
    if (basePositions) {
      edits = refOps.map((op, i) => ({ ops: [op], pos: basePositions[i], find: op.find, replace: op.replace }));
    }
    if (!edits || edits.some(unsupported)) {
      const span = diffSpan(base, target);
      if (!span || unsupported(span)) {
        if (!partial) return { items: [], needsFull: true };
        needsFull = true;
        continue;
      }
      edits = [{ ops: refOps, ...span }];
    }

    const prev = idx > 0 && tableOf(ref) && tableOf(mirror[idx - 1].ref) === tableOf(ref) ? mirror[idx - 1] : null;
    edits.sort((a, b) => b.pos - a.pos);
    let limitEnd = base.length;
    let now = base; // 뒤에서부터 고치므로 앞선 수정이 들어간 문단 글
    for (const e of edits) {
      const end = e.pos + e.find.length;
      items.push({
        ...buildPlan(mirror, { ref, find: e.find, matchIndex: e.pos, limitEnd }),
        ...locateBody(idx, e.pos, e.find),
        ...placeOf(idx, e.pos, now),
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
      now = now.slice(0, e.pos) + e.replace + now.slice(end);
      limitEnd = e.pos;
    }
  }
  const planned = new Set(items.flatMap((it) => it.ops));
  return {
    items,
    needsFull,
    left: ops.filter((op) => !planned.has(op)),
    pairs: new Map(pairs ? [...pairs].map(([i, p]) => [i, p.to]) : mirror.map((_, i) => [i, i])),
  };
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
