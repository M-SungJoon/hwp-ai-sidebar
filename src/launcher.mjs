import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, PROFILE_DIR, DOCK_STATE_PATH, LOG_PATH, APP_VERSION } from './app-paths.mjs';
import { installFileLog } from './logger.mjs';
import { describeStartupError, showDialog } from './startup-error.mjs';
import { scriptArgs, isScriptBlocked, SCRIPT_BLOCKED_HELP } from './powershell.mjs';

installFileLog(LOG_PATH);

// 바로가기로 켜면 콘솔 없이 자신을 다시 띄우고 끝난다. 띄우지 못하면 이 콘솔에서 그대로 실행한다
if (process.argv.includes('--background')) {
  const started = await new Promise((resolve) => {
    const child = spawn(process.execPath, [process.argv[1]], { cwd: ROOT, detached: true, windowsHide: true, stdio: 'ignore' });
    child.on('error', (err) => { console.warn(`콘솔 없이 시작하지 못했습니다: ${err.message}`); resolve(false); });
    child.on('spawn', () => { child.unref(); resolve(true); });
  });
  if (started) process.exit(0);
}
process.title = '한글 AI 검토 사이드바 - 이 창을 닫으면 사이드바가 종료됩니다';

const DOCK_PS1 = path.join(ROOT, 'scripts', 'hwp-dock.ps1');
const DEFAULT_PORT = Number(process.env.SIDEBAR_PORT || 18787);

async function isAlreadyRunning(port) {
  // AbortSignal.timeout 의 타이머는 프로세스를 붙잡지 않아, 상대가 연결을 바로 끊으면
  // Node 22 가 응답을 기다리다 그냥 끝나 버릴 수 있다(종료 코드 13)
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 1200);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/sidebar/health`, { signal: abort.signal });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function openDockWindow(url, dockStatePath, { attachExisting = false } = {}) {
  if (!fs.existsSync(DOCK_PS1)) {
    console.error('scripts/hwp-dock.ps1 파일이 없습니다.');
    console.log(`브라우저에서 직접 열기: ${url}`);
    return null;
  }
  const args = [
    '-Url',
    url,
    '-StateFile',
    dockStatePath,
    '-ProfileDir',
    PROFILE_DIR,
    '-Width',
    '440',
  ];
  if (attachExisting) args.push('-AttachExisting');
  return spawn('powershell.exe', scriptArgs('hwp-dock.ps1', args), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
}

// 이미 실행 중이면 일반 브라우저 탭이 아니라 기존 도킹 사이드바 창을 활성화(없으면 앱 모드로 재실행)
async function attachToRunning() {
  const existingUrl = `http://127.0.0.1:${DEFAULT_PORT}/`;
  console.log(`한글 AI 검토 사이드바가 이미 실행 중입니다: ${existingUrl}`);
  const dock = openDockWindow(existingUrl, DOCK_STATE_PATH, { attachExisting: true });
  if (dock) {
    dock.stderr.resume();
    // 창을 새로 열었으면 닫힐 때까지 한글 옆에 붙여 두는 일을 이 프로세스가 맡는다
    await new Promise((resolve) => { dock.on('exit', resolve); dock.on('error', resolve); });
  }
  process.exit(0);
}

if (await isAlreadyRunning(DEFAULT_PORT)) await attachToRunning();

let docker = null;
let gw = null;
let exiting = false;

const cleanup = async (code = 0) => {
  if (exiting) return;
  exiting = true;
  setTimeout(() => process.exit(code), 10_000).unref();
  try { docker?.kill(); } catch {}
  if (gw) {
    try { await gw.shutdown(); } catch {}
  }
  process.exit(code);
};

/** 안내 상자를 띄우지 못하는 PC에서는 같은 내용을 기록에 남기고 메모장으로 연다 */
async function notify(text, opts) {
  const answer = await showDialog(text, opts);
  if (answer === null) {
    console.error(`[안내] ${text}`);
    spawn('notepad.exe', [LOG_PATH], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  }
  return answer === true;
}

async function fail(err, text) {
  console.error(err?.stack || err);
  await notify(`${text}\n\n자세한 기록: ${LOG_PATH}`);
  await cleanup(1);
}

process.on('uncaughtException', (err) => {
  if (exiting) return console.error(err?.stack || err);
  fail(err, '예상하지 못한 오류로 사이드바를 종료합니다. 다시 실행해 주세요.\n한글 문서는 닫히지 않습니다.');
});

// 이 줄 없이 기록이 끊겼으면 밖에서 강제로 끝났거나 갑자기 죽은 것이다
process.on('exit', (code) => console.log(`종료 (code=${code})`));
console.log(`시작 v${APP_VERSION} (Node ${process.versions.node}, 데이터 ${DATA_DIR})`);
try {
  if (Number(process.versions.node.split('.')[0]) < 22) {
    throw Object.assign(new Error(`Node.js 22 이상이 필요합니다(현재 ${process.versions.node}).\n\nNode.js를 업데이트하거나 설치 파일로 설치해 주세요.`), { code: 'NODE_VERSION' });
  }
  // 파일이 빠졌거나 깨졌을 때도 안내할 수 있도록 여기서 불러온다
  const { startGateway } = await import('./gateway.mjs');
  gw = await startGateway({
    autoStartCodex: true,
    onRequestShutdown: () => {
      setTimeout(() => { cleanup(); }, 500);
    },
  });
} catch (err) {
  // 거의 동시에 두 번 실행했으면 먼저 켜진 쪽에 연결한다
  if (err?.code === 'EADDRINUSE' && await isAlreadyRunning(DEFAULT_PORT)) await attachToRunning();
  await fail(err, `사이드바를 시작하지 못했습니다.\n\n${describeStartupError(err, { port: DEFAULT_PORT, dataDir: DATA_DIR })}`);
}

const url = `http://127.0.0.1:${gw.port}/`;
console.log(`한글 AI 검토 사이드바 시작: ${url} (코어 포트: ${gw.corePort})`);

docker = openDockWindow(url, gw.dockStatePath);
if (docker) {
  let dockErrors = '';
  docker.on('error', (err) => console.error(`[dock] ${err.message}`));
  docker.stderr.on('data', (d) => {
    dockErrors = (dockErrors + String(d)).slice(-4000);
    // 같은 통로로 나오는 Edge 내부 메시지([pid:tid:시각:...])는 뺀다
    const text = String(d).split(/\r?\n/).filter((l) => l.trim() && !/^\[\d+:\d+:/.test(l)).join('\n');
    if (text) console.error(`[dock] ${text}`);
  });
  docker.on('exit', async (code) => {
    if (exiting) return;
    if (code === 0) {
      console.log('사이드바 창이 닫혀 백엔드를 정상 종료합니다...');
      await cleanup();
      return;
    }
    console.warn(`자동 도킹 창이 종료되었습니다 (code=${code ?? 'null'}). 백엔드는 유지됩니다: ${url}`);
    const reason = code === 2 ? 'Microsoft Edge 또는 Chrome을 찾지 못했습니다.'
      : isScriptBlocked(dockErrors) ? SCRIPT_BLOCKED_HELP
        : '사이드바 창을 한글 옆에 붙이지 못했습니다.';
    if (await notify(`${reason}\n\n기본 브라우저에서 사이드바를 열까요?\n이미 사이드바 창이 보이면 [아니요]를 눌러 주세요.`, { yesNo: true })) {
      spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  });
}

process.on('SIGINT', () => cleanup());
process.on('SIGTERM', () => cleanup());
// 콘솔 창을 닫았을 때
process.on('SIGHUP', () => cleanup());
