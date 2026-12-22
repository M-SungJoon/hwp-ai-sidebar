import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStorage } from '../src/storage.mjs';

const DAY = 24 * 60 * 60 * 1000;

function setup(t, { protectedDocs = () => [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-storage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = Object.fromEntries(['snapshotDir', 'outDir', 'backupDir', 'docsDir'].map((k) => [k, path.join(root, k)]));
  for (const d of Object.values(dirs)) fs.mkdirSync(d);
  const age = (file, days) => { const at = new Date(Date.now() - days * DAY); fs.utimesSync(file, at, at); };
  const put = (dir, name, days) => { const f = path.join(dirs[dir], name); fs.writeFileSync(f, 'x'.repeat(100)); age(f, days); return f; };
  const doc = (id, days, requests = []) => {
    const d = path.join(dirs.docsDir, id);
    fs.mkdirSync(path.join(d, 'versions'), { recursive: true });
    fs.writeFileSync(path.join(d, 'versions', '1.hwpx'), 'x'.repeat(1000));
    fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ requests }));
    age(path.join(d, 'meta.json'), days);
  };
  const deleted = [];
  const storage = createStorage({
    ...dirs,
    protectedDocs,
    deleteDoc: async (id) => { deleted.push(id); fs.rmSync(path.join(dirs.docsDir, id), { recursive: true }); },
  });
  return { dirs, put, doc, storage, deleted };
}

test('자동 정리는 오래된 중간 파일만 지우고 백업·검토 기록·모르는 파일은 남긴다', (t) => {
  const { dirs, put, doc, storage } = setup(t);
  put('snapshotDir', 'snap_1.hwpx', 4);
  put('snapshotDir', 'snap_2.hwpx', 1);
  put('snapshotDir', '내 문서.hwpx', 400);
  put('outDir', 'applied_mx1_1.hwpx', 4);
  put('backupDir', '보고서_backup_20250101_101010.hwp', 400);
  doc('old', 400);
  assert.equal(storage.sweep().count, 2);
  assert.deepEqual(fs.readdirSync(dirs.snapshotDir).sort(), ['snap_2.hwpx', '내 문서.hwpx'].sort());
  assert.equal(fs.readdirSync(dirs.backupDir).length, 1);
  assert.ok(fs.existsSync(path.join(dirs.docsDir, 'old')));
});

test('discard 는 정해진 폴더의 중간 파일만 지운다', async (t) => {
  const { put, storage } = setup(t);
  const mine = put('snapshotDir', 'snap_1.hwpx', 0);
  const other = put('backupDir', 'snap_1.hwpx', 0);
  storage.discard(mine);
  storage.discard(other);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(fs.existsSync(mine), false);
  assert.equal(fs.existsSync(other), true);
});

test('검토 기록 정리는 기간이 지난 것만 지우고, 지금 문서와 진행 중인 요청이 있는 문서는 남긴다', async (t) => {
  const { doc, storage, deleted } = setup(t, { protectedDocs: () => ['current', null] });
  doc('current', 100);
  doc('running', 100, [{ status: 'working' }]);
  doc('answered', 100, [{ status: 'awaiting_answer' }]);
  doc('old', 40);
  doc('recent', 5);
  const before = await storage.usage(30);
  assert.equal(before.documents.count, 5);
  assert.equal(before.removable.documents.count, 2);
  const out = await storage.cleanup(30);
  assert.deepEqual(deleted.sort(), ['answered', 'old']);
  assert.equal(out.documents.bytes, before.removable.documents.bytes);
  await storage.cleanup(0);
  assert.deepEqual(deleted.sort(), ['answered', 'old', 'recent']);
});

test('지우는 사이 다시 불러온 문서는 건너뛴다', async (t) => {
  let current = null;
  const { doc, storage, deleted, dirs } = setup(t, { protectedDocs: () => [current] });
  doc('a', 50);
  doc('b', 50);
  const realDelete = deleted.push.bind(deleted);
  deleted.push = (id) => { current = id === 'a' ? 'b' : 'a'; return realDelete(id); };
  const out = await storage.cleanup(30);
  assert.equal(out.documents.count, 1);
  assert.equal(fs.readdirSync(dirs.docsDir).length, 1);
});

test('백업은 문서마다 최신 3개와 최근 7일 것을 항상 남긴다', async (t) => {
  const { dirs, put, storage } = setup(t);
  for (const d of [1, 2, 3, 4, 5]) put('backupDir', `최근_backup_2026010${d}_101010.hwp`, d);
  for (const d of [1, 2, 3, 4, 5]) put('backupDir', `옛것_backup_2025010${d}_101010_123.hwp`, 100 + d);
  put('backupDir', '옛것_backup_20250109_101010_123_편집중.hwpx', 200);
  put('backupDir', '사용자가 둔 파일.hwp', 900);
  await storage.cleanup(0);
  const left = fs.readdirSync(dirs.backupDir);
  assert.equal(left.filter((n) => n.startsWith('최근')).length, 5);
  assert.deepEqual(left.filter((n) => n.startsWith('옛것')).length, 3);
  assert.ok(left.includes('사용자가 둔 파일.hwp'));
});

test('정해진 기간이 아니면 거절한다', async (t) => {
  const { storage } = setup(t);
  await assert.rejects(storage.cleanup(-1), /정리 기간/);
  await assert.rejects(storage.cleanup(Number.NaN), /정리 기간/);
});
