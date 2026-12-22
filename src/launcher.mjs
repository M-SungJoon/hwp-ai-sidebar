import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, PROFILE_DIR } from './app-paths.mjs';
import { startGateway } from './gateway.mjs';

const DOCK_PS1 = path.join(ROOT, 'scripts', 'hwp-dock.ps1');
const DEFAULT_PORT = Number(process.env.SIDEBAR_PORT || 18787);

async function isAlreadyRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/sidebar/health`, {
      signal: AbortSignal.timeout(1200),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}

function openDockWindow(url, dockStatePath) {
  if (!fs.existsSync(DOCK_PS1)) {
    console.error('scripts/hwp-dock.ps1 파일이 없습니다.');
    console.log(`브라우저에서 직접 열기: ${url}`);
    return null;
  }
  return spawn(
    'powershell.exe',
    [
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
    ],
    { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }
  );
}

// 이미 실행 중이면 기존 사이드바 URL을 열어 중복 실행 오류 방지
if (await isAlreadyRunning(DEFAULT_PORT)) {
  const existingUrl = `http://127.0.0.1:${DEFAULT_PORT}/`;
  console.log(`한글 AI 검토 사이드바가 이미 실행 중입니다: ${existingUrl}`);
  try {
    spawn('cmd.exe', ['/c', 'start', '', existingUrl], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch {}
  process.exit(0);
}

let docker = null;
let gw = null;
let exiting = false;

const cleanup = async () => {
  if (exiting) return;
  exiting = true;
  try { docker?.kill(); } catch {}
  if (gw) {
    try { await gw.shutdown(); } catch {}
  }
  process.exit(0);
};

gw = await startGateway({
  autoStartCodex: true,
  onRequestShutdown: () => {
    setTimeout(() => { cleanup(); }, 500);
  },
});

const url = `http://127.0.0.1:${gw.port}/`;
console.log(`한글 AI 검토 사이드바 시작: ${url} (코어 포트: ${gw.corePort})`);

docker = openDockWindow(url, gw.dockStatePath);
if (docker) {
  docker.on('exit', async (code) => {
    if (exiting) return;
    if (code === 0) {
      console.log('사이드바 창이 닫혀 백엔드를 정상 종료합니다...');
      await cleanup();
    } else {
      console.warn(`자동 도킹 창이 종료되었습니다 (code=${code ?? 'null'}). 백엔드는 유지됩니다.`);
      console.log(`브라우저에서 직접 열기: ${url}`);
    }
  });
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
