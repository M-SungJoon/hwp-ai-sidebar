// 사용자가 고른 폴더의 파일을 여는 작업자. 이상한 파일이 메모리나 시간을 끝없이 써도 이 작업자만 끝난다(multi-files.mjs 가 띄운다).
import { parentPort, workerData } from 'node:worker_threads';
import { extractText } from '../vendor/hwpxcowork/server/attachments.js';
import { HwpxDoc } from '../vendor/hwpxcowork/engine/doc.js';
import { onlyChanged, oneLine, parasOf, planEdit, unitsFromHwpx, unitsFromText } from './multi-units.mjs';

const AUTHOR = '한글 AI 검토';
const fail = (message, code = 'UNREADABLE') => Object.assign(new Error(message), { code });
const isOle = (b) => b.length > 8 && b.readUInt32BE(0) === 0xd0cf11e0;
const isZip = (b) => b.length > 4 && b.readUInt32BE(0) === 0x504b0304;

async function loadHwpx(buf) {
  try {
    return await HwpxDoc.load(buf);
  } catch {
    throw fail('한글 문서를 열지 못했습니다. 암호가 걸려 있거나 손상된 파일일 수 있습니다.');
  }
}

async function read({ bytes, ext, name }) {
  const buf = Buffer.from(bytes);
  if (!buf.length) throw fail('빈 파일입니다.');
  let units;
  let paras;
  if (ext === '.hwpx' || ext === '.hwp') {
    if (!isZip(buf)) throw fail('한글 문서 형식이 아닙니다. 문서보안(DRM)이 적용된 파일일 수 있습니다.');
    const doc = await loadHwpx(buf);
    units = unitsFromHwpx(doc);
    paras = parasOf(doc);
  } else {
    if (['.docx', '.pptx', '.xlsx', '.xlsm'].includes(ext) && !isZip(buf)) {
      throw fail(isOle(buf) ? '암호가 걸려 있거나 문서보안(DRM)이 적용된 파일입니다.' : '파일 형식이 확장자와 다릅니다. 문서보안(DRM)이 적용된 파일일 수 있습니다.');
    }
    let out;
    try { out = await extractText(buf, ext, { name }); } catch { throw fail('파일을 열지 못했습니다. 손상된 파일일 수 있습니다.'); }
    if (out?.text == null) throw fail(ext === '.pdf' ? 'PDF에서 글을 찾지 못했습니다. 스캔한 문서이거나 암호가 걸려 있을 수 있습니다.' : '파일에서 글을 읽지 못했습니다.');
    units = unitsFromText(out.text, ext);
  }
  if (!units.length) throw fail('글이 없는 파일입니다.');
  return { units, paras };
}

/** 문단 하나의 글만 바꾼 HWPX 를 만든다. 원래 있던 변경추적은 건드리지 않는다 */
async function edit({ bytes, target, after }) {
  const doc = await loadHwpx(Buffer.from(bytes));
  const paras = parasOf(doc);
  const { index, start, next } = planEdit(paras, target, after);
  const { ref } = paras[index];
  const tracking = doc.trackingEnabled();
  doc.resolveChanges(doc.mergeParagraphText(ref, next, { author: AUTHOR }), 'accept');
  doc.setTracking(tracking);
  const out = Buffer.from(await doc.save());

  // 저장한 파일을 다시 열어 그 문단만 바뀌었는지 확인한 것만 내보낸다
  if (!onlyChanged(paras, parasOf(await loadHwpx(out)), index, next)) throw fail('고친 결과가 예상과 달라 파일을 바꾸지 않았습니다. 한글에서 직접 고쳐 주세요.', 'EDIT_FAILED');
  return { bytes: out, ref, paraText: oneLine(next), start };
}

try {
  const result = await (workerData.kind === 'edit' ? edit : read)(workerData);
  parentPort.postMessage({ ok: true, result });
} catch (err) {
  parentPort.postMessage({ ok: false, error: err.code ? err.message : '파일을 처리하지 못했습니다.', code: err.code || 'UNREADABLE', detail: String(err.stack || err).slice(0, 500) });
}
