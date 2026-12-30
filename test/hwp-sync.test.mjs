import test from 'node:test';
import assert from 'node:assert/strict';
import { locateEntry } from '../src/multi-hangul.mjs';
import { paragraphPlaces, planHwpPatches, resolvePositions } from '../src/hwp-patch-plan.mjs';
import { createHwpSync } from '../src/hwp-sync.mjs';
import { memoText, widenToWords } from '../src/highlights.mjs';
import { buildLocatePlanFromParagraphs } from '../src/locate-plan.mjs';

const buildPlan = (paragraphs, { find, ...rest }) => buildLocatePlanFromParagraphs(paragraphs, { text: find, ...rest });
const paras = (...texts) => texts.map((text, i) => ({ ref: `s0/p${i}`, text }));
const cells = (...texts) => texts.map((text, i) => ({ ref: `s0/p3/n${i}`, text }));

/** 한글을 흉내 내는 가짜 브리지. 문단·위치를 그대로 받아 문서 텍스트를 바꾼다 */
function setup(texts) {
  const h = {
    core: { paragraphs: paras(...texts), nonText: [], memoIds: [] },
    hwp: [...texts],
    calls: [],
    reject: () => false, // (patch) => true 면 위치를 못 찾은 것으로 처리
    before: null, // 명령 직전에 끼어드는 동작
  };
  const hash = () => JSON.stringify(h.hwp);
  const bridge = {
    async docState() { return { textHash: hash() }; },
    async patch({ patches }) {
      h.calls.push(['patch', patches.map((p) => `${p.find}→${p.replace}`)]);
      await h.before?.('patch');
      const hashBefore = hash();
      const results = patches.map((p) => {
        if (h.reject(p)) return { ok: false, reason: 'not-found' };
        // occurrence 는 문서 처음부터 센 순번
        let n = p.occurrence;
        for (let i = 0; i < h.hwp.length; i++) {
          for (let at = h.hwp[i].indexOf(p.find); at !== -1; at = h.hwp[i].indexOf(p.find, at + p.find.length)) {
            if (p.exactCell && h.hwp[i] !== p.find) break;
            if (--n === 0) {
              h.hwp[i] = h.hwp[i].slice(0, at) + p.replace + h.hwp[i].slice(at + p.find.length);
              return { ok: true };
            }
          }
        }
        return { ok: false, reason: 'not-found' };
      });
      const res = { ok: true, results, hashBefore, textHash: hash() };
      await h.after?.(res);
      return res;
    },
    async apply(opts) {
      h.calls.push(['apply', opts.mode]);
      await h.before?.('apply');
      if (opts.expectedTextHash !== hash()) throw Object.assign(new Error('edited'), { code: 'HWP_EDITED' });
      h.hwp = h.core.paragraphs.map((p) => p.text);
      return { ok: true, textHash: hash() };
    },
  };
  h.bridge = bridge;
  h.sync = createHwpSync({ loadCore: async () => structuredClone(h.core), bridge, buildPlan, lateWaitMs: 20, persist: (x) => { h.saved = x && structuredClone(x); } });
  h.begin = () => h.sync.begin({ docId: 'd', target: {}, textHash: hash(), clean: true });
  h.edit = (i, find, replace, pid) => {
    h.core.paragraphs[i].text = h.core.paragraphs[i].text.replace(find, replace);
    return { pid, ref: `s0/p${i}`, find, replace };
  };
  h.push = (patches, extra) => h.sync.push({ docId: 'd', patches, allowOverwrite: true, prepareFull: async () => ({ inPath: 'x' }), ...extra });
  h.same = () => assert.deepEqual(h.hwp, h.core.paragraphs.map((p) => p.text));
  return h;
}

test('대소문자가 다른 앞 셀은 세지 않는다', () => {
  const mirror = cells('소음', 'dB', 'db', 'db', '끝');
  const core = cells('소음', 'dB', 'db', 'dB(A)', '끝');
  const { items } = planHwpPatches({ mirror, core, buildPlan });
  assert.equal(items.length, 1);
  assert.equal(items[0].index, 3);
  assert.equal(items[0].occurrence, 2);
  assert.equal(items[0].hasPrev, true);
  assert.equal(items[0].prev, 'db');
});

test('같은 문단에 같은 말이 여러 번 있어도 실제로 바뀐 위치를 고른다', () => {
  const op = { pid: 1, ref: 's0/p0', find: '60', replace: '65' };
  const { items } = planHwpPatches({ mirror: paras('기준 60 및 예측 60 이하'), core: paras('기준 60 및 예측 65 이하'), ops: [op], buildPlan });
  assert.equal(items[0].pos, 11);
  assert.equal(items[0].occurrence, 2);
  assert.equal(items[0].before, '기준60및예측');
});

test('문서 뒤쪽부터 고치고, 같은 문단의 뒤 변경을 문맥에 쓰지 않는다', () => {
  const ops = [
    { pid: 1, ref: 's0/p0', find: '가', replace: 'A' },
    { pid: 2, ref: 's0/p0', find: '다', replace: 'C' },
    { pid: 3, ref: 's0/p1', find: '라', replace: 'D' },
  ];
  const { items } = planHwpPatches({ mirror: paras('가 나 다', '라'), core: paras('A 나 C', 'D'), ops, buildPlan });
  assert.deepEqual(items.map((i) => i.ops[0].pid), [3, 2, 1]);
  assert.ok(!items[2].context.includes('다') && !items[2].after.includes('다'));
});

test('줄바꿈이 생기거나 문단 수가 달라지면 전체 반영이 필요하다', () => {
  assert.equal(planHwpPatches({ mirror: paras('가나'), core: paras('가\n나'), buildPlan }).needsFull, true);
  assert.equal(planHwpPatches({ mirror: paras('가'), core: paras('가', '나'), buildPlan }).needsFull, true);
});

test('빈 찾을말이 있어도 끝난다', () => {
  assert.equal(resolvePositions('가', '나가', [{ find: '', replace: '나' }]), null);
});

test('일부만 들어가면 어떤 제안인지 알리고, 재시도는 빠진 것만 보낸다', async () => {
  const h = setup(['사과', '배', '감']);
  await h.begin();
  h.reject = (p) => p.find === '배';
  const res = await h.push([h.edit(0, '사과', '귤', 1), h.edit(1, '배', '참외', 2), h.edit(2, '감', '밤', 3)]);
  assert.equal(res.appliedCount, 2);
  assert.deepEqual(h.sync.pending.pids, [2]);
  assert.match(h.sync.pending.message, /#2/);
  h.reject = () => false;
  await h.push([]);
  assert.deepEqual(h.calls.at(-1), ['patch', ['배→참외']]);
  assert.equal(h.sync.pending, null);
  h.same();
});

test('앞 반영이 실패해도 다음 반영 때 함께 들어간다', async () => {
  const h = setup(['사과', '배']);
  await h.begin();
  h.reject = () => true;
  await assert.rejects(h.push([h.edit(0, '사과', '귤', 1)]));
  assert.deepEqual(h.sync.pending.pids, [1]);
  h.reject = () => false;
  await h.push([h.edit(1, '배', '참외', 2)]);
  h.same();
});

test('실패한 제안을 되돌리면 한글에 보낼 것이 없다', async () => {
  const h = setup(['사과']);
  await h.begin();
  h.reject = () => true;
  await assert.rejects(h.push([h.edit(0, '사과', '귤', 1)]));
  const n = h.calls.length;
  await h.push([h.edit(0, '귤', '사과', 1)]);
  assert.equal(h.calls.length, n);
  assert.equal(h.sync.pending, null);
});

test('시간 초과 뒤 늦게 끝난 반영은 다시 보내지 않는다', async () => {
  const h = setup(['결과']);
  await h.begin();
  let finish;
  const orig = h.push;
  h.after = (res) => {
    h.after = null;
    const late = new Promise((r) => { finish = () => r(res); });
    throw Object.assign(new Error('timeout'), { code: 'HWP_TIMEOUT', late });
  };
  await assert.rejects(orig([h.edit(0, '결과', '결과(검토)', 1)]), /timeout/);
  await assert.rejects(h.push([]), { code: 'HWP_BUSY' });
  finish();
  await h.push([]);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.hwp, ['결과(검토)']);
  assert.equal(h.sync.pending, null);
});

test('중간에 끊겨 상태를 모르면 텍스트를 비교해 바뀐 경우에만 막는다', async () => {
  const boom = () => { throw Object.assign(new Error('exit'), { code: 'HWP_WORKER_EXIT' }); };
  const a = setup(['결과']);
  await a.begin();
  a.before = boom;
  await assert.rejects(a.push([a.edit(0, '결과', '결과(검토)', 1)]));
  a.before = null;
  await a.push([]);
  assert.deepEqual(a.hwp, ['결과(검토)']);

  const b = setup(['결과']);
  await b.begin();
  b.after = boom;
  await assert.rejects(b.push([b.edit(0, '결과', '결과(검토)', 1)]));
  b.after = null;
  await assert.rejects(b.push([]), { code: 'HWP_UNVERIFIED' });
  assert.deepEqual(b.hwp, ['결과(검토)']);
});

test('한글에서 직접 고친 내용은 텍스트 치환 뒤에도 본문 전체 교체로 덮지 않는다', async () => {
  const h = setup(['사과', '배']);
  await h.begin();
  h.hwp[1] = '배(직접 수정)';
  await h.push([h.edit(0, '사과', '귤', 1)]);
  await assert.rejects(h.push([], { mode: 'reload' }), { code: 'HWP_EDITED' });
  assert.deepEqual(h.hwp, ['귤', '배(직접 수정)']);
});

test('비텍스트 제안과 메모 삭제는 본문 전체로 반영한다', async () => {
  const h = setup(['사과']);
  h.core.memoIds = ['m1'];
  await h.begin();
  h.core.memoIds = [];
  await h.push([]);
  h.core.nonText = [7];
  await h.push([]);
  await h.push([]);
  assert.deepEqual(h.calls.map((c) => c[0]), ['apply', 'apply']);
});

test('불러오지 않은 문서는 반영하지 않는다', async () => {
  const h = setup(['사과']);
  await assert.rejects(h.push([]), { code: 'HWP_NOT_SYNCED' });
});

test('서식 변경을 확인할 수 없으면 본문 전체 교체 전에 동의를 받는다', async () => {
  const h = setup(['사과']);
  await h.begin();
  await h.push([h.edit(0, '사과', '귤', 1)]);
  h.core.nonText = [7];
  await assert.rejects(h.push([], { allowOverwrite: false }), { code: 'HWP_CONFIRM' });
  assert.equal(h.calls.length, 1);
  await h.push([]);
  assert.equal(h.calls.at(-1)[0], 'apply');
});

test('미반영 상태는 저장되고, 다시 켠 뒤 빠진 것만 보낸다', async () => {
  const h = setup(['사과', '배']);
  await h.begin();
  h.reject = (p) => p.find === '배';
  await h.push([h.edit(0, '사과', '귤', 1), h.edit(1, '배', '참외', 2)]);
  const saved = h.saved;
  assert.deepEqual(saved.pids, [2]);

  const again = setup([]);
  again.core = h.core;
  again.hwp = h.hwp;
  again.sync.restore(saved);
  assert.match(again.sync.pending.message, /#2/);
  await again.push([]);
  assert.deepEqual(again.calls, [['patch', ['배→참외']]]);
  assert.equal(again.saved, null);
  again.same();
});

test('다시 켠 사이 한글 내용이 달라졌으면 보내지 않는다', async () => {
  const h = setup(['사과']);
  await h.begin();
  h.reject = () => true;
  await assert.rejects(h.push([h.edit(0, '사과', '귤', 1)]));
  const saved = h.saved;
  h.sync.restore(saved);
  h.hwp = ['다른 내용'];
  await assert.rejects(h.push([]), { code: 'HWP_UNVERIFIED' });
  assert.deepEqual(h.sync.pending.pids, [1]);
});

test('한글 명령을 보내기 직전에 저장해 두고, 다 들어가면 지운다', async () => {
  const h = setup(['사과']);
  await h.begin();
  h.before = () => { h.during = h.saved; };
  await h.push([h.edit(0, '사과', '귤', 1)]);
  assert.deepEqual(h.during.pids, [1]);
  assert.equal(h.saved, null);
});

/** 문단을 나누는 제안을 엔진에 반영한 것처럼 core 를 만든다 */
const splitAt = (h, i, first, second) => {
  const texts = h.core.paragraphs.map((p) => p.text);
  texts.splice(i, 1, first, second);
  h.core.paragraphs = paras(...texts);
};

test('한글을 직접 고친 뒤에는 줄바꿈 제안만 남기고 나머지는 넣는다', async () => {
  const h = setup(['머리', '사과', '본문 문장', '배', '배', '감']);
  await h.begin();
  h.hwp[0] = '머리(직접 수정)';
  const ops = [h.edit(1, '사과', '귤', 1), { pid: 87, ref: 's0/p2', find: '본문 ', replace: '본문\n' }, h.edit(4, '배', '참외', 3), h.edit(5, '감', '밤', 4)];
  splitAt(h, 2, '본문', '문장');
  const res = await h.push(ops, { allowOverwrite: false });
  assert.equal(res.appliedCount, 3);
  assert.deepEqual(h.hwp, ['머리(직접 수정)', '귤', '본문 문장', '배', '참외', '밤']);
  assert.deepEqual(h.sync.pending.pids, [87]);
  assert.match(h.sync.pending.message, /직접 고친 내용.*다시 불러오기.*#87/);
  assert.deepEqual(await h.sync.unsent('d'), [87]);

  // 줄바꿈 제안이 남아 있어도 다음 제안은 들어가고, 이미 넣은 것은 다시 보내지 않는다
  await h.push([h.edit(6, '밤', '대추', 5)]);
  assert.deepEqual(h.calls.at(-1), ['patch', ['밤→대추']]);
  assert.deepEqual(h.sync.pending.pids, [87]);
  await assert.rejects(h.push([]), { code: 'HWP_EDITED' });
  assert.equal(h.hwp[0], '머리(직접 수정)');
});

test('직접 고친 내용이 없으면 줄바꿈 제안까지 본문 전체로 한 번에 넣는다', async () => {
  const h = setup(['사과', '본문 문장']);
  await h.begin();
  const ops = [h.edit(0, '사과', '귤', 1), { pid: 2, ref: 's0/p1', find: '본문 ', replace: '본문\n' }];
  splitAt(h, 1, '본문', '문장');
  await h.push(ops);
  assert.deepEqual(h.calls, [['apply', 'replace']]);
  assert.equal(h.sync.pending, null);
  h.same();
});

test('전체 교체를 거절하면 글자만 바꾸는 수정은 넣고 나머지는 남긴다', async () => {
  const h = setup(['사과', '칸 글']);
  await h.sync.begin({ docId: 'd', target: {}, textHash: JSON.stringify(h.hwp), clean: false });
  await assert.rejects(h.push([h.edit(0, '사과', '귤', 1), h.edit(1, '칸 글', '칸\n글', 2)], { allowOverwrite: false }), { code: 'HWP_CONFIRM' });
  await h.push([], { allowOverwrite: false, textOnly: true });
  assert.deepEqual(h.hwp, ['귤', '칸 글']);
  assert.deepEqual(h.sync.pending.pids, [2]);
  await h.push([]);
  assert.equal(h.sync.pending, null);
  h.same();
});

test('표를 넣는 제안이 막혀도 글 제안은 들어가고 표 제안이 남았다고 알린다', async () => {
  const h = setup(['사과', '배']);
  await h.begin();
  h.hwp[1] = '배(직접 수정)';
  const op = h.edit(0, '사과', '귤', 1);
  h.core.paragraphs = [h.core.paragraphs[0], { ref: 's0/p1', text: '' }, { ref: 's0/p1/n0', text: '배' }, { ref: 's0/p2', text: '배' }];
  h.core.nonText = [7];
  await h.push([op, { nonText: true, type: 'table' }]);
  assert.deepEqual(h.hwp, ['귤', '배(직접 수정)']);
  assert.deepEqual(h.sync.pending.pids, [7]);
  assert.deepEqual(await h.sync.unsent('d'), [7]);
});

/** 형광펜까지 흉내 낸다. h.pens = 한글에 칠해진 [문단, 글] */
function setupPens(texts) {
  const h = setup(texts);
  h.pens = [];
  h.stored = {};
  h.missPen = () => false;
  const pen = async ({ marks, erase }) => {
    h.calls.push([erase ? 'erase' : 'mark', marks.map((m) => m.find)]);
    return {
      results: marks.map((m) => {
        let n = m.occurrence;
        const i = h.hwp.findIndex((t) => { for (let at = t.indexOf(m.find); at !== -1; at = t.indexOf(m.find, at + m.find.length)) if (--n === 0) return true; return false; });
        if (i < 0 || h.missPen(m)) return { ok: false };
        if (erase) h.pens = h.pens.filter(([p, t]) => p !== i || t !== m.find);
        else h.pens.push([i, m.find]);
        return { ok: true };
      }),
    };
  };
  h.sync = createHwpSync({
    loadCore: async () => structuredClone(h.core),
    bridge: { ...h.bridge, mark: pen },
    buildPlan,
    highlights: { get: (id) => h.stored[id] || [], set: (id, marks) => { h.stored[id] = structuredClone(marks); } },
  });
  h.mark = (patches, extra) => h.push(patches, { highlight: true, ...extra });
  return h;
}

test('반영한 곳을 어절 단위로 칠하고, 제안별·한 번에 지운다', async () => {
  const h = setupPens(['맑은 사과를 샀다', '붉은 배가 있다', '감']);
  await h.begin();
  const res = await h.mark([h.edit(0, '사과', '귤', 1), h.edit(1, '배', '참외', 2)]);
  assert.equal(res.highlighted, 2);
  assert.deepEqual(h.pens.sort(), [[0, '귤를'], [1, '참외가']]);
  assert.deepEqual(await h.sync.clearMarks({ docId: 'd', pids: [1] }), { cleared: 1, missed: 0 });
  assert.deepEqual(h.pens, [[1, '참외가']]);
  await h.sync.clearMarks({ docId: 'd' });
  assert.deepEqual([h.pens, h.sync.marks, h.stored.d], [[], [], []]);
  h.same();
});

test('표시를 끄면 칠하지 않고, 앞서 칠한 자리는 뒤 반영에 맞춰 옮긴다', async () => {
  const h = setupPens(['가 나 다 라']);
  await h.begin();
  await h.mark([h.edit(0, '다', '셋째', 1)]);
  await h.push([h.edit(0, '가', '첫번째', 2)]);
  assert.deepEqual(h.sync.marks.map((m) => [m.pid, m.pos, m.text]), [[1, 6, '셋째']]);
  assert.equal((await h.sync.clearMarks({ docId: 'd', pids: [1] })).cleared, 1);
  assert.deepEqual(h.pens, []);
});

test('되돌리기 전에 그 제안의 형광펜을 지우고 새로 칠하지 않는다', async () => {
  const h = setupPens(['붉은 사과를 샀다']);
  await h.begin();
  await h.mark([h.edit(0, '사과', '귤', 1)]);
  await h.mark([{ ...h.edit(0, '귤', '사과', 1), undo: true }]);
  assert.deepEqual(h.calls.map((c) => c[0]), ['patch', 'mark', 'erase', 'patch']);
  assert.deepEqual([h.pens, h.sync.marks], [[], []]);
  h.same();
});

test('본문 전체를 바꾼 뒤에는 전에 칠한 곳과 새로 넣은 문단을 함께 칠한다', async () => {
  const h = setupPens(['붉은 사과를 샀다', '끝']);
  await h.begin();
  await h.mark([h.edit(0, '사과', '귤', 1)]);
  h.pens = []; // 넣는 파일에는 형광펜이 없다
  h.core.paragraphs = paras('붉은 귤를 샀다', '새 문단입니다', '끝');
  h.core.nonText = [5];
  h.core.owners = [{ pid: 5, ref: '', refs: ['s0/p1'], before: null }];
  await h.mark([{ nonText: true, pid: 5 }]);
  assert.deepEqual(h.pens.sort(), [[0, '귤를'], [1, '새 문단입니다']]);
  assert.deepEqual(h.sync.marks.map((m) => m.pid).sort(), [1, 5]);
});

test('찾지 못한 형광펜은 기록에 남겨 다시 지울 수 있고 반영은 성공으로 둔다', async () => {
  const h = setupPens(['붉은 사과를 샀다', '배']);
  await h.begin();
  h.missPen = (m) => m.find === '참외';
  const res = await h.mark([h.edit(0, '사과', '귤', 1), h.edit(1, '배', '참외', 2)]);
  assert.deepEqual([res.appliedCount, res.highlighted, res.highlightMissed, h.sync.pending], [2, 1, 1, null]);
  h.missPen = () => true;
  assert.deepEqual(await h.sync.clearMarks({ docId: 'd' }), { cleared: 0, missed: 1 });
  assert.equal(h.sync.marks.length, 1);
});

/** 메모까지 흉내 낸다. 메모를 달면 본문 지문이 바뀌고, 지울 때는 적힌 글로 찾는다 */
function setupMemos(texts) {
  const h = setupPens(texts);
  h.memos = [];
  h.sent = [];
  const hash = () => JSON.stringify([h.hwp, h.memos]);
  const wrap = (fn) => async (opts) => {
    if (opts.expectedTextHash !== undefined) assert.equal(opts.expectedTextHash, hash(), '메모를 단 뒤의 지문을 기준으로 삼아야 한다');
    const hashBefore = hash();
    const res = await fn({ ...opts, expectedTextHash: JSON.stringify(h.hwp) });
    return { ...res, hashBefore, textHash: hash() };
  };
  const mark = async ({ marks, erase }) => {
    h.sent.push(...marks);
    const hashBefore = hash();
    const results = marks.map((m) => {
      if (!m.memo) return { ok: true, place: '7/0' };
      if (!erase) { h.memos.push([m.find, m.memo]); return { ok: true }; }
      const i = h.memos.findIndex(([, t]) => t === m.memo);
      if (i >= 0) h.memos.splice(i, 1);
      return { ok: i >= 0 };
    });
    return { results, hashBefore, textHash: hash() };
  };
  h.core.notes = new Map();
  h.sync = createHwpSync({
    loadCore: async () => structuredClone(h.core),
    bridge: { ...h.bridge, patch: wrap(h.bridge.patch), apply: wrap(async (o) => { h.memos.length = 0; return h.bridge.apply(o); }), mark }, // 넣는 파일에는 메모가 없다
    buildPlan,
    highlights: { get: (id) => h.stored[id] || [], set: (id, marks) => { h.stored[id] = structuredClone(marks); } },
  });
  h.begin = () => h.sync.begin({ docId: 'd', target: {}, textHash: hash(), clean: true });
  h.fix = (i, find, replace, pid) => {
    h.core.notes.set(pid, memoText({ pid, type: 'replace', find, replace }));
    return h.edit(i, find, replace, pid);
  };
  h.note = (patches, extra) => h.push(patches, { highlight: true, memo: true, ...extra });
  return h;
}

test('반영한 곳마다 변경 전·후를 적은 메모를 하나씩 달고, 되돌리면 그 메모만 지운다', async () => {
  const h = setupMemos(['붉은 사과를 샀다', '배가 있다']);
  await h.begin();
  const res = await h.note([h.fix(0, '사과', '귤', 1), h.fix(1, '배', '참외', 2)]);
  assert.deepEqual([res.highlighted, res.memoed, res.memoMissed], [2, 2, 0]);
  assert.deepEqual(h.memos.map(([, t]) => t).sort(), ['[AI 반영] 제안 #1\n변경 전: 사과\n변경 후: 귤', '[AI 반영] 제안 #2\n변경 전: 배\n변경 후: 참외']);
  assert.ok(h.sync.marks.every((m) => !m.place), '메모를 달면 밀리는 표 칸 자리는 적어 두지 않는다');
  await h.note([{ ...h.edit(0, '귤', '사과', 1), undo: true }]);
  assert.deepEqual(h.memos.map(([, t]) => t.split('\n')[0]), ['[AI 반영] 제안 #2']);
  assert.deepEqual(await h.sync.clearMarks({ docId: 'd' }), { cleared: 2, missed: 0 });
  assert.deepEqual([h.memos, h.sync.marks, h.sync.pending], [[], [], null]);
  h.same();
});

test('형광펜과 메모를 따로 끄고 켤 수 있다', async () => {
  const h = setupMemos(['가 나', '다 라']);
  await h.begin();
  const only = await h.note([h.fix(0, '가', '하나', 1)], { highlight: false });
  assert.deepEqual([only.highlighted, only.memoed, h.sync.marks.length], [0, 1, 1]);
  const pens = await h.note([h.fix(1, '다', '셋', 2)], { memo: false });
  assert.deepEqual([pens.highlighted, pens.memoed, h.memos.length], [1, 0, 1]);
});

test('메모가 달린 글을 다시 고치면 앞 메모의 내용을 새 메모에 이어 적는다', async () => {
  const h = setupMemos(['공사비 100억원']);
  await h.begin();
  await h.note([h.fix(0, '100', '120', 1)]);
  await h.note([h.fix(0, '120', '130', 2)]);
  assert.deepEqual(h.memos.map(([, t]) => t), ['[AI 반영] 제안 #1\n변경 전: 100\n변경 후: 120\n[AI 반영] 제안 #2\n변경 전: 120\n변경 후: 130']);
});

test('본문 전체를 바꾼 뒤 전에 단 메모를 다시 달고, 새 문단에는 메모를 하나만 단다', async () => {
  const h = setupMemos(['붉은 사과를 샀다', '끝']);
  await h.begin();
  await h.note([h.fix(0, '사과', '귤', 1)]);
  h.core.paragraphs = paras('붉은 귤를 샀다', '새 문단 하나', '새 문단 둘', '끝');
  h.core.nonText = [5];
  h.core.owners = [{ pid: 5, ref: '', refs: ['s0/p1', 's0/p2'], before: null }];
  h.core.notes.set(5, memoText({ pid: 5, type: 'insert', text: '새 문단 하나\n새 문단 둘' }));
  const res = await h.note([{ nonText: true, pid: 5 }]);
  assert.deepEqual([res.highlighted, res.memoed], [3, 2]);
  assert.deepEqual(h.memos.sort(), [
    ['귤를', '[AI 반영] 제안 #1\n변경 전: 사과\n변경 후: 귤'],
    ['새 문단 하나', '[AI 반영] 제안 #5\n변경 전: (없음)\n변경 후: 새 문단 하나 새 문단 둘'],
  ]);
  h.same();
});

test('메모 글은 줄바꿈을 없애고 지운 글과 구조 변경도 적는다', () => {
  assert.equal(memoText({ pid: 3, type: 'replace', find: '가\n나', replace: '' }), '[AI 반영] 제안 #3\n변경 전: 가 나\n변경 후: (삭제)');
  assert.equal(memoText({ pid: 4, type: 'table_edit', summary: '표 2행 추가' }), '[AI 반영] 제안 #4\n변경 내용: 표 2행 추가');
});

test('공백만 바뀌면 양옆 어절을 칠한다', () => {
  const at = (text, s, e) => text.slice(...widenToWords(text, s, e));
  assert.equal(at('이 띄어 쓰기 는', 4, 5), '띄어 쓰기');
  assert.equal(at('이 띄어쓰기 는', 4, 4), '띄어쓰기');
  assert.equal(at('가 다', 2, 2), '가 다');
});

test('고정폭 빈칸은 자리로만 세고 글자 수에서 뺀다', () => {
  const place = paragraphPlaces(paras('3개월', '∙\u2007현장 조사시', '3개월'));
  const at = place(1, 5);
  assert.deepEqual([at.para, at.offset, at.offsetHidden, at.paraLength], ['∙현장조사시', 5, 1, 7]);
  assert.deepEqual([place(2, 0).paraNth, place(2, 0).paraTotal], [2, 2]);
  // 같은 문단의 앞선 수정이 들어가도 자리를 찾는 글(paraKey)은 고치기 전 것이다
  const moved = place(1, 0, '∙\u2007현장 조사 때');
  assert.deepEqual([moved.paraKey, moved.para], ['∙현장조사시', '∙현장조사때']);
});

test('시간이 모자라 시도하지 못한 곳은 찾지 못한 곳과 따로 알리고, 다시 적용하면 이어서 넣는다', async () => {
  const h = setup(['가 나', '다 라', '마 바']);
  await h.begin();
  h.reject = (p) => p.find !== '마';
  h.after = (res) => { res.results.at(-1).reason = 'deadline'; };
  await h.push([h.edit(0, '가', 'A', 1), h.edit(1, '다', 'B', 2), h.edit(2, '마', 'C', 3)]);
  assert.match(h.sync.pending.message, /확인하지 못해 1곳/);
  assert.match(h.sync.pending.message, /시간이 모자라 1곳/);
  h.reject = () => false;
  h.after = null;
  await h.push([]);
  assert.equal(h.sync.pending, null);
  h.same();
});

test('한글에 아직 넣지 못한 수정은 위치 보기에서 고치기 전 글로 찾는다', async () => {
  const h = setup(['가 나', '사과 하나', '사과 둘']);
  await h.begin();
  h.reject = () => true;
  await assert.rejects(h.push([h.edit(2, '사과', '사과나무', 1)]));
  const mirror = h.sync.mirrorOf('d');
  const entry = locateEntry(mirror, 's0/p2', ['사과나무', '사과']);
  assert.deepEqual([entry.ref, entry.find, entry.paraKey], ['s0/p2', '사과', '사과둘']);
  assert.equal(locateEntry(mirror, 's0/p2', ['없는 글', '']), null);
  assert.equal(h.sync.mirrorOf('다른 문서'), null);
});
