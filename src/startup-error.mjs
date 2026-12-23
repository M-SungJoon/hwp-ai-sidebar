import { spawn } from 'node:child_process';
import { scriptArgs } from './powershell.mjs';

const TITLE = '한글 AI 검토 사이드바';

/** 시작 오류를 사용자가 바로 해 볼 수 있는 안내로 바꾼다 */
export function describeStartupError(err, { port = 18787, dataDir = '' } = {}) {
  const code = String(err?.code || '');
  const message = String(err?.message || err || '');
  if (code === 'NODE_VERSION') return message;
  if (code === 'EADDRINUSE') {
    return `사이드바가 쓰는 포트(${port})를 다른 프로그램이나 응답하지 않는 이전 사이드바가 쓰고 있습니다.\n\nPC를 다시 시작한 뒤 실행해 주세요.`;
  }
  if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND' || /ERR_MODULE_NOT_FOUND|Cannot find (module|package)/.test(message)) {
    return '프로그램 파일 일부가 없습니다.\n\n설치 파일로 다시 설치해 주세요. 문서와 검토 기록은 그대로 남습니다.';
  }
  if (code === 'ENOSPC') return '디스크 공간이 부족해 시작할 수 없습니다.\n\n공간을 비운 뒤 다시 실행해 주세요.';
  if (['EACCES', 'EPERM', 'EBUSY', 'EROFS'].includes(code)) {
    return `데이터 폴더에 쓸 수 없습니다.\n${dataDir}\n\n폴더 권한이나 백신 프로그램의 차단 여부를 확인해 주세요.`;
  }
  if (/코어 서버/.test(message)) {
    return '문서 엔진을 시작하지 못했습니다.\n\n다시 실행해 보고, 계속되면 PC를 다시 시작해 주세요.';
  }
  return `시작하는 중 오류가 발생했습니다.\n\n${message.split('\n')[0].slice(0, 200)}`;
}

/** Windows 메시지 상자를 띄운다. [예]를 누르면 true, 그 밖에는 false, 상자를 띄우지 못했으면 null */
export function showDialog(text, { yesNo = false } = {}) {
  if (process.env.HWP_SIDEBAR_NO_DIALOG === '1') return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', scriptArgs('show-message.ps1', yesNo ? ['-YesNo'] : []), {
      env: { ...process.env, HWP_DIALOG_TEXT: text, HWP_DIALOG_TITLE: TITLE },
      windowsHide: true,
      stdio: 'ignore',
    });
    child.on('error', () => resolve(null));
    child.on('exit', (code) => resolve(code === 10 ? true : code === 11 ? false : null));
  });
}
