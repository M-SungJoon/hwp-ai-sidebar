import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './app-paths.mjs';
import { scriptArgs, isScriptBlocked, SCRIPT_BLOCKED_HELP } from './powershell.mjs';

export const ATTACH_EXT_SET = new Set([
  '.hwp', '.hwpx',
  '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx',
  '.csv', '.tsv', '.txt', '.md', '.json', '.html', '.htm',
  '.pdf',
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg',
]);

const SKIP_DIR_NAMES = new Set([
  '.git', 'node_modules', '__pycache__', '.venv', 'venv',
  'dist', 'build', '$recycle.bin', 'system volume information',
]);

const PICK_PATH_PS1 = path.join(ROOT, 'scripts', 'pick-path.ps1');

/** 탐색기로 폴더나 파일을 고른다. folder = 폴더만 */
export function pickLocalPath(initialDir = '', { folder = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(PICK_PATH_PS1)) {
      return reject(new Error('scripts/pick-path.ps1 파일이 없습니다.'));
    }
    const args = folder ? ['-FolderOnly'] : [];
    if (initialDir && fs.existsSync(initialDir)) {
      args.push('-InitialDir', initialDir);
    }
    const child = spawn('powershell.exe', scriptArgs('pick-path.ps1', args), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error('탐색기 선택 시간이 초과되었습니다.'));
    }, 180_000);

    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`탐색기 실행 오류: ${err.message}`));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      const raw = stdout.trim().split(/\r?\n/).pop() || '';
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed.ok === false) return reject(new Error(parsed.error || '경로 선택 실패'));
          return resolve(parsed);
        } catch {}
      }
      reject(new Error((isScriptBlocked(stderr) ? SCRIPT_BLOCKED_HELP : stderr.trim()) || `탐색기 종료 오류 (code=${code ?? 'null'})`));
    });
  });
}

export function buildFolderTree(rootDir, maxFiles = 300) {
  const extCounts = {};
  const skipped = [];
  let totalFiles = 0;
  let folderCount = 0;
  let truncated = false;

  const walk = (dirPath, relDir, depth) => {
    if (depth > 12) return null;
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return null;
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name, 'ko');
    });

    const children = [];
    for (const ent of entries) {
      if (ent.name.startsWith('~$') || ent.name.startsWith('.')) continue;
      const lower = ent.name.toLowerCase();
      const full = path.join(dirPath, ent.name);
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;

      if (ent.isDirectory()) {
        if (SKIP_DIR_NAMES.has(lower)) continue;
        const sub = walk(full, rel, depth + 1);
        if (sub && sub.children.length > 0) {
          folderCount++;
          children.push(sub);
        }
      } else if (ent.isFile()) {
        if (lower === 'thumbs.db' || lower === 'desktop.ini') continue;
        const ext = path.extname(ent.name).toLowerCase();
        if (!ATTACH_EXT_SET.has(ext)) {
          skipped.push(rel);
          continue;
        }
        if (totalFiles >= maxFiles) {
          truncated = true;
          continue;
        }
        let size = 0;
        try { size = fs.statSync(full).size; } catch {}
        totalFiles++;
        extCounts[ext] = (extCounts[ext] || 0) + 1;
        children.push({
          kind: 'file',
          name: ent.name,
          fullPath: full,
          relPath: rel,
          ext,
          size,
        });
      }
    }

    return {
      kind: 'dir',
      name: relDir ? path.basename(dirPath) : (path.basename(dirPath) || dirPath),
      fullPath: dirPath,
      relPath: relDir,
      children,
    };
  };

  const tree = walk(rootDir, '', 0) || {
    kind: 'dir',
    name: path.basename(rootDir) || rootDir,
    fullPath: rootDir,
    relPath: '',
    children: [],
  };

  return {
    rootPath: rootDir,
    rootName: path.basename(rootDir) || rootDir,
    tree,
    totalFiles,
    folderCount,
    extCounts,
    skipped,
    truncated,
  };
}

export function collectFilesRecursive(rootDir, maxFiles = 60) {
  const files = [];
  const skipped = [];
  let folderCount = 0;
  let truncated = false;

  const walk = (dirPath, depth) => {
    if (depth > 12) return;
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'ko'));

    for (const ent of entries) {
      if (ent.name.startsWith('~$') || ent.name.startsWith('.')) continue;
      const lower = ent.name.toLowerCase();
      const full = path.join(dirPath, ent.name);

      if (ent.isDirectory()) {
        if (SKIP_DIR_NAMES.has(lower)) continue;
        folderCount++;
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        if (lower === 'thumbs.db' || lower === 'desktop.ini') continue;
        const ext = path.extname(ent.name).toLowerCase();
        const relPath = path.relative(rootDir, full);
        if (!ATTACH_EXT_SET.has(ext)) {
          skipped.push(relPath);
          continue;
        }
        if (files.length >= maxFiles) {
          truncated = true;
          continue;
        }
        files.push({ fullPath: full, relPath, fileName: ent.name });
      }
    }
  };

  walk(rootDir, 0);
  return { files, skipped, folderCount, truncated };
}

export function formatNestedAttachmentName(relPath, fallbackName) {
  const normalized = String(relPath || '').replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  if (slashIdx <= 0) return fallbackName;
  const subDir = normalized.slice(0, slashIdx).replace(/\//g, ' › ');
  return `[${subDir}] ${fallbackName}`;
}
