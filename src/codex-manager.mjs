import { spawn, execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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

    const inPath = findInDirs(pathDirs, names, { npmCheck: claudeNpmCheck });
    if (inPath) {
      return { found: true, command: inPath, passExplicitArg: false, source: 'path', sourceLabel: 'Claude Code (PATH)' };
    }

    const localBin = home ? path.join(home, '.local', 'bin', isWin ? 'claude.exe' : 'claude') : '';
    if (isExistingFile(localBin)) {
      return { found: true, command: localBin, passExplicitArg: false, source: 'local-bin', sourceLabel: 'Claude Code (~/.local/bin)' };
    }

    const inNpm = findInDirs([npmDir], names, { npmCheck: claudeNpmCheck });
    if (inNpm) {
      return { found: true, command: inNpm, passExplicitArg: true, source: 'npm', sourceLabel: 'Claude Code (npm 전역)' };
    }

    // Claude Desktop 앱 내장 Claude Code CLI (%APPDATA%\Claude\claude-code\<ver>\claude.exe)
    if (isWin && appData) {
      const desktopCli = findInSubdirs(
        path.join(appData, 'Claude', 'claude-code'),
        () => true,
        [['claude.exe']]
      );
      if (desktopCli) {
        return { found: true, command: desktopCli, passExplicitArg: true, source: 'desktop-app', sourceLabel: 'Claude 앱 내장 CLI' };
      }
    }

    const extraDirs = [
      localAppData ? path.join(localAppData, 'Programs', 'claude') : '',
      localAppData ? path.join(localAppData, 'claude') : '',
      home ? path.join(home, 'scoop', 'shims') : '',
    ];
    const inExtra = findInDirs(extraDirs, names, { npmCheck: claudeNpmCheck });
    if (inExtra) {
      return { found: true, command: inExtra, passExplicitArg: true, source: 'local-bin', sourceLabel: '로컬 설치 Claude Code' };
    }

    if (isWin) {
      for (const extRoot of editorExtRoots) {
        const extBin = findInSubdirs(
          extRoot,
          (name) => /^anthropic\.claude-code-/i.test(name),
          [['resources', 'native-binary', 'claude.exe']]
        );
        if (extBin) {
          return { found: true, command: extBin, passExplicitArg: true, source: 'editor-ext', sourceLabel: '에디터 확장 내장 Claude Code' };
        }
      }
    }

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
    this.status = 'stopped'; // stopped | starting | running | error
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
          const result = {
            ok: !err,
            provider: targetProvider,
            providerLabel: meta.label,
            detectedCli: detected,
            checkedAt: new Date().toISOString(),
            stdout: out,
            stderr: errText,
            error: err ? (errText || out || err.message) : null,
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

  start({ provider = this.provider, model = this.model, effort = this.effort, cliPath } = {}) {
    if (this.proc && !this.proc.killed) {
      return this.info();
    }
    this.provider = normalizeProvider(provider);
    const meta = getProviderMeta(this.provider);
    this.model = String(model || '').trim();
    this.effort = sanitizeEffort(this.provider, effort, { allowEmpty: true });
    if (cliPath !== undefined) this.cliPath = String(cliPath || '').trim();
    this.lastError = null;
    this.status = 'starting';

    const detected = detectProviderCli(this.provider, { customCommand: this.cliPath, forceRefresh: true });
    this.resolvedCli = detected;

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

    child.on('exit', (code, signal) => {
      if (this.proc === child) this.proc = null;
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

    return this.info();
  }

  async stop() {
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
