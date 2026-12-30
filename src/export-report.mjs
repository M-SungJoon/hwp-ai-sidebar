// 검토 결과를 엑셀 표로 정리한다. 화면의 탭·필터와 상관없이 모든 제안을 문서에 나오는 차례로 담는다.

import ExcelJS from 'exceljs';
import { formatRefLabel, getProposalBadgeInfo } from '../ui/proposal-category.js';

const STATUS = { pending: '대기', applied: '반영', rejected: '거절', undone: '되돌림' };
const STATUS_FILL = { 반영: 'FFE3F4E6', 거절: 'FFF1F1F1', 되돌림: 'FFF1F1F1', 대기: 'FFFFF6DC', 확인: 'FFE3F4E6', 미확인: 'FFFFF6DC' };
const MULTI_KIND = { mismatch: '파일 간 불일치', error: '파일 안 오류' };
const MULTI_CATEGORY = { name: '명칭', number: '수치', date: '날짜', term: '용어', content: '내용', typo: '오탈자' };
const FONT = '맑은 고딕';
const MAX_CELL = 32000; // 엑셀 한 칸은 32,767자까지
const LINE = { style: 'thin', color: { argb: 'FFBFC5CC' } };
const BORDER = { top: LINE, left: LINE, bottom: LINE, right: LINE };

/** 엑셀이 받지 않는 제어 문자를 빼고 길이를 맞춘다 */
function clean(value) {
  const s = String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
  return s.length > MAX_CELL ? `${s.slice(0, MAX_CELL)}…` : s;
}

/** 달라진 부분만 색을 넣은 전·후 글. 어느 쪽이 비었으면 그대로 둔다 */
export function changedCells(before, after) {
  const [a, b] = [Array.from(clean(before)), Array.from(clean(after))];
  let s = 0;
  while (s < Math.min(a.length, b.length) && a[s] === b[s]) s++;
  let e = 0;
  while (e < Math.min(a.length, b.length) - s && a.at(-1 - e) === b.at(-1 - e)) e++;
  // 빈칸만 바뀌면 색이 보이지 않으므로 양옆 글자까지 칠한다
  if (![...a.slice(s, a.length - e), ...b.slice(s, b.length - e)].join('').trim()) { s = Math.max(0, s - 1); e = Math.max(0, e - 1); }
  const rich = (chars, color) => {
    const parts = [[chars.slice(0, s)], [chars.slice(s, chars.length - e), color], [chars.slice(chars.length - e)]];
    return {
      richText: parts.filter(([t]) => t.length).map(([t, argb]) => ({
        text: t.join(''), font: { name: FONT, size: 10, ...(argb ? { bold: true, color: { argb } } : {}) },
      })),
    };
  };
  return [a.length ? rich(a, 'FFC0392B') : '', b.length ? rich(b, 'FF1F5FBF') : ''];
}

const plainOf = (v) => (v?.richText ? v.richText.map((t) => t.text).join('') : String(v ?? ''));

/** 칸 너비에서 몇 줄이 되는지. 한글은 영문의 두 배 폭으로 센다 */
function lineCount(value, width) {
  return plainOf(value).split('\n').reduce((n, line) => {
    const w = Array.from(line).reduce((sum, ch) => sum + (ch.codePointAt(0) > 0x2E7F ? 2 : 1.1), 0);
    return n + Math.max(1, Math.ceil(w / (width - 2)));
  }, 0);
}

/**
 * 제목·요약·표로 된 시트 하나를 만든다.
 * @param columns [{ title, width, center }]
 * @param groups [[행, …], …] 한 묶음의 행들. merge 열은 묶음 안에서 하나로 합친다
 */
function addTableSheet(book, { name, title, info, columns, groups, merge = [], statusCol = -1, empty }) {
  const sheet = book.addWorksheet(name, {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
    headerFooter: { oddFooter: '&C&P / &N' },
  });
  const last = columns.length;
  const total = columns.reduce((n, c) => n + c.width, 0);
  columns.forEach((c, i) => { sheet.getColumn(i + 1).width = c.width; });

  const wide = (row, value, font) => {
    sheet.mergeCells(row, 1, row, last);
    const cell = sheet.getCell(row, 1);
    cell.value = clean(value);
    cell.font = { name: FONT, size: 10, ...font };
    cell.alignment = { vertical: 'middle', wrapText: true };
    sheet.getRow(row).height = Math.max(18, lineCount(value, total) * 15 + 3);
  };
  wide(1, title, { size: 15, bold: true });
  sheet.getRow(1).height = 28;
  info.forEach((text, i) => wide(i + 2, text, { color: { argb: 'FF4A5460' } }));

  const headAt = info.length + 3;
  const head = sheet.getRow(headAt);
  head.height = 22;
  columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.title;
    cell.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF34495E' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = BORDER;
  });
  sheet.views = [{ state: 'frozen', ySplit: headAt }];
  sheet.pageSetup.printTitlesRow = `${headAt}:${headAt}`;

  let at = headAt + 1;
  for (const rows of groups) {
    const from = at;
    // 합친 칸의 글은 묶음 전체 높이를 나눠 쓴다
    const shared = Math.max(...merge.map((c) => lineCount(rows[0][c], columns[c].width)), 1) / rows.length;
    for (const values of rows) {
      const row = sheet.getRow(at++);
      let lines = shared;
      values.forEach((value, i) => {
        const cell = row.getCell(i + 1);
        cell.value = typeof value === 'string' ? clean(value) : value;
        cell.font = { name: FONT, size: 10 };
        cell.alignment = { vertical: columns[i].center ? 'middle' : 'top', horizontal: columns[i].center ? 'center' : 'left', wrapText: true };
        cell.border = BORDER;
        if (!merge.includes(i)) lines = Math.max(lines, lineCount(value, columns[i].width));
      });
      row.height = Math.min(409, Math.ceil(lines) * 15 + 5);
      const fill = STATUS_FILL[values[statusCol]];
      if (fill) row.getCell(statusCol + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
    }
    if (rows.length > 1) for (const c of merge) sheet.mergeCells(from, c + 1, at - 1, c + 1);
  }
  if (!groups.length) wide(at, empty, { color: { argb: 'FF4A5460' } });
  // 칸을 합친 표는 거르면 줄이 어긋난다
  else if (!merge.length) sheet.autoFilter = { from: { row: headAt, column: 1 }, to: { row: at - 1, column: last } };
}

function newBook() {
  const book = new ExcelJS.Workbook();
  book.creator = 'HWP AI Sidebar';
  book.created = new Date();
  return book;
}

const two = (n) => String(n).padStart(2, '0');
function when(value) {
  const d = new Date(value);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
const countText = (names, of) => names.map((n) => [n, of(n)]).filter(([, n]) => n).map(([name, n]) => `${name} ${n}건`).join(' · ');

/** 제안 하나의 [변경 전, 변경 후] */
function sidesOf(p) {
  if (p.type === 'replace') {
    const before = p.find ?? p.original ?? '';
    return p.replace ? changedCells(before, p.replace) : [before, '(삭제)'];
  }
  if (p.type === 'insert') return ['(새 문단)', p.text || (p.paragraphs || []).join('\n')];
  if (p.type === 'delete' || p.type === 'delete_paragraphs') return [p.find || p.text || '(문단)', '(문단 삭제)'];
  return ['', p.summary || p.description || '(서식·구조 변경)'];
}

const refKey = (ref) => (String(ref || '').match(/\d+/g) || []).map(Number);
function byPlace(a, b) {
  const [x, y] = [refKey(a.ref || a.afterRef), refKey(b.ref || b.afterRef)];
  if (!x.length || !y.length) return y.length - x.length || a.pid - b.pid; // 자리를 모르는 것은 뒤로
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return (x[i] ?? -1) - (y[i] ?? -1);
  return a.pid - b.pid;
}

/** 단일파일 검토: 수정 제안 시트와, 있으면 검토 메모 시트 */
export async function buildReviewWorkbook({ title, proposals, memos = [], now = new Date() }) {
  const book = newBook();
  const list = [...proposals].sort(byPlace);
  const statusOf = (p) => STATUS[p.status] || p.status;
  const typeOf = (p) => getProposalBadgeInfo(p).label;
  const info = [`문서: ${title}`, `내보낸 때: ${when(now)}`];
  addTableSheet(book, {
    name: '검토 결과',
    title: 'AI 검토 결과',
    info: [
      ...info,
      list.length
        ? `전체 ${list.length}건 (${countText(Object.values(STATUS), (s) => list.filter((p) => statusOf(p) === s).length)})\n유형: ${countText([...new Set(list.map(typeOf))], (t) => list.filter((p) => typeOf(p) === t).length)}`
        : '전체 0건',
    ],
    columns: [
      { title: '번호', width: 7, center: true }, { title: '상태', width: 8, center: true }, { title: '유형', width: 13, center: true },
      { title: '위치', width: 24 }, { title: '변경 전', width: 42 }, { title: '변경 후', width: 42 }, { title: '사유', width: 38 },
    ],
    statusCol: 1,
    groups: list.map((p) => [[Number(p.pid), statusOf(p), typeOf(p), formatRefLabel(p.ref || p.afterRef || ''), ...sidesOf(p), p.reason || '']]),
    empty: '수정 제안이 없습니다.',
  });
  if (memos.length) {
    addTableSheet(book, {
      name: '검토 메모',
      title: '검토 메모',
      info: [...info, `전체 ${memos.length}건`],
      columns: [{ title: '번호', width: 7, center: true }, { title: '위치', width: 22 }, { title: '대상 글', width: 45 }, { title: '메모', width: 75 }, { title: '작성자', width: 19, center: true }],
      groups: memos.map((m, i) => [[i + 1, formatRefLabel(m.ref || ''), m.quote || m.anchorText || '', m.text || '', m.author || m.by || '']]),
    });
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** 다중파일 검토: 항목마다 근거가 되는 파일을 한 줄씩 적는다 */
export async function buildMultiWorkbook(review) {
  const book = newBook();
  const { findings, files, skipped = [] } = review;
  const fileOf = new Map(files.map((f) => [f.id, f.rel || f.name]));
  const partial = files.filter((f) => f.partial).map((f) => `${f.rel || f.name}(앞 ${f.percent}%)`);
  addTableSheet(book, {
    name: '대조 결과',
    title: 'AI 파일 대조 결과',
    info: [
      `폴더: ${review.root}`,
      `검토한 때: ${when(review.at)}`,
      `대조한 파일 ${files.length}개: ${files.map((f) => f.rel || f.name).join(', ')}`,
      ...(partial.length ? [`일부만 검토한 파일: ${partial.join(', ')}`] : []),
      ...(skipped.length ? [`읽지 못해 뺀 파일: ${skipped.map((f) => f.rel || f.name).join(', ')}`] : []),
      `전체 ${findings.length}건${findings.length ? ` (${countText(Object.values(MULTI_KIND), (k) => findings.filter((f) => MULTI_KIND[f.kind] === k).length)}) · 확인 ${findings.filter((f) => f.done).length}건` : ''}`,
    ],
    columns: [
      { title: '번호', width: 7, center: true }, { title: '구분', width: 15, center: true }, { title: '분류', width: 9, center: true },
      { title: '항목', width: 22 }, { title: '내용', width: 38 }, { title: '파일', width: 27 }, { title: '위치', width: 22 },
      { title: '표시값', width: 20 }, { title: '원문', width: 45 }, { title: '반영한 글', width: 38 }, { title: '확인', width: 9, center: true },
    ],
    merge: [0, 1, 2, 3, 4, 10],
    statusCol: 10,
    groups: findings.map((f) => f.evidence.map((e) => [
      f.id, MULTI_KIND[f.kind] || f.kind, MULTI_CATEGORY[f.category] || f.category, f.title, f.reason || '',
      fileOf.get(e.fileId) || e.name || '', e.label || '', e.value || '', e.quote || '', e.applied ? e.applied.text || '(삭제)' : '', f.done ? '확인' : '미확인',
    ])).filter((rows) => rows.length),
    empty: '검토한 범위에서 확인된 불일치나 오류가 없습니다.',
  });
  return Buffer.from(await book.xlsx.writeBuffer());
}
