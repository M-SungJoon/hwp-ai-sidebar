import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-helpers-'));
process.env.HWP_SIDEBAR_DATA_DIR = path.join(dir, 'data');
const { AI_SETTINGS_PATH, EXCEPTIONS_PATH, ensureDataDirs } = await import('../src/app-paths.mjs');
const { readAiSettings, writeAiSettings, readExceptions } = await import('../src/settings.mjs');
const { buildFocusScopePromptBlock, formatExceptionsPromptBlock } = await import('../src/review-prompt.mjs');
const { buildFolderTree, collectFilesRecursive, formatNestedAttachmentName } = await import('../src/attachments.mjs');
ensureDataDirs();
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('AI 설정은 서비스별로 따로 저장되고, 깨진 파일은 안전한 기본값으로 읽는다', () => {
  writeAiSettings({ provider: 'claude-code', model: 'm1', allowShell: true });
  writeAiSettings({ provider: 'codex', model: 'm2' });
  const s = readAiSettings();
  assert.equal(s.provider, 'codex');
  assert.equal(s.profiles['claude-code'].model, 'm1');
  assert.equal(s.profiles.codex.model, 'm2');
  assert.equal(s.allowShell, true);
  fs.writeFileSync(AI_SETTINGS_PATH, JSON.stringify({ provider: '없는것', allowShell: 'yes', transferAck: { codex: true } }));
  const odd = readAiSettings();
  assert.deepEqual([odd.provider, odd.allowShell, odd.transferAck], ['codex', false, {}]);
  fs.writeFileSync(AI_SETTINGS_PATH, '{');
  assert.equal(readAiSettings().allowShell, false);
  fs.writeFileSync(EXCEPTIONS_PATH, '{"id":1}');
  assert.deepEqual(readExceptions(), []);
});

test('검토 범위는 일부만 골랐을 때만 지시문에 들어간다', () => {
  assert.equal(buildFocusScopePromptBlock([]), '');
  assert.equal(buildFocusScopePromptBlock(['numbers', 'sentence', 'word', 'symbol', 'spacing']), '');
  const [include, exclude] = buildFocusScopePromptBlock(['numbers', '모르는값']).split('■ 제외');
  assert.match(include, /수치·표 계산/);
  assert.doesNotMatch(include, /용어·오탈자/);
  assert.match(exclude, /용어·오탈자/);
});

test('예외 규칙은 지시문 한 줄씩으로 바뀐다', () => {
  assert.equal(formatExceptionsPromptBlock([{ kind: 'pair' }]), '');
  const text = formatExceptionsPromptBlock([{ kind: 'pair', find: 'A', replace: 'B' }, { kind: 'pair', find: 'C' }, { note: '메모' }]);
  assert.match(text, /"A" → "B"로 수정하지 말고/);
  assert.match(text, /"C" 표기는/);
  assert.match(text, /- 메모/);
});

test('참고 자료 폴더는 지원 파일만 모으고 숨김·개발 폴더와 개수 제한을 지킨다', () => {
  const root = path.join(dir, 'ref');
  for (const f of ['a.pdf', 'b.exe', '~$a.docx', '하위/c.hwpx', 'node_modules/d.pdf', '.git/e.txt']) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), 'x');
  }
  const all = collectFilesRecursive(root);
  assert.deepEqual(all.files.map((f) => f.fileName).sort(), ['a.pdf', 'c.hwpx']);
  assert.deepEqual(all.skipped, ['b.exe']);
  assert.equal(all.truncated, false);
  assert.equal(collectFilesRecursive(root, 1).truncated, true);
  const tree = buildFolderTree(root);
  assert.deepEqual([tree.totalFiles, tree.folderCount, tree.extCounts], [2, 1, { '.hwpx': 1, '.pdf': 1 }]);
  assert.equal(formatNestedAttachmentName('하위\\c.hwpx', 'c.hwpx'), '[하위] c.hwpx');
  assert.equal(formatNestedAttachmentName('c.hwpx', 'c.hwpx'), 'c.hwpx');
});

test('한글에서 고른 글을 문서 문단과 맞춘다', async () => {
  const { matchSelectionToTarget } = await import('../src/locate-plan.mjs');
  const paras = ['가나다 라마', '공통 문구', '사이 문단', '공통 문구', '끝 문단'].map((text, i) => ({ ref: `s0/p${i}`, text }));
  const pick = (text, para) => matchSelectionToTarget(paras, { text, ...(para == null ? {} : { start: { list: 0, para } }) });
  assert.deepEqual(pick('라마'), { ref: 's0/p0', refs: ['s0/p0'], start: 4, end: 6 });
  assert.equal(pick('공통 문구', 3).ref, 's0/p3');
  assert.deepEqual(pick('사이 문단\r\n공통 문구\r\n끝').refs, ['s0/p2', 's0/p3', 's0/p4']);
  assert.equal(pick('없는 글'), null);
  assert.equal(pick('  '), null);
});
