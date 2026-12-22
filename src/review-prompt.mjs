const FOCUS_CATEGORY_SPECS = {
  numbers: {
    label: '수치·표 계산',
    include: '본문과 표에 나오는 숫자, 합계·평균·증감·거리감쇠식 등 계산값, 날짜·시간, 기준 초과 여부의 오류와 상호 불일치',
    exclude: '수치·계산값·날짜·시간 변경 제안 금지',
  },
  sentence: {
    label: '문장·논리',
    include: '문장 흐름, 논리적 모순, 중복·불명확한 서술, 공문서 격식·어조 개선 및 누락된 핵심 설명 보완',
    exclude: '문체 다듬기, 어순·어조 변경, 불필요한 문장 재작성 금지',
  },
  word: {
    label: '용어·오탈자',
    include: '명백한 오탈자, 잘못된 단어·조사, 전문 용어·고유명사의 오류 교정',
    exclude: '단순 오탈자·조사 수정이나 단어·용어 표기 통일 제안 금지',
  },
  symbol: {
    label: '기호·단위',
    include: '물결표(～/∼/~)·가운뎃점(·)·하이픈·구두점 및 물리/계측 단위 표기(㏈/μ㎩, ㎧, ㎐ 등)의 일관성 통일',
    exclude: '물결표·가운뎃점·구두점·단위 기호(㏈/μ㎩, ㎧ 등) 표기 통일 제안 금지',
  },
  spacing: {
    label: '띄어쓰기·문법',
    include: '띄어쓰기, 불필요한 공백·특수 공백(고정폭·전각 공백) 정리 및 기본 맞춤법 교정',
    exclude: '띄어쓰기, 공백·특수 공백 정리 및 단순 맞춤법 교정 제안 금지',
  },
};
const ALL_FOCUS_CATEGORY_IDS = Object.keys(FOCUS_CATEGORY_SPECS);

export function buildFocusScopePromptBlock(focusCategories) {
  if (!Array.isArray(focusCategories) || !focusCategories.length) return '';
  const selected = new Set(focusCategories.map((x) => String(x || '').trim()).filter((id) => Boolean(FOCUS_CATEGORY_SPECS[id])));
  if (!selected.size || selected.size === ALL_FOCUS_CATEGORY_IDS.length) return '';

  const includeLines = ALL_FOCUS_CATEGORY_IDS
    .filter((id) => selected.has(id))
    .map((id) => `- ${FOCUS_CATEGORY_SPECS[id].label}: ${FOCUS_CATEGORY_SPECS[id].include}`);
  const excludeLines = ALL_FOCUS_CATEGORY_IDS
    .filter((id) => !selected.has(id))
    .map((id) => `- ${FOCUS_CATEGORY_SPECS[id].label}: ${FOCUS_CATEGORY_SPECS[id].exclude}`);

  return '\n\n[검토 범위 제한 — 선택한 포함 항목만 수정 제안하고, 제외 항목은 절대 수정 제안하지 마세요]\n'
    + '■ 포함(검토 대상):\n' + includeLines.join('\n')
    + '\n■ 제외(수정 제안 금지):\n' + excludeLines.join('\n')
    + '\n※ 제외 항목에 해당하는 사소한 표기·띄어쓰기·기호·오탈자·문체 수정은 제안 목록에 넣지 말고, 오직 선택한 포함 항목에 해당하는 실질적 사항만 제안하세요.';
}

export function formatExceptionsPromptBlock(rules) {
  if (!Array.isArray(rules) || !rules.length) return '';
  const lines = [];
  for (const r of rules) {
    if (r.kind === 'pair' && r.find) {
      const extra = r.note ? ` (${r.note})` : '';
      if (r.replace != null && r.replace !== '') {
        lines.push(`- "${r.find}" → "${r.replace}"로 수정하지 말고 원문 표기("${r.find}")를 그대로 유지하세요.${extra}`);
      } else {
        lines.push(`- "${r.find}" 표기는 작성자가 의도한 형식이므로 수정 제안하지 마세요.${extra}`);
      }
    } else if (r.note) {
      lines.push(`- ${r.note}`);
    }
  }
  if (!lines.length) return '';
  return '\n\n[사용자 표기·문법 예외 규칙 — 아래 표기는 작성자가 의도한 형식이므로 수정 제안하지 마세요]\n' + lines.join('\n');
}
