import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFileLog, redact } from '../src/logger.mjs';
import { describeStartupError } from '../src/startup-error.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-startup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

test('로그는 접속 토큰을 가리고, 커지면 이전 파일 하나만 남긴다', (t) => {
  const file = path.join(tempDir(t), 'logs', 'sidebar.log');
  assert.equal(redact('a hwp_local_0a1b2c Bearer abc.def-1 b'), 'a hwp_local_*** Bearer *** b');
  const write = createFileLog(file, { maxBytes: 200 });
  for (let i = 0; i < 20; i++) write('info', `줄 ${i} hwp_local_deadbeef`);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['sidebar.log', 'sidebar.log.old']);
  const text = fs.readFileSync(file, 'utf-8');
  assert.match(text, /\[info\] 줄 19 /);
  assert.ok(!text.includes('deadbeef'));
  assert.ok(fs.statSync(file).size < 400);
});

test('로그를 쓸 수 없어도 오류를 내지 않는다', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'logs'), '폴더 자리에 있는 파일');
  createFileLog(path.join(dir, 'logs', 'sidebar.log'))('error', '내용');
});

test('시작 오류마다 해 볼 일을 안내한다', () => {
  const say = (code, message = '') => describeStartupError(Object.assign(new Error(message), { code }), { port: 1234, dataDir: 'D:\\data' });
  assert.match(say('EADDRINUSE'), /포트\(1234\)/);
  assert.match(say('ERR_MODULE_NOT_FOUND'), /다시 설치/);
  assert.match(say('ENOSPC'), /디스크 공간/);
  assert.match(say('EPERM'), /D:\\data/);
  assert.match(say('', "코어 서버가 종료되었습니다 (code=1):\nCannot find package 'express'"), /다시 설치/);
  assert.match(say('', 'hwpx-cowork 코어 서버 시작 시간 초과:'), /문서 엔진/);
  assert.match(say('', '알 수 없음\n둘째 줄'), /알 수 없음$/);
});

test('포트를 다른 프로그램이 쓰면 기록을 남기고 끝나며, 띄운 프로세스가 남지 않는다', async (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'cowork-config.json'), '{ 깨진 설정');
  const blocker = net.createServer((s) => s.destroy());
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  t.after(() => blocker.close());
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'launcher.mjs')], {
    env: { ...process.env, SIDEBAR_PORT: String(blocker.address().port), HWP_SIDEBAR_DATA_DIR: dir, HWP_SIDEBAR_NO_DIALOG: '1', HWP_SIDEBAR_DISABLE_UPDATE_CHECK: '1' },
    stdio: 'ignore',
  });
  const code = await new Promise((r) => child.on('exit', r));
  assert.equal(code, 1);
  const log = fs.readFileSync(path.join(dir, 'logs', 'sidebar.log'), 'utf-8');
  assert.match(log, /시작 v/);
  assert.match(log, /EADDRINUSE/);
  assert.match(log, /설정 파일이 깨져/);
  assert.ok(fs.existsSync(path.join(dir, 'cowork-config.json.broken')));
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'cowork-config.json'), 'utf-8')).users[0].token);
  const left = execFileSync('powershell.exe', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${child.pid}').Count`], { encoding: 'utf-8' });
  assert.equal(left.trim(), '0');
});
