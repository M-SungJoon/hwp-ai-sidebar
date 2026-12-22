import fs from 'node:fs';
import path from 'node:path';

const DAY_MS = 24 * 60 * 60 * 1000;
// 불러오기·전체 반영 때만 쓰는 중간 파일. 내용은 검토 기록과 백업에 따로 남는다
const WORK_FILE_DAYS = 3;
const SNAPSHOT_RE = /^snap_\d+\.hwpx$/;
const APPLIED_RE = /^applied_[A-Za-z0-9_-]+_\d+\.hwpx$/;
const BACKUP_RE = /^(.+)_backup_\d{8}_\d{6}(?:_\d{3})?(?:_편집중)?\.[A-Za-z0-9]+$/;
// 백업은 문서 이름마다 최근 것을 남기고, 만든 지 얼마 안 된 것은 어떤 설정에서도 지우지 않는다
const KEEP_BACKUPS = 3;
const MIN_BACKUP_DAYS = 7;
const RUNNING_REQUEST = new Set(['pending', 'working']);

export const CLEANUP_DAYS = Object.freeze([0, 7, 30, 90]);

function listFiles(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names) {
    try {
      const file = path.join(dir, name);
      const st = fs.lstatSync(file);
      if (st.isFile()) out.push({ name, file, bytes: st.size, at: st.mtimeMs });
    } catch { /* 그 사이 없어진 파일 */ }
  }
  return out;
}

async function treeSize(dir) {
  let total = 0;
  let entries = [];
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += await treeSize(full);
    else if (e.isFile()) {
      try { total += (await fs.promises.stat(full)).size; } catch { /* 그 사이 없어진 파일 */ }
    }
  }
  return total;
}

const sum = (list) => ({ count: list.length, bytes: list.reduce((n, x) => n + x.bytes, 0) });

/**
 * 사이드바가 쌓는 파일의 크기를 재고 정리한다.
 * deleteDoc 은 코어의 문서 삭제(열린 문서 상태까지 함께 정리), protectedDocs 는 지우면 안 되는 문서 id 목록.
 */
export function createStorage({ snapshotDir, outDir, backupDir, docsDir, deleteDoc, protectedDocs = () => [], now = Date.now }) {
  const workFiles = () => [
    ...listFiles(snapshotDir).filter((f) => SNAPSHOT_RE.test(f.name)),
    ...listFiles(outDir).filter((f) => APPLIED_RE.test(f.name)),
  ];

  function removeFiles(list) {
    const removed = [];
    for (const f of list) {
      try { fs.unlinkSync(f.file); removed.push(f); } catch { /* 사용 중이면 다음에 다시 시도 */ }
    }
    return sum(removed);
  }

  async function documents() {
    let names = [];
    try { names = await fs.promises.readdir(docsDir); } catch { return []; }
    const keep = new Set(protectedDocs().filter(Boolean).map(String));
    const out = [];
    for (const id of names) {
      const dir = path.join(docsDir, id);
      try {
        const metaFile = path.join(dir, 'meta.json');
        const st = await fs.promises.stat(metaFile);
        const meta = JSON.parse(await fs.promises.readFile(metaFile, 'utf-8'));
        const running = (meta.requests || []).some((r) => RUNNING_REQUEST.has(r?.status));
        out.push({ id, at: st.mtimeMs, bytes: await treeSize(dir), locked: keep.has(id) || running });
      } catch { /* 읽을 수 없는 폴더는 건드리지 않는다 */ }
    }
    return out;
  }

  function oldBackups(days) {
    const cutoff = now() - Math.max(days, MIN_BACKUP_DAYS) * DAY_MS;
    const byName = new Map();
    for (const f of listFiles(backupDir)) {
      const m = BACKUP_RE.exec(f.name);
      if (!m) continue;
      if (!byName.has(m[1])) byName.set(m[1], []);
      byName.get(m[1]).push(f);
    }
    return [...byName.values()].flatMap((list) => list.sort((a, b) => b.at - a.at).slice(KEEP_BACKUPS).filter((f) => f.at < cutoff));
  }

  async function plan(days) {
    if (!CLEANUP_DAYS.includes(days)) throw Object.assign(new Error('정리 기간은 0·7·30·90일 중에서 골라 주세요.'), { status: 400 });
    const docs = await documents();
    const cutoff = now() - days * DAY_MS;
    return { docs, oldDocs: docs.filter((d) => !d.locked && d.at <= cutoff), backups: oldBackups(days) };
  }

  return {
    /** 쓰고 난 중간 파일 하나를 바로 지운다(실패하면 다음 실행의 sweep 이 지운다) */
    discard(file) {
      const dir = path.resolve(path.dirname(file));
      const name = path.basename(file);
      const mine = (dir === path.resolve(snapshotDir) && SNAPSHOT_RE.test(name)) || (dir === path.resolve(outDir) && APPLIED_RE.test(name));
      if (mine) fs.promises.unlink(file).catch(() => {});
    },
    /** 남아 있는 오래된 중간 파일을 지운다. 검토 기록과 백업은 자동으로 지우지 않는다 */
    sweep() {
      return removeFiles(workFiles().filter((f) => f.at < now() - WORK_FILE_DAYS * DAY_MS));
    },
    async usage(days) {
      const p = await plan(days);
      return {
        days,
        documents: sum(p.docs),
        backups: sum(listFiles(backupDir)),
        work: sum(workFiles()),
        removable: { documents: sum(p.oldDocs), backups: sum(p.backups) },
      };
    },
    async cleanup(days) {
      const p = await plan(days);
      const removed = [];
      const failed = [];
      for (const d of p.oldDocs) {
        // 지우는 사이에 이 문서를 다시 불러왔을 수 있다
        if (protectedDocs().includes(d.id)) continue;
        try { await deleteDoc(d.id); removed.push(d); } catch (err) { failed.push({ id: d.id, error: err.message }); }
      }
      return { documents: sum(removed), backups: removeFiles(p.backups), failed };
    },
  };
}
