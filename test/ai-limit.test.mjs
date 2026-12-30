import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-limit-'));
process.env.HWP_SIDEBAR_DATA_DIR = dir;
const { startGateway } = await import('../src/gateway.mjs');
const { codexErrorText, usageLimit } = await import('../vendor/hwpxcowork/server/codex-ai.js');
const { createApiWorker } = await import('../vendor/hwpxcowork/server/worker.js');

const port = await new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); });
});
const gw = await startGateway({ autoStartCodex: false, port });
test.after(async () => { await gw.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); });

const LIMIT = 'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at 4:35 PM.';
const line = (x) => JSON.stringify(x);

test('Codex 한도 오류는 풀리는 시각과 함께 알아보고, 문서 본문의 "한도"는 오류로 보지 않는다', () => {
  assert.deepEqual(usageLimit(codexErrorText(line({ type: 'turn.failed', error: { message: LIMIT } }))), { limitReached: true, limitUntil: '4:35 PM' });
  assert.deepEqual(usageLimit(codexErrorText(`깨진 줄\n${line({ type: 'error', message: 'rate limit reached' })}`)), { limitReached: true, limitUntil: null });
  const doc = line({ type: 'item.completed', item: { type: 'mcp_tool_call', result: '계약 금액 한도, usage limit' } });
  assert.equal(usageLimit(codexErrorText(`${doc}\n${line({ type: 'turn.failed', error: { message: 'stream disconnected' } })}`)), null);
});

test('한도로 실패하면 까닭을 알리고, 다른 AI로 다시 보낸 요청은 그 AI 앞으로 등록된다', async () => {
  const post = async (p, body) => (await fetch(`http://127.0.0.1:${port}/api/sidebar${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const sample = new URL('../vendor/hwpxcowork/server/examples/tutorial-agency-skill/attachments/a1.hwpx', import.meta.url);
  const up = await fetch(`http://127.0.0.1:${port}/api/sidebar/upload-local`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': 'a.hwpx' }, body: fs.readFileSync(sample) });
  const { docId } = (await up.json()).session;
  const requests = async () => (await (await fetch(`http://127.0.0.1:${port}/api/sidebar/docs/${docId}/snapshot-state`)).json()).requests;
  const ask = (provider) => post(`/docs/${docId}/review`, { instruction: '검토', provider, effort: 'medium', acknowledgeTransfer: provider });

  const worker = createApiWorker({
    url: gw.mcpUrl, token: gw.token, agent: 'ChatGPT (Codex)', clientName: 'hwpx-codex-worker', log: () => {},
    ai: { runKind: 'codex', runSettings: {}, setRunSettings() {}, async runMcp() { throw Object.assign(new Error('x'), { code: 'CODEX_FAILED' }, usageLimit(LIMIT)); } },
  });
  worker.start();
  try {
    assert.equal((await ask('codex')).ok, true);
    let first;
    for (let i = 0; i < 100 && first?.status !== 'failed'; i++) { await new Promise((r) => setTimeout(r, 100)); [first] = await requests(); }
    assert.equal(first.status, 'failed');
    assert.match(first.error, /Codex 사용 한도에 도달했습니다\(4:35 PM 이후 사용 가능\).*다른 AI로 바꾼 뒤/);
  } finally { await worker.stop(); }

  assert.equal((await ask('antigravity')).ok, true);
  const second = (await requests()).at(-1);
  // 화면은 이 값으로 지금 켜진 실행기가 맡을 수 있는 요청인지 가린다
  assert.equal(second.options.runSettings.kind, 'antigravity');
});
