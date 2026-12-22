import { spawn } from 'node:child_process';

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

/** 콘솔 창 없이 켜도 보이도록 Windows 메시지 상자를 띄운다. yesNo 면 [예]를 눌렀을 때 true */
export function showDialog(text, { yesNo = false } = {}) {
  if (process.env.HWP_SIDEBAR_NO_DIALOG === '1') return Promise.resolve(false);
  const script = 'Add-Type -AssemblyName System.Windows.Forms;'
    + '$o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true};'
    + `$r=[System.Windows.Forms.MessageBox]::Show($o,$env:HWP_DIALOG_TEXT,$env:HWP_DIALOG_TITLE,'${yesNo ? 'YesNo' : 'OK'}','${yesNo ? 'Question' : 'Error'}');`
    + "if($r -eq 'Yes'){exit 10}";
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      env: { ...process.env, HWP_DIALOG_TEXT: text, HWP_DIALOG_TITLE: TITLE },
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 10));
  });
}
