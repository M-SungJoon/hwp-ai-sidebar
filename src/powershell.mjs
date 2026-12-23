import path from 'node:path';
import { ROOT } from './app-paths.mjs';

/**
 * 프로그램에 든 스크립트를 실행할 때 쓰는 powershell.exe 인자.
 * 실행 정책은 우회하지 않고 RemoteSigned 로 둔다(이 PC에 설치된 스크립트는 실행, 인터넷에서 받은 표시가 있으면 차단).
 * 사이드바에는 콘솔이 없으므로, 띄울 때 windowsHide 를 주지 않으면 빈 콘솔 창이 새로 뜬다.
 */
export function scriptArgs(name, args = []) {
  return ['-NoProfile', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-File', path.join(ROOT, 'scripts', name), ...args];
}

export const SCRIPT_BLOCKED_HELP = 'Windows가 프로그램 스크립트의 실행을 막았습니다. ZIP으로 받았다면 ZIP 파일의 속성에서 [차단 해제]를 누른 뒤 다시 압축을 풀어 주세요. 회사 PC라면 보안 담당자에게 문의해 주세요.';

/** 실행 정책이나 보안 프로그램이 스크립트를 막았을 때의 오류 출력인지 */
export function isScriptBlocked(stderr) {
  return /UnauthorizedAccess|PSSecurityException|ScriptContainedMaliciousContent/.test(String(stderr || ''));
}
