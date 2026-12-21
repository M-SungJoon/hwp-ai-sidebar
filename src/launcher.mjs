import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGateway } from './gateway.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCK_PS1 = path.join(ROOT, 'scripts', 'hwp-dock.ps1');
const PROFILE_DIR = path.join(ROOT, 'data', 'edge-profile');

const gw = await startGateway({ autoStartCodex: true });
const url = `http://127.0.0.1:${gw.port}/`;
console.log(`한글 AI 검토 사이드바 시작: ${url} (코어 포트: ${gw.corePort})`);

let docker = null;
if (!fs.existsSync(DOCK_PS1)) {
  console.error('scripts/hwp-dock.ps1 파일이 없습니다.');
  console.log(`브라우저에서 직접 열기: ${url}`);
} else {
  docker = spawn(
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
      gw.dockStatePath,
      '-ProfileDir',
      PROFILE_DIR,
      '-Width',
      '440',
    ],
    { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }
  );

  docker.on('exit', async (code) => {
    if (code === 0) {
      console.log('사이드바 창이 닫혀 백엔드를 정상 종료합니다...');
      await gw.shutdown();
      process.exit(0);
    } else {
      console.warn(`자동 도킹 창이 종료되었습니다 (code=${code ?? 'null'}). 백엔드는 유지됩니다.`);
      console.log(`브라우저에서 직접 열기: ${url}`);
    }
  });
}

const cleanup = async () => {
  try { docker?.kill(); } catch {}
  await gw.shutdown();
  process.exit(0);
};
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
