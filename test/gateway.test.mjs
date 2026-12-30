import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-gateway-'));
process.env.HWP_SIDEBAR_DATA_DIR = dir;
const oldSnapshot = path.join(dir, 'snapshots', 'snap_1.hwpx');
fs.mkdirSync(path.dirname(oldSnapshot), { recursive: true });
fs.writeFileSync(oldSnapshot, 'x');
fs.utimesSync(oldSnapshot, new Date(0), new Date(0));

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const { startGateway } = await import('../src/gateway.mjs');
let multiAnswer = { findings: [], more: false };
const multiSent = [];
const gw = await startGateway({
  autoStartCodex: false,
  port: await freePort(),
  askMultiAi: async (req) => { multiSent.push(req); return JSON.stringify(multiAnswer); },
});
test.after(async () => { await gw.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); });

const SAMPLE = new URL('../vendor/hwpxcowork/server/examples/tutorial-agency-skill/attachments/a1.hwpx', import.meta.url);
async function call(url, body, headers = {}) {
  const res = await fetch(url, body === undefined ? { headers } : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: res.status, ...(await res.json().then((x) => (Array.isArray(x) ? { list: x } : x))) };
}
const side = (p, body) => call(`http://127.0.0.1:${gw.port}/api/sidebar${p}`, body);
const core = (p, body) => call(`http://127.0.0.1:${gw.corePort}/api${p}`, body, { Authorization: `Bearer ${gw.token}` });

async function upload() {
  const res = await fetch(`http://127.0.0.1:${gw.port}/api/sidebar/upload-local`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': 'sample.hwpx' }, body: fs.readFileSync(SAMPLE),
  });
  return (await res.json()).session.docId;
}
const paragraphs = async (id) => { const r = await core(`/docs/${id}/paragraphs`); return r.list || r.paragraphs; };
const texts = async (id) => (await paragraphs(id)).map((p) => p.text);
const statuses = async (id) => Object.fromEntries((await core(`/docs/${id}/proposals`)).list.map((p) => [p.pid, p.status]));

/** 같은 문단 안 두 곳을 포함한 제안을 만든다 */
async function propose(id) {
  const pids = [];
  const paras = (await paragraphs(id)).filter((p) => new Set(String(p.text).split(' ').filter((w) => w.length > 1)).size >= 4).slice(0, 4);
  assert.ok(paras.length >= 3, '예시 문서에 시험할 문단이 있어야 한다');
  for (const p of paras) {
    const words = [...new Set(p.text.split(' ').filter((w) => w.length > 1))].filter((w) => p.text.split(w).length === 2).slice(0, 2);
    for (const w of words) {
      const r = await core(`/docs/${id}/proposals`, { type: 'replace', ref: p.ref, find: w, replace: `${w}(고침)`, rationale: '시험' });
      assert.ok(r.pid, JSON.stringify(r));
      pids.push(r.pid);
    }
  }
  return pids;
}

test('시작할 때 오래된 중간 파일을 지운다', () => {
  assert.equal(fs.existsSync(oldSnapshot), false);
});

test('묶음 반영·되돌리기는 하나씩 한 것과 결과가 같고, 고르지 않은 제안은 그대로 둔다', async () => {
  const a = await upload();
  const original = await texts(a);
  const pa = await propose(a);
  const b = await upload();
  const pb = await propose(b);
  assert.deepEqual(pa, pb);

  const versionsBefore = fs.readdirSync(path.join(dir, 'cowork', 'docs', a, 'versions')).length;
  const out = await side(`/docs/${a}/proposals/batch`, { action: 'apply', pids: pa });
  assert.deepEqual([out.processed, out.failed], [pa.length, []]);
  assert.equal(fs.readdirSync(path.join(dir, 'cowork', 'docs', a, 'versions')).length, versionsBefore + 1, '한 번만 저장한다');
  for (const pid of pb) assert.equal((await side(`/docs/${b}/proposals/${pid}/apply`, {})).ok, true);
  assert.deepEqual(await texts(a), await texts(b));

  const some = pa.filter((_, i) => i % 2 === 0);
  const undo = await side(`/docs/${a}/proposals/batch`, { action: 'undo', pids: some });
  assert.deepEqual([undo.processed, undo.failed], [some.length, []]);
  for (const pid of [...some].reverse()) await side(`/docs/${b}/proposals/${pid}/undo`, {});
  assert.deepEqual(await texts(a), await texts(b));
  const st = await statuses(a);
  for (const pid of pa) assert.equal(st[pid], some.includes(pid) ? 'pending' : 'applied');

  await side(`/docs/${a}/proposals/batch`, { action: 'undo', pids: pa });
  assert.deepEqual(await texts(a), original);
  await side(`/docs/${a}/proposals/batch`, { action: 'reject', pids: pa });
  assert.ok(Object.values(await statuses(a)).every((s) => s === 'rejected'));
  assert.equal((await side(`/docs/${a}/proposals/batch`, { action: 'reopen', pids: pa })).processed, pa.length);
  assert.ok(Object.values(await statuses(a)).every((s) => s === 'pending'));
});

test('묶음 안에서 막힌 제안만 실패로 남고 나머지는 반영된다', async () => {
  const id = await upload();
  const p = (await paragraphs(id)).find((x) => String(x.text).trim().length > 10);
  const find = p.text.trim().slice(0, 6);
  const mk = (replace) => core(`/docs/${id}/proposals`, { type: 'replace', ref: p.ref, find, replace, rationale: '시험' });
  const [x, y] = [(await mk('하나')).pid, (await mk('둘')).pid];
  const out = await side(`/docs/${id}/proposals/batch`, { action: 'apply', pids: [x, y] });
  assert.equal(out.processed, 1);
  assert.deepEqual(out.done, [x]);
  assert.deepEqual(out.failed.map((f) => f.pid), [y]);
  assert.ok(out.failed[0].error);
  assert.equal((await statuses(id))[x], 'applied');
});

test('직접 연 문서에서는 다른 한글 창에서 위치를 찾지 않는다', async () => {
  await upload();
  const res = await fetch(`http://127.0.0.1:${gw.port}/api/sidebar/hwp/locate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '아무 문장' }),
  });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /직접 연 문서/);
});

test('이전 문서에서 가져온 선택 영역은 검토 요청을 만들기 전에 거절한다', async () => {
  const first = await upload();
  const second = await upload();
  const result = await side(`/docs/${second}/review`, {
    instruction: '선택 문장 검토',
    selectedText: '이전 문서의 문장',
    target: { ref: 's0/p1' },
    selectionSource: { docId: first, syncedAt: '2026-01-01T00:00:00Z' },
  });
  assert.equal(result.status, 409);
  assert.equal(result.code, 'STALE_SELECTION');
  assert.equal((await core(`/docs/${second}/requests`)).list.length, 0);
});

test('외부 전송 안내는 서비스마다 한 번 확인해야 요청이 만들어진다', async () => {
  const id = await upload();
  const ask = (extra) => side(`/docs/${id}/review`, { instruction: '검토', ...extra });
  const first = await ask({ provider: 'claude-code' });
  assert.deepEqual([first.status, first.code, first.provider], [409, 'AI_TRANSFER_NOTICE', 'claude-code']);
  assert.match(first.error, /Anthropic/);
  assert.equal((await ask({ provider: 'claude-code', acknowledgeTransfer: 'codex' })).status, 409);
  assert.equal((await core(`/docs/${id}/requests`)).list.length, 0);
  assert.equal((await ask({ provider: 'claude-code', acknowledgeTransfer: 'claude-code' })).ok, true);
  assert.equal((await ask({ provider: 'claude-code' })).ok, true);
  assert.match((await ask({ provider: 'codex' })).error, /OpenAI/);
  // 다른 설정을 저장해도 확인 기록이 남는다
  await side('/ai-settings', { provider: 'codex', effort: 'low' });
  assert.equal((await ask({ provider: 'claude-code' })).ok, true);
});

test('명령 실행은 기본으로 꺼져 있고, 켰을 때만 실행기에 전달된다', async () => {
  const { runnerShellOn } = await import('../vendor/hwpxcowork/server/personal-instructions.js');
  assert.equal(runnerShellOn(true, gw.codex._env()), false);
  assert.equal((await side('/ai-shell', {})).status, 400);
  assert.equal((await side('/ai-shell', { allow: true })).aiSettings.allowShell, true);
  assert.equal(runnerShellOn(true, gw.codex._env()), true);
  await side('/ai-shell', { allow: false });
  assert.equal(runnerShellOn(true, gw.codex._env()), false);
});

test('저장 공간 정리는 지금 문서를 남기고 나머지 검토 기록을 코어에서 지운다', async () => {
  const old = await upload();
  const current = await upload();
  // 앞 시험의 대기 요청이 있는 문서는 진행 중으로 보고 남긴다
  const out = await side('/storage/cleanup', { days: 0 });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.ok(out.removed.documents.count >= 1);
  assert.deepEqual(out.removed.failed, []);
  assert.equal((await core(`/docs/${old}`)).status, 404);
  assert.equal((await core(`/docs/${current}`)).status, 200);
  assert.equal((await side('/storage/cleanup', {})).status, 400);
  assert.equal((await side('/storage/cleanup', { days: 1 })).status, 400);
});

test('저장된 검토를 다시 열면 제안과 처리 상태가 그대로 돌아온다', async () => {
  const first = await upload();
  const pids = await propose(first);
  await side(`/docs/${first}/proposals/batch`, { action: 'reject', pids: [pids[0]] });
  const before = await statuses(first);
  await upload(); // 다른 문서로 넘어간다
  const row = (await side('/reviews')).reviews.find((r) => r.docId === first);
  assert.deepEqual([row.name, row.pending, row.closed], ['sample.hwpx', pids.length - 1, 1]);
  const opened = await side('/reviews/open', { docId: first });
  assert.deepEqual([opened.ok, opened.connected, opened.session.docId], [true, false, first]);
  assert.deepEqual(await statuses(first), before);
  assert.match(opened.reason, /문서 불러오기/);
  assert.equal((await side('/reviews/open', { docId: '없는문서' })).status, 404);
});

/** 한글에서 다시 불러온 것처럼 본문 파일을 합친다 */
async function reload(id, bytes, unsent = []) {
  const res = await fetch(`http://127.0.0.1:${gw.corePort}/api/docs/${id}/upload?settle=${unsent.join(',')}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${gw.token}`, 'Content-Type': 'application/octet-stream', 'x-file-name': 'sample.hwpx' }, body: bytes,
  });
  const out = await res.json();
  assert.equal(res.status, 200, JSON.stringify(out));
  return { returned: [...out.settled.returned].sort((a, b) => a - b), kept: out.settled.kept };
}
const fileOf = async (id) => Buffer.from(await (await fetch(`http://127.0.0.1:${gw.corePort}/api/docs/${id}/file?kind=working`, { headers: { Authorization: `Bearer ${gw.token}` } })).arrayBuffer());

/** 짧아지는 글·늘어나는 글·지우기·문단 나누기·문단 넣기·칸 안 줄바꿈 */
async function proposeMixed(id) {
  const all = await paragraphs(id);
  const body = all.filter((p) => /^s\d+\/p\d+$/.test(p.ref) && p.text.split(' ').length >= 5).slice(0, 5);
  const cell = all.find((p) => p.ref.includes('/n') && p.text.length >= 4);
  const word = (p) => p.text.split(' ').find((x) => x.length > 1 && p.text.split(x).length === 2);
  const list = [
    { type: 'replace', ref: body[0].ref, find: word(body[0]), replace: `${word(body[0])}(고침)` },
    { type: 'replace', ref: body[1].ref, find: word(body[1]), replace: `${word(body[1])}\n둘째 줄 ` },
    { type: 'replace', ref: body[2].ref, find: word(body[2]), replace: '' },
    { type: 'replace', ref: body[3].ref, find: body[3].text.slice(0, 6), replace: body[3].text.slice(2, 6) },
    { type: 'insert', afterRef: body[4].ref, text: '새로 넣은 문단입니다.' },
    { type: 'replace', ref: cell.ref, find: cell.text, replace: `${cell.text}\n칸 둘째 줄` },
  ];
  const pids = [];
  for (const p of list) {
    const r = await core(`/docs/${id}/proposals`, { rationale: '시험', ...p });
    assert.ok(r.pid, JSON.stringify(r));
    pids.push(r.pid);
  }
  return pids;
}

test('한글에 들어가지 않은 반영은 다시 불러올 때 대기로 돌아오고 다시 반영할 수 있다', async () => {
  const id = await upload();
  const original = await texts(id);
  const file = fs.readFileSync(SAMPLE);
  const pids = await proposeMixed(id);
  await side(`/docs/${id}/proposals/batch`, { action: 'apply', pids });
  const applied = await texts(id);
  const appliedFile = await fileOf(id);

  // 한글에 다 들어갔으면 상태가 그대로다
  assert.deepEqual(await reload(id, appliedFile), { returned: [], kept: [] });
  assert.ok(Object.values(await statuses(id)).every((s) => s === 'applied'));

  assert.deepEqual((await reload(id, file)).returned, pids);
  assert.ok(Object.values(await statuses(id)).every((s) => s === 'pending'));
  assert.deepEqual(await texts(id), original, '빈 문단이 남지 않는다');

  const again = await side(`/docs/${id}/proposals/batch`, { action: 'apply', pids });
  assert.deepEqual([again.processed, again.failed], [pids.length, []]);
  assert.deepEqual(await texts(id), applied);
  const undo = await side(`/docs/${id}/proposals/batch`, { action: 'undo', pids });
  assert.deepEqual([undo.processed, undo.failed], [pids.length, []]);
  assert.deepEqual(await texts(id), original);
});

test('일부만 한글에 들어갔으면 빠진 제안만 대기로 돌린다', async () => {
  const id = await upload();
  const pids = await proposeMixed(id);
  const inHangul = pids.filter((_, i) => i !== 1 && i !== 2);
  await side(`/docs/${id}/proposals/batch`, { action: 'apply', pids: inHangul });
  const partial = await fileOf(id);
  const partialTexts = await texts(id);
  await side(`/docs/${id}/proposals/batch`, { action: 'apply', pids: [pids[1], pids[2]] });
  assert.deepEqual((await reload(id, partial, [pids[1]])).returned, [pids[1], pids[2]]);
  assert.deepEqual(await texts(id), partialTexts);
  const st = await statuses(id);
  for (const pid of pids) assert.equal(st[pid], inHangul.includes(pid) ? 'applied' : 'pending');
});

test('예전에 상태가 어긋난 채 저장된 검토도 다시 불러오면 바로잡힌다', async () => {
  const id = await upload();
  const original = await texts(id);
  const pids = await proposeMixed(id);
  await side(`/docs/${id}/proposals/batch`, { action: 'apply', pids });
  // 0.1.10 까지의 다시 불러오기: 본문만 바뀌고 상태는 반영으로 남는다
  await fetch(`http://127.0.0.1:${gw.corePort}/api/docs/${id}/upload`, {
    method: 'PUT', headers: { Authorization: `Bearer ${gw.token}`, 'Content-Type': 'application/octet-stream', 'x-file-name': 'sample.hwpx' }, body: fs.readFileSync(SAMPLE),
  });
  assert.ok(Object.values(await statuses(id)).every((s) => s === 'applied'));
  assert.deepEqual((await reload(id, fs.readFileSync(SAMPLE))).returned, pids);
  assert.deepEqual(await texts(id), original);
  const again = await side(`/docs/${id}/proposals/batch`, { action: 'apply', pids });
  assert.deepEqual([again.processed, again.failed], [pids.length, []]);
});

test('되돌리기가 한글에 들어가지 않았으면 다시 불러올 때 반영 상태로 맞춘다', async () => {
  const id = await upload();
  const [pid] = await proposeMixed(id);
  await side(`/docs/${id}/proposals/${pid}/apply`, {});
  const appliedFile = await fileOf(id);
  const applied = await texts(id);
  await side(`/docs/${id}/proposals/${pid}/undo`, {});
  assert.deepEqual(await reload(id, appliedFile, [pid]), { returned: [], kept: [pid] });
  assert.equal((await statuses(id))[pid], 'applied');
  assert.deepEqual(await texts(id), applied);
  assert.equal((await side(`/docs/${id}/proposals/${pid}/undo`, {})).ok, true);
});

test('나눈 문단에 다른 반영이 겹쳐 있어도 다시 불러오면 모두 대기로 돌아온다', async () => {
  const id = await upload();
  const original = await texts(id);
  const p = (await paragraphs(id)).find((x) => /^s\d+\/p\d+$/.test(x.ref) && x.text.split(' ').length >= 12);
  const words = [...new Set(p.text.split(' ').filter((w) => w.length > 2 && p.text.split(w).length === 2))];
  const pids = [];
  for (const [find, replace] of [[words[0], `${words[0]}(앞)`], [words[2], `${words[2]}\n`], [words[4], `${words[4]}(뒤)`]]) {
    pids.push((await core(`/docs/${id}/proposals`, { type: 'replace', ref: p.ref, find, replace, rationale: '시험' })).pid);
  }
  for (const pid of pids) assert.equal((await side(`/docs/${id}/proposals/${pid}/apply`, {})).ok, true);
  for (const settleFirst of [true, false]) {
    if (!settleFirst) await fetch(`http://127.0.0.1:${gw.corePort}/api/docs/${id}/upload`, {
      method: 'PUT', headers: { Authorization: `Bearer ${gw.token}`, 'Content-Type': 'application/octet-stream', 'x-file-name': 'sample.hwpx' }, body: fs.readFileSync(SAMPLE),
    });
    assert.deepEqual((await reload(id, fs.readFileSync(SAMPLE))).returned, pids);
    assert.deepEqual(await texts(id), original);
    const again = await side(`/docs/${id}/proposals/batch`, { action: 'apply', pids });
    assert.deepEqual([again.processed, again.failed], [pids.length, []]);
  }
});

test('불러온 파일에서 사이드바가 칠한 형광펜만 떼고, 어느 제안의 것인지 잇는다', async () => {
  const { takeHighlights, matchFound, HIGHLIGHT_COLOR } = await import('../src/highlights.mjs');
  const { HwpxContainer } = await import('../vendor/hwpxcowork/engine/container.js');
  const { HwpxDoc } = await import('../vendor/hwpxcowork/engine/doc.js');
  const box = await HwpxContainer.load(fs.readFileSync(SAMPLE));
  const name = box.sectionNames()[0];
  const xml = box.getText(name);
  const spots = [...xml.matchAll(/<hp:t>([가-힣]{2,}) ([가-힣]{2,}) [^<]*<\/hp:t>/g)].slice(0, 2);
  assert.equal(spots.length, 2);
  const paint = (m, word, color) => m[0].replace(word, `<hp:markpenBegin color="${color}"/>${word}<hp:markpenEnd/>`);
  box.setText(name, xml.replace(spots[0][0], () => paint(spots[0], spots[0][2], HIGHLIGHT_COLOR)).replace(spots[1][0], () => paint(spots[1], spots[1][1], '#FFFF00')));
  const { bytes, found } = await takeHighlights(await box.save());
  const doc = await HwpxDoc.load(bytes);
  const list = doc.paragraphs({ view: 'final', nested: true });
  assert.deepEqual(found.map((f) => f.text), [spots[0][2]]);
  assert.equal(found[0].para.slice(found[0].pos, found[0].pos + found[0].text.length), found[0].text);
  const after = doc.sections[0].xml;
  assert.ok(!after.includes(HIGHLIGHT_COLOR) && after.includes('#FFFF00'));
  assert.equal(after.split('markpenBegin').length, after.split('markpenEnd').length);
  assert.deepEqual(list.map((p) => p.text), (await HwpxDoc.load(fs.readFileSync(SAMPLE))).paragraphs({ view: 'final', nested: true }).map((p) => p.text));

  const [mark] = matchFound(found, list, [{ pid: 9, ref: 's9/p9', pos: 0, text: '없는 글' }, { pid: 4, ref: 's0/p999', pos: 0, text: spots[0][2] }]);
  assert.deepEqual([mark.pid, mark.text], [4, spots[0][2]]);
  const plain = fs.readFileSync(SAMPLE);
  assert.equal((await takeHighlights(plain)).bytes, plain);

  // 문단 맨 앞부터 칠하면 시작 표시가 글자 묶음(hp:t) 밖에 온다
  const outer = await HwpxContainer.load(plain);
  outer.setText(name, xml.replace(spots[0][0], (t) => `<hp:markpenBegin color="${HIGHLIGHT_COLOR}"/>${t.replace(spots[0][1], `${spots[0][1]}<hp:markpenEnd/>`)}`));
  const again = await takeHighlights(await outer.save());
  assert.deepEqual(again.found.map((f) => f.text), [spots[0][1]]);
  assert.equal((await HwpxDoc.load(again.bytes)).sections[0].xml, (await HwpxDoc.load(plain)).sections[0].xml);
});

test('불러온 파일에서 사이드바가 단 메모만 떼고, 덧붙인 글까지 기억해 제안과 잇는다', async () => {
  const { memoText, takeHighlights, matchFound } = await import('../src/highlights.mjs');
  const { HwpxDoc } = await import('../vendor/hwpxcowork/engine/doc.js');
  const doc = await HwpxDoc.load(fs.readFileSync(SAMPLE));
  const plain = doc.paragraphs({ view: 'final', nested: true }).map((p) => p.text);
  const [a, b] = doc.paragraphs({ view: 'final', nested: true }).filter((p) => p.text.length > 8);
  const note = memoText({ pid: 7, type: 'replace', find: '전', replace: '후' });
  doc.addMemo(a.ref, { start: 2, end: 5, author: '나', text: `${note}\n확인했음` });
  doc.addMemo(b.ref, { start: 0, end: 3, author: '나', text: '내가 쓴 메모' });
  const { bytes, found } = await takeHighlights(await doc.save());
  const after = await HwpxDoc.load(bytes);
  assert.deepEqual(after.memos().map((m) => m.text), ['내가 쓴 메모']);
  const list = after.paragraphs({ view: 'final', nested: true });
  assert.deepEqual(list.map((p) => p.text), plain);
  assert.deepEqual(found.map((f) => [f.text, f.pos, f.memo]), [[a.text.slice(2, 5), 2, `${note}\n확인했음`]]);
  const [mark] = matchFound(found, list, [{ pid: 7, ref: 's9/p9', pos: 0, text: '다른 글', memo: note }]);
  assert.deepEqual([mark.pid, mark.ref, mark.memo], [7, a.ref, `${note}\n확인했음`]);
  // 형광펜 기록과 메모 기록은 서로 섞이지 않는다
  assert.equal(matchFound(found, list, [{ pid: 9, ref: a.ref, pos: 2, text: a.text.slice(2, 5) }])[0].pid, null);
});

test('검토 결과를 상태·위치·전후·사유가 있는 엑셀 표로 내보낸다', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const id = await upload();
  const pids = await propose(id);
  assert.equal((await side(`/docs/${id}/proposals/${pids[0]}/apply`, {})).ok, true);
  assert.equal((await side(`/docs/${id}/proposals/${pids[1]}/reject`, {})).ok, true);
  const res = await fetch(`http://127.0.0.1:${gw.port}/api/sidebar/docs/${id}/report`);
  assert.equal(res.status, 200);
  assert.match(decodeURIComponent(res.headers.get('content-disposition')), /sample_검토결과_\d{8}\.xlsx/);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await res.arrayBuffer());
  const sheet = book.getWorksheet('검토 결과');
  const headAt = sheet.views[0].ySplit;
  const rowOf = (n) => sheet.getRow(n).values.slice(1).map((v) => (v?.richText ? v.richText.map((t) => t.text).join('') : v));
  assert.deepEqual(rowOf(headAt), ['번호', '상태', '유형', '위치', '변경 전', '변경 후', '사유']);
  const rows = Array.from({ length: sheet.rowCount - headAt }, (_, i) => rowOf(headAt + 1 + i));
  assert.deepEqual(rows.map((r) => r[0]).sort((x, y) => x - y), pids);
  const byPid = new Map(rows.map((r) => [r[0], r]));
  assert.deepEqual(pids.slice(0, 3).map((pid) => byPid.get(pid)[1]), ['반영', '거절', '대기']);
  for (const r of rows) assert.equal(r[5], `${r[4]}(고침)`);
  assert.match(String(sheet.getCell(4, 1).value), new RegExp(`전체 ${pids.length}건`));
});

test('다중파일 모드: 폴더에서 고른 파일을 동의받아 대조하고, 단일파일 문서는 건드리지 않는다', async () => {
  const docs = path.join(dir, '대조할 문서');
  fs.mkdirSync(docs);
  fs.writeFileSync(path.join(docs, 'a.txt'), '총사업비 100억원');
  fs.writeFileSync(path.join(docs, 'b.txt'), '총사업비 120억원');
  fs.writeFileSync(path.join(dir, '밖.txt'), '비밀');
  const sessionBefore = (await side('/state')).session;

  const { folder } = await side('/multi/scan', { path: docs });
  assert.deepEqual(folder.files.map((f) => f.rel), ['a.txt', 'b.txt']);
  assert.equal((await side('/multi/scan', { path: path.join(dir, '없음') })).status, 404);
  const outside = await side('/multi/link', { root: docs, files: ['a.txt', '../밖.txt'] });
  assert.deepEqual([outside.status, outside.code], [403, 'OUTSIDE_FOLDER']);
  assert.equal((await side('/multi/link', { root: docs, files: ['a.txt', 'b.txt'] })).multi.files.length, 2);

  multiAnswer = { more: false, findings: [{ kind: 'mismatch', category: 'number', title: '총사업비', reason: '금액이 다릅니다.', correction: '', evidence: [
    { file: 'F1', line: 1, quote: '총사업비 100억원', value: '100억원' }, { file: 'F2', line: 1, quote: '총사업비 120억원', value: '120억원' }] }] };
  const asked = await side('/multi/review', { provider: 'codex' });
  assert.deepEqual([asked.status, asked.code, asked.files.map((f) => f.name)], [409, 'AI_TRANSFER_NOTICE', ['a.txt', 'b.txt']]);
  assert.match(asked.error, /OpenAI/);
  assert.equal(multiSent.length, 0);
  assert.deepEqual(asked.targets, ['a.txt', 'b.txt']);
  assert.equal((await side('/multi/review', { provider: 'codex', acknowledge: asked.confirmationId })).status, 200);
  let multi;
  for (let i = 0; i < 50; i++) {
    ({ multi } = await side('/multi'));
    if (multi.run.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(multi.run.status, 'done');
  assert.deepEqual(multi.review.findings[0].evidence.map((e) => [e.name, e.value]), [['a.txt', '100억원'], ['b.txt', '120억원']]);
  assert.equal((await side('/multi/done', { reviewId: multi.review.id, findingId: 1, done: true })).multi.review.findings[0].done, true);
  assert.deepEqual((await side('/state')).session, sessionBefore);

  const report = await fetch(`http://127.0.0.1:${gw.port}/api/sidebar/multi/report`);
  assert.equal(report.status, 200);
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await report.arrayBuffer());
  const sheet = book.getWorksheet('대조 결과');
  const from = sheet.views[0].ySplit + 1;
  assert.deepEqual([from, from + 1].map((n) => [6, 8, 9].map((col) => sheet.getCell(n, col).value)), [['a.txt', '100억원', '총사업비 100억원'], ['b.txt', '120억원', '총사업비 120억원']]);
  assert.equal(sheet.getCell(from + 1, 4).master.address, sheet.getCell(from, 4).address);
  assert.equal(sheet.getCell(from, 11).value, '확인');
});
