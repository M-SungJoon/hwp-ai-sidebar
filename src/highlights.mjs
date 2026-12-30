// 반영한 곳을 한글에 형광펜과 메모로 표시하고 지우기 위한 계산과 기록.
//
// 표시 하나 = { pid, ref, pos, text, cuts, place?, memo? }. memo 가 있으면 그 글을 적은 메모, 없으면 형광펜이다. place = 칠할 때 한글에서 확인한 '리스트/문단' 자리.
// ref·pos 는 지금 한글에 들어 있는 본문(mirror) 기준이다.
// cuts = 제안 글의 처음과 끝(text 안의 자리). 제안 메모가 달린 문서에서는 여기서 글이 끊겨 한 번에 찾지 못한다.
// 엔진 문서에는 이 표시를 넣지 않는다. 한글에서 불러온 파일에 남아 있으면 떼어 내고 기록만 맞춘다.
// 그래야 지운 형광펜이 본문 전체 교체 때 되살아나지 않는다.

import fs from 'node:fs';
import { HwpxContainer } from '../vendor/hwpxcowork/engine/container.js';
import { HwpxDoc } from '../vendor/hwpxcowork/engine/doc.js';
import { writeZipSync } from '../vendor/hwpxcowork/engine/zip-sync.js';
import { MAX_PATCH_LEN, bodyLocator, compactText, paragraphPlaces, planHwpPatches, resolvePositions } from './hwp-patch-plan.mjs';

/** 한글 기본 형광펜 색과 겹치지 않는 색. 이 색만 사이드바가 칠한 것으로 본다 */
export const HIGHLIGHT_COLOR = '#FFF176';
const MAX_WORD = 30;
const NEIGHBOR_LEN = 10;
const MAX_DOCS = 50;

/** 사이드바가 단 메모의 첫머리. 이 말로 시작하는 메모만 사이드바의 것으로 본다 */
export const MEMO_HEAD = '[AI 반영]';
const MAX_MEMO_PART = 1000;

/** 반영한 제안의 변경 전·후를 적은 메모 글. 줄마다 머리말이 있어야 본문 문단과 섞이지 않으므로 값의 줄바꿈은 빈칸으로 바꾼다 */
export function memoText(p) {
  const flat = (s) => {
    const t = String(s ?? '').replace(/\s+/g, ' ').trim();
    return t.length > MAX_MEMO_PART ? `${t.slice(0, MAX_MEMO_PART)}…` : t;
  };
  const head = `${MEMO_HEAD} 제안 #${p.pid}`;
  if (p.type === 'replace') return `${head}\n변경 전: ${flat(p.find ?? p.original) || '(없음)'}\n변경 후: ${flat(p.replace) || '(삭제)'}`;
  if (p.type === 'insert') return `${head}\n변경 전: (없음)\n변경 후: ${flat(p.text || (p.paragraphs || []).join(' ')) || '(새 문단)'}`;
  return `${head}\n변경 내용: ${flat(p.summary || p.description || p.reason) || '서식·구조 변경'}`;
}

const isSpace = (ch) => ch === undefined || /\s/.test(ch);

/** 바뀐 구간 [start, end) 를 어절 단위로 넓힌다. 지웠거나 공백만 바뀐 곳은 양옆 어절을 잡아 눈에 보이게 한다 */
export function widenToWords(text, start, end) {
  let s = start;
  let e = end;
  while (s < e && isSpace(text[s])) s++;
  while (e > s && isSpace(text[e - 1])) e--;
  if (s === e) {
    s = start;
    e = end;
    while (s > 0 && isSpace(text[s - 1]) && text[s - 1] !== '\n') s--;
    while (e < text.length && isSpace(text[e]) && text[e] !== '\n') e++;
  }
  for (let n = 0; n < MAX_WORD && s > 0 && !isSpace(text[s - 1]); n++) s--;
  for (let n = 0; n < MAX_WORD && e < text.length && !isSpace(text[e]); n++) e++;
  while (s < e && isSpace(text[s])) s++;
  while (e > s && isSpace(text[e - 1])) e--;
  return [s, e];
}

/** 한글에서 한 번에 찾을 수 있게 줄과 길이로 나눈다 */
function spots(pid, ref, text, start, end, edges = [start, end]) {
  const [s, e] = widenToWords(text, start, end);
  const out = [];
  let at = s;
  for (const line of text.slice(s, e).split('\n')) {
    for (let i = 0; i < line.length; i += MAX_PATCH_LEN) {
      const raw = line.slice(i, i + MAX_PATCH_LEN);
      const piece = raw.trim();
      const pos = at + i + raw.indexOf(piece);
      if (piece) out.push({ pid, ref, pos, text: piece, cuts: edges.map((x) => x - pos).filter((x) => x > 0 && x < piece.length) });
    }
    at += line.length + 1;
  }
  return out;
}

const commonPrefix = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };
const commonSuffix = (a, b, max) => { let n = 0; while (n < max && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; };
function changedRange(before, after) {
  const s = commonPrefix(before, after);
  return [s, after.length - commonSuffix(before, after, Math.min(before.length, after.length) - s)];
}

/** 같은 문단에서 앞쪽 치환들이 밀어낸 글자 수 */
const shiftAt = (items, index, pos) => items
  .filter((it) => it.index === index && it.pos + it.find.length <= pos)
  .reduce((n, it) => n + it.replace.length - it.find.length, 0);

const touches = (it, m) => it.ref === m.ref && it.pos < m.pos + m.text.length && it.pos + it.find.length > m.pos;

/** 이 치환을 보내기 전에 지워야 할 표시: 되돌리는 제안의 것과 치환할 글에 걸친 것 */
export const marksToDrop = (marks, items, undone) => marks.filter((m) => undone.has(m.pid) || items.some((it) => touches(it, m)));

/**
 * 고친 곳을 표시로 바꾼다. 형광펜은 고친 자리마다, 메모는 제안마다 첫 자리에 하나만 단다.
 * @param notes Map(제안 번호 → 메모 글)
 * @param lost 이번에 다시 고친 글에 달려 있던 메모. 지우고 새로 달 메모에 이어 적는다
 */
function markMaker({ highlight, memo, notes, lost = [] }) {
  const noted = new Set();
  return (pids, list, item = null) => {
    if (!list.length) return [];
    const texts = item ? lost.filter((m) => touches(item, m)).map((m) => m.memo) : [];
    for (const pid of pids) {
      if (!memo || noted.has(pid) || !notes?.get(pid)) continue;
      noted.add(pid);
      texts.push(notes.get(pid));
    }
    return [...(highlight ? list : []), ...(texts.length ? [{ ...list[0], memo: texts.join('\n') }] : [])];
  };
}

/** 치환 뒤 남은 표시의 자리를 옮기고, 새로 고친 곳의 표시를 만든다. next = 치환 뒤 mirror, dropped = 치환 전에 지운 표시 */
export function marksAfterPatch({ marks, items, next, highlight, memo, notes, dropped = [] }) {
  const kept = marks.filter((m) => !items.some((it) => touches(it, m))).map((m) => {
    const own = items.filter((it) => it.ref === m.ref);
    return own.length ? { ...m, pos: m.pos + shiftAt(own, own[0].index, m.pos) } : m;
  });
  return { kept, fresh: freshFromItems(items, next, (i) => i, markMaker({ highlight, memo, notes, lost: dropped.filter((m) => m.memo) })) };
}

function freshFromItems(items, next, toNext, make) {
  return items.flatMap((it) => {
    const ops = it.ops.filter((o) => !o.undo);
    const op = ops[0];
    const para = next[toNext(it.index)];
    if (!op || !para) return [];
    const pos = it.pos + shiftAt(items, it.index, it.pos);
    const [s, e] = changedRange(it.find, it.replace);
    return make(ops.map((o) => o.pid), spots(op.pid, para.ref, para.text, pos + s, pos + e, [pos, pos + it.replace.length]), it);
  });
}

/**
 * 본문 전체를 바꾼 뒤 칠할 표시 전부. 넣은 파일에는 형광펜과 메모가 없으므로 전에 있던 표시도 다시 칠한다.
 * @param core { paragraphs, owners: [{ pid, ref, refs: 새로 생긴 문단, before: 나누기 전 글 }] }
 * @param pids 이번에 새로 반영한 제안 번호
 */
export function marksAfterFull({ marks, mirror, core, ops, pids, undone, buildPlan, highlight, memo }) {
  const next = core.paragraphs;
  const { items, pairs } = planHwpPatches({ mirror, core: next, ops, buildPlan, partial: true });
  const indexOf = new Map(mirror.map((p, i) => [p.ref, i]));
  const out = [];
  for (const m of marks) {
    if (undone.has(m.pid)) continue;
    const i = indexOf.get(m.ref);
    const para = next[pairs.get(i)];
    if (!para || items.some((it) => touches(it, m))) continue;
    const pos = m.pos + shiftAt(items, i, m.pos);
    if (para.text.slice(pos, pos + m.text.length) === m.text) out.push({ ...m, ref: para.ref, pos });
  }
  const lost = marks.filter((m) => m.memo && !undone.has(m.pid));
  const make = markMaker({ highlight, memo, notes: core.notes, lost });
  out.push(...freshFromItems(items, next, (i) => pairs.get(i), make));
  if (!highlight && !memo) return out;
  const planned = new Set(items.flatMap((it) => it.ops.map((op) => op.pid)));
  const textOf = new Map(next.map((p) => [p.ref, p.text]));
  const paired = new Set(pairs.values());
  const loose = mirror.filter((_, i) => !pairs.has(i)); // 짝을 찾지 못한, 나뉘거나 크게 바뀐 문단
  for (const o of core.owners || []) {
    if (!pids.has(o.pid) || planned.has(o.pid)) continue;
    const head = textOf.get(o.ref);
    if (o.before != null) {
      // 한 문단을 나눈 제안: 첫 문단은 앞쪽, 마지막 문단은 뒤쪽의 원래 글을 뺀다
      if (head != null) out.push(...make([o.pid], spots(o.pid, o.ref, head, commonPrefix(o.before, head), head.length)));
    } else if (!o.refs.length && head != null) {
      const i = next.findIndex((p) => p.ref === o.ref);
      const from = [...pairs].find(([, j]) => j === i)?.[0];
      const op = ops.find((x) => x.pid === o.pid && !x.undo);
      const old = paired.has(i) ? mirror[from].text : loose.find((p) => op && resolvePositions(p.text, head, [op]))?.text;
      if (old != null && old !== head) out.push(...make([o.pid], spots(o.pid, o.ref, head, ...changedRange(old, head))));
    }
    o.refs.forEach((ref, i) => {
      const text = textOf.get(ref);
      if (!text) return;
      const tail = o.before != null && i === o.refs.length - 1 ? commonSuffix(o.before, text, Math.min(o.before.length, text.length)) : 0;
      if (tail < text.length) out.push(...make([o.pid], spots(o.pid, ref, text, 0, text.length - tail)));
    });
  }
  return out;
}

/** 한 번에 찾지 못한 표시를 메모 경계와 띄어쓰기에서 나눈다. 더 나눌 수 없으면 빈 배열 */
export function splitMark(mark) {
  const at = new Set([0, mark.text.length, ...(mark.cuts || [])]);
  for (const m of mark.text.matchAll(/\s+/g)) at.add(m.index).add(m.index + m[0].length);
  const edges = [...at].sort((a, b) => a - b);
  const parts = edges.slice(1).map((e, i) => ({ ...mark, pos: mark.pos + edges[i], text: mark.text.slice(edges[i], e), cuts: [] })).filter((p) => p.text.trim());
  if (parts.length < 2) return [];
  return mark.memo ? parts.slice(0, 1) : parts; // 메모는 하나만 단다
}

/** 표시를 한글에서 찾기 위한 계획. 기록과 본문이 어긋난 것은 missing 으로 돌려준다 */
export function planMarks(mirror, marks, buildPlan) {
  const indexOf = new Map(mirror.map((p, i) => [p.ref, i]));
  const tableOf = (ref) => /^(s\d+\/p\d+)\/n\d+/.exec(ref)?.[1] || '';
  const locateBody = bodyLocator(mirror);
  const placeOf = paragraphPlaces(mirror);
  const planned = [];
  const missing = [];
  for (const mark of marks) {
    const i = indexOf.get(mark.ref);
    const base = i === undefined ? '' : mirror[i].text;
    if (!mark.text || base.slice(mark.pos, mark.pos + mark.text.length) !== mark.text) { missing.push(mark); continue; }
    const end = mark.pos + mark.text.length;
    const prev = i > 0 && tableOf(mark.ref) && tableOf(mirror[i - 1].ref) === tableOf(mark.ref) ? mirror[i - 1] : null;
    planned.push({
      mark,
      entry: {
        ...buildPlan(mirror, { ref: mark.ref, find: mark.text, matchIndex: mark.pos, limitEnd: base.length }),
        ...locateBody(i, mark.pos, mark.text),
        find: mark.text,
        ...(mark.memo ? { memo: mark.memo } : {}),
        ...placeOf(i, mark.pos),
        ...(mark.place ? { place: mark.place } : {}),
        before: compactText(base.slice(0, mark.pos)).slice(-NEIGHBOR_LEN),
        after: compactText(base.slice(end)).slice(0, NEIGHBOR_LEN),
        atEnd: compactText(base.slice(end)).length <= NEIGHBOR_LEN,
        hasPrev: Boolean(prev),
        prev: prev ? compactText(prev.text) : '',
      },
    });
  }
  return { planned, missing };
}

/**
 * 한글에서 불러온 파일에서 사이드바가 칠한 형광펜과 단 메모를 떼어 낸다. 사용자가 칠한 다른 색과 다른 메모는 그대로 둔다.
 * 사용자가 우리 메모에 덧붙여 쓴 글은 memo 에 함께 남아, 본문 전체를 바꿀 때 그대로 다시 단다.
 * @returns {{ bytes, found: [{ text, pos, para, nth, memo? }] }} nth = 글이 같은 문단 가운데 몇 번째인지
 */
export async function takeHighlights(bytes) {
  const container = await HwpxContainer.load(bytes);
  const pen = new RegExp(`markpenBegin[^>]*${HIGHLIGHT_COLOR}`, 'i');
  const has = container.sectionNames().some((n) => { const xml = container.getText(n) || ''; return pen.test(xml) || xml.includes(MEMO_HEAD); });
  if (!has) return { bytes, found: [] };

  const doc = new HwpxDoc(container);
  const textOf = new Map(doc.paragraphs({ view: 'final', nested: true }).map((p) => [p.ref, p.text]));
  const seen = new Map();
  const nthOf = new Map();
  const found = [];
  const memos = doc.memos();
  const ours = memos.filter((m) => m.text.startsWith(MEMO_HEAD) && memos.filter((x) => x.id === m.id).length === 1);
  doc.sections.forEach((sec, si) => {
    const cuts = [];
    for (const p of sec.paras) {
      const para = textOf.get(p.ref);
      const nth = seen.get(para) || 0;
      if (para !== undefined) { seen.set(para, nth + 1); nthOf.set(p.ref, nth); }
      // 문단 맨 앞부터 칠하면 한글은 시작 표시를 hp:t 밖(hp:run 바로 아래)에 적는다
      const pens = p.anchors.filter((a) => a.name === 'hp:markpenBegin' || a.name === 'hp:markpenEnd');
      const at = (a) => p.chars.slice(0, a.pos).filter((c) => !c.del).length;
      pens.forEach((a, i) => {
        if (a.name !== 'hp:markpenBegin' || String(a.attrs?.get('color') ?? '').toUpperCase() !== HIGHLIGHT_COLOR) return;
        const close = pens.slice(i + 1).find((b) => b.name === 'hp:markpenEnd');
        cuts.push(a, ...(close ? [close] : []));
        if (para === undefined) return;
        const pos = at(a);
        const text = para.slice(pos, close ? at(close) : para.length);
        if (text.trim()) found.push({ text, pos, para, nth });
      });
    }
    let xml = sec.xml;
    for (const a of cuts.sort((x, y) => y.start - x.start)) xml = xml.slice(0, a.start) + xml.slice(a.end);
    if (cuts.length) container.setText(doc.sectionNames[si], xml);
  });
  if (!ours.length) return { bytes: writeZipSync(container), found };

  for (const m of ours) {
    const para = textOf.get(m.ref);
    if (para === undefined) continue;
    const pos = [...para].slice(0, m.start).join('').length; // 엔진은 글자 수로, 표시는 문자열 자리로 센다
    found.push({ text: m.anchorText || '', pos, para, nth: nthOf.get(m.ref) || 0, memo: m.text });
  }
  const plain = new HwpxDoc(container);
  for (const m of ours) plain.deleteMemo(m.id);
  return { bytes: await plain.save(), found };
}

/** 파일에서 찾은 형광펜을 지금 문단에 맞추고, 지난 기록으로 어느 제안의 것인지 잇는다. 모르면 pid 는 null */
export function matchFound(found, paragraphs, known = []) {
  const left = [...known];
  const take = (m, test) => {
    const i = left.findIndex(test);
    if (i < 0) return;
    const [k] = left.splice(i, 1);
    m.pid = k.pid;
    if (k.place) m.place = k.place; // 지울 때 그 자리의 글을 다시 확인하므로 달라졌어도 안전하다
    if (k.text === m.text) m.cuts = k.cuts;
  };
  const placed = found.flatMap(({ text, pos, para, nth, memo }) => {
    const p = paragraphs.filter((x) => x.text === para)[nth];
    return p ? [{ pid: null, ref: p.ref, pos, text, ...(memo ? { memo } : {}) }] : [];
  });
  // 메모는 적힌 글로 잇는다. 사용자가 뒤에 덧붙였을 수 있다
  for (const m of placed) if (m.memo) take(m, (k) => k.memo && (m.memo === k.memo || m.memo.startsWith(`${k.memo}\n`)));
  for (let i = left.length - 1; i >= 0; i--) if (left[i].memo) left.splice(i, 1);
  for (const m of placed) if (!m.memo) take(m, (k) => k.text === m.text && k.ref === m.ref);
  for (const m of placed) if (!m.memo && m.pid === null) take(m, (k) => k.text === m.text);
  // 칠한 글 일부를 사용자가 고쳤어도 같은 문단의 같은 자리면 그 제안의 것으로 본다
  for (const m of placed) if (!m.memo && m.pid === null) take(m, (k) => k.ref === m.ref && Math.abs(k.pos - m.pos) <= 2);
  return placed;
}

/** 문서별 표시 기록. 사이드바를 껐다 켜도 어느 제안의 형광펜인지 알 수 있게 남긴다 */
export function createHighlightStore(filePath) {
  let docs = {};
  try { docs = JSON.parse(fs.readFileSync(filePath, 'utf-8')).docs || {}; } catch {}
  return {
    get: (docId) => docs[docId]?.marks || [],
    set(docId, marks) {
      if (!marks.length && !docs[docId]) return;
      if (marks.length) docs[docId] = { at: Date.now(), marks };
      else delete docs[docId];
      docs = Object.fromEntries(Object.entries(docs).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_DOCS));
      try {
        fs.writeFileSync(`${filePath}.tmp`, JSON.stringify({ docs }), 'utf-8');
        fs.renameSync(`${filePath}.tmp`, filePath);
      } catch (err) {
        console.error('[highlights] 형광펜 기록 저장 실패:', err.message);
      }
    },
  };
}
