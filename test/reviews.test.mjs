import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReviewIndex, isSameSource } from '../src/reviews.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-reviews-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const doc = (id, pending, updatedAt, extra = {}) => ({ id, title: id, fileName: `${id}.hwpx`, updatedAt, requests: 0, proposals: { pending, applied: 1, total: pending + 2 }, ...extra });

test('검토 목록은 제안이 있는 문서만 최근 순으로 보여 주고, 지워진 문서의 경로는 잊는다', () => {
  const file = path.join(dir, 'index.json');
  const index = createReviewIndex(file);
  index.remember('a', { sourcePath: 'C:\\문서\\가.hwp', sourceName: '가.hwp', sourceExt: '.hwp' });
  index.remember('gone', { sourcePath: 'C:\\문서\\나.hwp', sourceName: '나.hwp' });
  const list = index.list([doc('a', 3, '2026-01-01'), doc('b', 1, '2026-02-01'), { ...doc('empty', 0, '2026-03-01'), proposals: { pending: 0, applied: 0, total: 0 } }]);
  assert.deepEqual(list.map((r) => [r.docId, r.name, r.pending, r.applied, r.closed]), [['b', 'b.hwpx', 1, 1, 1], ['a', '가.hwp', 3, 1, 1]]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf-8'))), ['a']);
  fs.writeFileSync(file, '{');
  assert.equal(index.list([doc('a', 1, '')]).length, 1);
});

test('같은 파일인지는 경로로 가리고, 경로를 모르거나 옮긴 파일만 이름으로 맞춘다', () => {
  const known = { sourcePath: 'C:\\문서\\가.hwp', name: '가.hwp' };
  const here = () => true;
  const moved = () => false;
  assert.equal(isSameSource(known, { path: 'c:/문서/가.hwp', name: '가.hwp' }, here), true);
  assert.equal(isSameSource(known, { path: 'D:\\사본\\가.hwp', name: '가.hwp' }, here), false);
  assert.equal(isSameSource(known, { path: 'D:\\옮김\\가.hwp', name: '가.hwp' }, moved), true);
  assert.equal(isSameSource(known, { path: 'D:\\옮김\\나.hwp', name: '나.hwp' }, moved), false);
  const old = { sourcePath: '', name: '가.hwpx' };
  assert.equal(isSameSource(old, { path: 'D:\\사본\\가.hwp', name: '가.hwp' }), true);
  assert.equal(isSameSource(old, { path: '', name: '가' }), false);
});
