// 제안을 유형별로 나누고 이름과 위치 표시를 정한다. 화면과 엑셀 내보내기, 테스트가 함께 쓴다.

const UNIT_RE = /(㏈|㎩|㎐|㎑|㎒|㎧|㎹|㎿|㎘|㎞|㎝|㎜|㎡|㎥|μ|µ|dB|Hz|kHz|Pa|m\/s|m²|m³|min|MW|kW)/i;
const SYMBOL_RE = /[\s～∼~․·ㆍ·‧∙・•‐‑–—−－\-.,·•/()[\]]/g;

/** 글에 들어 있는 숫자 값. 부호와 소수점은 값으로 보고, 천 단위 쉼표와 날짜 구분 기호는 표기로 본다 */
function numericValues(text) {
  const s = text
    // 단위 지수(m2, ㎩2)와 화학식(CO2), 음압 기준값(re 1 μPa)은 값이 아니라 표기다
    .replace(/([μµ㎀-㏟]|(?<![A-Za-z])(?:[ckm]?m|k?Pa|CO|SO|NO|O|N|H|CH))\d(?![\d.])/g, '$1')
    .replace(/\bre\s*1(?=\s*(?:[μµu]|㎩|㎶|Pa))/gi, '')
    .replace(/\d{1,3}(?:,\d{3})+(?!\d)/g, (m) => m.replace(/,/g, ''))
    // 2025.12.01 이나 3.1.2 의 점은 소수점이 아니다
    .replace(/\d+(?:\.\d+){2,}/g, (m) => m.replace(/\./g, ' '))
    .replace(/(?<![\d.])((?:19|20)\d{2})\.(\d{1,2})(?!\d)/g, '$1 $2');
  return [...s.matchAll(/(?<![\p{L}\p{N}.)\]%])[-−－–](?=\d)|\d+(?:\.\d+)?/gu)]
    .map(([m]) => (/^\d/.test(m) ? m.replace(/^0+(?=\d)/, '') : '-'))
    .join(' ');
}

export function classifyProposalCategory(p) {
  if (!p) return 'sentence';
  if (p.type !== 'replace') return 'structure';
  const a = String(p.find ?? p.original ?? '');
  const b = String(p.replace ?? '');

  // 값이 바뀌었으면 단위나 문장이 함께 바뀌었어도 수치 필터에서 찾을 수 있어야 한다
  if (numericValues(a) !== numericValues(b)) return 'number';

  if (a && b && a.replace(/\s+/g, '') === b.replace(/\s+/g, '')) return 'spacing';

  // 기호·구두점·물결표·가운뎃점(특수 점/하이픈 변형 포함) 통일 (글자 자체는 동일)
  if (a && b && a.replace(SYMBOL_RE, '') === b.replace(SYMBOL_RE, '')) return 'symbol';

  // 단위 표기 통일
  if (UNIT_RE.test(`${a} ${b}`) && Math.max(a.length, b.length) <= 36) return 'symbol';

  // 짧은 단어·전문용어·오탈자 교정 vs 문장·내용 보완
  if (Math.max(a.length, b.length) <= 22 && !/[.?!다함음임]\s*$/.test(b)) return 'word';
  return 'sentence';
}

export const TYPE_LABELS = {
  replace: '문장 수정',
  insert: '문단 추가',
  delete: '문단 삭제',
  delete_paragraphs: '문단 삭제',
  move_paragraphs: '문단 이동',
  format: '서식 변경',
  restyle: '스타일/서식',
  table: '표 추가',
  table_edit: '표 편집',
  figure: '그림',
  toc: '차례',
  page_layout: '쪽 구성',
};

export const PROPOSAL_CATEGORIES = [
  { id: 'number', label: '수치·날짜', badgeClass: 'badge-cat-number' },
  { id: 'sentence', label: '문장·내용', badgeClass: 'badge-cat-sentence' },
  { id: 'word', label: '용어·오탈자', badgeClass: 'badge-cat-word' },
  { id: 'symbol', label: '기호·단위', badgeClass: 'badge-cat-symbol' },
  { id: 'spacing', label: '띄어쓰기', badgeClass: 'badge-cat-spacing' },
  { id: 'structure', label: '서식·구조', badgeClass: 'badge-cat-structure' },
];
export const PROPOSAL_CATEGORY_MAP = new Map(PROPOSAL_CATEGORIES.map((c) => [c.id, c]));

export function getProposalBadgeInfo(p) {
  if (!p) return { label: '문장 수정', badgeClass: 'badge-type' };
  if (p.type !== 'replace') {
    return { label: TYPE_LABELS[p.type] || p.type, badgeClass: 'badge-cat-structure' };
  }
  const cat = PROPOSAL_CATEGORY_MAP.get(classifyProposalCategory(p));
  return cat ? { label: cat.label, badgeClass: cat.badgeClass } : { label: '문장 수정', badgeClass: 'badge-type' };
}

/** 문단 주소(s0/p3/n1)를 사람이 읽는 위치로 바꾼다 */
export function formatRefLabel(ref) {
  if (!ref) return '';
  const s = String(ref);
  const nm = /^s(\d+)\/p(\d+)((?:\/n\d+)+)$/.exec(s);
  if (nm) {
    const nums = nm[3].slice(1).split('/').map((part) => Number(part.slice(1)) + 1);
    return `${Number(nm[2]) + 1}번째 문단 · 표/칸 ${nums.join('-')}`;
  }
  const m = /^s(\d+)\/p(\d+)$/.exec(s);
  if (m) return Number(m[1]) > 0 ? `${Number(m[1]) + 1}구역 · ${Number(m[2]) + 1}번째 문단` : `${Number(m[2]) + 1}번째 문단`;
  const tm = /^s(\d+)\/t(\d+)\/r(\d+)\/c(\d+)/.exec(s);
  if (tm) return `표 ${Number(tm[2]) + 1} (${Number(tm[3]) + 1}행 ${Number(tm[4]) + 1}열)`;
  return s;
}
