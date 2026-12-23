import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { AiWorkerManager, cliLoginHelp, detectProviderCli } = await import('../src/codex-manager.mjs');

const win = { skip: process.platform !== 'win32' };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-claude-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

function makeEnv(name) {
  const home = path.join(root, name);
  const env = {
    USERPROFILE: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    PATH: path.join(home, 'bin'),
  };
  for (const dir of Object.values(env)) fs.mkdirSync(dir, { recursive: true });
  return env;
}

function put(...parts) {
  const file = path.join(...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  return file;
}

// npm 설치 모양의 가짜 claude — 옵션 목록과 로그인 상태만 흉내 낸다
function putFakeCli(dir, { flags, loggedIn }) {
  put(dir, 'claude.cmd');
  fs.writeFileSync(put(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'), `
    const a = process.argv.slice(2);
    if (a[0] === '--version') console.log('2.1.1 (Claude Code)');
    else if (a[0] === '--help') console.log(${JSON.stringify(flags)});
    else if (a[1] === 'login') { if (require('fs').existsSync(__dirname + '/wait')) setInterval(() => {}, 1000); else require('fs').writeFileSync(__dirname + '/logged-in', ''); }
    else if (require('fs').existsSync(__dirname + '/logged-in')) console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
    else console.log(JSON.stringify({ loggedIn: ${loggedIn}, authMethod: ${loggedIn ? "'claude.ai'" : "'none'"}, apiProvider: 'firstParty' }));
  `);
  return path.join(dir, 'claude.cmd');
}

const FLAGS = '--print --output-format --mcp-config --strict-mcp-config --restricted --tools --allowedTools --permission-mode --no-session-persistence --system-prompt --disable-slash-commands --effort';

test('Claude 앱 내장 CLI는 이전·현재 폴더 구조와 스토어 앱 전용 폴더에서 모두 찾는다', win, () => {
  const old = makeEnv('old');
  assert.equal(detectProviderCli('claude-code', { env: old }).found, false);
  const flat = put(old.APPDATA, 'Claude', 'claude-code', '2.1.9', 'claude.exe');
  assert.equal(detectProviderCli('claude-code', { env: old }).command, flat);
  const nested = put(old.APPDATA, 'Claude', 'claude-code', '2.1.10', '3a052a0fad0a', 'claude.exe');
  const found = detectProviderCli('claude-code', { env: old });
  assert.deepEqual([found.command, found.source, found.passExplicitArg], [nested, 'desktop-app', true]);

  const store = makeEnv('store');
  const packaged = put(store.LOCALAPPDATA, 'Packages', 'Claude_abc', 'LocalCache', 'Roaming', 'Claude', 'claude-code', '2.1.10', 'aa', 'claude.exe');
  assert.equal(detectProviderCli('claude-code', { env: store }).command, packaged);
});

test('구버전 CLI는 건너뛰고, 로그인이 없으면 실행할 명령을 알려 준다', win, async (t) => {
  const env = makeEnv('run');
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => Object.assign(process.env, saved));
  const oldCli = putFakeCli(env.PATH, { flags: '--print', loggedIn: true });
  const newCli = putFakeCli(path.join(env.APPDATA, 'npm'), { flags: FLAGS, loggedIn: false });
  assert.equal(detectProviderCli('claude-code').command, oldCli);

  const manager = new AiWorkerManager({ mcpUrl: 'http://127.0.0.1:9/mcp', token: 'test', provider: 'claude-code' });
  manager.start();
  for (let i = 0; i < 200 && manager.status !== 'error'; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(manager.resolvedCli.command, newCli);
  assert.match(manager.lastError, /로그인해 주세요/);
  assert.ok(manager.lastError.includes(`& '${newCli}' auth login`));

  const check = await manager.check();
  assert.equal(check.detectedCli.command, newCli);
  assert.ok(check.error.includes(`& '${newCli}' auth login`));

  // 업데이트되어 파일이 바뀌면 다시 후보가 된다
  fs.utimesSync(oldCli, new Date(), new Date(Date.now() + 60_000));
  assert.equal(detectProviderCli('claude-code').command, oldCli);
});

test('직접 시작하면 로그인을 이어서 열고, 중지하면 취소하며, 마치면 다시 연결한다', win, async (t) => {
  const env = makeEnv('login');
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => Object.assign(process.env, saved));
  putFakeCli(env.PATH, { flags: FLAGS, loggedIn: false });
  const pkg = path.join(env.PATH, 'node_modules', '@anthropic-ai', 'claude-code');
  const manager = new AiWorkerManager({ mcpUrl: 'http://127.0.0.1:9/mcp', token: 'test', provider: 'claude-code' });
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok(), JSON.stringify(manager.info())); };

  t.after(() => manager.stop());
  fs.writeFileSync(path.join(pkg, 'wait'), '');
  manager.start({ login: true });
  await until(() => manager.status === 'login' && manager.loginProc?.kill);
  await manager.stop();
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([manager.status, manager.lastError, manager.loginProc], ['stopped', null, null]);

  fs.rmSync(path.join(pkg, 'wait'));
  manager.start({ login: true });
  // 로그인 뒤에는 로그인 오류가 아니라 (시험용으로 없는) 서버 연결 단계까지 간다
  await until(() => manager.logs.some((l) => l.text.includes('로그인을 마쳤습니다')) && manager.status === 'error');
  assert.doesNotMatch(manager.lastError, /auth login/);
});

test('Codex도 로그인을 이어서 열고, API 키 로그인은 덮어쓰지 않으며, 취소하면 하위 프로세스까지 끝낸다', win, async (t) => {
  const env = makeEnv('codex');
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => Object.assign(process.env, saved));
  put(env.PATH, 'codex.cmd');
  const bin = path.join(env.PATH, 'node_modules', '@openai', 'codex', 'bin');
  const flag = (name) => path.join(bin, name);
  // 실제 npm 판처럼 login 은 하위 프로세스를 띄워 기다린다
  fs.writeFileSync(put(bin, 'codex.js'), `
    const fs = require('fs'), a = process.argv.slice(2), has = (n) => fs.existsSync(__dirname + '/' + n);
    if (a.includes('status')) {
      console.log(has('api') ? 'Logged in using an API key' : has('logged-in') ? 'Logged in using ChatGPT' : 'Not logged in');
      process.exit(has('api') || has('logged-in') ? 0 : 1);
    } else if (a.at(-1) === 'login') {
      if (!has('wait')) fs.writeFileSync(__dirname + '/logged-in', '');
      else require('child_process').spawn(process.execPath, ['-e', 'require("fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)', __dirname + '/child'], { stdio: 'inherit' });
    } else if (a.includes('features')) console.log('apps stable true\\nplugins stable true\\nremote_plugin stable true');
    else console.log(a.includes('--version') ? 'codex-cli 9.9.9' : ${JSON.stringify('--ephemeral --json --ignore-user-config --ignore-rules --sandbox --output-schema --skip-git-repo-check --strict-config --no-daemon')});
  `);
  const manager = new AiWorkerManager({ mcpUrl: 'http://127.0.0.1:9/mcp', token: 'test', provider: 'codex' });
  t.after(() => manager.stop());
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok(), JSON.stringify(manager.info())); };

  fs.writeFileSync(flag('api'), '');
  manager.start({ login: true });
  await until(() => manager.status === 'error');
  assert.match(manager.lastError, /API 키 로그인 상태/);
  fs.rmSync(flag('api'));

  fs.writeFileSync(flag('wait'), '');
  manager.start({ login: true });
  await until(() => manager.status === 'login' && fs.existsSync(flag('child')) && fs.readFileSync(flag('child'), 'utf8'));
  const pid = Number(fs.readFileSync(flag('child'), 'utf8'));
  await manager.stop();
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  await until(() => !alive());

  fs.rmSync(flag('wait'));
  manager.start({ login: true });
  await until(() => manager.logs.some((l) => l.text.includes('Codex 로그인을 마쳤습니다')) && manager.status === 'error');
  assert.doesNotMatch(manager.lastError, /codex login/);
});

test('Antigravity는 시작 전에 로그인을 확인해, 자동 시작이면 알리고 직접 시작이면 로그인으로 잇는다', win, async (t) => {
  const env = { ...makeEnv('agy') };
  // node.exe 사본을 agy.exe 로 두고, 미리 불러오는 스크립트가 login 명령만 흉내 낸다
  const agy = path.join(env.PATH, 'agy.exe');
  fs.copyFileSync(process.execPath, agy);
  const fake = path.join(env.PATH, 'fake.cjs');
  fs.writeFileSync(fake, `
    const fs = require('fs'), path = require('path');
    if (path.basename(process.execPath) === 'agy.exe') {
      const done = path.join(__dirname, 'logged-in'), a = process.argv.slice(1);
      if (a.includes('--help')) console.log(fs.existsSync(path.join(__dirname, 'old')) ? 'Usage' : 'Usage --status');
      else if (a.includes('--status')) process.exit(fs.existsSync(done) ? 0 : 1);
      else fs.writeFileSync(done, '');
      process.exit(0);
    }
  `);
  env.NODE_OPTIONS = `--require "${fake.replaceAll('\\', '/')}"`;
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
  const manager = new AiWorkerManager({ mcpUrl: 'http://127.0.0.1:9/mcp', token: 'test', provider: 'antigravity' });
  t.after(() => manager.stop());
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok(), JSON.stringify(manager.info())); };

  manager.start();
  assert.equal(manager.status, 'starting');
  await until(() => manager.status === 'error');
  assert.ok(manager.lastError.includes(`Antigravity 로그인이 필요합니다.\nPowerShell에서 실행: & '${agy}' login`));
  assert.match((await manager.check()).error, /Antigravity 로그인이 필요합니다/);

  manager.start({ login: true });
  await until(() => manager.logs.some((l) => l.text.includes('Gemini 로그인을 마쳤습니다')) && manager.logs.some((l) => l.text.includes('실행기 시작')));

  // 상태 확인 명령이 없는 구버전은 막지 않고 예전처럼 실행기를 띄운다
  await manager.stop();
  fs.rmSync(path.join(env.PATH, 'logged-in'));
  fs.writeFileSync(path.join(env.PATH, 'old'), '');
  manager.logs = [];
  manager.start();
  await until(() => manager.logs.some((l) => l.text.includes('실행기 시작')));
});

test('로그인 안내는 로그인 오류에만 붙는다', () => {
  assert.equal(cliLoginHelp('claude-code', '사용 한도에 도달했습니다', 'C:\\claude.exe'), '');
  assert.match(cliLoginHelp('claude-code', 'claude auth login 으로 로그인해 주세요.', "C:\\a'b\\claude.exe"), /& 'C:\\a''b\\claude\.exe' auth login/);
});
