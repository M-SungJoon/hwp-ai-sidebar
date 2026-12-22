import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CORE_ROOT, COWORK_DATA_DIR, CONFIG_PATH } from './app-paths.mjs';

export function ensureConfig() {
  if (fs.existsSync(CONFIG_PATH)) {
    let existing = null;
    try {
      existing = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      // 접속 토큰과 기본값만 든 파일이라 새로 만들어도 검토 기록은 그대로다
      console.warn(`[gateway] 설정 파일이 깨져 새로 만듭니다: ${err.message}`);
      fs.renameSync(CONFIG_PATH, `${CONFIG_PATH}.broken`);
    }
    if (existing?.users?.[0]?.token) {
      if (existing.dataDir !== COWORK_DATA_DIR) {
        existing.dataDir = COWORK_DATA_DIR;
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(existing, null, 2), 'utf-8');
      }
      return existing;
    }
  }
  const token = 'hwp_local_' + crypto.randomBytes(18).toString('hex');
  const cfg = {
    host: '127.0.0.1',
    port: 0,
    dataDir: COWORK_DATA_DIR,
    personal: { app: true },
    users: [{ name: '사용자', role: 'admin', token }],
    ai: { enabled: false },
    office: { enabled: false },
    tutorial: { enabled: false },
    examples: { seed: false },
    documents: {
      defaultEditMode: 'live',
      defaultAiApply: 'manual',
    },
    allowAgentApply: false,
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf-8');
  return cfg;
}

export function startCoreServer(cfg, { onUnexpectedExit } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(CORE_ROOT, 'server', 'index.js')], {
      cwd: CORE_ROOT,
      env: {
        ...process.env,
        HWPX_COWORK_CONFIG: CONFIG_PATH,
        HWPX_COWORK_DATA_DIR: COWORK_DATA_DIR,
        HWPX_COWORK_HOST: '127.0.0.1',
        HWPX_COWORK_PORT: '0',
        HWPX_COWORK_AI: 'off',
        HWPX_COWORK_HANGUL_CHECK: '0',
        HWPX_COWORK_LAYOUT_CHECK: '0',
        HWPX_COWORK_PAGE_ESTIMATE: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let settled = false;
    let bootLogs = '';
    let recentStderr = '';
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill(); } catch {}
        reject(new Error('hwpx-cowork 코어 서버 시작 시간 초과:\n' + bootLogs));
      }
    }, 20_000);

    const onLine = (text) => {
      bootLogs += text;
      const m = /LISTENING\s+(\d+)/.exec(text) || /http:\/\/127\.0\.0\.1:(\d+)/.exec(text) || /http:\/\/localhost:(\d+)/.exec(text);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, port: Number(m[1]) });
      }
    };

    child.stdout.on('data', (d) => onLine(String(d)));
    child.stderr.on('data', (d) => {
      const s = String(d);
      bootLogs += s;
      recentStderr = (recentStderr + s).slice(-2000);
      if (process.env.DEBUG_CORE === '1') process.stderr.write(s);
    });
    child.on('exit', (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`hwpx-cowork 코어 서버가 종료되었습니다 (code=${code}):\n${bootLogs}`));
      } else if (typeof onUnexpectedExit === 'function') {
        onUnexpectedExit({ child, code, signal, stderr: recentStderr.trim() });
      }
    });
  });
}
