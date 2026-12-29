import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-updater-'));
process.env.HWP_SIDEBAR_DATA_DIR = dir;
const { UpdateManager, findSha256, launchInstaller } = await import('../src/updater.mjs');
const realFetch = globalThis.fetch;
test.after(async () => { globalThis.fetch = realFetch; await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

const NAME = 'HwpAiSidebar-Setup-v9.9.9.exe';
const BASE = 'https://github.com/o/r/releases/download/v9.9.9/';
const EXE = Buffer.from('MZ 시험용 — 실행 파일이 아님');
const HASH = crypto.createHash('sha256').update(EXE).digest('hex');

function manager({ digest = '', sums = null, launch }) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/SHA256SUMS.txt')) return sums == null ? new Response('', { status: 404 }) : new Response(sums);
    return new Response(EXE);
  };
  const m = new UpdateManager({ repo: 'o/r', currentVersion: '0.1.0', isInstalled: false, launch });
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

test('실행하지 못해도 받아 둔 설치 파일을 다음 시도에서 다시 쓴다', async () => {
  let fail = true;
  const launched = [];
  const { m, calls } = manager({
    digest: `sha256:${HASH}`,
    launch: async (file) => { if (fail) throw new Error('아직 검사 중'); launched.push(file); },
  });
  const downloads = () => calls.filter((u) => u === BASE + NAME).length;
  await assert.rejects(m.downloadAndInstall(), /아직 검사 중/);
  assert.equal(m.getState().status, 'available');
  fail = false;
  assert.equal((await m.downloadAndInstall()).ok, true);
  assert.equal(downloads(), 1);
  const file = path.join(dir, 'updates', NAME);
  assert.deepEqual(launched, [file]);

  fs.writeFileSync(file, 'MZ 바뀐 파일');
  await m.downloadAndInstall();
  assert.equal(downloads(), 2);
  assert.deepEqual(fs.readFileSync(file), EXE);
});

test('다른 프로그램이 설치 파일을 잡고 있으면 풀릴 때까지 기다렸다 실행한다', { skip: process.platform !== 'win32' }, async () => {
  const file = path.join(dir, 'locked.exe');
  fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'where.exe'), file);
  const holder = spawn('powershell.exe', ['-NoProfile', '-Command',
    "$s=[IO.File]::Open($env:LOCK_FILE,'Open','Read','None');'locked';[void][Console]::In.ReadLine();$s.Close()"],
  { env: { ...process.env, LOCK_FILE: file }, stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => holder.once('exit', resolve));
  try {
    await new Promise((resolve, reject) => { holder.stdout.once('data', resolve); holder.once('exit', reject); });
    await assert.rejects(launchInstaller(file, ['/?'], { waitMs: 300, stepMs: 100 }), /아직 검사/);
    let done = false;
    const launched = launchInstaller(file, ['/?'], { waitMs: 20_000, stepMs: 100 }).then(() => { done = true; });
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(done, false);
    holder.stdin.end('\n');
    await launched;
  } finally {
    holder.stdin.end();
    await exited;
  }
});

test('설치 파일을 실행할 수 없으면 프로그램이 꺼지지 않고 이유를 알린다', async () => {
  await assert.rejects(launchInstaller(path.join(dir, '없는파일.exe'), []), /실행하지 못했습니다 \(ENOENT\)/);
});
