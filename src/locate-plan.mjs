function decodeNumericEntities(s) {
  return String(s ?? '')
    .replace(/&#(\d+);/g, (m, code) => {
      const n = Number(code);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10FFFF) return m;
      try { return String.fromCodePoint(n); } catch { return m; }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      const n = parseInt(hex, 16);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10FFFF) return m;
      try { return String.fromCodePoint(n); } catch { return m; }
    });
}

export function cleanSelText(s) {
  return decodeNumericEntities(s)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

export function cpLen(s) {
  return Array.from(String(s ?? '')).length;
}

function cpOffsetFromUtf16(str, utf16Idx) {
  return Array.from(str.slice(0, Math.max(0, utf16Idx))).length;
}

function compactNorm(s) {
  return cleanSelText(s).replace(/\s+/g, '');
}

function bodyParaDistance(ref, paraHint) {
  if (paraHint == null || paraHint < 0) return 50000;
  const m = /^s0\/p(\d+)$/.exec(String(ref || ''));
  return m ? Math.abs(Number(m[1]) - paraHint) : 50000;
}

function findSubstringRange(paraText, needle) {
  const raw = String(paraText ?? '');
  const cleanNeedle = cleanSelText(needle);
  if (!cleanNeedle) return null;

  let idx = raw.indexOf(cleanNeedle);
  if (idx !== -1) {
    return {
      exact: true,
      start: cpOffsetFromUtf16(raw, idx),
      end: cpOffsetFromUtf16(raw, idx + cleanNeedle.length),
    };
  }

  const trimmed = cleanNeedle.trim();
  if (trimmed && trimmed !== cleanNeedle) {
    idx = raw.indexOf(trimmed);
    if (idx !== -1) {
      return {
        exact: true,
        start: cpOffsetFromUtf16(raw, idx),
        end: cpOffsetFromUtf16(raw, idx + trimmed.length),
      };
    }
  }

  const cNeedle = compactNorm(cleanNeedle);
  if (cNeedle.length >= 2) {
    const chars = Array.from(raw);
    const map = [];
    let compact = '';
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (!/[\s\u0000-\u001F]/.test(ch)) {
        map.push(i);
        compact += ch;
      }
    }
    const cIdx = compact.indexOf(cNeedle);
    if (cIdx !== -1) {
      const startCp = map[cIdx];
      const endCp = map[cIdx + cNeedle.length - 1] + 1;
      return { exact: false, start: startCp, end: endCp };
    }
  }
  return null;
}

export function matchSelectionToTarget(paragraphs, selection) {
  if (!Array.isArray(paragraphs) || !paragraphs.length) return null;
  const text = cleanSelText(selection?.text || '').trim();
  if (!text) return null;

  const paraHint = selection?.start?.list === 0 && Number.isInteger(selection?.start?.para)
    ? selection.start.para
    : null;

  const rawLines = text.split('\n');
  const nonEmpty = rawLines.map((l) => l.trim()).filter((l) => l.length > 0);
  if (!nonEmpty.length) return null;

  // 1) Single-line / single-paragraph selection
  if (nonEmpty.length === 1) {
    const needle = rawLines.length === 1 ? text : nonEmpty[0];
    let best = null;
    for (const p of paragraphs) {
      const m = findSubstringRange(p.text, needle);
      if (!m) continue;
      const dist = bodyParaDistance(p.ref, paraHint);
      const score = (m.exact ? 0 : 10000) + dist;
      if (!best || score < best.score) {
        best = {
          score,
          target: { ref: p.ref, refs: [p.ref], start: m.start, end: m.end },
        };
      }
    }
    return best ? best.target : null;
  }

  // 2) Multi-paragraph selection
  const firstLine = nonEmpty[0];
  const lastLine = nonEmpty[nonEmpty.length - 1];
  let best = null;

  for (let i = 0; i < paragraphs.length; i++) {
    const startMatch = findSubstringRange(paragraphs[i].text, firstLine);
    if (!startMatch) continue;

    let pIdx = i;
    let matchedCount = 1;
    let exactPenalty = startMatch.exact ? 0 : 5000;
    let endMatch = startMatch;

    for (let li = 1; li < nonEmpty.length; li++) {
      const targetLine = nonEmpty[li];
      let foundAt = -1;
      let foundRange = null;
      const maxLookahead = Math.min(paragraphs.length - 1, pIdx + 4);
      for (let k = pIdx + 1; k <= maxLookahead; k++) {
        const r = findSubstringRange(paragraphs[k].text, targetLine);
        if (r) {
          foundAt = k;
          foundRange = r;
          break;
        }
      }
      if (foundAt === -1) break;
      pIdx = foundAt;
      endMatch = foundRange;
      if (!foundRange.exact) exactPenalty += 1000;
      matchedCount++;
    }

    if (matchedCount === nonEmpty.length && pIdx - i + 1 <= 100) {
      const refs = paragraphs.slice(i, pIdx + 1).map((p) => p.ref);
      const isSingle = refs.length === 1;
      const start = startMatch.start;
      const end = isSingle ? Math.max(start, endMatch.end) : endMatch.end;
      const dist = bodyParaDistance(refs[0], paraHint);
      const score = exactPenalty + dist + (pIdx - i - (nonEmpty.length - 1)) * 50;

      if (!best || score < best.score) {
        best = {
          score,
          target: { ref: refs[0], refs, start, end },
        };
      }
    }
  }

  return best ? best.target : null;
}

function countOccurrencesInText(haystack, needle) {
  if (!haystack || !needle) return 0;
  let count = 0;
  let idx = 0;
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count++;
    idx += Math.max(1, needle.length);
  }
  return count;
}

const GENERIC_ANCHOR_EXACT = new Set([
  '구분', '비고', '합계', '소계', '계', '평균', '최대', '최소', '주간', '야간', '심야',
  '기준초과', '기준이내', '초과', '만족', '적합', '부적합', '해당없음', '없음', '기타',
  '정온시설', '예측지점', '이격거리', '예측소음도', '환경목표기준', '목표기준', '소음도',
  '저감전', '저감후', '저감량', '단위', '항목', '내용', '위치', '지점', '층수', '비율',
  '시간', '날짜', '연도', '년도', '결과', '판정', '평가', '검토', '가설방음판넬', '방음벽',
]);

function normalizeCellCompare(str) {
  return String(str ?? '')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000\t\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericAnchorText(str) {
  const clean = normalizeCellCompare(str);
  if (!clean || clean.length < 3) return true;
  const compact = clean.replace(/\s+/g, '');
  if (GENERIC_ANCHOR_EXACT.has(compact)) return true;
  // 순수 숫자·단위·층수(1F, 10F, 1차, 2026년, 7.0×680 등) 제외
  if (/^[\d.,+\-×x*/~∼\-:%()\[\]\s]+(?:dB\(A\)|dB|m|km|cm|mm|F|층|차|회|년|월|일|시|분|초|%|개소)?$/i.test(clean)) {
    return true;
  }
  const letters = clean.match(/[가-힣A-Za-z]/g) || [];
  return letters.length < 2;
}

function extractAnchorSnippet(rawText, { maxLen = 36 } = {}) {
  const full = String(rawText ?? '');
  const firstLine = full.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) || '';
  if (!firstLine) return '';

  // 선두 글머리 기호 제거 (원문에 그대로 포함되는 부분 문자열만 반환)
  let stripped = firstLine.replace(/^[◦○●■□▪▫▸▹◆◇\-·•※\*]+\s*/, '').trim();
  if (!stripped) stripped = firstLine;

  // 특수 공백/탭은 한글 RepeatFind와 어긋날 수 있으므로 가장 긴 클린 구간 선택
  const specialSpaceRe = /[\u00A0\u2000-\u200B\u202F\u205F\u3000\t]+/;
  let cand = stripped;
  if (specialSpaceRe.test(cand)) {
    const parts = cand.split(specialSpaceRe).map((s) => s.trim()).filter((s) => s.length >= 4);
    if (!parts.length) return '';
    parts.sort((a, b) => b.length - a.length);
    cand = parts[0];
  }

  // 수식·인라인 개체가 끼기 쉬운 괄호/슬래시 앞의 충분한 문장이 있으면 우선 사용
  const ctrlIdx = cand.search(/[(\[/]/);
  if (ctrlIdx >= 10) {
    cand = cand.slice(0, ctrlIdx).trim();
  }

  if (cand.length > maxLen) {
    let cut = cand.slice(0, maxLen);
    const lastSp = cut.lastIndexOf(' ');
    if (lastSp >= 12) cut = cut.slice(0, lastSp);
    cand = cut.trim();
  }

  if (cand.length < 3 || isGenericAnchorText(cand)) return '';
  if (!full.includes(cand)) return '';
  return cand;
}

function countNeedleMatchesInRange(paragraphs, startIdx, startEndOffset, endIdx, endOffset, needle, { exactCell = false } = {}) {
  if (!needle) return 1;
  const normNeedle = exactCell ? normalizeCellCompare(needle) : '';
  let count = 0;

  for (let i = Math.max(0, startIdx); i < endIdx; i++) {
    const t = String(paragraphs[i]?.text ?? '');
    if (!t) continue;
    if (exactCell) {
      if (i > startIdx && normalizeCellCompare(t) === normNeedle) {
        count++;
      }
    } else if (i === startIdx) {
      if (startEndOffset < t.length) {
        count += countOccurrencesInText(t.slice(startEndOffset), needle);
      }
    } else {
      count += countOccurrencesInText(t, needle);
    }
  }

  if (exactCell) {
    return count + 1;
  }
  const endText = String(paragraphs[endIdx]?.text ?? '');
  const sliceStart = startIdx === endIdx ? Math.min(startEndOffset, endOffset) : 0;
  count += countOccurrencesInText(endText.slice(sliceStart, Math.max(sliceStart, endOffset)), needle);
  return Math.max(1, count + 1);
}

function countSnippetOccurrencesUpTo(paragraphs, idx, snippet) {
  let count = 0;
  for (let i = 0; i < idx; i++) {
    count += countOccurrencesInText(String(paragraphs[i]?.text ?? ''), snippet);
  }
  const curText = String(paragraphs[idx]?.text ?? '');
  const pos = curText.indexOf(snippet);
  if (pos > 0) count += countOccurrencesInText(curText.slice(0, pos), snippet);
  return count + 1;
}

export function buildLocatePlanFromParagraphs(paragraphs, { text = '', ref = '', matchIndex = null, limitEnd = null } = {}) {
  // matchIndex 가 있으면(본문 치환) 문단 안의 정확한 위치가 정해져 있으므로 문구를 다듬지 않고 그대로 쓴다
  const isExact = matchIndex != null;
  const rawNeedle = isExact
    ? String(text)
    : (String(text || '').split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) || '');
  const needle = isExact ? rawNeedle : rawNeedle.slice(0, 80);
  const cleanRef = String(ref || '').trim();
  const basePlan = {
    text: needle,
    context: '',
    anchor: '',
    occurrence: 1,
    contextOccurrence: 1,
    inContextOccurrence: 1,
    anchorOccurrence: 1,
    hop1: '',
    hop1Occurrence: 1,
    hop2: '',
    hop2Occurrence: 1,
    hop2DocOccurrence: 1,
    afterHopsOccurrence: 1,
    afterHop1Occurrence: 1,
    exactCell: false,
  };
  if (!Array.isArray(paragraphs) || !paragraphs.length || !cleanRef) return basePlan;

  const targetIdx = paragraphs.findIndex((p) => String(p?.ref || '') === cleanRef);
  if (targetIdx < 0) return basePlan;

  const paraText = String(paragraphs[targetIdx]?.text ?? '');
  if (!paraText) return basePlan;

  // 문단 안에서 대상 문구(needle) 위치 파악
  const effectiveNeedle = needle;
  const matchIdx = isExact ? matchIndex : (effectiveNeedle ? paraText.indexOf(effectiveNeedle) : -1);

  // needle이 없으면 문단 첫 줄을 문맥으로 사용
  if (!effectiveNeedle || matchIdx === -1) {
    const firstLine = paraText.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) || '';
    if (!firstLine) return basePlan;
    const ctx = firstLine.slice(0, 56);
    let ctxOcc = 0;
    for (let i = 0; i <= targetIdx; i++) {
      ctxOcc += countOccurrencesInText(String(paragraphs[i]?.text ?? ''), ctx);
    }
    return {
      ...basePlan,
      text: effectiveNeedle || ctx,
      context: ctx,
      contextOccurrence: Math.max(1, ctxOcc),
    };
  }

  // 같은 줄 안에서 앞뒤 문맥(최대 ~48자) 추출 (줄바꿈을 넘지 않아 한글 RepeatFind와 100% 일치)
  const lineStart = paraText.lastIndexOf('\n', matchIdx - 1) + 1;
  const nextNl = paraText.indexOf('\n', matchIdx + effectiveNeedle.length);
  // limitEnd 뒤쪽은 같은 문단의 다른 치환으로 이미 바뀌었을 수 있어 문맥에 넣지 않는다
  const lineEnd = Math.min(nextNl === -1 ? paraText.length : nextNl, limitEnd ?? paraText.length);
  const line = paraText.slice(lineStart, lineEnd);
  const relIdx = matchIdx - lineStart;

  const pad = effectiveNeedle.length <= 6 ? 18 : 14;
  let cStart = Math.max(0, relIdx - pad);
  // 단어/구두점 중간(예: "/㎩...")에서 잘리지 않도록 공백 경계로 살짝 조정
  if (cStart > 0 && cStart < relIdx) {
    const nextSp = line.indexOf(' ', cStart);
    if (nextSp !== -1 && nextSp < relIdx && (relIdx - nextSp) >= 4) {
      cStart = nextSp + 1;
    }
  }
  let cEnd = Math.min(line.length, relIdx + effectiveNeedle.length + pad);
  let context = line.slice(cStart, cEnd).trim();
  if (context.length > 64) {
    cStart = Math.max(0, relIdx - 10);
    cEnd = Math.min(line.length, cStart + 64);
    context = line.slice(cStart, cEnd).trim();
  }
  if (!context.includes(effectiveNeedle)) {
    context = effectiveNeedle;
  }
  if (isExact && line.indexOf(context, Math.max(0, cStart - 2)) > relIdx) context = effectiveNeedle;

  // 수식 등 인라인 개체가 대상 문구 안에 끼어 있을 때를 대비한 문단 선두/직전 앵커 계산
  const lineTrim = line.trim();
  let anchor = '';
  let anchorOccurrence = 1;
  if (lineTrim.length >= 4 && lineTrim !== context && lineTrim !== effectiveNeedle) {
    anchor = lineTrim.slice(0, 40).trim();
  }

  // 문맥 안에서 대상 문구가 몇 번째 출현인지 계산
  const ctxRelStart = line.indexOf(context, Math.max(0, cStart - 2));
  const needleOffsetInCtx = ctxRelStart >= 0 ? Math.max(0, relIdx - ctxRelStart) : context.indexOf(effectiveNeedle);
  const inContextOccurrence = needleOffsetInCtx > 0
    ? countOccurrencesInText(context.slice(0, needleOffsetInCtx), effectiveNeedle) + 1
    : 1;

  const exactCell = normalizeCellCompare(paraText) === normalizeCellCompare(effectiveNeedle) && effectiveNeedle.length <= 40;

  // 문서 처음부터 대상 문단까지의 누적 출현 횟수(1-based) 계산
  let occurrence = 0;
  let contextOccurrence = 0;
  let anchorOcc = 0;
  const normNeedle = exactCell ? normalizeCellCompare(effectiveNeedle) : '';
  for (let i = 0; i < targetIdx; i++) {
    const t = String(paragraphs[i]?.text ?? '');
    if (!t) continue;
    if (exactCell) {
      if (normalizeCellCompare(t) === normNeedle) occurrence++;
    } else {
      occurrence += countOccurrencesInText(t, effectiveNeedle);
    }
    if (context && context.length > effectiveNeedle.length) {
      contextOccurrence += countOccurrencesInText(t, context);
    }
    if (anchor) {
      anchorOcc += countOccurrencesInText(t, anchor);
    }
  }
  occurrence += exactCell ? 1 : (countOccurrencesInText(paraText.slice(0, matchIdx), effectiveNeedle) + 1);
  if (context && context.length > effectiveNeedle.length) {
    const ctxAbsStart = lineStart + Math.max(0, ctxRelStart);
    contextOccurrence += countOccurrencesInText(paraText.slice(0, ctxAbsStart), context) + 1;
  } else {
    context = '';
    contextOccurrence = 1;
  }
  if (anchor) {
    anchorOccurrence = Math.max(1, anchorOcc + 1);
  }

  // 표 셀(예: "55", "23.8")이나 반복 문맥은 직전 고유 문단(표 제목/본문) + 같은 표의 행 제목 2단계 앵커 계산
  let hop1 = '';
  let hop1Occurrence = 1;
  let hop2 = '';
  let hop2Occurrence = 1;
  let hop2DocOccurrence = 1;
  let afterHopsOccurrence = 1;
  let afterHop1Occurrence = 1;

  const needsHops = !context || contextOccurrence > 1 || effectiveNeedle.length <= 6;
  if (needsHops && targetIdx > 0) {
    const tableMatch = /^(s\d+\/p\d+)\/n\d+/.exec(cleanRef);
    if (tableMatch) {
      const tablePrefix = `${tableMatch[1]}/`;
      let tableStartIdx = targetIdx;
      while (tableStartIdx > 0) {
        const prevRef = String(paragraphs[tableStartIdx - 1]?.ref || '');
        if (prevRef.startsWith(tablePrefix) || prevRef === tableMatch[1]) {
          tableStartIdx--;
        } else {
          break;
        }
      }

      // 1) 표 직전의 고유 본문/표 제목 앵커(hop1)를 먼저 탐색해 대상 표로 정확히 진입
      let bestTable = null;
      let nonTableScanned = 0;
      for (let k = tableStartIdx - 1; k >= 0 && nonTableScanned < 18; k--) {
        const r = String(paragraphs[k]?.ref || '');
        if (/\/n\d+/.test(r)) continue;
        nonTableScanned++;
        const snippet = extractAnchorSnippet(paragraphs[k]?.text, { maxLen: 36 });
        if (!snippet || snippet === effectiveNeedle) continue;
        const docOcc = countSnippetOccurrencesUpTo(paragraphs, k, snippet);
        const dist = tableStartIdx - k;
        const score = (docOcc - 1) * 80 + dist + (snippet.length < 8 ? 15 : 0);
        if (!bestTable || score < bestTable.score) {
          bestTable = { idx: k, snippet, docOcc, score };
          if (docOcc === 1 && dist <= 5) break;
        }
      }

      // 2) 같은 표 안에서 대상 셀과 가장 가까운 행 제목/지점명 앵커(hop2) 탐색
      let bestRow = null;
      const rowScanFloor = Math.max(tableStartIdx, targetIdx - 48);
      const hop1EndOffPre = bestTable
        ? String(paragraphs[bestTable.idx]?.text ?? '').indexOf(bestTable.snippet) + bestTable.snippet.length
        : 0;
      for (let k = targetIdx - 1; k >= rowScanFloor; k--) {
        const snippet = extractAnchorSnippet(paragraphs[k]?.text, { maxLen: 34 });
        if (!snippet || snippet === effectiveNeedle) continue;
        const docOcc = countSnippetOccurrencesUpTo(paragraphs, k, snippet);
        const rowText = String(paragraphs[k]?.text ?? '');
        const rowPos = Math.max(0, rowText.indexOf(snippet));
        const localOcc = bestTable
          ? countNeedleMatchesInRange(paragraphs, bestTable.idx, hop1EndOffPre, k, rowPos, snippet, { exactCell: false })
          : docOcc;
        const dist = targetIdx - k;
        // hop1이 있으면 표 내부 유일성(localOcc)과 거리(dist)를 최우선, 없으면 문서 전체 유일성(docOcc) 우선
        const score = bestTable
          ? (localOcc - 1) * 60 + dist * 2 + Math.min(docOcc, 10) + (snippet.length < 5 ? 20 : 0)
          : (docOcc - 1) * 40 + dist + (snippet.length < 5 ? 25 : 0);
        if (!bestRow || score < bestRow.score) {
          bestRow = { idx: k, snippet, docOcc, localOcc, rowPos, score };
          if (localOcc === 1 && dist <= 10) break;
        }
      }

      const useHop1 = Boolean(
        bestTable && (!bestRow || bestRow.docOcc > 1) && (!bestRow || bestTable.docOcc <= bestRow.docOcc || bestTable.docOcc <= 3)
      );
      if (useHop1) {
        hop1 = bestTable.snippet;
        hop1Occurrence = bestTable.docOcc;
        afterHop1Occurrence = countNeedleMatchesInRange(
          paragraphs, bestTable.idx, hop1EndOffPre, targetIdx, matchIdx, effectiveNeedle, { exactCell }
        );
        if (bestRow) {
          hop2 = bestRow.snippet;
          hop2DocOccurrence = bestRow.docOcc;
          hop2Occurrence = bestRow.localOcc;
          afterHopsOccurrence = countNeedleMatchesInRange(
            paragraphs, bestRow.idx, bestRow.rowPos + hop2.length, targetIdx, matchIdx, effectiveNeedle, { exactCell }
          );
        } else {
          afterHopsOccurrence = afterHop1Occurrence;
        }
      } else if (bestRow) {
        hop2 = bestRow.snippet;
        hop2Occurrence = bestRow.docOcc;
        hop2DocOccurrence = bestRow.docOcc;
        afterHopsOccurrence = countNeedleMatchesInRange(
          paragraphs, bestRow.idx, bestRow.rowPos + hop2.length, targetIdx, matchIdx, effectiveNeedle, { exactCell }
        );
      }
    } else {
      // 일반 본문 문단: 직전 고유 문단을 hop1 앵커로 사용
      let bestPrev = null;
      const scanFloor = Math.max(0, targetIdx - 18);
      for (let k = targetIdx - 1; k >= scanFloor; k--) {
        if (/\/n\d+/.test(String(paragraphs[k]?.ref || ''))) continue;
        const snippet = extractAnchorSnippet(paragraphs[k]?.text, { maxLen: 36 });
        if (!snippet || snippet === effectiveNeedle) continue;
        const docOcc = countSnippetOccurrencesUpTo(paragraphs, k, snippet);
        const dist = targetIdx - k;
        const score = (docOcc - 1) * 80 + dist;
        if (!bestPrev || score < bestPrev.score) {
          bestPrev = { idx: k, snippet, docOcc, score };
          if (docOcc === 1 && dist <= 4) break;
        }
      }
      if (bestPrev) {
        hop1 = bestPrev.snippet;
        hop1Occurrence = bestPrev.docOcc;
        const hop1EndOff = String(paragraphs[bestPrev.idx]?.text ?? '').indexOf(hop1) + hop1.length;
        afterHopsOccurrence = countNeedleMatchesInRange(
          paragraphs, bestPrev.idx, hop1EndOff, targetIdx, matchIdx, effectiveNeedle, { exactCell }
        );
        afterHop1Occurrence = afterHopsOccurrence;
      }
    }
  }

  return {
    text: effectiveNeedle,
    context,
    anchor,
    occurrence: Math.max(1, occurrence),
    contextOccurrence: Math.max(1, contextOccurrence),
    inContextOccurrence: Math.max(1, inContextOccurrence),
    anchorOccurrence,
    hop1,
    hop1Occurrence: Math.max(1, hop1Occurrence),
    hop2,
    hop2Occurrence: Math.max(1, hop2Occurrence),
    hop2DocOccurrence: Math.max(1, hop2DocOccurrence),
    afterHopsOccurrence: Math.max(1, afterHopsOccurrence),
    afterHop1Occurrence: Math.max(1, afterHop1Occurrence),
    exactCell,
  };
}
