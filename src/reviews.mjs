// 저장된 검토를 다시 찾기 위한 색인. 제안·메모 자체는 코어 문서에 저장되고, 여기에는 어느 파일을 검토했는지만 적는다.
import fs from 'node:fs';
import path from 'node:path';

const normPath = (p) => String(p || '').trim().replace(/\//g, '\\').toLowerCase();
const stem = (name) => path.win32.basename(String(name || '')).replace(/\.hwpx?$/i, '').trim().toLowerCase();

export function createReviewIndex(file) {
  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  }
  function write(data) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, file);
  }

  return {
    remember(docId, { sourcePath = '', sourceName = '', sourceExt = '' }) {
      write({ ...read(), [docId]: { sourcePath, sourceName, sourceExt } });
    },
    /** 코어의 문서 목록에서 제안이 있는 것만 최근 순으로 돌려준다. 지워진 문서의 경로 기록은 함께 지운다 */
    list(docs) {
      const index = read();
      const ids = new Set(docs.map((d) => String(d.id)));
      const kept = Object.fromEntries(Object.entries(index).filter(([id]) => ids.has(id)));
      if (Object.keys(kept).length !== Object.keys(index).length) write(kept);
      return docs
        .filter((d) => d.proposals?.total > 0 || d.requests > 0)
        .map((d) => {
          const { pending, applied, total } = d.proposals;
          const src = kept[d.id];
          return {
            docId: d.id,
            name: src?.sourceName || d.fileName || d.title,
            sourcePath: src?.sourcePath || '',
            sourceExt: src?.sourceExt || '',
            known: Boolean(src), // 색인이 생기기 전의 검토는 파일 경로를 모른다
            updatedAt: d.updatedAt,
            running: d.requests > 0,
            pending,
            applied,
            closed: total - pending - applied,
          };
        })
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    },
  };
}

/** 이 검토가 그 파일을 검토한 것인지. 경로를 모르는 옛 검토는 파일 이름으로 맞춘다 */
export function isSameSource(review, { path: filePath = '', name = '' }) {
  if (review.sourcePath) return normPath(review.sourcePath) === normPath(filePath);
  return !review.known && Boolean(filePath) && stem(review.name) !== '' && stem(review.name) === stem(name || filePath);
}
