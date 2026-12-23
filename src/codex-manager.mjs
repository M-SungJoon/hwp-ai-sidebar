import { spawn, execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveClaudeCommand } from '../vendor/hwpxcowork/server/claude-cli-ai.js';
import { resolveCodexCommand } from '../vendor/hwpxcowork/server/codex-ai.js';
import { resolveGoogleCli } from '../vendor/hwpxcowork/server/google-cli-ai.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGIN_TIMEOUT_MS = 5 * 60_000;
const WORKER_SCRIPT = path.join(ROOT, 'vendor', 'hwpxcowork', 'scripts', 'ai-worker.mjs');

export const AI_PROVIDER_ORDER = Object.freeze(['codex', 'claude-code', 'antigravity']);

export const AI_PROVIDERS = Object.freeze({
  codex: Object.freeze({
    id: 'codex',
    label: 'Codex (ChatGPT)',
    shortLabel: 'Codex',
    company: 'OpenAI(ChatGPT)',
    loginHint: 'ChatGPT 구독 계정 (Codex 앱 로그인 또는 codex login · API 키 미사용)',
    efforts: Object.freeze(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']),
    defaultEffort: 'medium',
    defaultModels: Object.freeze([
      { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6-astra', label: 'GPT-6-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-6-sol', label: 'GPT-6-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'medium' },
      { id: 'gpt-6-luna', label: 'GPT-6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
      { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
    ]),
  }),
  'claude-code': Object.freeze({
    id: 'claude-code',
    label: 'Claude (Claude Code)',
    shortLabel: 'Claude',
    company: 'Anthropic(Claude)',
    loginHint: 'Claude 구독 계정 (claude auth login · API 키 미사용)',
    efforts: Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']),
    defaultEffort: 'medium',
    defaultModels: Object.freeze([
      { id: 'fable', label: 'Fable 최신 (자동)' },
      { id: 'opus', label: 'Opus 최신 (자동)' },
      { id: 'sonnet', label: 'Sonnet 최신 (자동)' },
      { id: 'haiku', label: 'Haiku 최신 (자동)' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    ]),
  }),
  antigravity: Object.freeze({
    id: 'antigravity',
    label: 'Gemini (Antigravity)',
    shortLabel: 'Gemini',
    company: 'Google(Gemini)',
    loginHint: 'Google Antigravity 로그인 (agy · Gemini·Antigravity 모델)',
    efforts: Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']),
    defaultEffort: 'medium',
    defaultModels: Object.freeze([
      { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
      { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
      { id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro' },
      { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
    ]),
  }),
});

export function normalizeProvider(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (key === 'claude' || key === 'claude-code' || key === 'claude-cli') return 'claude-code';
  if (key === 'antigravity' || key === 'gemini' || key === 'gemini-antigravity' || key === 'agy') return 'antigravity';
  if (key === 'codex' || key === 'chatgpt') return 'codex';
  return 'codex';
}

export function getProviderMeta(provider) {
  return AI_PROVIDERS[normalizeProvider(provider)];
}

export function sanitizeEffort(provider, effort, { allowEmpty = true } = {}) {
  const meta = getProviderMeta(provider);
  const val = String(effort ?? '').trim().toLowerCase();
  if (!val) return allowEmpty ? '' : meta.defaultEffort;
  if (meta.efforts.includes(val)) return val;
  return allowEmpty ? '' : meta.defaultEffort;
}

function isExistingFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isValidNpmCmdShim(cmdFile, pkgParts, fallbackEntries = []) {
  if (!isExistingFile(cmdFile)) return false;
  const dir = path.dirname(cmdFile);
  const pkgDir = path.join(dir, 'node_modules', ...pkgParts);
  const candidates = [];
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const bin = typeof manifest.bin === 'string'
      ? manifest.bin
      : (manifest.bin && typeof manifest.bin === 'object' ? Object.values(manifest.bin)[0] : null);
    if (typeof bin === 'string') {
      candidates.push(path.resolve(pkgDir, bin));
    }
  } catch {}
  for (const rel of fallbackEntries) {
    candidates.push(path.join(pkgDir, ...rel));
  }
  return candidates.some((c) => isExistingFile(c));
}

function compareVersionDesc(a, b) {
  const pa = String(a || '').match(/\d+/g)?.map(Number) || [];
  const pb = String(b || '').match(/\d+/g)?.map(Number) || [];
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return db - da;
  }
  return String(b || '').localeCompare(String(a || ''));
}

// MSIX 패키지 루트 폴더 조회 캐시 (폴링마다 reg.exe를 반복 호출하지 않도록 30초 캐시)
const msixCache = new Map();
const MSIX_CACHE_TTL_MS = 30_000;

function queryMsixPackageRoots(prefix, { forceRefresh = false } = {}) {
  if (process.platform !== 'win32') return [];
  const now = Date.now();
  const cached = msixCache.get(prefix);
  if (!forceRefresh && cached && (now - cached.at) < MSIX_CACHE_TTL_MS) {
    return cached.roots;
  }

  const roots = [];
  const seen = new Set();
  const regBases = [
    'HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\Repository\\Packages',
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModel\\Repository\\Packages',
  ];

  const matchedKeys = [];
  for (const baseKey of regBases) {
    try {
      const out = execFileSync('reg.exe', ['query', baseKey, '/k', '/f', prefix], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const rawLine of String(out || '').split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!/^HKEY_/i.test(line)) continue;
        const leaf = line.split('\\').pop() || '';
        if (!leaf.toLowerCase().startsWith(prefix.toLowerCase())) continue;
        matchedKeys.push({ key: line, leaf });
      }
    } catch {
      // 키가 없거나 접근 불가 시 다음 경로 진행
    }
  }

  // 최신 버전 패키지 우선 정렬
  matchedKeys.sort((a, b) => compareVersionDesc(a.leaf, b.leaf));

  for (const { key } of matchedKeys) {
    try {
      const out = execFileSync('reg.exe', ['query', key, '/v', 'PackageRootFolder'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const m = /PackageRootFolder\s+REG_(?:EXPAND_)?SZ\s+(.+)/i.exec(String(out || ''));
      const folder = m ? m[1].trim() : '';
      if (folder && !seen.has(folder.toLowerCase())) {
        seen.add(folder.toLowerCase());
        roots.push(folder);
      }
    } catch {}
  }

  // 보조 탐색: WindowsApps 폴더 직접 읽기 가능한 경우
  const winApps = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'WindowsApps');
  try {
    const entries = fs.readdirSync(winApps)
      .filter((name) => name.toLowerCase().startsWith(prefix.toLowerCase()))
      .sort(compareVersionDesc);
    for (const name of entries) {
      const folder = path.join(winApps, name);
      if (!seen.has(folder.toLowerCase())) {
        seen.add(folder.toLowerCase());
        roots.push(folder);
      }
    }
  } catch {}

  msixCache.set(prefix, { at: now, roots });
  return roots;
}

function findInDirs(dirs, names, { npmCheck = null } = {}) {
  for (const dir of dirs) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (/\.cmd$/i.test(candidate)) {
        if (npmCheck ? npmCheck(candidate) : isExistingFile(candidate)) {
          return candidate;
        }
        continue;
      }
      if (isExistingFile(candidate)) return candidate;
    }
  }
  return null;
}

function findInSubdirs(parentDir, dirMatcher, relCandidates) {
  if (!parentDir) return null;
  let entries;
  try {
    entries = fs.readdirSync(parentDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const matched = entries
    .filter((e) => e.isDirectory() && dirMatcher(e.name))
    .map((e) => e.name)
    .sort(compareVersionDesc);
  for (const name of matched) {
    for (const rel of relCandidates) {
      const full = path.join(parentDir, name, ...rel);
      if (isExistingFile(full)) return full;
    }
  }
  return null;
}

// 필요한 옵션이 없는 구버전으로 확인된 Claude CLI (경로 → 수정 시각). 업데이트되면 수정 시각이 달라져 다시 후보가 된다
const outdatedClaudeClis = new Map();

function fileMtime(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

function markClaudeCliOutdated(command) {
  outdatedClaudeClis.set(command.toLowerCase(), fileMtime(command));
}

function isClaudeCliOutdated(command) {
  const at = outdatedClaudeClis.get(command.toLowerCase());
  return at !== undefined && at === fileMtime(command);
}

/** Claude 앱 내장 CLI: claude-code\\<버전>\\claude.exe (이전 구조) 또는 claude-code\\<버전>\\<해시>\\claude.exe (현재 구조) */
function findClaudeDesktopCli(rootDir) {
  const subdirs = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  };
  for (const version of subdirs(rootDir).sort(compareVersionDesc)) {
    const versionDir = path.join(rootDir, version);
    const direct = path.join(versionDir, 'claude.exe');
    if (isExistingFile(direct)) return direct;
    const nested = subdirs(versionDir)
      .map((name) => path.join(versionDir, name, 'claude.exe'))
      .filter(isExistingFile)
      .sort((a, b) => fileMtime(b) - fileMtime(a));
    if (nested.length) return nested[0];
  }
  return null;
}

// 공식 CLI의 브라우저 로그인. required: 코어 실행기가 알리는 '로그인 안 됨' 오류 (API 키로 로그인한 상태는 덮어쓰지 않도록 제외)
const CLI_LOGIN = Object.freeze({
  codex: Object.freeze({
    resolve: resolveCodexCommand,
    args: ['login'],
    required: /codex login으로 본인 ChatGPT 계정에 로그인해/,
    mention: /codex login/,
    note: 'ChatGPT 앱에 로그인했더라도 Codex 로그인이 따로 필요할 수 있습니다.',
  }),
  'claude-code': Object.freeze({
    resolve: resolveClaudeCommand,
    args: ['auth', 'login', '--claudeai'],
    required: /본인 Claude 계정\(구독\)에 로그인해/,
    mention: /claude auth login/,
    note: 'Claude 데스크톱 앱에 로그인했더라도 Claude Code 로그인이 따로 필요할 수 있습니다.',
  }),
  antigravity: Object.freeze({
    resolve: (command) => resolveGoogleCli('antigravity', command),
    args: ['login'],
    required: /Antigravity 로그인이 필요합니다/,
    mention: /Antigravity 로그인이 필요합니다/,
    note: '',
  }),
});

/** 로그인이 필요하다는 오류에, PATH에 CLI가 없는 PC에서도 그대로 쓸 수 있는 로그인 명령을 붙인다 */
export function cliLoginHelp(provider, message, command) {
  const login = CLI_LOGIN[provider];
  if (!command || !login?.mention.test(String(message || ''))) return '';
  return manualLoginHelp(login, command);
}

function manualLoginHelp(login, command) {
  return `${login.note} PowerShell에서 실행: & '${command.replace(/'/g, "''")}' ${login.args.join(' ')}`.trim();
}

/** npm으로 설치한 CLI는 실제 프로그램을 하위 프로세스로 띄우므로 함께 끝낸다 */
function killTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform !== 'win32') {
    try { child.kill(); } catch {}
    return;
  }
  // PATH가 비정상인 PC에서도 찾도록 전체 경로로 부른다
  const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, (err) => {
    if (err) { try { child.kill(); } catch {} }
  });
}

/** Antigravity는 실행기가 로그인을 확인하지 않으므로 먼저 묻는다. 로그인 상태 명령이 없는 구버전이거나 확인하지 못하면 null */
async function antigravitySignedIn(command) {
  try {
    const launch = await resolveGoogleCli('antigravity', command);
    const run = (args) => new Promise((resolve) => {
      const child = execFile(launch.file, [...launch.args, ...args], { timeout: 20_000, windowsHide: true }, (err, stdout, stderr) => {
        resolve({ code: err ? err.code : 0, text: `${stdout}${stderr}` });
      });
      child.stdin?.on('error', () => {});
      child.stdin?.end();
    });
    const help = await run(['login', '--help']);
    if (help.code !== 0 || !help.text.includes('--status')) return null;
    const { code } = await run(['login', '--status']);
    return code === 0 ? true : code === 1 ? false : null;
  } catch {
    return null;
  }
}

/**
 * 선택한 AI 프로바이더의 CLI 실행 파일을 자동 탐색한다.
 * - 사용자 지정 경로(customCommand) → 환경 변수 → PATH → npm 전역 → 데스크톱 앱 내장 CLI(Codex 앱 MSIX, Claude 앱 등) → 에디터 확장 순
 */
export function detectProviderCli(provider, { customCommand = '', env = process.env, forceRefresh = false } = {}) {
  const id = normalizeProvider(provider);
  const isWin = process.platform === 'win32';
  const envPath = Object.entries(env).find(([k]) => k.toLowerCase() === 'path')?.[1] || '';
  const pathDirs = envPath.split(path.delimiter).filter(Boolean);
  const home = env.USERPROFILE || env.HOME || '';
  const appData = env.APPDATA || (home ? path.join(home, 'AppData', 'Roaming') : '');
  const localAppData = env.LOCALAPPDATA || (home ? path.join(home, 'AppData', 'Local') : '');
  const npmDir = appData ? path.join(appData, 'npm') : '';
  const archDir = process.arch === 'arm64' ? 'windows-aarch64' : 'windows-x86_64';
  const editorExtRoots = home
    ? [
        path.join(home, '.vscode', 'extensions'),
        path.join(home, '.cursor', 'extensions'),
        path.join(home, '.windsurf', 'extensions'),
      ]
    : [];

  // 1) 사용자 지정 경로
  const cleanCustom = String(customCommand || '').trim().replace(/^["']+|["']+$/g, '');
  if (cleanCustom) {
    const exists = path.isAbsolute(cleanCustom) || /[\\/]/.test(cleanCustom)
      ? isExistingFile(cleanCustom)
      : Boolean(findInDirs(pathDirs, isWin && !path.extname(cleanCustom) ? [`${cleanCustom}.exe`, `${cleanCustom}.cmd`] : [cleanCustom]));
    return {
      found: exists,
      command: cleanCustom,
      passExplicitArg: true,
      source: exists ? 'custom' : 'custom-missing',
      sourceLabel: exists ? '사용자 지정 경로' : '지정한 경로를 찾을 수 없음',
    };
  }

  if (id === 'codex') {
    const codexNpmCheck = (f) => isValidNpmCmdShim(f, ['@openai', 'codex'], [['bin', 'codex.js']]);
    const names = isWin ? ['codex.exe', 'codex.cmd'] : ['codex'];

    // 2) 환경 변수 (HWPX_COWORK_CODEX_COMMAND / CODEX_CLI_PATH)
    for (const envKey of ['HWPX_COWORK_CODEX_COMMAND', 'CODEX_CLI_PATH']) {
      const v = String(env[envKey] || '').trim().replace(/^["']+|["']+$/g, '');
      if (v && isExistingFile(v)) {
        return { found: true, command: v, passExplicitArg: true, source: 'env', sourceLabel: `환경 변수 (${envKey})` };
      }
    }

    // 3) PATH
    const inPath = findInDirs(pathDirs, names, { npmCheck: codexNpmCheck });
    if (inPath) {
      return { found: true, command: inPath, passExplicitArg: false, source: 'path', sourceLabel: 'Codex CLI (PATH)' };
    }

    // 4) npm 전역 폴더 (PATH에 %APPDATA%\npm이 없는 PC 대응)
    const inNpm = findInDirs([npmDir], names, { npmCheck: codexNpmCheck });
    if (inNpm) {
      return { found: true, command: inNpm, passExplicitArg: true, source: 'npm', sourceLabel: 'Codex CLI (npm 전역)' };
    }

    // 5) OpenAI Codex Windows 데스크톱 앱(MSIX) 내장 CLI
    if (isWin) {
      const msixRoots = queryMsixPackageRoots('OpenAI.Codex_', { forceRefresh });
      for (const root of msixRoots) {
        for (const rel of [['app', 'resources', 'codex.exe'], ['resources', 'codex.exe']]) {
          const candidate = path.join(root, ...rel);
          if (isExistingFile(candidate)) {
            return { found: true, command: candidate, passExplicitArg: true, source: 'desktop-app', sourceLabel: 'Codex 앱 내장 CLI' };
          }
        }
      }
    }

    // 6) 독립 설치 / WinGet / Scoop / 사용자 bin
    const extraDirs = [
      localAppData ? path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin') : '',
      localAppData ? path.join(localAppData, 'Programs', 'Codex', 'resources') : '',
      localAppData ? path.join(localAppData, 'Programs', 'Codex') : '',
      home ? path.join(home, '.codex', 'bin') : '',
      home ? path.join(home, '.local', 'bin') : '',
      home ? path.join(home, 'scoop', 'shims') : '',
    ];
    const inExtra = findInDirs(extraDirs, names, { npmCheck: codexNpmCheck });
    if (inExtra) {
      return { found: true, command: inExtra, passExplicitArg: true, source: 'local-bin', sourceLabel: '로컬 설치 Codex CLI' };
    }

    // 7) VS Code / Cursor / Windsurf OpenAI Codex 확장 내장 CLI
    if (isWin) {
      for (const extRoot of editorExtRoots) {
        const extBin = findInSubdirs(
          extRoot,
          (name) => /^openai\.chatgpt-/i.test(name),
          [['bin', archDir, 'codex.exe'], ['bin', 'windows-x86_64', 'codex.exe']]
        );
        if (extBin) {
          return { found: true, command: extBin, passExplicitArg: true, source: 'editor-ext', sourceLabel: '에디터 확장 내장 Codex CLI' };
        }
      }
    }

    return {
      found: false,
      command: '',
      passExplicitArg: false,
      source: 'missing',
      sourceLabel: '미설치 (Codex 앱 또는 npm i -g @openai/codex 필요)',
    };
  }

  if (id === 'claude-code') {
    const claudeNpmCheck = (f) => isValidNpmCmdShim(f, ['@anthropic-ai', 'claude-code'], [['bin', 'claude.exe'], ['cli.js']]);
    const names = isWin ? ['claude.exe', 'claude.cmd'] : ['claude'];

    const envCmd = String(env.HWPX_COWORK_CLAUDE_COMMAND || '').trim().replace(/^["']+|["']+$/g, '');
    if (envCmd && isExistingFile(envCmd)) {
      return { found: true, command: envCmd, passExplicitArg: true, source: 'env', sourceLabel: '환경 변수 (HWPX_COWORK_CLAUDE_COMMAND)' };
    }

    const candidates = [];
    const add = (command, source, sourceLabel) => {
      if (command) candidates.push({ found: true, command, passExplicitArg: true, source, sourceLabel });
    };

    for (const dir of pathDirs) {
      add(findInDirs([dir], names, { npmCheck: claudeNpmCheck }), 'path', 'Claude Code (PATH)');
    }
    if (home) add(findInDirs([path.join(home, '.local', 'bin')], [names[0]]), 'local-bin', 'Claude Code (~/.local/bin)');
    add(findInDirs([npmDir], names, { npmCheck: claudeNpmCheck }), 'npm', 'Claude Code (npm 전역)');

    // Claude Desktop 앱 내장 Claude Code CLI. 스토어(MSIX) 설치는 앱 전용 폴더에 저장될 수 있어 함께 찾는다
    if (isWin) {
      const desktopRoots = appData ? [path.join(appData, 'Claude', 'claude-code')] : [];
      const packagesDir = localAppData ? path.join(localAppData, 'Packages') : '';
      try {
        for (const name of fs.readdirSync(packagesDir)) {
          if (/^Claude_/i.test(name)) desktopRoots.push(path.join(packagesDir, name, 'LocalCache', 'Roaming', 'Claude', 'claude-code'));
        }
      } catch {}
      for (const root of desktopRoots) add(findClaudeDesktopCli(root), 'desktop-app', 'Claude 앱 내장 CLI');
    }

    add(findInDirs([
      localAppData ? path.join(localAppData, 'Programs', 'claude') : '',
      localAppData ? path.join(localAppData, 'claude') : '',
      home ? path.join(home, 'scoop', 'shims') : '',
    ], names, { npmCheck: claudeNpmCheck }), 'local-bin', '로컬 설치 Claude Code');

    if (isWin) {
      for (const extRoot of editorExtRoots) {
        add(findInSubdirs(
          extRoot,
          (name) => /^anthropic\.claude-code-/i.test(name),
          [['resources', 'native-binary', 'claude.exe']]
        ), 'editor-ext', '에디터 확장 내장 Claude Code');
      }
    }

    // 구버전으로 확인된 CLI는 건너뛰고, 모두 구버전이면 첫 후보로 업데이트 안내를 보여 준다
    if (candidates.length) return candidates.find((c) => !isClaudeCliOutdated(c.command)) || candidates[0];

    return {
      found: false,
      command: '',
      passExplicitArg: false,
      source: 'missing',
      sourceLabel: '미설치 (Claude Code 설치 및 claude auth login 필요)',
    };
  }

  // antigravity (agy)
  const names = isWin ? ['agy.exe', 'agy.cmd'] : ['agy'];
  const envCmd = String(env.HWPX_COWORK_ANTIGRAVITY_COMMAND || '').trim().replace(/^["']+|["']+$/g, '');
  if (envCmd && isExistingFile(envCmd)) {
    return { found: true, command: envCmd, passExplicitArg: true, source: 'env', sourceLabel: '환경 변수 (HWPX_COWORK_ANTIGRAVITY_COMMAND)' };
  }

  const inPath = findInDirs(pathDirs, names);
  if (inPath) {
    return { found: true, command: inPath, passExplicitArg: false, source: 'path', sourceLabel: 'Antigravity CLI (PATH)' };
  }

  const agyStandard = [
    localAppData ? path.join(localAppData, 'agy', 'bin') : '',
    home ? path.join(home, '.gemini', 'bin') : '',
    home ? path.join(home, '.local', 'bin') : '',
  ];
  const inStandard = findInDirs(agyStandard, names);
  if (inStandard) {
    return { found: true, command: inStandard, passExplicitArg: false, source: 'local-bin', sourceLabel: 'Antigravity CLI (agy)' };
  }

  const agyExtra = [
    localAppData ? path.join(localAppData, 'Programs', 'Antigravity', 'bin') : '',
    localAppData ? path.join(localAppData, 'Programs', 'Antigravity', 'resources', 'bin') : '',
    npmDir,
  ];
  const inExtra = findInDirs(agyExtra, names);
  if (inExtra) {
    return { found: true, command: inExtra, passExplicitArg: true, source: 'desktop-app', sourceLabel: 'Antigravity 앱 내장 CLI' };
  }

  return {
    found: false,
    command: '',
    passExplicitArg: false,
    source: 'missing',
    sourceLabel: '미설치 (Antigravity CLI 설치 및 agy 로그인 필요)',
  };
}

/** 구버전이라 실패한 자동 감지 Claude CLI를 제외하고, 시도할 다른 CLI가 있으면 true */
function skipOutdatedClaudeCli(provider, detected, message) {
  if (provider !== 'claude-code' || !detected.found || ['custom', 'env'].includes(detected.source)) return false;
  if (!/Claude Code를 업데이트해 주세요/.test(String(message || ''))) return false;
  markClaudeCliOutdated(detected.command);
  const next = detectProviderCli(provider);
  return next.found && !isClaudeCliOutdated(next.command);
}

function appendCliCommandArgs(args, provider, detected) {
  if (!detected?.command) return;
  if (!detected.passExplicitArg) return;
  if (provider === 'codex') {
    args.push('--codex-command', detected.command);
  } else {
    args.push('--cli-command', detected.command);
  }
}

export class CodexWorkerManager {
  constructor({ mcpUrl, token, provider = 'codex', model = '', effort = 'medium', cliPath = '', allowShell = false }) {
    this.mcpUrl = mcpUrl;
    this.token = token;
    this.proc = null;
    this.loginProc = null;
    this.status = 'stopped'; // stopped | starting | login | running | error
    this.lastError = null;
    this.provider = normalizeProvider(provider);
    this.model = String(model || '').trim();
    this.effort = sanitizeEffort(this.provider, effort, { allowEmpty: true });
    this.allowShell = allowShell === true;
    this.cliPath = String(cliPath || '').trim();
    this.resolvedCli = null;
    this.logs = [];
    this.lastCheck = null;
  }

  _env() {
    // 코어는 이 값이 '0' 이 아니면 Claude·Gemini 에 명령 실행 도구를 준다(server/personal-instructions.js runnerShellOn)
    return { ...process.env, HWPX_COWORK_TOKEN: this.token, HWPX_COWORK_RUNNER_SHELL: this.allowShell ? '1' : '0' };
  }

  _log(line, stream = 'stdout') {
    const text = String(line || '').trim();
    if (!text) return;
    this.logs.push({ at: new Date().toISOString(), stream, text });
    if (this.logs.length > 120) this.logs.splice(0, this.logs.length - 120);
  }

  info() {
    const meta = getProviderMeta(this.provider);
    return {
      provider: this.provider,
      providerLabel: meta.label,
      providerShortLabel: meta.shortLabel,
      status: this.status,
      running: Boolean(this.proc && !this.proc.killed),
      model: this.model,
      effort: this.effort,
      cliPath: this.cliPath,
      resolvedCli: this.resolvedCli,
      lastError: this.lastError,
      lastCheck: this.lastCheck,
      logs: this.logs.slice(-40),
    };
  }

  async check({ provider = this.provider, model = this.model, effort = this.effort, cliPath } = {}) {
    const targetProvider = normalizeProvider(provider);
    const meta = getProviderMeta(targetProvider);
    const cleanModel = String(model || '').trim();
    const cleanEffort = sanitizeEffort(targetProvider, effort, { allowEmpty: true });
    const customCmd = cliPath !== undefined ? String(cliPath || '').trim() : (targetProvider === this.provider ? this.cliPath : '');
    const detected = detectProviderCli(targetProvider, { customCommand: customCmd, forceRefresh: true });

    const args = [WORKER_SCRIPT, '--provider', targetProvider, '--url', this.mcpUrl, '--check'];
    if (cleanModel) args.push('--model', cleanModel);
    if (cleanEffort) args.push('--effort', cleanEffort);
    appendCliCommandArgs(args, targetProvider, detected);

    if (targetProvider === 'antigravity' && detected.found && await antigravitySignedIn(detected.command) === false) {
      const failure = 'Antigravity 로그인이 필요합니다.';
      const result = {
        ok: false,
        provider: targetProvider,
        providerLabel: meta.label,
        detectedCli: detected,
        checkedAt: new Date().toISOString(),
        stdout: '',
        stderr: failure,
        error: `${failure}\n${cliLoginHelp(targetProvider, failure, detected.command)}`,
      };
      this.lastCheck = result;
      this._log(`[점검 실패] [${meta.shortLabel}] ${result.error}`, 'stderr');
      return result;
    }

    return new Promise((resolve) => {
      execFile(
        process.execPath,
        args,
        {
          cwd: path.join(ROOT, 'vendor', 'hwpxcowork'),
          env: this._env(),
          timeout: 60_000,
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          const out = String(stdout || '').trim();
          const errText = String(stderr || '').trim();
          const failure = err ? (errText || out || err.message) : null;
          if (skipOutdatedClaudeCli(targetProvider, detected, failure)) {
            this._log(`${detected.sourceLabel}이(가) 구버전이라 다른 Claude Code로 다시 점검합니다.`);
            resolve(this.check({ provider: targetProvider, model, effort, cliPath: customCmd }));
            return;
          }
          const loginHelp = cliLoginHelp(targetProvider, failure, detected.command);
          const result = {
            ok: !err,
            provider: targetProvider,
            providerLabel: meta.label,
            detectedCli: detected,
            checkedAt: new Date().toISOString(),
            stdout: out,
            stderr: errText,
            error: failure && loginHelp ? `${failure}\n${loginHelp}` : failure,
          };
          this.lastCheck = result;
          let summaryLine = `${meta.label} 연결 정상`;
          if (result.ok && out) {
            try {
              const parsed = JSON.parse(out);
              const ver = parsed?.auth?.version ? ` v${parsed.auth.version}` : '';
              summaryLine = `${meta.label}${ver} 연결 정상 (${detected.sourceLabel})`;
            } catch {
              summaryLine = out.split('\n')[0] || summaryLine;
            }
          }
          this._log(
            result.ok ? `[점검 성공] ${summaryLine}` : `[점검 실패] [${meta.shortLabel}] ${result.error}`,
            result.ok ? 'stdout' : 'stderr'
          );
          resolve(result);
        }
      );
    });
  }

  /** 공식 CLI의 브라우저 로그인을 열고, 끝나면 실행기를 다시 시작한다. 로그인 주소·코드는 읽거나 기록하지 않는다 */
  async _login(detected) {
    const login = CLI_LOGIN[this.provider];
    const name = getProviderMeta(this.provider).shortLabel;
    const attempt = {};
    this.loginProc = attempt;
    this.status = 'login';
    this.lastError = null;
    this._log(`${name} 로그인이 필요해 브라우저를 엽니다. 로그인을 마치면 자동으로 연결합니다.`);
    let failure = '';
    try {
      const launch = await login.resolve(detected.command);
      if (this.loginProc !== attempt) return;
      failure = await new Promise((resolve) => {
        // 입력을 닫으면 로그인 명령이 기다리지 않고 끝날 수 있어 파이프로 열어 둔다
        const child = spawn(launch.file, [...launch.args, ...login.args], {
          stdio: ['pipe', 'ignore', 'ignore'],
          windowsHide: true,
        });
        attempt.kill = () => killTree(child);
        child.stdin.on('error', () => {});
        const timer = setTimeout(() => {
          resolve(`${name} 로그인 시간이 지났습니다. ${name} 시작을 다시 눌러 주세요.`);
          attempt.kill();
        }, LOGIN_TIMEOUT_MS);
        const finish = (message) => { clearTimeout(timer); resolve(message); };
        child.on('error', () => finish(`${name} 로그인을 시작하지 못했습니다.`));
        child.on('exit', (code) => finish(code === 0 ? '' : `${name} 로그인을 완료하지 못했습니다.`));
      });
    } catch {
      failure = `${name} 로그인을 시작하지 못했습니다.`;
    }
    if (this.loginProc !== attempt) return; // 중지했거나 새로 시작함
    this.loginProc = null;
    if (!failure) {
      this._log(`${name} 로그인을 마쳤습니다. 다시 연결합니다.`);
      this.start();
      return;
    }
    this.status = 'error';
    this.lastError = `${failure}\n${manualLoginHelp(login, detected.command)}`;
    this._log(this.lastError, 'stderr');
  }

  /** 로그인되어 있지 않으면 로그인으로 넘기거나 오류로 알리고, 아니면 실행기를 띄운다 */
  async _startAntigravity(detected, login) {
    const attempt = {};
    this.loginProc = attempt;
    const signedIn = await antigravitySignedIn(detected.command);
    if (this.loginProc !== attempt) return; // 중지했거나 새로 시작함
    this.loginProc = null;
    if (signedIn !== false) {
      this._spawnWorker(detected, login);
      return;
    }
    if (login) {
      this._login(detected);
      return;
    }
    const message = 'Antigravity 로그인이 필요합니다.';
    this.status = 'error';
    this.lastError = `${message}\n${cliLoginHelp('antigravity', message, detected.command)}`;
    this._log(this.lastError, 'stderr');
  }

  _cancelLogin() {
    const attempt = this.loginProc;
    this.loginProc = null;
    attempt?.kill?.();
  }

  /** login: 로그인이 없으면 브라우저 로그인까지 이어서 진행한다(사용자가 직접 시작했을 때만) */
  start({ provider = this.provider, model = this.model, effort = this.effort, cliPath, login = false } = {}) {
    if (this.proc && !this.proc.killed) {
      return this.info();
    }
    this._cancelLogin();
    this.provider = normalizeProvider(provider);
    this.model = String(model || '').trim();
    this.effort = sanitizeEffort(this.provider, effort, { allowEmpty: true });
    if (cliPath !== undefined) this.cliPath = String(cliPath || '').trim();
    this.lastError = null;
    this.status = 'starting';

    const detected = detectProviderCli(this.provider, { customCommand: this.cliPath, forceRefresh: true });
    this.resolvedCli = detected;

    if (this.provider === 'antigravity' && detected.found) this._startAntigravity(detected, login);
    else this._spawnWorker(detected, login);
    return this.info();
  }

  _spawnWorker(detected, login) {
    const meta = getProviderMeta(this.provider);
    const args = [WORKER_SCRIPT, '--provider', this.provider, '--url', this.mcpUrl];
    if (this.model) args.push('--model', this.model);
    if (this.effort) args.push('--effort', this.effort);
    appendCliCommandArgs(args, this.provider, detected);

    const child = spawn(process.execPath, args, {
      cwd: path.join(ROOT, 'vendor', 'hwpxcowork'),
      env: this._env(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.proc = child;
    const cliNote = detected.found ? `, ${detected.sourceLabel}` : '';
    this._log(`${meta.label} 실행기 시작 (effort=${this.effort || '기본'}, model=${this.model || '기본'}${cliNote})`);

    child.stdout.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (!line.trim()) continue;
        this._log(line, 'stdout');
        if (this.status === 'starting') this.status = 'running';
      }
    });

    child.stderr.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (!line.trim()) continue;
        this._log(line, 'stderr');
        if (/로그인|login|error|실패|ENOENT|찾을 수 없|찾지 못했|한도|업데이트|지원하지 않/i.test(line)) {
          this.lastError = line.trim();
        }
      }
    });

    child.on('close', (code, signal) => {
      // 중지·재시작으로 이미 교체된 프로세스가 새 실행기의 상태를 덮어쓰지 않게 한다
      if (this.proc !== child) {
        console.log(`[ai] ${meta.label} 실행기 종료 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`);
        return;
      }
      this.proc = null;
      if (code && skipOutdatedClaudeCli(this.provider, detected, this.lastError)) {
        this._log(`${detected.sourceLabel}이(가) 구버전이라 다른 Claude Code로 다시 시작합니다.`);
        this.start({ login });
        return;
      }
      if (code && login && detected.found && CLI_LOGIN[this.provider].required.test(String(this.lastError || ''))) {
        this._login(detected);
        return;
      }
      const loginHelp = code ? cliLoginHelp(this.provider, this.lastError, detected.command) : '';
      if (loginHelp) {
        this.lastError = `${this.lastError}\n${loginHelp}`;
        this._log(loginHelp, 'stderr');
      }
      if (code && code !== 0) {
        this.status = 'error';
        this.lastError = this.lastError || `${meta.label} 실행기가 종료되었습니다 (code=${code})`;
      } else {
        this.status = 'stopped';
      }
      this._log(`${meta.label} 실행기 종료 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`, code ? 'stderr' : 'stdout');
      // 실행기 출력에는 문서 내용이 섞일 수 있어 로그 파일에는 종료 사실만 남긴다
      console.log(`[ai] ${meta.label} 실행기 종료 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`);
    });

    // 프로세스가 오류 없이 1.5초 이상 살아 있으면 running으로 표시
    setTimeout(() => {
      if (this.proc === child && this.status === 'starting') {
        this.status = 'running';
      }
    }, 1500).unref();
  }

  async stop() {
    this._cancelLogin();
    const child = this.proc;
    const meta = getProviderMeta(this.provider);
    this.proc = null;
    if (!child || child.killed) {
      this.status = 'stopped';
      return this.info();
    }
    this._log(`${meta.label} 실행기 중지 요청`);
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      try { child.kill(); } catch { resolve(); }
    });
    this.status = 'stopped';
    return this.info();
  }
}

export { CodexWorkerManager as AiWorkerManager };
