import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { fitAttachment, splitHwpx, splitSection } from '../src/hwpx-shrink.mjs';
import { sizeProblem } from '../src/multi-files.mjs';
import { extractText } from '../vendor/hwpxcowork/server/attachments.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-fit-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const SAMPLE = fs.readFileSync(new URL('../vendor/hwpxcowork/server/examples/tutorial-agency-skill/attachments/a1.hwpx', import.meta.url));
const MiB = 1024 * 1024;

/** 압축되지 않는 잡음 그림 */
function bmp(w, h) {
  const row = Math.ceil(w * 3 / 4) * 4;
  const b = Buffer.alloc(54 + row * h);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  crypto.randomFillSync(b, 54);
  return b;
}

/** 예시 문서 끝에 그림이 든 문단을 붙인다. perPara = 문단마다 넣을 그림 수 */
async function withImages(count, perPara = 1) {
  const zip = await JSZip.loadAsync(SAMPLE);
  let hpf = await zip.file('Contents/content.hpf').async('string');
  let xml = await zip.file('Contents/section0.xml').async('string');
  let body = '';
  for (let i = 0; i < count; i += perPara) {
    const refs = Array.from({ length: perPara }, (_, k) => `<hc:img binaryItemIDRef="big${i + k}"/>`).join('');
    body += `<hp:p id="0" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>그림 문단 ${i}</hp:t><hp:pic>${refs}</hp:pic></hp:run></hp:p>`;
  }
  for (let i = 0; i < count; i++) {
    zip.file(`BinData/big${i}.bmp`, bmp(2000, 700));
    hpf = hpf.replace('</opf:manifest>', `<opf:item id="big${i}" href="BinData/big${i}.bmp" media-type="image/bmp" isEmbeded="1"/></opf:manifest>`);
  }
  xml = xml.replace(/<\/hs:sec>\s*$/, `${body}</hs:sec>`);
  zip.file('Contents/content.hpf', hpf);
  zip.file('Contents/section0.xml', xml);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
const text = async (bytes) => (await extractText(bytes, '.hwpx')).text;
const flat = (s) => s.replace(/\s/g, '');

test('표 안의 문단은 바깥 문단과 함께 묶이고, 이어 붙이면 원래 글이 된다', () => {
  const xml = '<hs:sec><hp:p id="1"><hp:tbl><hp:p id="2"/><hp:p id="3">가</hp:p></hp:tbl></hp:p><hp:p id="4">나</hp:p></hs:sec>';
  const s = splitSection(xml);
  assert.equal(s.paragraphs.length, 2);
  assert.equal(s.head + s.paragraphs.join('') + s.tail, xml);
});

test('큰 HWPX는 그림을 줄여 첨부하고 원본과 글은 그대로 둔다', { skip: process.platform !== 'win32' }, async () => {
  const bytes = await withImages(6);
  const file = path.join(dir, '큰 부록.hwpx');
  fs.writeFileSync(file, bytes);
  const out = await fitAttachment(file, '큰 부록.hwpx', { readMax: 5 * MiB });
  assert.deepEqual(out.files.map((f) => f.name), ['큰 부록.hwpx']);
  assert.match(out.notice, /그림을 줄인 사본/);
  assert.ok(out.files[0].bytes.length < bytes.length / 3);
  assert.equal(await text(out.files[0].bytes), await text(bytes));
  const zip = await JSZip.loadAsync(out.files[0].bytes);
  assert.ok(zip.file('BinData/big0.jpg'));
  assert.match(await zip.file('Contents/content.hpf').async('string'), /id="big0" href="BinData\/big0\.jpg" media-type="image\/jpg"/);
  assert.ok(fs.readFileSync(file).equals(bytes));

  // 줄여도 크면 나누고, 나눈 글을 이으면 원래 글이다
  const split = await fitAttachment(file, '큰 부록.hwpx', { readMax: 5 * MiB, partBytes: out.files[0].bytes.length - 1 });
  assert.deepEqual(split.files.map((f) => f.name), ['큰 부록 (2개 중 1).hwpx', '큰 부록 (2개 중 2).hwpx']);
  assert.equal(flat((await Promise.all(split.files.map((f) => text(f.bytes)))).join('')), flat(await text(bytes)));
});

test('나눈 조각에는 그 조각이 쓰는 그림만 들어가고, 한 문단이 한도를 넘으면 그 그림을 알린다', async () => {
  const { parts } = await splitHwpx(await withImages(3), 6 * MiB);
  assert.equal(parts.length, 3);
  const names = await Promise.all(parts.map(async (p) => Object.keys((await JSZip.loadAsync(p)).files).filter((n) => n.includes('/big'))));
  assert.deepEqual(names, [['BinData/big0.bmp'], ['BinData/big1.bmp'], ['BinData/big2.bmp']]);
  assert.deepEqual(await splitHwpx(await withImages(2, 2), 6 * MiB), { oversized: ['BinData/big0.bmp', 'BinData/big1.bmp'] });
});

test('줄일 수 없는 큰 파일은 크기와 해결 방법을 알린다', async () => {
  const file = path.join(dir, 'a.bin');
  fs.writeFileSync(file, Buffer.alloc(3 * MiB));
  await assert.rejects(fitAttachment(file, 'a.pdf', { readMax: 2 * MiB }), /3MB로 커서 AI가 읽을 수 없습니다\(최대 2MB\)/);
  await assert.rejects(fitAttachment(file, 'a.hwp', { readMax: 2 * MiB }), /\.hwpx로 저장/);
});

test('다중파일은 큰 한글 파일을 받고 다른 형식은 100MB까지 받는다', () => {
  assert.equal(sizeProblem('.hwpx', 400 * MiB), '');
  assert.equal(sizeProblem('.hwp', 400 * MiB), '');
  assert.match(sizeProblem('.hwpx', 1025 * MiB), /1GB/);
  assert.match(sizeProblem('.pdf', 101 * MiB), /100MB/);
});
