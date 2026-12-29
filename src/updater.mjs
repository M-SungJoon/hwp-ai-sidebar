import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  APP_VERSION,
  GITHUB_REPO,
  IS_INSTALLED,
  UPDATES_DIR,
} from './app-paths.mjs';

const CHECK_TTL_MS = 15 * 60 * 1000;
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export function normalizeVersion(v) {
  return String(v || '').trim().replace(/^v/i, '');
}

export function compareSemver(a, b) {
  const parse = (raw) => {
    const clean = normalizeVersion(raw);
    const [main, pre = ''] = clean.split('-', 2);
    const parts = main.split('.').map((n) => {
      const parsed = Number.parseInt(n, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    });
    while (parts.length < 3) parts.push(0);
    return { parts, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa.parts[i] !== pb.parts[i]) return pa.parts[i] > pb.parts[i] ? 1 : -1;
  }
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre !== pb.pre) return pa.pre > pb.pre ? 1 : -1;
  return 0;
}

function isAllowedDownloadUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function pickInstallerAsset(assets) {
  if (!Array.isArray(assets) || !assets.length) return null;
  const preferred = assets.find((a) => /HwpAiSidebar.*Setup.*\.exe$/i.test(String(a?.name || '')))
    || assets.find((a) => /setup.*\.exe$/i.test(String(a?.name || '')))
    || assets.find((a) => /\.exe$/i.test(String(a?.name || '')));
  if (!preferred || !preferred.browser_download_url) return null;
  return {
    name: String(preferred.name),
    size: Number(preferred.size) || 0,
    downloadUrl: String(preferred.browser_download_url),
    digest: typeof preferred.digest === 'string' ? preferred.digest : '',
  };
}

function summarizeReleaseNotes(body) {
  const text = String(body || '')
    .replace(/\r\n/g, '\n')
    .replace(/```[\s\S]*?```/g, '')
    .trim();
  if (!text) return '';
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8);
  const joined = lines.join('\n');
  return joined.length > 500 ? `${joined.slice(0, 497)}...` : joined;
}

/** SHA256SUMS.txt('<해시>  <파일 이름>' 줄들)에서 그 파일의 해시. 없으면 빈 글 */
export function findSha256(sumsText, fileName) {
  for (const line of String(sumsText || '').split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line);
    if (m && m[2] === fileName) return m[1].toLowerCase();
  }
  return '';
}

export function cleanupOldUpdateFiles() {
  try {
    if (!fs.existsSync(UPDATES_DIR)) return;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const name of fs.readdirSync(UPDATES_DIR)) {
      const full = path.join(UPDATES_DIR, name);
      try {
        const st = fs.statSync(full);
        if (st.isFile() && st.mtimeMs < cutoff) {
          fs.unlinkSync(full);
        }
      } catch {}
    }
  } catch {}
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 새로 받은 파일은 백신이 검사하는 동안 잠겨 있다. 잠김 오류일 때만 풀릴 때까지 다시 해 본다 */
async function retryWhileLocked(run, { codes = ['EBUSY'], waitMs = 60_000, stepMs = 500 } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      return await run();
    } catch (err) {
      if (!codes.includes(err?.code) || Date.now() + stepMs > deadline) throw err;
      await wait(stepMs);
    }
  }
}

/** 설치 파일을 실행하고 실제로 시작될 때까지 기다린다 */
export async function launchInstaller(file, args, options) {
  try {
    await retryWhileLocked(() => new Promise((resolve, reject) => {
      const child = spawn(file, args, { detached: true, stdio: 'ignore' });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    }), options);
  } catch (err) {
    if (err?.code === 'EBUSY') {
      throw new Error('보안 프로그램이 설치 파일을 아직 검사하고 있습니다. 잠시 후 [지금 업데이트]를 다시 눌러 주세요.');
    }
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      throw new Error('Windows나 보안 프로그램이 설치 파일 실행을 막았습니다. 보안 담당자에게 확인하거나 릴리스 페이지에서 직접 받아 주세요.');
    }
    throw new Error(`설치 파일을 실행하지 못했습니다 (${err?.code || err?.message}). 릴리스 페이지에서 직접 받아 주세요.`);
  }
}

async function sha256OfFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export class UpdateManager {
  constructor({ repo = GITHUB_REPO, currentVersion = APP_VERSION, isInstalled = IS_INSTALLED, launch = launchInstaller } = {}) {
    this._launch = launch;
    this.repo = repo;
    this.currentVersion = normalizeVersion(currentVersion) || '0.1.0';
    this.isInstalled = Boolean(isInstalled);
    this._checkInFlight = null;
    this._installInFlight = null;
    this._lastCheckMs = 0;

    this.state = {
      configured: Boolean(this.repo),
      repo: this.repo,
      currentVersion: this.currentVersion,
      installed: this.isInstalled,
      status: 'idle', // idle | checking | up-to-date | available | downloading | installing | error
      hasUpdate: false,
      latestVersion: '',
      releaseUrl: this.repo ? `https://github.com/${this.repo}/releases` : '',
      publishedAt: '',
      notes: '',
      installerAsset: null,
      checkedAt: null,
      progress: null, // { downloadedBytes, totalBytes, percent }
      error: null,
    };
  }

  getState() {
    return {
      ...this.state,
      installerAsset: this.state.installerAsset ? { ...this.state.installerAsset } : null,
      progress: this.state.progress ? { ...this.state.progress } : null,
    };
  }

  /** 설치 파일의 기대 해시. GitHub 가 준 digest, 없으면 같은 릴리스의 SHA256SUMS.txt. 둘 다 없으면 설치하지 않는다 */
  async _expectedSha256(asset) {
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(String(asset.digest || '').trim());
    if (digest) return digest[1].toLowerCase();
    const sumsUrl = new URL('SHA256SUMS.txt', asset.downloadUrl).href;
    let found = '';
    try {
      const resp = await fetch(sumsUrl, {
        headers: { 'User-Agent': `hwp-ai-sidebar/${this.currentVersion}` },
        redirect: 'follow',
        signal: AbortSignal.timeout(15_000),
      });
      if (resp.ok && (!resp.url || isAllowedDownloadUrl(resp.url))) found = findSha256(await resp.text(), asset.name);
    } catch { /* 아래에서 설치를 멈춘다 */ }
    if (!found) throw new Error('설치 파일의 체크섬(SHA-256)을 확인할 수 없어 업데이트를 중단했습니다. 잠시 후 다시 시도하거나 릴리스 페이지에서 직접 받아 주세요.');
    return found;
  }

  async _checkViaWebRedirect() {
    try {
      const resp = await fetch(`https://github.com/${this.repo}/releases/latest`, {
        method: 'HEAD',
        redirect: 'manual',
        headers: { 'User-Agent': `hwp-ai-sidebar/${this.currentVersion}` },
        signal: AbortSignal.timeout(10_000),
      });
      const loc = resp.headers.get('location') || '';
      const m = loc.match(/\/releases\/tag\/([^/?#]+)/i);
      if (!m) return null;
      const tag = decodeURIComponent(m[1]);
      const latestVersion = normalizeVersion(tag);
      if (!latestVersion) return null;
      const hasUpdate = compareSemver(latestVersion, this.currentVersion) > 0;
      const verTag = /^v/i.test(tag) ? tag : `v${tag}`;
      const assetName = `HwpAiSidebar-Setup-${verTag}.exe`;
      const downloadUrl = `https://github.com/${this.repo}/releases/download/${encodeURIComponent(tag)}/${assetName}`;

      this._lastCheckMs = Date.now();
      this.state = {
        ...this.state,
        status: hasUpdate ? 'available' : 'up-to-date',
        hasUpdate,
        latestVersion,
        releaseUrl: `https://github.com/${this.repo}/releases/tag/${encodeURIComponent(tag)}`,
        publishedAt: '',
        notes: '',
        installerAsset: {
          name: assetName,
          size: 0,
          downloadUrl,
          digest: '',
        },
        checkedAt: new Date().toISOString(),
        error: null,
      };
      return this.getState();
    } catch {
      return null;
    }
  }

  async check({ force = false } = {}) {
    if (!this.repo) {
      this.state = {
        ...this.state,
        configured: false,
        status: 'idle',
        hasUpdate: false,
        error: null,
      };
      return this.getState();
    }

    if (this._installInFlight) {
      return this.getState();
    }
    if (this._checkInFlight) {
      return this._checkInFlight;
    }
    if (!force && this._lastCheckMs > 0 && Date.now() - this._lastCheckMs < CHECK_TTL_MS && this.state.status !== 'error') {
      return this.getState();
    }

    const prevStatus = this.state.status;
    this.state.status = 'checking';
    this.state.error = null;

    this._checkInFlight = (async () => {
      try {
        const apiUrl = `https://api.github.com/repos/${this.repo}/releases/latest`;
        const resp = await fetch(apiUrl, {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `hwp-ai-sidebar/${this.currentVersion}`,
          },
          signal: AbortSignal.timeout(10_000),
        });

        if (resp.status === 404) {
          this._lastCheckMs = Date.now();
          this.state = {
            ...this.state,
            status: 'up-to-date',
            hasUpdate: false,
            latestVersion: this.currentVersion,
            releaseUrl: `https://github.com/${this.repo}/releases`,
            publishedAt: '',
            notes: '',
            installerAsset: null,
            checkedAt: new Date().toISOString(),
            error: null,
          };
          return this.getState();
        }

        if (!resp.ok) {
          if (resp.status === 403 || resp.status === 429) {
            const fallback = await this._checkViaWebRedirect();
            if (fallback) return fallback;
          }
          throw new Error(`GitHub 릴리스 확인 실패 (HTTP ${resp.status})`);
        }

        const rel = await resp.json();
        const latestVersion = normalizeVersion(rel?.tag_name || rel?.name || '');
        const hasUpdate = Boolean(latestVersion) && compareSemver(latestVersion, this.currentVersion) > 0;
        const installerAsset = pickInstallerAsset(rel?.assets);

        this._lastCheckMs = Date.now();
        this.state = {
          ...this.state,
          status: hasUpdate ? 'available' : 'up-to-date',
          hasUpdate,
          latestVersion: latestVersion || this.currentVersion,
          releaseUrl: String(rel?.html_url || `https://github.com/${this.repo}/releases`),
          publishedAt: String(rel?.published_at || ''),
          notes: summarizeReleaseNotes(rel?.body),
          installerAsset,
          checkedAt: new Date().toISOString(),
          error: null,
        };
        return this.getState();
      } catch (err) {
        const msg = err?.name === 'TimeoutError'
          ? 'GitHub 응답 시간이 초과되었습니다.'
          : (err?.message || '업데이트 확인 중 오류가 발생했습니다.');
        this.state = {
          ...this.state,
          status: prevStatus === 'available' ? 'available' : 'error',
          checkedAt: new Date().toISOString(),
          error: msg,
        };
        return this.getState();
      } finally {
        this._checkInFlight = null;
      }
    })();

    return this._checkInFlight;
  }

  /** 설치 파일을 받아 검증한 뒤 targetPath 에 둔다. 검증에 실패하면 받은 파일을 지운다 */
  async _download(asset, expectedHash, partPath, targetPath) {
    const resp = await fetch(asset.downloadUrl, {
      headers: { 'User-Agent': `hwp-ai-sidebar/${this.currentVersion}` },
      redirect: 'follow',
      signal: AbortSignal.timeout(180_000),
    });
    if (!resp.ok || !resp.body) {
      throw new Error(`설치 파일 다운로드 실패 (HTTP ${resp.status})`);
    }
    if (resp.url && !isAllowedDownloadUrl(resp.url)) {
      throw new Error('리디렉션된 다운로드 주소가 신뢰할 수 있는 GitHub 도메인이 아닙니다.');
    }

    const totalBytes = Number(resp.headers.get('content-length')) || asset.size || 0;
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(partPath);
    let downloadedBytes = 0;

    try {
      for await (const chunk of resp.body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        hash.update(buf);
        out.write(buf);
        downloadedBytes += buf.length;
        const percent = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : null;
        this.state.progress = { downloadedBytes, totalBytes, percent };
      }
      await new Promise((resolve, reject) => {
        out.on('finish', resolve);
        out.on('error', reject);
        out.end();
      });
    } catch (streamErr) {
      try { out.destroy(); } catch {}
      try { fs.unlinkSync(partPath); } catch {}
      throw streamErr;
    }

    // Verify PE header ("MZ")
    const fd = fs.openSync(partPath, 'r');
    const magic = Buffer.alloc(2);
    try {
      fs.readSync(fd, magic, 0, 2, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (magic[0] !== 0x4d || magic[1] !== 0x5a) {
      try { fs.unlinkSync(partPath); } catch {}
      throw new Error('다운로드한 파일이 올바른 Windows 설치 실행 파일이 아닙니다.');
    }

    if (hash.digest('hex') !== expectedHash) {
      try { fs.unlinkSync(partPath); } catch {}
      throw new Error('설치 파일 무결성(SHA-256) 검증에 실패했습니다. 다시 시도해 주세요.');
    }

    await retryWhileLocked(() => fs.renameSync(partPath, targetPath), { codes: ['EBUSY', 'EPERM', 'EACCES'], waitMs: 15_000 });
  }

  async downloadAndInstall({ onBeforeInstall } = {}) {
    if (!this.repo) {
      throw new Error('GitHub 저장소가 아직 설정되지 않았습니다.');
    }
    if (this._installInFlight) {
      return this._installInFlight;
    }

    if (!this.state.hasUpdate || !this.state.installerAsset) {
      await this.check({ force: true });
    }
    const asset = this.state.installerAsset;
    if (!this.state.hasUpdate) {
      return { ok: true, alreadyLatest: true, update: this.getState() };
    }
    if (!asset?.downloadUrl) {
      throw new Error('이번 릴리스에 자동 설치용 Setup.exe 파일이 없습니다. 릴리스 페이지에서 직접 확인해 주세요.');
    }
    if (!isAllowedDownloadUrl(asset.downloadUrl)) {
      throw new Error('허용되지 않은 다운로드 주소입니다.');
    }

    this._installInFlight = (async () => {
      fs.mkdirSync(UPDATES_DIR, { recursive: true });
      const safeName = path.basename(asset.name).replace(/[^A-Za-z0-9._-]/g, '_');
      const targetPath = path.join(UPDATES_DIR, safeName);
      const partPath = `${targetPath}.part`;

      this.state.status = 'downloading';
      this.state.error = null;
      this.state.progress = { downloadedBytes: 0, totalBytes: asset.size || 0, percent: 0 };

      try {
        const expectedHash = await this._expectedSha256(asset);
        // 지난번에 받아 둔 파일이 온전하면 다시 받지 않는다 (새로 받으면 백신 검사도 처음부터 다시 한다)
        const reusable = await sha256OfFile(targetPath).then((h) => h === expectedHash, () => false);
        if (!reusable) await this._download(asset, expectedHash, partPath, targetPath);

        this.state.status = 'installing';
        this.state.progress = { downloadedBytes: asset.size || 0, totalBytes: asset.size || 0, percent: 100 };

        const installerArgs = this.isInstalled
          ? ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS', '/FORCECLOSEAPPLICATIONS', '/RELAUNCH']
          : [];

        await this._launch(targetPath, installerArgs);

        if (this.isInstalled && typeof onBeforeInstall === 'function') {
          onBeforeInstall();
        }

        return {
          ok: true,
          installerPath: targetPath,
          silent: this.isInstalled,
          update: this.getState(),
        };
      } catch (err) {
        const msg = err?.message || '업데이트 설치 준비 중 오류가 발생했습니다.';
        this.state.status = 'available';
        this.state.error = msg;
        this.state.progress = null;
        throw new Error(msg);
      } finally {
        this._installInFlight = null;
      }
    })();

    return this._installInFlight;
  }
}
