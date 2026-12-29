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
const gw = await startGateway({ autoStartCodex: false, port: await freePort() });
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
