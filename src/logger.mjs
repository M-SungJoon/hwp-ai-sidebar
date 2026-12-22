import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';

const MAX_BYTES = 1024 * 1024;

/** 접속 토큰처럼 기록에 남으면 안 되는 값을 가린다 */
export function redact(text) {
  return String(text)
    .replace(/hwp_local_[0-9a-z]+/gi, 'hwp_local_***')
    .replace(/(Bearer\s+)[\w.~+/=-]+/gi, '$1***');
}

/** 한 파일에 이어 쓰고, 커지면 이전 것 하나(.old)만 남긴다. 기록 실패가 프로그램을 멈추게 하지 않는다 */
export function createFileLog(file, { maxBytes = MAX_BYTES } = {}) {
  return (level, text) => {
    try {
      let size = 0;
      try { size = fs.statSync(file).size; } catch { fs.mkdirSync(path.dirname(file), { recursive: true }); }
      if (size > maxBytes) fs.renameSync(file, `${file}.old`);
      fs.appendFileSync(file, `${new Date().toISOString()} [${level}] ${redact(text)}\n`, 'utf-8');
    } catch { /* 디스크가 가득 찼거나 쓸 수 없는 폴더 */ }
  };
}

/** console 출력을 로그 파일에도 남긴다. 바로가기로 켜면 콘솔 창이 없어 이 파일이 유일한 기록이다 */
export function installFileLog(file) {
  const write = createFileLog(file);
  for (const level of ['log', 'warn', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      write(level === 'log' ? 'info' : level, util.format(...args));
    };
  }
}
