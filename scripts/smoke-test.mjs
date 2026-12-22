import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startGateway } from '../src/gateway.mjs';

const sampleHwpx = process.argv[2];
if (!sampleHwpx || !fs.existsSync(sampleHwpx)) {
  throw new Error('테스트용 .hwpx 파일 경로를 첫 인자로 넘겨 주세요.');
}

const gw = await startGateway({ autoStartCodex: false, port: 18799 });
const base = `http://127.0.0.1:${gw.port}`;

try {
  // 1) Health & UI
  const health = await (await fetch(`${base}/api/sidebar/health`)).json();
  assert.equal(health.ok, true);
  assert.ok(health.corePort > 0, 'corePort must be listening');
  console.log('[PASS] Gateway + hwpxcowork core listening:', health);

  const html = await (await fetch(`${base}/`)).text();
  assert.ok(html.includes('한글 AI 검토'), 'UI index.html served');
  console.log('[PASS] Sidebar UI served');

  // 2) State (including native hwp-bridge.exe status)
  const state = await (await fetch(`${base}/api/sidebar/state`)).json();
  assert.equal(state.ok, true);
  assert.equal(state.hwp?.ok, true, `hwp-bridge failed: ${state.hwpError}`);
  console.log('[PASS] Native hwp-bridge.exe status:', {
    hangulInstalled: state.hwp.hangulInstalled,
    instances: state.hwp.instances.length,
    securityModule: state.hwp.securityModule || '(미등록)',
  });

  // 3) Upload real HWPX
  const bytes = fs.readFileSync(sampleHwpx);
  const up = await (await fetch(`${base}/api/sidebar/upload-local`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodeURIComponent('smoke-test.hwpx') },
    body: bytes,
  })).json();
  assert.equal(up.ok, true, JSON.stringify(up));
  const docId = up.session.docId;
  assert.ok(docId, 'docId returned');
  console.log('[PASS] HWPX uploaded to core engine:', docId);

  // 4) Create AI review request
  const rev = await (await fetch(`${base}/api/sidebar/docs/${docId}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instruction: '오탈자를 검토해 주세요.', provider: 'codex', acknowledgeTransfer: 'codex' }),
  })).json();
  assert.equal(rev.ok, true, JSON.stringify(rev));
  assert.ok(rev.request?.rid != null, 'rid created');
  console.log('[PASS] AI review request queued: rid =', rev.request.rid);

  // 5) Simulate an AI proposal through core REST API & verify selective apply / undo / HWPX download
  const coreBase = `http://127.0.0.1:${gw.corePort}`;
  const paras = await (await fetch(`${coreBase}/api/docs/${docId}/paragraphs`, {
    headers: { Authorization: `Bearer ${gw.token}` },
  })).json();
  const targetPara = (paras.paragraphs || paras).find((p) => (p.text || '').trim().length >= 4);
  assert.ok(targetPara, 'found non-empty paragraph in sample HWPX');
  const snippet = targetPara.text.trim().slice(0, 4);

  const propRes = await (await fetch(`${coreBase}/api/docs/${docId}/proposals`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gw.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'replace',
      ref: targetPara.ref,
      find: snippet,
      replace: `${snippet}(검토완료)`,
      reason: '스모크 테스트 교정 제안',
      rid: rev.request.rid,
    }),
  })).json();
  assert.ok(propRes.pid != null, `proposal create failed: ${JSON.stringify(propRes)}`);
  console.log('[PASS] Proposal created: pid =', propRes.pid, 'at', targetPara.ref);

  // Apply proposal via sidebar API
  const appRes = await (await fetch(`${base}/api/sidebar/docs/${docId}/proposals/${propRes.pid}/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })).json();
  assert.equal(appRes.ok, true, JSON.stringify(appRes));

  // Verify snapshot-state reflects applied
  const snapState = await (await fetch(`${base}/api/sidebar/docs/${docId}/snapshot-state`)).json();
  const foundProp = snapState.proposals.find((p) => p.pid === propRes.pid);
  assert.equal(foundProp?.status, 'applied', 'proposal must be applied');
  console.log('[PASS] Proposal applied selectively');

  // Verify working + tracked HWPX download (ZIP PK header)
  for (const kind of ['working', 'tracked']) {
    const dl = await fetch(`${base}/api/sidebar/docs/${docId}/download?kind=${kind}`);
    assert.equal(dl.status, 200);
    const buf = Buffer.from(await dl.arrayBuffer());
    assert.equal(buf[0], 0x50, `${kind} HWPX must start with P`);
    assert.equal(buf[1], 0x4b, `${kind} HWPX must start with K`);
    console.log(`[PASS] Downloaded updated HWPX (kind=${kind}, ${buf.length} bytes)`);
  }

  // Undo proposal
  const undoRes = await (await fetch(`${base}/api/sidebar/docs/${docId}/proposals/${propRes.pid}/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })).json();
  assert.equal(undoRes.ok, true, JSON.stringify(undoRes));
  console.log('[PASS] Proposal undo verified');

  // Cancel test request and cleanup test doc
  await fetch(`${base}/api/sidebar/docs/${docId}/requests/${rev.request.rid}/cancel`, { method: 'POST' });
  await fetch(`${coreBase}/api/docs/${docId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${gw.token}` },
  });
  console.log('[PASS] ALL END-TO-END SMOKE TESTS PASSED!');
} finally {
  await gw.shutdown();
}
