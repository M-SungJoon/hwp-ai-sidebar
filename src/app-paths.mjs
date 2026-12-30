import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CORE_ROOT = path.join(ROOT, 'vendor', 'hwpxcowork');
export const INSTALLED_MARKER = path.join(ROOT, '.installed');

function readPackageJson() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
  } catch {
    return {};
  }
}

export function parseGitHubRepo(input) {
  if (!input) return '';
  let raw = '';
  if (typeof input === 'string') {
    raw = input.trim();
  } else if (typeof input === 'object' && typeof input.url === 'string') {
    raw = input.url.trim();
  }
  if (!raw) return '';
  raw = raw.replace(/^git\+/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const ghMatch = raw.match(/(?:github\.com[:/])([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/i);
  if (ghMatch) return ghMatch[1];
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) return raw;
  return '';
}

const pkg = readPackageJson();

export const APP_NAME = 'HwpAiSidebar';
export const APP_VERSION = String(pkg.version || '0.1.0').trim();
export const IS_INSTALLED = fs.existsSync(INSTALLED_MARKER);

export const GITHUB_REPO = parseGitHubRepo(
  process.env.HWP_SIDEBAR_GITHUB_REPO
  || pkg.hwpSidebar?.githubRepo
  || pkg.repository
  || ''
);

function resolveDataDir() {
  const override = String(process.env.HWP_SIDEBAR_DATA_DIR || '').trim();
  if (override) return path.resolve(override);
  if (IS_INSTALLED) {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, APP_NAME, 'data');
  }
  return path.join(ROOT, 'data');
}

export const DATA_DIR = resolveDataDir();
export const COWORK_DATA_DIR = path.join(DATA_DIR, 'cowork');
export const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshots');
export const OUT_DIR = path.join(DATA_DIR, 'out');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const UPDATES_DIR = path.join(DATA_DIR, 'updates');
export const PROFILE_DIR = path.join(DATA_DIR, 'edge-profile');
export const LOG_DIR = path.join(DATA_DIR, 'logs');
export const LOG_PATH = path.join(LOG_DIR, 'sidebar.log');

export const CONFIG_PATH = path.join(DATA_DIR, 'cowork-config.json');
export const DOCK_STATE_PATH = path.join(DATA_DIR, 'dock-state.json');
export const HWP_PENDING_PATH = path.join(DATA_DIR, 'hwp-pending.json');
export const HIGHLIGHTS_PATH = path.join(DATA_DIR, 'highlights.json');
export const REVIEW_INDEX_PATH = path.join(DATA_DIR, 'review-index.json');
export const MULTI_REVIEW_PATH = path.join(DATA_DIR, 'multi-review.json');
export const EXCEPTIONS_PATH = path.join(DATA_DIR, 'review-exceptions.json');
export const AI_SETTINGS_PATH = path.join(DATA_DIR, 'ai-worker-settings.json');

export function ensureDataDirs() {
  for (const d of [DATA_DIR, COWORK_DATA_DIR, SNAPSHOT_DIR, OUT_DIR, BACKUP_DIR, UPDATES_DIR, LOG_DIR]) {
    fs.mkdirSync(d, { recursive: true });
  }
}
