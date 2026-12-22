import { spawn, execFile } from 'node:child_process';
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
    loginHint: 'ChatGPT 구독 계정 (codex login · API 키 미사용)',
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

export class CodexWorkerManager {
  constructor({ mcpUrl, token, provider = 'codex', model = '', effort = 'medium' }) {
    this.mcpUrl = mcpUrl;
    this.token = token;
    this.proc = null;
    this.status = 'stopped'; // stopped | starting | running | error
    this.lastError = null;
    this.provider = normalizeProvider(provider);
    this.model = String(model || '').trim();
    this.effort = sanitizeEffort(this.provider, effort, { allowEmpty: true });
    this.logs = [];
    this.lastCheck = null;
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
      lastError: this.lastError,
      lastCheck: this.lastCheck,
      logs: this.logs.slice(-40),
    };
  }

  async check({ provider = this.provider, model = this.model, effort = this.effort } = {}) {
    const targetProvider = normalizeProvider(provider);
    const meta = getProviderMeta(targetProvider);
    const cleanModel = String(model || '').trim();
    const cleanEffort = sanitizeEffort(targetProvider, effort, { allowEmpty: true });

    const args = [WORKER_SCRIPT, '--provider', targetProvider, '--url', this.mcpUrl, '--check'];
    if (cleanModel) args.push('--model', cleanModel);
    if (cleanEffort) args.push('--effort', cleanEffort);

    return new Promise((resolve) => {
      execFile(
        process.execPath,
        args,
        {
          cwd: path.join(ROOT, 'vendor', 'hwpxcowork'),
          env: { ...process.env, HWPX_COWORK_TOKEN: this.token },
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
              summaryLine = `${meta.label}${ver} 연결 정상`;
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

  start({ provider = this.provider, model = this.model, effort = this.effort } = {}) {
    if (this.proc && !this.proc.killed) {
      return this.info();
    }
    this.provider = normalizeProvider(provider);
    const meta = getProviderMeta(this.provider);
    this.model = String(model || '').trim();
    this.effort = sanitizeEffort(this.provider, effort, { allowEmpty: true });
    this.lastError = null;
    this.status = 'starting';

    const args = [WORKER_SCRIPT, '--provider', this.provider, '--url', this.mcpUrl];
    if (this.model) args.push('--model', this.model);
    if (this.effort) args.push('--effort', this.effort);

    const child = spawn(process.execPath, args, {
      cwd: path.join(ROOT, 'vendor', 'hwpxcowork'),
      env: { ...process.env, HWPX_COWORK_TOKEN: this.token },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.proc = child;
    this._log(`${meta.label} 실행기 시작 (effort=${this.effort || '기본'}, model=${this.model || '기본'})`);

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
