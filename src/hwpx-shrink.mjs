import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import JSZip from 'jszip';
import { scriptArgs, isScriptBlocked, SCRIPT_BLOCKED_HELP } from './powershell.mjs';

const MiB = 1024 * 1024;
/** 코어가 글을 뽑으려고 여는 첨부의 최대(vendor upload-limits.js OPEN_MAX_BYTES). 넘으면 저장만 되고 AI가 읽지 못한다 */
export const READ_MAX_BYTES = 128 * MiB;
/** 줄이거나 나눈 조각 하나의 목표 크기 */
const PART_BYTES = 100 * MiB;
const SHRINK_TIMEOUT_MS = 5 * 60_000;

export const sizeText = (n) => `${Math.max(1, Math.round(n / MiB))}MB`;

function shrinkImages(input, output, smallList = '') {
  return new Promise((resolve, reject) => {
    const args = ['-InputPath', input, '-OutputPath', output, ...(smallList ? ['-SmallList', smallList] : [])];
    const child = spawn('powershell.exe', scriptArgs('shrink-hwpx.ps1', args), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('그림을 줄이는 데 시간이 너무 오래 걸려 멈췄습니다.')); }, SHRINK_TIMEOUT_MS);
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      reject(new Error(isScriptBlocked(stderr) ? SCRIPT_BLOCKED_HELP : '파일 안의 그림을 줄이지 못했습니다. 파일이 손상되지 않았는지 한글에서 확인해 주세요.'));
    });
  });
}

/** 구역 XML을 { head, paragraphs, tail }로 나눈다. 표 안의 문단은 바깥 문단에 딸려 간다 */
export function splitSection(xml) {
  const re = /<hp:p(?=[\s>/])[^>]*?(\/)?>|<\/hp:p>/g;
  const paragraphs = [];
  let depth = 0;
  let start = -1;
  let first = -1;
  let end = 0;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[0] === '</hp:p>') depth--;
    else {
      if (!depth) { start = m.index; if (first < 0) first = start; }
      if (!m[1]) depth++;
    }
    if (!depth) { end = re.lastIndex; paragraphs.push(xml.slice(start, end)); }
  }
  if (depth || first < 0) throw new Error('문서의 문단 구조를 읽지 못해 나눌 수 없습니다.');
  return { head: xml.slice(0, first), paragraphs, tail: xml.slice(end) };
}

const imageIds = (xml) => new Set([...xml.matchAll(/binaryItemIDRef="([^"]+)"/g)].map((m) => m[1]));

/**
 * 문단 경계에서 나눈다. 글과 표는 한 번씩만 들어가고, 그림은 쓰는 조각에만 넣는다.
 * → { parts: [Buffer] } | { oversized: [그림 경로] } (문단 하나가 한도를 넘어 더 줄여야 할 때)
 */
export async function splitHwpx(bytes, limit) {
  const zip = await JSZip.loadAsync(bytes);
  const hpf = await zip.file('Contents/content.hpf').async('string');
  const items = [...hpf.matchAll(/<opf:item\b[^>]*>/g)].map((m) => ({
    xml: m[0], id: /\bid="([^"]*)"/.exec(m[0])?.[1], href: /\bhref="([^"]*)"/.exec(m[0])?.[1],
  }));
  const images = new Map(items.filter((i) => i.href?.startsWith('BinData/')).map((i) => [i.id, i.href]));
  const sectionNames = zip.file(/^Contents\/section\d+\.xml$/).map((f) => f.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  // 그림이 아닌 부분은 압축되지만, 어림은 압축 전 크기의 1/5로 넉넉히 잡는다
  const sizes = new Map();
  for (const [id, href] of images) sizes.set(id, zip.file(href) ? (await zip.file(href).async('uint8array')).length : 0);
  const header = await zip.file('Contents/header.xml').async('string');
  const shared = imageIds(header);
  const base = header.length / 5 + [...shared].reduce((n, id) => n + (sizes.get(id) || 0), 0) + MiB;

  const groups = [];
  const oversized = new Set();
  let cur = null;
  const open = () => { cur = { size: base, ids: new Set(shared), sections: [] }; groups.push(cur); };
  open();
  for (const name of sectionNames) {
    const { head, paragraphs, tail } = splitSection(await zip.file(name).async('string'));
    const secPr = /<hp:secPr\b[\s\S]*?<\/hp:secPr>/.exec(paragraphs[0])?.[0] || '';
    let sec = null;
    for (const p of paragraphs) {
      const ids = imageIds(p);
      const cost = () => p.length / 5 + [...ids].reduce((n, id) => n + (cur.ids.has(id) ? 0 : sizes.get(id) || 0), 0);
      if (cur.sections.length && cur.size + cost() > limit) { open(); sec = null; }
      if (cur.size + cost() > limit) for (const id of ids) if (images.has(id)) oversized.add(images.get(id));
      if (!sec) {
        // 구역 중간에서 시작하는 조각에도 쪽 설정이 있어야 한글과 엔진이 구역으로 읽는다
        const lead = p === paragraphs[0] || !secPr ? '' : `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0">${secPr}</hp:run></hp:p>`;
        sec = { head: head + lead, body: [], tail };
        cur.sections.push(sec);
      }
      cur.size += cost();
      for (const id of ids) cur.ids.add(id);
      sec.body.push(p);
    }
  }
  if (oversized.size) return { oversized: [...oversized] };

  const parts = [];
  for (const g of groups) {
    const out = new JSZip();
    out.file('mimetype', await zip.file('mimetype').async('uint8array'), { compression: 'STORE' });
    for (const f of Object.values(zip.files)) {
      if (f.dir || f.name === 'mimetype' || f.name === 'Contents/content.hpf' || f.name.startsWith('BinData/') || f.name.startsWith('Preview/') || sectionNames.includes(f.name)) continue;
      out.file(f.name, await f.async('uint8array'));
    }
    for (const id of g.ids) if (images.has(id) && zip.file(images.get(id))) out.file(images.get(id), await zip.file(images.get(id)).async('uint8array'), { compression: 'STORE' });
    g.sections.forEach((s, i) => out.file(`Contents/section${i}.xml`, s.head + s.body.join('') + s.tail));
    const secItems = g.sections.map((_, i) => `<opf:item id="section${i}" href="Contents/section${i}.xml" media-type="application/xml"/>`).join('');
    const secRefs = g.sections.map((_, i) => `<opf:itemref idref="section${i}" linear="yes"/>`).join('');
    const manifest = hpf
      .replace(/<opf:item\b[^>]*>/g, (x) => {
        const it = items.find((i) => i.xml === x);
        return sectionNames.includes(it?.href) || (images.has(it?.id) && !g.ids.has(it.id)) || it?.href?.startsWith('Preview/') ? '' : x;
      })
      .replace(/<opf:itemref\b[^>]*idref="section\d+"[^>]*>/g, '')
      .replace('</opf:manifest>', () => `${secItems}</opf:manifest>`)
      .replace('</opf:spine>', () => `${secRefs}</opf:spine>`);
    out.file('Contents/content.hpf', manifest);
    parts.push(await out.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  }
  return { parts };
}

/**
 * 참고 자료 파일을 AI가 읽을 수 있는 크기로 맞춘다. 원본은 읽기만 한다.
 * → { files: [{ name, bytes }], notice } — notice는 줄이거나 나눴을 때 사용자에게 알릴 글
 */
export async function fitAttachment(filePath, name, { readMax = READ_MAX_BYTES, partBytes = PART_BYTES } = {}) {
  const { size } = fs.statSync(filePath);
  if (size <= readMax) return { files: [{ name, bytes: fs.readFileSync(filePath) }], notice: '' };
  const ext = path.extname(name).toLowerCase();
  if (ext !== '.hwpx') {
    const how = ext === '.hwp' ? '한글에서 .hwpx로 저장해 첨부하면 그림을 자동으로 줄여 넣습니다.' : '필요한 부분만 따로 저장해 첨부해 주세요.';
    throw new Error(`파일이 ${sizeText(size)}로 커서 AI가 읽을 수 없습니다(최대 ${sizeText(readMax)}). ${how}`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-shrink-'));
  try {
    const out = path.join(dir, 'a.hwpx');
    await shrinkImages(filePath, out);
    const before = sizeText(size);
    const small = '작은 글씨가 있는 그림은 원본에서 다시 확인해 주세요.';
    if (fs.statSync(out).size <= partBytes) {
      return { files: [{ name, bytes: fs.readFileSync(out) }], notice: `파일이 커서 그림을 줄인 사본을 첨부했습니다(${before} → ${sizeText(fs.statSync(out).size)}). ${small}` };
    }
    let split = await splitHwpx(fs.readFileSync(out), partBytes);
    if (split.oversized) {
      const list = path.join(dir, 'small.txt');
      const again = path.join(dir, 'b.hwpx');
      fs.writeFileSync(list, split.oversized.join('\n'));
      await shrinkImages(out, again, list);
      split = await splitHwpx(fs.readFileSync(again), partBytes);
    }
    if (split.oversized) throw new Error(`한 문단에 든 그림이 너무 많아 AI가 읽을 크기로 줄이지 못했습니다(파일 ${before}). 한글에서 필요한 부분만 새 문서로 저장해 첨부해 주세요.`);
    const stem = name.slice(0, -ext.length);
    const total = split.parts.length;
    return {
      files: split.parts.map((bytes, i) => ({ name: total > 1 ? `${stem} (${total}개 중 ${i + 1})${ext}` : name, bytes })),
      notice: `파일이 커서 그림을 줄이고 ${total > 1 ? `${total}개로 나눠 ` : ''}첨부했습니다(${before}). ${small}`,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
