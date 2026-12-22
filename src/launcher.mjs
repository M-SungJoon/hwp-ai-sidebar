import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, PROFILE_DIR, DOCK_STATE_PATH, LOG_PATH, APP_VERSION } from './app-paths.mjs';
import { installFileLog } from './logger.mjs';
import { describeStartupError, showDialog } from './startup-error.mjs';

installFileLog(LOG_PATH);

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

function openDockWindow(url, dockStatePath, { attachExisting = false, detached = false } = {}) {
  if (!fs.existsSync(DOCK_PS1)) {
    console.error('scripts/hwp-dock.ps1 파일이 없습니다.');
    console.log(`브라우저에서 직접 열기: ${url}`);
    return null;
  }
  const args = [
    '-NoProfile',
    '-STA',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    DOCK_PS1,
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
  return spawn(
    'powershell.exe',
    args,
    detached
      ? { detached: true, stdio: 'ignore', windowsHide: true }
      : { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }
  );
}

// 이미 실행 중이면 일반 브라우저 탭이 아니라 기존 도킹 사이드바 창을 활성화(없으면 앱 모드로 재실행)
function attachToRunning() {
  const existingUrl = `http://127.0.0.1:${DEFAULT_PORT}/`;
  console.log(`한글 AI 검토 사이드바가 이미 실행 중입니다: ${existingUrl}`);
  openDockWindow(existingUrl, DOCK_STATE_PATH, { attachExisting: true, detached: true })?.unref();
  process.exit(0);
}

if (await isAlreadyRunning(DEFAULT_PORT)) attachToRunning();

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

async function fail(err, text) {
  console.error(err?.stack || err);
  await showDialog(`${text}\n\n자세한 기록: ${LOG_PATH}`);
  await cleanup(1);
}

process.on('uncaughtException', (err) => {
  if (exiting) return console.error(err?.stack || err);
  fail(err, '예상하지 못한 오류로 사이드바를 종료합니다. 다시 실행해 주세요.\n한글 문서는 닫히지 않습니다.');
});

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
  if (err?.code === 'EADDRINUSE' && await isAlreadyRunning(DEFAULT_PORT)) attachToRunning();
  await fail(err, `사이드바를 시작하지 못했습니다.\n\n${describeStartupError(err, { port: DEFAULT_PORT, dataDir: DATA_DIR })}`);
}

const url = `http://127.0.0.1:${gw.port}/`;
console.log(`한글 AI 검토 사이드바 시작: ${url} (코어 포트: ${gw.corePort})`);

docker = openDockWindow(url, gw.dockStatePath);
if (docker) {
  docker.stderr.on('data', (d) => {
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
    const reason = code === 2 ? 'Microsoft Edge 또는 Chrome을 찾지 못했습니다.' : '사이드바 창을 한글 옆에 붙이지 못했습니다.';
    if (await showDialog(`${reason}\n\n기본 브라우저에서 사이드바를 열까요?\n이미 사이드바 창이 보이면 [아니요]를 눌러 주세요.`, { yesNo: true })) {
      spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  });
}

process.on('SIGINT', () => cleanup());
process.on('SIGTERM', () => cleanup());
