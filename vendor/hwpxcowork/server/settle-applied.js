// [hwp-ai-sidebar] 한글에서 다시 불러온 문서와 제안 상태 맞추기.
//
// 엔진에는 반영했지만 한글에는 들어가지 않은 제안이 있을 때 한글 본문을 다시 불러오면, 본문은 제안 전 글로 돌아가는데
// 상태는 '반영'으로 남아 되돌리기도 다시 반영하기도 할 수 없었다. 불러온 본문에 실제로 있는지 보고 상태를 맞춘다.
// 어느 쪽인지 글로 가를 수 없으면(사람이 그 자리를 다시 고침 등) 상태를 바꾸지 않는다.
import { planBody } from '../engine/diff.js';
import { ServiceError } from './service-error.js';
import * as MT from './memotext.js';

const CONTEXT = 12; // service.js _rangeWithContext 가 적어 두는 앞뒤 글자 수
const START = '\u0002';
const END = '\u0003';
const cps = (s) => [...MT.xmlSafe(String(s ?? ''))];
const bodyIndex = (ref) => { const m = /^s(\d+)\/p(\d+)$/.exec(String(ref || '')); return m ? { sec: Number(m[1]), body: Number(m[2]) } : null; };

/**
 * 바꾸기 제안의 글이 문단들(texts)에 어느 쪽으로 있는가 → 'after'(반영된 글) | 'before'(반영 전 글) | null(모름).
 * 한쪽 글이 다른 쪽 글을 품을 수 있어(결과 → 결과(검토), 사과를 → 사과) 앞뒤 글까지 이어 견주고, 이웃 글이 바뀌었으면 견주는 폭을 줄인다
 */
export function sideOf(texts, { find, replace, pre = '', post = '', needContext = false }) {
  const before = cps(find).join(''); const after = cps(replace).join('');
  if (before === after) return null;
  const list = texts.map((t) => `${START}${cps(t).join('')}${END}`);
  const preAll = cps(pre); const postAll = cps(post);
  if (preAll.length < CONTEXT) preAll.unshift(START);
  if (postAll.length < CONTEXT) postAll.push(END);
  const has = (s) => list.some((t) => t.includes(s));
  for (const n of [CONTEXT + 1, 6, 3, 1]) {
    const a = preAll.slice(-n).join(''); const b = postAll.slice(0, n).join('');
    const isAfter = has(a + after + b); const isBefore = Boolean(before) && has(a + before + b);
    if (isAfter && isBefore) return null;
    if (isAfter) return 'after';
    if (isBefore) return 'before';
  }
  if (needContext) return null;
  // 앞뒤 글이 모두 달라졌으면 그 글만 본다(다른 쪽 글 안에 든 것은 세지 않는다)
  const alone = (s, other) => Boolean(s) && list.some((t) => (other && other.includes(s) ? t.split(other).join(START) : t).includes(s));
  const isAfter = alone(after, before); const isBefore = alone(before, after);
  if (isAfter === isBefore) return null;
  return isAfter ? 'after' : 'before';
}

/** 여러 문단으로 나눈 바꾸기 제안(p.split) */
function sideOfSplit(texts, p) {
  const { before, after, lines = [], cut } = p.split;
  const list = texts.map((t) => cps(t).join(''));
  const second = lines.length === 1 && cut != null ? cps(lines[0]).slice(0, cut).join('') : cps(lines[0]).join('');
  if (after && list.some((t, i) => t === after && (list[i + 1] ?? '').startsWith(second))) return 'after';
  if (list.includes(before)) return 'before';
  const first = cps(p.replace).join('').split(/\r\n|\r|\n/)[0];
  const head = after.endsWith(first) ? after.slice(0, after.length - first.length) : '';
  const post = before.slice(head.length + cps(p.find).join('').length);
  // 둘째 줄까지 그대로 있으면 사람이 앞뒤만 고친 것이다
  if (second.trim() && list.some((t) => t.startsWith(second))) return 'after';
  return sideOf(texts, { find: p.find, replace: `${first}\n`, pre: cps(head).slice(-CONTEXT).join(''), post: cps(post).slice(0, CONTEXT).join(''), needContext: true }) === 'before' ? 'before' : null;
}

const insertedRefs = (p) => (p.split?.refs?.length ? p.split.refs : [p.insertedRef]);
const insertedLines = (p) => (p.split?.lines?.length ? p.split.lines : [p.text]).map((x) => cps(x).join('').trim()).filter(Boolean);
/** 넣은 문단의 글이 한 줄도 남아 있지 않은가(앞이나 뒤 일부만 고친 것은 남은 것으로 본다) */
const insertGone = (texts, p) => {
  const lines = insertedLines(p);
  return lines.length > 0 && !lines.some((l) => texts.some((t) => t.includes(l.slice(0, CONTEXT)) || t.includes(l.slice(-CONTEXT))));
};

const eligible = (p) => p.status === 'applied' && !p.formatBundle && (p.type === 'replace' || p.type === 'insert');

/** 문서를 고치기 전에 난 오류면 false, 고친 뒤 난 오류는 던져 거래를 버린다 */
function attempt(doc, fn) {
  const sig = [doc.header?.xml, ...doc.sections.map((s) => s.xml)];
  try { fn(); return true; } catch (e) {
    if (sig[0] !== doc.header?.xml || doc.sections.some((s, i) => s.xml !== sig[i + 1])) throw e;
    return false;
  }
}

/**
 * 편집본을 합치기 전: 한글에 없는 문단 나누기·문단 넣기와 보내지 못한 표·그림 등을 엔진의 되돌리기로 거둔다(글만 합치면 빈 문단이 남는다).
 * unsent = 한글에 보내지 못한 제안 번호. 그중 되돌리기를 보내지 못해 한글에는 반영된 글이 남은 것은 다시 반영으로 맞춘다.
 */
export function settleBeforeMerge(service, ctx, edited, unsent, by) {
  const { doc, meta } = ctx;
  const out = { returned: [], kept: [] };
  const oldE = doc.bodyEntries(); const newE = edited.bodyEntries();
  const plans = {};
  const pairsOf = (sec) => (plans[sec] ??= planBody(oldE[sec] || [], newE[sec] || []).pairs);
  /** 옛 문단 from~to 가 있던 자리의 새 문단 글 */
  const region = (sec, from, to) => {
    let lo = 0; let hi = (newE[sec] || []).length;
    for (const [i, j] of pairsOf(sec)) { if (i < from) lo = j + 1; else if (i > to) { hi = j; break; } }
    return (newE[sec] || []).slice(lo, hi).map((e) => e.text);
  };
  const around = (refs) => {
    const at = refs.map(bodyIndex);
    if (!at.length || at.some((x) => !x || x.sec !== at[0].sec)) return null;
    return region(at[0].sec, Math.min(...at.map((x) => x.body)), Math.max(...at.map((x) => x.body)));
  };

  const undo = [];
  for (const p of meta.proposals) {
    if (p.status !== 'applied') continue;
    if (p.type !== 'replace' && p.type !== 'insert') { if (unsent.has(p.pid) && !p.formatBundle) undo.push(p); continue; }
    if (!eligible(p)) continue;
    if (p.type === 'insert') {
      const texts = around(insertedRefs(p));
      if (texts && insertGone(texts, p)) undo.push(p);
    } else if (p.split) {
      const texts = around([p.ref, ...(p.split.refs || [])]);
      if (texts && sideOfSplit(texts, p) === 'before') undo.push(p);
    }
  }

  // 되돌리기가 한글에 들어가지 않은 제안: 지금 엔진 글로 앞뒤를 재고, 불러온 문단에 반영된 글이 있으면 다시 반영한다
  const redo = meta.proposals.filter((p) => unsent.has(p.pid) && p.status === 'pending' && p.type === 'replace' && p.find && !/[\r\n]/.test(p.replace ?? '')
    && !p.format && !p.runs && !p.field && p.gid == null && !p.formatBundle).filter((p) => {
    const m = /^s(\d+)\/p(\d+)(\/n\d+)*$/.exec(p.ref || ''); if (!m) return false;
    const [sec, body] = [Number(m[1]), Number(m[2])];
    const j = pairsOf(sec).find(([i]) => i === body)?.[1]; if (j == null) return false;
    let text = newE[sec][j].text;
    if (m[3]) {
      const have = oldE[sec][body].nested; const want = newE[sec][j].nested;
      if (have.length !== want.length) return false;
      text = want[have.findIndex((n) => n.ref === p.ref)]?.text;
    }
    const r = text == null ? null : doc.find(p.ref, p.find, p.occurrence || 1); if (!r) return false;
    const { pre, post } = service._rangeWithContext(doc, p.ref, r.start, r.end);
    return sideOf([text], { find: p.find, replace: p.replace, pre, post }) === 'after';
  });

  undo.sort((a, b) => (Number(b.appliedVersion) || 0) - (Number(a.appliedVersion) || 0) || b.pid - a.pid);
  for (const p of undo) {
    if (!attempt(doc, () => service._undoCore(ctx, p, by, '한글에 없어 되돌림'))) continue;
    service._reopenCore(ctx, p, by);
    out.returned.push(p.pid);
  }
  for (const p of redo) if (attempt(doc, () => service._applyCore(ctx, p, by))) out.kept.push(p.pid);
  return out;
}

/** 비워진 문단(from)을 가리키던 제안을 문단 to 로 옮긴다. 제안 자리는 제안 메모가 달린 문단이 정하므로(_locate) 메모도 옮긴다 */
function moveTo(service, ctx, p, from, to) {
  const { doc } = ctx;
  if (from.includes(p.afterRef)) p.afterRef = to;
  if (!p.ref || !from.includes(service._locate(doc, p, 'ref'))) return;
  const memo = p.memo && p.memoId ? doc.memos().find((m) => m.id === p.memoId) : null;
  p.ref = to;
  if (p.appliedRange) p.appliedRange.ref = to;
  if (!memo) return;
  const at = p.find ? doc.find(to, p.find, p.occurrence || 1) || doc.find(to, p.find, 1) : null;
  service._memoEdit(ctx, memo.ref, () => service._engine(() => doc.deleteMemo(p.memoId)));
  p.memoId = service._memoEdit(ctx, to, () => service._engine(() => doc.addMemo(to, { start: at?.start ?? 0, end: at?.end ?? 0, author: memo.author, text: memo.text })));
  ctx.dirty = true;
}

/**
 * 편집본을 합친 뒤: 본문이 제안 전 글인데 '반영'으로 남은 제안을 대기로 돌린다(본문은 이미 한글과 같으므로 고치지 않는다).
 * 예전에 어긋난 채 저장된 검토도 여기서 바로잡힌다.
 */
export function settleAfterMerge(service, ctx, by) {
  const { doc, meta } = ctx;
  const returned = [];
  const textAt = (ref) => { try { return ref ? doc.text(ref, 'final') : null; } catch { return null; } };
  // 나눈 문단의 원문이 한 문단으로 돌아왔으면, 비워진 문단을 가리키던 제안도 그 문단으로 옮긴 뒤 하나씩 본다
  const splitBack = new Set();
  for (const p of meta.proposals) {
    if (!eligible(p) || p.refGone || p.type !== 'replace' || !p.split) continue;
    const refs = [service._locate(doc, p, 'ref'), ...(p.split.refs || [])].filter(Boolean);
    if (sideOfSplit(refs.map((r) => textAt(r) ?? ''), p) !== 'before') continue;
    splitBack.add(p);
    const home = refs.find((r) => cps(textAt(r)).join('').includes(cps(p.find).join('')));
    const emptied = refs.filter((r) => r !== home && textAt(r) === '');
    if (home) for (const q of meta.proposals) moveTo(service, ctx, q, emptied, home);
  }
  for (const p of meta.proposals) {
    if (!eligible(p) || p.refGone) continue;
    if (p.type === 'insert') {
      if (!insertGone(insertedRefs(p).map(textAt).filter((t) => t != null), p)) continue;
    } else if (p.split) {
      if (!splitBack.has(p)) continue;
    } else {
      const text = textAt(service._locate(doc, p, 'ref')); if (text == null) continue;
      if (sideOf([text], { find: p.find, replace: p.replace, pre: p.appliedRange?.pre, post: p.appliedRange?.post }) !== 'before') continue;
    }
    for (const k of ['appliedRange', 'appliedFinal', 'autoAccepted', 'insertedGone', 'split', 'formatUndo', 'formatBefore', 'formatAfterFingerprint']) delete p[k];
    service._markUndone(ctx, p, by, '한글에서 다시 불러온 본문에 없음');
    service._reopenCore(ctx, p, by);
    returned.push(p.pid);
  }
  if (returned.length) ctx.dirty = true;
  return returned;
}

/** 글만 합치면 한글에서 없어진 문단이 빈 문단으로 남는다. 전체 반영 때 한글에 빈 줄이 생기지 않게 거둔다 */
export function dropEmptied(service, ctx, refs) {
  const { doc, meta } = ctx;
  const list = refs.map((ref) => ({ ref, ...bodyIndex(ref) })).sort((a, b) => b.sec - a.sec || b.body - a.body);
  for (const { ref, sec, body } of list) {
    const e = doc.bodyEntries()[sec]?.[body];
    if (!body || !e || e.text || e.kind !== 'empty' || e.nested.length || service._paraHasMemo(doc, ref)) continue;
    if (!attempt(doc, () => doc.removeBodyParagraph(sec, body))) continue;
    service._syncChangeIds(meta, doc);
    service._remapRefs(meta, sec, (i) => (i === body ? -1 : i > body ? i - 1 : i));
    ctx.dirty = true; ctx.formatting = true;
  }
}

export function parseUnsent(raw) {
  const list = String(raw || '').split(',').filter(Boolean).map(Number);
  if (list.some((n) => !Number.isSafeInteger(n) || n <= 0)) throw new ServiceError('BAD_ARGS', 'unsent 는 제안 번호 목록입니다');
  return new Set(list);
}
