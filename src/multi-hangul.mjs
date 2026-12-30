// 다중파일 모드가 한글로 하는 일: HWP 를 읽고 고치기(창 없는 별도 한글), 열린 창 찾기, 그 창에서 위치 보기와 고치기.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { planHwpPatches } from './hwp-patch-plan.mjs';
import { buildLocatePlanFromParagraphs } from './locate-plan.mjs';
import { convertHwpFile, focusHwpFile, getHwpStatus, openFileInHwp, patchHwpFile, patchTextInHwp, selectInHwp } from './hwp-bridge.mjs';

const OPEN_WAIT_MS = 45_000;
const MAX_SELECT = 80;
const fault = (status, message, code) => Object.assign(new Error(message), { status, code });

/** 문단 하나를 next 로 바꾸는 한글 치환 계획. paras = [{ ref, text }] */
export function patchEntry(paras, index, next) {
  const core = paras.map((p, i) => (i === index ? { ...p, text: next } : p));
  const { items } = planHwpPatches({ mirror: paras, core, buildPlan: buildLocatePlanFromParagraphs });
  if (items.length !== 1) throw fault(400, '한 번에 바꾸는 글이 너무 깁니다. 나누어 고치거나 한글에서 직접 고쳐 주세요.', 'TOO_LONG');
  return items[0];
}

/** 문단 안의 글을 한글에서 선택하기 위한 계획. 고를 글이 없으면 null */
export function selectEntry(paras, { index, start, length }) {
  const { ref, text } = paras[index];
  // 탭이나 줄바꿈을 넘어서는 한글의 찾기로 고를 수 없다
  const part = text.slice(start, start + length);
  const from = start + part.search(/[^\s\u0000-\u001f]/);
  const find = part.trim() ? text.slice(from, start + length).split(/[\u0000-\u001f]/)[0].slice(0, MAX_SELECT).trimEnd() : '';
  if (!find) return null;
  const core = paras.map((p, i) => (i === index ? { ...p, text: text.slice(0, from) + text.slice(from + find.length) } : p));
  return planHwpPatches({ mirror: paras, core, ops: [{ ref, find, replace: '' }], buildPlan: buildLocatePlanFromParagraphs }).items[0] || null;
}

/** 문단(ref)에서 candidates 가운데 실제로 들어 있는 첫 글을 고르는 계획. 없으면 null */
export function locateEntry(paras, ref, candidates) {
  const index = paras.findIndex((p) => p.ref === ref);
  if (index < 0) return null;
  for (const text of candidates) {
    const start = text ? paras[index].text.indexOf(text) : -1;
    if (start >= 0) return selectEntry(paras, { index, start, length: text.length });
  }
  return null;
}

export function createMultiHangul({ snapshotDir }) {
  /** 사본을 만들어 일을 시키고, 끝나면 사본을 모두 지운다 */
  async function withCopies(exts, fn) {
    const base = path.join(snapshotDir, `multi_${crypto.randomUUID()}`);
    const files = exts.map((ext) => `${base}${ext}`);
    const clean = () => { for (const p of files) fs.rm(p, { force: true }, () => {}); };
    try {
      return await fn(...files);
    } catch (err) {
      err.late?.then(clean, clean); // 시간이 지나 뒤늦게 끝나면 그때 생긴 파일도 지운다
      throw err;
    } finally {
      clean();
    }
  }

  const targetOf = (inst) => ({ hwnd: inst.hwnd, expectedPath: inst.docPath });
  async function focus(full) {
    const res = await focusHwpFile(full);
    return res.found ? res.instance : null;
  }

  return {
    focus,

    /** HWP 내용 → HWPX 내용 */
    convert: (bytes) => withCopies(['.hwp', '.hwpx'], async (inPath, outPath) => {
      await fs.promises.writeFile(inPath, bytes);
      await convertHwpFile({ inPath, outPath });
      return fs.promises.readFile(outPath);
    }),

    /** HWP 내용에서 entry 자리만 고친다. → { hwp, hwpx } hwpx = 저장한 hwp 를 다시 열어 바꾼 확인용 */
    patch: (bytes, entry) => withCopies(['.hwp', '_out.hwp', '_out.hwpx'], async (inPath, outPath, checkPath) => {
      await fs.promises.writeFile(inPath, bytes);
      const { found } = await patchHwpFile({ inPath, outPath, checkPath, patches: [entry] });
      if (!found) throw fault(409, '한글 문서에서 고칠 곳을 정확히 찾지 못해 바꾸지 않았습니다. 한글에서 직접 고쳐 주세요.', 'NOT_FOUND');
      return { hwp: await fs.promises.readFile(outPath), hwpx: await fs.promises.readFile(checkPath) };
    }),

    /** 열린 문서 경로와, 문서 경로를 알 수 없는 한글 창의 제목 */
    async openDocs() {
      const { instances = [], processWindows = [] } = await getHwpStatus();
      const known = new Set(instances.filter((i) => i.docPath).map((i) => Number(i.hwnd)));
      return {
        paths: instances.flatMap((i) => [i.docPath, ...(i.openPaths || [])]),
        titles: processWindows.filter((w) => !known.has(Number(w.hwnd))).map((w) => String(w.title || '')),
      };
    },

    /** 파일이 열린 창을 돌려준다. 열려 있지 않으면 한글에서 연다 */
    async show(full) {
      const already = await focus(full);
      if (already) return already;
      await openFileInHwp(full);
      const until = Date.now() + OPEN_WAIT_MS;
      while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        const inst = await focus(full);
        if (inst) return inst;
      }
      throw fault(504, '한글에서 파일이 열리는지 확인하지 못했습니다. 한글에 안내창이 떠 있으면 닫고 다시 시도해 주세요.', 'HWP_UNKNOWN');
    },

    select: async (inst, entry) => (await selectInHwp({ entry, target: targetOf(inst) })).found === true,

    /** 열린 창에서 고치고 저장한다 */
    async patchOpen(inst, entry) {
      const res = await patchTextInHwp({ patches: [entry], target: targetOf(inst), save: true });
      if (res.failedCount || !res.appliedCount) throw fault(409, '한글 문서에서 고칠 곳을 정확히 찾지 못해 바꾸지 않았습니다. 한글에서 직접 고쳐 주세요.', 'NOT_FOUND');
      if (!res.saved) throw fault(409, '한글 창에서는 고쳤지만 파일로 저장하지 못했습니다. 한글에서 직접 저장해 주세요.', 'NOT_SAVED');
    },
  };
}
