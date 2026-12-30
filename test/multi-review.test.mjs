import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMultiReview } from '../src/multi-review.mjs';
import { assertOpenableHwp, editHwpx, hashOf, listFolder, readUnits, resolveInside, resolveRoot } from '../src/multi-files.mjs';
import { patchEntry, selectEntry } from '../src/multi-hangul.mjs';
import { buildReviewPrompt, evidenceSpot, findQuote, parseFindings, pickUnits, shareBudget, unitsFromText, verifyFindings } from '../src/multi-units.mjs';

const SAMPLE = fs.readFileSync(new URL('../vendor/hwpxcowork/server/examples/tutorial-agency-skill/attachments/a1.hwpx', import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-multi-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let seq = 0;

/** 문서 폴더와 검토 기록이 따로 있는 시험 환경. open 에 경로를 넣으면 한글에서 열린 것으로 본다 */
function setup(answer, extra = {}) {
  const base = path.join(tmp, String(++seq));
  const root = path.join(base, 'docs');
  fs.mkdirSync(root, { recursive: true });
  const { hangul, ...rest } = extra;
  const env = { root, base, sent: [], open: { paths: [], titles: [] }, stateFile: path.join(base, 'multi.json'), backupDir: path.join(base, 'backups') };
  env.create = () => createMultiReview({
    stateFile: env.stateFile,
    backupDir: env.backupDir,
    askAi: async (req) => { env.sent.push(req); return typeof answer === 'function' ? answer(req) : JSON.stringify(answer); },
    hangul: { openDocs: async () => { if (env.open instanceof Error) throw env.open; return env.open; }, focus: async () => env.window || null, ...hangul },
    companyOf: (p) => `회사-${p}`,
    ...rest,
  });
  env.put = (name, data) => { const p = path.join(root, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p; };
  env.multi = env.create();
  return env;
}
const evidence = (file, line, quote, value) => ({ file, line, quote, value });
const finding = (o) => ({ kind: 'mismatch', category: 'number', title: '제목', reason: '이유', correction: '', evidence: [], ...o });
async function approval(multi, names, req = {}) {
  if (!names.length) return undefined;
  let id;
  await assert.rejects(multi.start({ provider: 'codex', ...req }), (e) => {
    assert.equal(e.code, 'AI_TRANSFER_NOTICE');
    assert.deepEqual(e.payload.files.map((f) => f.rel), names);
    id = e.payload.confirmationId;
    return Boolean(id);
  });
  return id;
}

async function run(multi, names, req = {}) {
  await multi.start({ provider: 'codex', acknowledge: await approval(multi, names, req), ...req });
  await multi.settled();
  return multi.view();
}

test('폴더 목록은 지원 형식만 고를 수 있게 하고, 읽지 못하는 형식은 이유를 붙인다', async () => {
  const { root, put } = setup({});
  put('나.txt', 'a'); put('하위/가.hwpx', 'x'); put('옛.xls', 'x'); put('그림.png', 'x'); put('실행.exe', 'x'); put('~$나.docx', 'x'); put('.숨김.txt', 'x');
  const list = await listFolder(resolveRoot(`"${root}"`));
  assert.deepEqual(list.files.filter((f) => !f.reason).map((f) => f.rel), ['나.txt', '하위/가.hwpx']);
  assert.match(list.files.find((f) => f.ext === '.xls').reason, /\.xlsx로 저장/);
  assert.match(list.files.find((f) => f.ext === '.png').reason, /그림/);
  assert.equal(list.others, 1);
  assert.throws(() => resolveRoot('docs'), /전체 경로/);
  assert.throws(() => resolveRoot(path.join(root, '없음')), (e) => e.status === 404);
  assert.throws(() => resolveRoot(path.join(root, '나.txt')), /폴더 경로/);
});

test('지정한 폴더 밖의 파일은 경로를 바꿔 요청해도, 링크로 이어도 읽지 않는다', async () => {
  const { root, base, put, multi } = setup({});
  put('안.txt', 'a');
  const outside = path.join(base, 'docs-밖');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, '비밀.txt'), 'x');
  fs.symlinkSync(outside, path.join(root, '연결'), 'junction');
  for (const rel of ['../docs-밖/비밀.txt', '..\\docs-밖\\비밀.txt', path.join(outside, '비밀.txt'), '연결/비밀.txt', '안.txt:stream.txt', '\\\\서버\\공유\\a.txt', '']) {
    assert.throws(() => resolveInside(resolveRoot(root), rel), (e) => e.status === 403, rel);
  }
  assert.throws(() => multi.link(root, ['안.txt', '연결/비밀.txt']), (e) => e.status === 403);
  assert.deepEqual(multi.view().files, []);
  assert.deepEqual((await listFolder(resolveRoot(root))).files.map((f) => f.rel), ['안.txt']);
});

test('읽지 못한 파일은 이유를 보여 주고 나머지로 검토한다', async () => {
  const { root, put, multi } = setup({ findings: [], more: false });
  put('a.txt', '사업비 10억원'); put('b.txt', '사업비 10억원'); put('빈.txt', ''); put('가짜.hwpx', '문서보안'); put('깨짐.docx', 'PK아님');
  multi.link(root, ['a.txt', 'b.txt', '빈.txt', '가짜.hwpx', '깨짐.docx']);
  const v = await run(multi, ['a.txt', 'b.txt']);
  const by = Object.fromEntries(v.files.map((f) => [f.name, f]));
  assert.equal(by['a.txt'].status, 'ok');
  assert.match(by['빈.txt'].error, /빈 파일/);
  assert.match(by['가짜.hwpx'].error, /DRM/);
  assert.match(by['깨짐.docx'].error, /DRM/);
  assert.equal(v.run.status, 'done');
  assert.deepEqual(v.review.skipped.map((s) => s.name), ['빈.txt', '가짜.hwpx', '깨짐.docx']);
  multi.link(root, ['a.txt']);
  assert.deepEqual(multi.view().files.map((f) => f.rel), ['a.txt'], '연결 해제');
  await assert.rejects(multi.start({ provider: 'codex', acknowledge: ['a.txt'] }), /두 개 이상/);
});

test('처음 보내는 파일은 이름을 알리고 확인받은 뒤에만 AI에 보낸다', async () => {
  const { root, put, multi, sent } = setup({ findings: [], more: false });
  put('a.txt', '가'); put('b.txt', '나'); put('c.txt', '다');
  multi.link(root, ['a.txt', 'b.txt']);
  await assert.rejects(multi.start({ provider: 'codex' }), (e) => {
    assert.equal(e.code, 'AI_TRANSFER_NOTICE');
    assert.deepEqual(e.payload.files.map((f) => f.name), ['a.txt', 'b.txt']);
    assert.match(e.message, /회사-codex/);
    return true;
  });
  assert.equal(sent.length, 0);
  assert.equal(multi.view().run, null);
  await run(multi, ['a.txt', 'b.txt']);
  await run(multi, []);
  assert.equal(sent.length, 2, '확인한 파일은 다시 묻지 않는다');
  multi.link(root, ['a.txt', 'b.txt', 'c.txt']);
  await assert.rejects(multi.start({ provider: 'codex' }), (e) => e.payload.files.length === 1 && e.payload.files[0].name === 'c.txt' && e.payload.alreadySent === 2);
  await assert.rejects(multi.start({ provider: 'claude-code' }), (e) => e.payload.files.length === 3, '다른 회사에는 다시 묻는다');
});

test('전송 확인은 같은 폴더, 파일 목록, AI 제공자에 한 번만 유효하다', async () => {
  const { root, put, multi, sent } = setup({ findings: [], more: false });
  const names = ['a.txt', 'b.txt'];
  for (const name of names) { put(name, '기존'); put('새사업/' + name, '다른 문서'); }
  multi.link(root, names);
  const old = await approval(multi, names);
  multi.link(path.join(root, '새사업'), names);
  const denied = (acknowledge, provider = 'codex') =>
    assert.rejects(multi.start({ provider, acknowledge }), { code: 'AI_TRANSFER_NOTICE' });
  await denied(old);
  await denied(names);
  await denied(await approval(multi, names), 'claude-code');
  const current = await approval(multi, names);
  assert.equal(sent.length, 0);
  await multi.start({ provider: 'codex', acknowledge: current });
  await multi.settled();
  await denied(current);
  assert.equal(sent.length, 1);
  assert.match(sent[0].prompt, /다른 문서/);
});

test('원문에서 확인되지 않는 인용은 빼고, 확인된 인용은 원문 글자로 보여 준다', () => {
  const files = [
    { id: 'F1', ext: '.txt', units: unitsFromText('1. 개요\n총사업비는 1,200백만원이다.\n기간은 3년이다.', '.txt') },
    { id: 'F2', ext: '.txt', units: unitsFromText('총사업비는  1,300백만원이다.\n기간은 3년이다.', '.txt') },
  ];
  const { findings, dropped } = verifyFindings([
    finding({ evidence: [evidence('F1', 2, '총사업비는 1,200백만원', '1,200백만원'), evidence('F2', 9, '총사업비는 1,300백만원', '1,300백만원')] }),
    finding({ evidence: [evidence('F1', 2, '총사업비는 9,999백만원', '9,999'), evidence('F2', 1, '1,300백만원', '1,300')] }),
    finding({ evidence: [evidence('F1', 3, '기간은 3년', '3년'), evidence('F2', 2, '기간은 3년', '3년')] }),
    finding({ kind: 'error', evidence: [evidence('F9', 1, '없음', '없음')] }),
    finding({ kind: 'error', correction: '4년', evidence: [evidence('F1', 3, '지어낸 글', '글'), evidence('F1', 3, '기간은 3년', '3년')] }),
    { kind: 'error' }, null,
  ], files);
  assert.equal(findings.length, 2);
  assert.equal(dropped, 5);
  assert.deepEqual(findings[0].evidence.map((e) => e.quote), ['총사업비는 1,200백만원', '총사업비는  1,300백만원']);
  assert.equal(findings[0].evidence[0].label, '1. 개요 › 2번째 줄');
  assert.equal(findings[0].evidence[1].line, 1, '줄 번호가 틀려도 원문 위치로 바로잡는다');
  assert.equal(findings[1].correction, '', '첫 근거가 빠지면 고칠 말도 쓰지 않는다');
  assert.equal(findQuote('가 | 나 다', '나다')[0], 4);
});

test('쪽·시트·슬라이드 위치를 붙이고, 긴 문서는 몫을 나눠 일부만 보낸 것을 알린다', () => {
  const pdf = unitsFromText('## 쪽 1\n가\n## 쪽 2\n나', '.pdf');
  assert.deepEqual(pdf.map((u) => u.label), ['1쪽', '2쪽']);
  const xlsx = unitsFromText('## 시트: 예산 (3×2)\n항목\t금액\n\n합계\t10', '.xlsx');
  assert.deepEqual(xlsx.map((u) => [u.label, u.text]), [['시트 예산 · 1행', '항목 | 금액'], ['시트 예산 · 3행', '합계 | 10']]);
  assert.deepEqual(shareBudget([10, 1000, 1000], 210), [10, 100, 100]);
  const long = { units: unitsFromText('가나다라마바사\n'.repeat(100), '.txt') };
  const [small, big] = pickUnits([{ units: pdf }, long], 300);
  assert.equal(small.partial, false);
  assert.equal(small.percent, 100);
  assert.equal(big.partial, true);
  assert.ok(big.percent > 0 && big.percent < 100 && big.units.length < 100);
  assert.match(buildReviewPrompt([{ id: 'F1', name: '긴.txt', ...big }], { tag: 't' }), /\[\[t F1 시작: 긴\.txt \(길어서 앞부분만\)\]\]/);
});

test('AI 답이 정해진 형식이 아니면 결과로 저장하지 않는다', async () => {
  assert.deepEqual(parseFindings('```json\n{"findings":[],"more":true}\n```'), { findings: [], more: true });
  const { root, put, multi } = setup(() => '죄송합니다');
  put('a.txt', '가'); put('b.txt', '나');
  multi.link(root, ['a.txt', 'b.txt']);
  const v = await run(multi, ['a.txt', 'b.txt']);
  assert.equal(v.run.status, 'failed');
  assert.equal(v.run.code, 'BAD_AI_RESULT');
  assert.equal(v.review, null);
});

test('검토를 취소하면 늦게 온 답을 쓰지 않고, 도는 동안에는 연결을 바꾸지 못한다', async () => {
  let release;
  const { root, put, multi } = setup(() => new Promise((r) => { release = r; }));
  put('a.txt', '가'); put('b.txt', '나');
  multi.link(root, ['a.txt', 'b.txt']);
  await multi.start({ provider: 'codex', acknowledge: await approval(multi, ['a.txt', 'b.txt']) });
  assert.throws(() => multi.link(root, []), (e) => e.code === 'BUSY');
  await assert.rejects(multi.start({ provider: 'codex' }), (e) => e.code === 'BUSY');
  assert.equal(multi.cancel().run.status, 'cancelled');
  release('{"findings":[],"more":false}');
  await multi.settled();
  assert.equal(multi.view().run.status, 'cancelled');
  assert.equal(multi.view().review, null);
});

const A = '2026. 8. 5.(수) 08:00';
const B = '2026. 8. 6.(목) 08:00';
const TITLE = '문체부 하반기 업무보고';
/** 배포 일시가 서로 다른 HWPX 두 개와 텍스트 하나를 검토한 상태 */
async function hwpxCase() {
  const units = (await readUnits(SAMPLE, 'a.hwpx')).units;
  const row = units.find((u) => u.text.includes(A));
  const seg = row.segs.find((s) => row.text.slice(s.start, s.end) === A);
  const other = (await editHwpx(SAMPLE, { ref: seg.ref, paraText: A, start: 0, before: A }, B)).bytes;
  const title = units.find((u) => u.text.includes(TITLE));
  const env = setup({
    more: false,
    findings: [
      finding({ category: 'date', evidence: [evidence('F1', row.n, `배포 ${A}`, A), evidence('F2', row.n, B, B), evidence('F3', 1, A, A)] }),
      finding({ kind: 'error', category: 'term', correction: '문화체육관광부', evidence: [evidence('F1', title.n, `${TITLE}`, '문체부')] }),
    ],
  });
  env.a = env.put('a.hwpx', SAMPLE);
  env.b = env.put('b.hwpx', other);
  env.c = env.put('c.txt', `배포 ${A}`);
  env.multi.link(env.root, ['a.hwpx', 'b.hwpx', 'c.txt']);
  env.view = await run(env.multi, ['a.hwpx', 'b.hwpx', 'c.txt']);
  env.textOf = async (p) => (await readUnits(fs.readFileSync(p), path.basename(p))).units.map((u) => u.text);
  env.units = units.map((u) => u.text);
  return env;
}

test('재검토 중 완료 표시는 잠기고 취소하면 보존되며 새 결과에는 이어지지 않는다', async () => {
  const { multi, view } = await hwpxCase();
  const req = { reviewId: view.review.id, findingId: 1, done: true };
  multi.setDone(req);
  const review = multi.start({ provider: 'codex' });
  assert.throws(() => multi.setDone({ ...req, done: false }), { code: 'BUSY' });
  multi.cancel();
  await review.catch((err) => assert.equal(err.code, 'ABORTED'));
  await multi.settled();
  assert.equal(multi.view().review.findings[0].done, true);
  const next = await run(multi, []);
  assert.notEqual(next.review.id, req.reviewId);
  assert.equal(next.review.findings[0].done, false);
  assert.throws(() => multi.setDone(req), { code: 'STALE_REVIEW' });
});

test('검토만으로는 원본이 바뀌지 않고, 양쪽 원문과 위치가 함께 나온다', async () => {
  const { a, view, sent } = await hwpxCase();
  assert.equal(hashOf(fs.readFileSync(a)), hashOf(SAMPLE));
  const [f] = view.review.findings;
  assert.deepEqual(f.evidence.map((e) => [e.name, e.value]), [['a.hwpx', A], ['b.hwpx', B], ['c.txt', A]]);
  assert.match(f.evidence[0].label, /^표 2 · 1행$/);
  assert.deepEqual(f.evidence[0].suggestions, [{ label: 'b.hwpx 내용으로', text: B, sourceIndex: 1, value: B }]);
  assert.deepEqual(f.evidence[2].suggestions, [], 'HWPX 가 아닌 파일은 고치지 않는다');
  assert.equal(sent.length, 1);
  assert.match(sent[0].prompt, /a\.hwpx/);
});

test('연결이 달라지면 이전 폴더 확인 없이 수정하거나 되돌릴 수 없다', async () => {
  const { multi, root, view, a } = await hwpxCase();
  const req = { reviewId: view.review.id, findingId: 1, index: 0, text: B };
  assert.equal(view.review.previous, false);
  assert.equal(multi.link(root, ['b.hwpx', 'c.txt']).review.previous, true);
  await assert.rejects(multi.fix(req), { code: 'PREVIOUS_REVIEW' });
  await assert.rejects(multi.fix({ ...req, confirmedRoot: 'other' }), { code: 'PREVIOUS_REVIEW' });
  await multi.fix({ ...req, confirmedRoot: root });
  await assert.rejects(multi.undo(req), { code: 'PREVIOUS_REVIEW' });
  assert.equal(multi.link(root, ['b.hwpx', 'c.txt', 'a.hwpx']).review.previous, false);
  await multi.undo(req);
  assert.equal(hashOf(fs.readFileSync(a)), hashOf(SAMPLE));
});

test('고른 파일에만 반영하고, 되돌리면 처음과 같은 파일이 된다', async () => {
  const env = await hwpxCase();
  const { multi, a, b, backupDir } = env;
  const reviewId = env.view.review.id;
  const beforeB = hashOf(fs.readFileSync(b));
  const { backupPath, view } = await multi.fix({ reviewId, findingId: 1, index: 0, text: B });
  assert.equal(hashOf(fs.readFileSync(backupPath)), hashOf(SAMPLE));
  assert.match(path.basename(backupPath), /^a_backup_\d{8}_\d{6}_\d{3}\.hwpx$/);
  assert.deepEqual(await env.textOf(a), env.units.map((t) => t.replace(A, B)), '그 문구 말고는 그대로다');
  assert.equal(hashOf(fs.readFileSync(b)), beforeB);
  assert.equal(view.review.findings[0].evidence[0].applied.text, B);
  assert.equal(view.review.findings[0].evidence[0].applied.value, B);
  await assert.rejects(multi.fix({ reviewId, findingId: 1, index: 0, text: B }), /이미 반영/);
  assert.deepEqual(fs.readdirSync(env.root).sort(), ['a.hwpx', 'b.hwpx', 'c.txt'], '임시 파일이 남지 않는다');

  // 앱을 다시 켜도 되돌릴 수 있다
  const again = env.create();
  const undone = await again.undo({ reviewId, findingId: 1, index: 0 });
  assert.equal(undone.view.review.findings[0].evidence[0].applied, null);
  assert.equal(hashOf(fs.readFileSync(a)), hashOf(SAMPLE));
  assert.equal(fs.readdirSync(backupDir).length, 1);
});

test('반영 뒤 다른 곳을 또 고쳤으면, 되돌릴 때 그 문구만 되돌린다', async () => {
  const { multi, a, view, textOf, units } = await hwpxCase();
  const reviewId = view.review.id;
  await multi.fix({ reviewId, findingId: 1, index: 0, text: B });
  await multi.fix({ reviewId, findingId: 2, index: 0, text: '문화체육관광부 하반기 업무보고' });
  await multi.undo({ reviewId, findingId: 1, index: 0 });
  assert.deepEqual(await textOf(a), units.map((t) => t.replace(TITLE, '문화체육관광부 하반기 업무보고')));
});

test('한글에서 열린 파일, 바뀐 파일, 고칠 수 없는 형식에는 쓰지 않는다', async () => {
  const env = await hwpxCase();
  const { multi, a } = env;
  const req = { reviewId: env.view.review.id, findingId: 1, index: 0, text: B };
  env.open = { paths: ['', a.toUpperCase()], titles: [] };
  await assert.rejects(multi.fix(req), (e) => e.code === 'FILE_OPEN');
  env.open = { paths: [], titles: ['a.hwpx [경로] - 한글'] };
  await assert.rejects(multi.fix(req), (e) => e.code === 'FILE_OPEN');
  env.open = new Error('응답 없음');
  await assert.rejects(multi.fix(req), (e) => e.code === 'HWP_UNKNOWN');
  env.open = { paths: [], titles: [] };
  assert.equal(hashOf(fs.readFileSync(a)), hashOf(SAMPLE));

  await assert.rejects(multi.fix({ ...req, index: 2 }), /한글 파일\(HWPX·HWP\)만/);
  await assert.rejects(multi.fix({ ...req, text: A }), /원문과 같습니다/);
  await assert.rejects(multi.fix({ ...req, text: ' ' }), /입력/);
  await assert.rejects(multi.fix({ ...req, reviewId: 'x' }), (e) => e.code === 'STALE_REVIEW');

  fs.copyFileSync(env.b, a);
  const changed = hashOf(fs.readFileSync(a));
  await assert.rejects(multi.fix(req), (e) => e.code === 'MOVED');
  assert.equal(hashOf(fs.readFileSync(a)), changed);
  assert.equal(fs.existsSync(env.backupDir), false, '바꾸지 않았으면 백업도 만들지 않는다');
});

/** 한글 5.x 파일의 앞부분만 흉내 낸 것. flags: 2 = 암호, 16 = DRM */
function fakeHwp(flags) {
  const b = Buffer.alloc(1024);
  b.writeUInt32BE(0xd0cf11e0, 0);
  b.write('HWP Document File', 512);
  b.writeUInt32LE(flags, 512 + 36);
  return b;
}

test('HWP는 한글로 변환해 읽고, 암호나 DRM이 있으면 한글을 띄우지 않고 이유를 알린다', async () => {
  let converted = 0;
  let broken = false;
  const { root, put, multi, create } = setup({ findings: [], more: false }, {
    hangul: { convert: async () => { converted++; if (broken) throw new Error('한글이 설치되어 있지 않습니다.'); return SAMPLE; } },
  });
  put('a.hwp', fakeHwp(1)); put('b.txt', '가'); put('암호.hwp', fakeHwp(3)); put('보안.hwp', fakeHwp(17)); put('아님.hwp', 'x');
  multi.link(root, ['a.hwp', 'b.txt', '암호.hwp', '보안.hwp', '아님.hwp']);
  const v = await run(multi, ['a.hwp', 'b.txt']);
  const by = Object.fromEntries(v.files.map((f) => [f.name, f]));
  assert.equal(by['a.hwp'].status, 'ok');
  assert.ok(by['a.hwp'].chars > 1000);
  assert.equal(by['a.hwp'].fixable, true);
  assert.match(by['암호.hwp'].error, /암호가 걸린/);
  assert.match(by['보안.hwp'].error, /DRM/);
  assert.match(by['아님.hwp'].error, /DRM/);
  assert.equal(converted, 1, '한 번 읽은 파일은 다시 변환하지 않는다');
  assert.throws(() => assertOpenableHwp(Buffer.alloc(100)), /한글 문서 형식이 아닙니다/);

  // 다시 켠 뒤에는 다중파일 화면을 열 때까지 변환하지 않는다
  broken = true;
  const again = create();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(converted, 1);
  again.view();
  const w = await run(again, []).catch((e) => e);
  assert.match(w.message, /두 개 이상/);
  assert.match(again.view().files[0].error, /변환해야 하는데 실패했습니다\. 한글이 설치되어/);
});

/** 한글 대신 엔진으로 HWP 를 흉내 낸다. 가짜 HWP = 머리 1024바이트 + HWPX */
const wrapHwp = (hwpx, flags = 1) => Buffer.concat([fakeHwp(flags), hwpx]);
const applyEntry = async (hwpx, entry, next) => {
  const { paras } = await readUnits(hwpx, 'x.hwpx');
  const p = paras[entry.index];
  assert.equal(p.text.slice(entry.pos, entry.pos + entry.find.length), entry.find, '계획한 자리에 그 글이 있다');
  const text = next ?? p.text.slice(0, entry.pos) + entry.replace + p.text.slice(entry.pos + entry.find.length);
  return Buffer.from((await editHwpx(hwpx, { ref: p.ref, paraText: p.text.replace(/[\t\n]/g, ' '), start: 0, before: p.text.replace(/[\t\n]/g, ' ') }, text)).bytes);
};

async function hwpCase() {
  const { units, paras } = await readUnits(SAMPLE, 'a.hwpx');
  const para = paras.find((p) => p.ref.includes('/n') && p.text.trim().length > 8 && !/[\t\n]/.test(p.text));
  const line = units.find((u) => u.segs.some((s) => s.ref === para.ref));
  const value = para.text.trim().slice(0, 6).trimEnd();
  const calls = [];
  const env = setup({ findings: [finding({ kind: 'error', evidence: [evidence('F1', line.n, value, value)] })], more: false }, {
    hangul: {
      convert: async (b) => b.subarray(1024),
      patch: async (b, entry) => { calls.push('patch'); const x = await applyEntry(b.subarray(1024), entry, env.wrong); return { hwp: wrapHwp(x), hwpx: x }; },
      patchOpen: async (inst, entry) => { calls.push('open'); fs.writeFileSync(env.file, wrapHwp(await applyEntry(fs.readFileSync(env.file).subarray(1024), entry))); },
      show: async (full) => { calls.push('show'); env.shown = full; return { hwnd: 1 }; },
      select: async (inst, entry) => { env.selected = entry; return true; },
    },
  });
  env.file = env.put('a.hwp', wrapHwp(SAMPLE)); env.put('b.txt', '가');
  env.multi.link(env.root, ['a.hwp', 'b.txt']);
  const v = await run(env.multi, ['a.hwp', 'b.txt']);
  const textOf = async () => (await readUnits(fs.readFileSync(env.file).subarray(1024), 'x.hwpx')).paras;
  return Object.assign(env, { calls, value, para, paras, textOf, req: { reviewId: v.review.id, findingId: 1, index: 0 }, original: hashOf(fs.readFileSync(env.file)) });
}

test('HWP도 고른 문구만 고치고, 되돌리면 처음과 같은 파일이 된다', async () => {
  const env = await hwpCase();
  const { multi, req, paras, para } = env;
  const { backupPath } = await multi.fix({ ...req, text: '바꾼 글' });
  assert.match(path.basename(backupPath), /^a_backup_.*\.hwp$/);
  assert.deepEqual(env.calls, ['patch']);
  const want = paras.map((p) => (p.ref === para.ref ? { ...p, text: p.text.replace(env.value, '바꾼 글') } : p));
  assert.deepEqual(await env.textOf(), want);
  await multi.locate(req);
  assert.equal(env.selected.find, '바꾼 글', '반영한 뒤에는 바뀐 글을 보여 준다');
  await multi.undo(req);
  assert.equal(hashOf(fs.readFileSync(env.file)), env.original);

  env.wrong = '엉뚱하게 바뀐 문단';
  await assert.rejects(multi.fix({ ...req, text: '바꾼 글' }), (e) => e.code === 'EDIT_FAILED');
  assert.equal(hashOf(fs.readFileSync(env.file)), env.original, '결과가 예상과 다르면 원본을 바꾸지 않는다');
});

test('한글에 열린 파일은 그 창에서 고치고 되돌린다. 저장하지 않은 수정이 있으면 손대지 않는다', async () => {
  const env = await hwpCase();
  env.open = { paths: [env.file], titles: [] };
  env.window = { hwnd: 1, isModified: true };
  await assert.rejects(env.multi.fix({ ...env.req, text: '바꾼 글' }), (e) => e.code === 'HWP_MODIFIED');
  assert.deepEqual(env.calls, []);
  env.window = { hwnd: 1, isModified: false };
  await env.multi.fix({ ...env.req, text: '바꾼 글' });
  await env.multi.undo(env.req);
  assert.deepEqual(env.calls, ['open', 'open']);
  assert.deepEqual(await env.textOf(), env.paras);
});

test('위치 보기는 근거의 글을 한글에서 고르게 하고, 한글 파일이 아니면 거절한다', async () => {
  const env = await hwpCase();
  assert.deepEqual(await env.multi.locate(env.req), { found: true });
  assert.equal(env.shown, fs.realpathSync(env.file));
  assert.equal(env.selected.find, env.value);
  assert.equal(env.selected.ref, env.para.ref);
  assert.equal(hashOf(fs.readFileSync(env.file)), env.original);

  const hwpx = await hwpxCase();
  await assert.rejects(hwpx.multi.locate({ reviewId: hwpx.view.review.id, findingId: 1, index: 2 }), /한글 파일만/);
  // 여러 칸에 걸친 근거는 첫 칸을 고른다. 탭은 넘지 않는다
  const paras = [{ ref: 's0/p0', text: '가' }, { ref: 's0/p1/n1', text: ' 총액\t10' }, { ref: 's0/p1/n2', text: '20' }];
  const units = [{ n: 1, text: ' 총액 10 | 20', segs: [{ ref: 's0/p1/n1', start: 0, end: 6 }, { ref: 's0/p1/n2', start: 9, end: 11 }] }];
  const spot = evidenceSpot({ units, paras }, { line: 1, quote: '총액 10 | 20', value: '총액 10 | 20', valueStart: 0 });
  assert.deepEqual(spot, { index: 1, start: 1, length: 5 });
  assert.equal(selectEntry(paras, spot).find, '총액');
  assert.throws(() => patchEntry([{ ref: 's0/p0', text: '가'.repeat(300) }], 0, '나'.repeat(300)), (e) => e.code === 'TOO_LONG');
});

test('배포용 HWP는 읽기만 한다', async () => {
  const { units, fixable, locked } = await readUnits(wrapHwp(SAMPLE, 5), 'a.hwp', async () => SAMPLE);
  assert.ok(units.length && !fixable && locked);
});
