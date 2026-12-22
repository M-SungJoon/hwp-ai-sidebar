import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-updater-'));
process.env.HWP_SIDEBAR_DATA_DIR = dir;
const { UpdateManager, findSha256 } = await import('../src/updater.mjs');
const realFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = realFetch; fs.rmSync(dir, { recursive: true, force: true }); });

const NAME = 'HwpAiSidebar-Setup-v9.9.9.exe';
const BASE = 'https://github.com/o/r/releases/download/v9.9.9/';
const EXE = Buffer.from('MZ 시험용 — 실행 파일이 아님');
const HASH = crypto.createHash('sha256').update(EXE).digest('hex');

function manager({ digest = '', sums = null }) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/SHA256SUMS.txt')) return sums == null ? new Response('', { status: 404 }) : new Response(sums);
    return new Response(EXE);
  };
  const m = new UpdateManager({ repo: 'o/r', currentVersion: '0.1.0', isInstalled: false });
  Object.assign(m.state, { hasUpdate: true, status: 'available', installerAsset: { name: NAME, size: EXE.length, downloadUrl: BASE + NAME, digest } });
  return { m, calls };
}

test('체크섬 파일에서 이름이 정확히 같은 줄만 읽는다', () => {
  const other = 'a'.repeat(64);
  assert.equal(findSha256(`${other}  old-${NAME}\r\n${HASH.toUpperCase()}  ${NAME}\r\n`, NAME), HASH);
  assert.equal(findSha256(`${other}  old-${NAME}\n`, NAME), '');
  assert.equal(findSha256(`1234  ${NAME}`, NAME), '');
});

test('digest 가 없으면 같은 릴리스의 SHA256SUMS.txt 를 쓴다', async () => {
  const { m, calls } = manager({ sums: `${HASH}  ${NAME}\n` });
  assert.equal(await m._expectedSha256(m.state.installerAsset), HASH);
  assert.deepEqual(calls, [`${BASE}SHA256SUMS.txt`]);
  assert.equal(await m._expectedSha256({ ...m.state.installerAsset, digest: `sha256:${HASH}` }), HASH);
  assert.equal(calls.length, 1);
});

test('체크섬을 알 수 없으면 설치 파일을 받지도 않고 멈춘다', async () => {
  for (const sums of [null, '', `${HASH}  다른파일.exe\n`]) {
    const { m, calls } = manager({ sums });
    await assert.rejects(m.downloadAndInstall(), /체크섬/);
    assert.ok(!calls.includes(BASE + NAME));
    assert.equal(m.getState().status, 'available');
  }
});

test('체크섬이 다르면 받은 파일을 지우고 설치하지 않는다', async () => {
  const { m } = manager({ digest: `sha256:${'0'.repeat(64)}` });
  await assert.rejects(m.downloadAndInstall(), /무결성/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'updates')), []);
});
