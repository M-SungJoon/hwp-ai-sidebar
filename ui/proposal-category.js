// 제안을 유형별로 나눈다. 화면과 테스트가 함께 쓴다.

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
