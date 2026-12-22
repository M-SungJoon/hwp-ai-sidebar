import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, PROFILE_DIR, DOCK_STATE_PATH } from './app-paths.mjs';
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
      : { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }
  );
}

// 이미 실행 중이면 일반 브라우저 탭이 아니라 기존 도킹 사이드바 창을 활성화(없으면 앱 모드로 재실행)
if (await isAlreadyRunning(DEFAULT_PORT)) {
  const existingUrl = `http://127.0.0.1:${DEFAULT_PORT}/`;
  console.log(`한글 AI 검토 사이드바가 이미 실행 중입니다: ${existingUrl}`);
  const attachProc = openDockWindow(existingUrl, DOCK_STATE_PATH, { attachExisting: true, detached: true });
  if (attachProc) {
    attachProc.unref();
  }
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
