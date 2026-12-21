import { spawn, execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_SCRIPT = path.join(ROOT, 'vendor', 'hwpxcowork', 'scripts', 'ai-worker.mjs');

export class CodexWorkerManager {
  constructor({ mcpUrl, token }) {
    this.mcpUrl = mcpUrl;
    this.token = token;
    this.proc = null;
    this.status = 'stopped'; // stopped | starting | running | error
    this.lastError = null;
    this.model = '';
    this.effort = 'medium';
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
    return {
      status: this.status,
      running: Boolean(this.proc && !this.proc.killed),
      model: this.model,
      effort: this.effort,
      lastError: this.lastError,
      lastCheck: this.lastCheck,
      logs: this.logs.slice(-40),
    };
  }

  async check({ model = this.model, effort = this.effort } = {}) {
    const args = [WORKER_SCRIPT, '--provider', 'codex', '--url', this.mcpUrl, '--check'];
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);

    return new Promise((resolve) => {
      execFile(
        process.execPath,
        args,
        {
          cwd: path.join(ROOT, 'vendor', 'hwpxcowork'),
          env: { ...process.env, HWPX_COWORK_TOKEN: this.token },
          timeout: 30_000,
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          const out = String(stdout || '').trim();
          const errText = String(stderr || '').trim();
          const result = {
            ok: !err,
            checkedAt: new Date().toISOString(),
            stdout: out,
            stderr: errText,
            error: err ? (errText || out || err.message) : null,
          };
          this.lastCheck = result;
          this._log(result.ok ? `[점검 성공] ${out.split('\n')[0] || 'Codex 연결 정상'}` : `[점검 실패] ${result.error}`, result.ok ? 'stdout' : 'stderr');
          resolve(result);
        }
      );
    });
  }

  start({ model = this.model, effort = this.effort } = {}) {
    if (this.proc && !this.proc.killed) {
      return this.info();
    }
    this.model = String(model || '').trim();
    this.effort = String(effort || 'medium').trim();
    this.lastError = null;
    this.status = 'starting';

    const args = [WORKER_SCRIPT, '--provider', 'codex', '--url', this.mcpUrl];
    if (this.model) args.push('--model', this.model);
    if (this.effort) args.push('--effort', this.effort);

    const child = spawn(process.execPath, args, {
      cwd: path.join(ROOT, 'vendor', 'hwpxcowork'),
      env: { ...process.env, HWPX_COWORK_TOKEN: this.token },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.proc = child;
    this._log(`Codex 실행기 시작 (effort=${this.effort}${this.model ? `, model=${this.model}` : ', model=기본'})`);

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
        if (/로그인|login|error|실패|ENOENT|찾을 수 없/i.test(line)) {
          this.lastError = line.trim();
        }
      }
    });

    child.on('exit', (code, signal) => {
      if (this.proc === child) this.proc = null;
      if (code && code !== 0) {
        this.status = 'error';
        this.lastError = this.lastError || `Codex 실행기가 종료되었습니다 (code=${code})`;
      } else {
        this.status = 'stopped';
      }
      this._log(`Codex 실행기 종료 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`, code ? 'stderr' : 'stdout');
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
    this.proc = null;
    if (!child || child.killed) {
      this.status = 'stopped';
      return this.info();
    }
    this._log('Codex 실행기 중지 요청');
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
