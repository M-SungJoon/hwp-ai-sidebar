// 글을 한 번 보내고 답 하나를 받는 AI 실행. 다중파일 검토에서 쓴다.
// 구독 로그인만 쓰고(API 키 로그인은 거절), 파일·명령·웹·MCP 도구를 하나도 주지 않는다. AI 는 보낸 글만 볼 수 있다.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkCodex, cleanupRunDirectory, codexEnvironment, codexExecArgs, resolveCodexCommand, runProcess } from '../vendor/hwpxcowork/server/codex-ai.js';
import { checkClaudeCode, claudeEnvironment, parseClaudeStream, resolveClaudeCommand } from '../vendor/hwpxcowork/server/claude-cli-ai.js';
import { GoogleCliProposer, antigravityEffortArg, parseGoogleCliStream, resolveGoogleCli } from '../vendor/hwpxcowork/server/google-cli-ai.js';
import { cliLoginHelp, detectProviderCli, getProviderMeta } from './codex-manager.mjs';

const TIMEOUT_MS = 20 * 60_000;
const fault = (message, code = 'AI_FAILED') => Object.assign(new Error(message), { code, status: 502 });

/** codex exec --json 출력의 마지막 답 */
export function codexAnswer(stdout) {
  let text = '';
  for (const line of String(stdout).split('\n')) {
    try {
      const ev = JSON.parse(line);
      if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') text = String(ev.item.text || '');
    } catch { /* JSON 이 아닌 줄 */ }
  }
  return text;
}

const RUNNERS = {
  codex: {
    check: (command, signal) => checkCodex({ command, signal }),
    resolve: (command) => resolveCodexCommand(command),
    env: codexEnvironment,
    async prepare({ dir, system, prompt, schema, model, effort }) {
      const instructionsFile = path.join(dir, 'instructions.txt');
      const schemaFile = path.join(dir, 'schema.json');
      await fs.writeFile(instructionsFile, system, 'utf8');
      await fs.writeFile(schemaFile, JSON.stringify(schema), 'utf8');
      const args = codexExecArgs({ model, effort, instructionsFile, connectMcp: false });
      args.splice(-1, 0, '--output-schema', schemaFile);
      return { args, input: prompt };
    },
    answer: (stdout) => ({ text: codexAnswer(stdout) }),
  },
  'claude-code': {
    check: (command, signal) => checkClaudeCode({ command, signal }),
    resolve: (command) => resolveClaudeCommand(command),
    env: claudeEnvironment,
    prepare: ({ system, prompt, model, effort }) => ({
      args: ['-p', '--output-format', 'stream-json', '--verbose', '--restricted', '--tools', '', '--strict-mcp-config',
        '--permission-mode', 'dontAsk', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', system,
        ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])],
      input: prompt,
    }),
    answer: (stdout) => {
      const { result } = parseClaudeStream(stdout);
      return { text: String(result?.result || ''), failed: !result || result.is_error === true };
    },
  },
  antigravity: {
    check: (command, signal) => new GoogleCliProposer({ provider: 'antigravity', command }).check({ signal }),
    resolve: (command) => resolveGoogleCli('antigravity', command),
    env: codexEnvironment,
    async prepare({ dir, system, prompt, model, effort, checked }) {
      const settingsFile = path.join(dir, 'settings.json');
      await fs.writeFile(path.join(dir, 'AGENTS.md'), system, 'utf8');
      await fs.writeFile(settingsFile, JSON.stringify({
        toolPermission: 'request-review',
        allowNonWorkspaceAccess: false,
        permissions: { allow: [], ask: [], deny: ['command(*)', 'execute_url(*)', 'read_url(*)', 'download_url(*)', 'write_file(*)', 'mcp(*)'] },
      }), 'utf8');
      const strength = checked.effortOption ? antigravityEffortArg(model, effort) : null;
      return {
        args: ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands', '--settings', settingsFile,
          ...(model ? ['--model', model] : []), ...(strength ? ['--effort', strength] : [])],
        input: `${JSON.stringify({ event: 'user', message: { content: `${system}\n\n${prompt}` } })}\n`,
      };
    },
    answer: (stdout) => {
      const { text, errorText, result } = parseGoogleCliStream(stdout, 'antigravity');
      return { text, failed: Boolean(errorText) || Boolean(result?.status && result.status !== 'SUCCESS'), said: errorText };
    },
  },
};

export async function askAi({ provider, model = '', effort = '', cliPath = '', system, prompt, schema, signal, timeoutMs = TIMEOUT_MS }) {
  const name = getProviderMeta(provider).shortLabel;
  const runner = RUNNERS[provider];
  const detected = detectProviderCli(provider, { customCommand: cliPath });
  if (!detected.found) throw fault(`${name} 실행 파일을 찾지 못했습니다. 설정에서 AI 연결을 확인해 주세요. (${detected.sourceLabel})`, 'AI_NOT_READY');
  const { command } = detected;
  const checked = await runner.check(command, signal);
  if (signal?.aborted) throw fault('검토를 취소했습니다.', 'ABORTED');
  if (!checked.ready) {
    const help = cliLoginHelp(provider, checked.reason, command);
    throw fault([checked.reason || `${name} 연결을 확인해 주세요.`, help].filter(Boolean).join('\n'), 'AI_NOT_READY');
  }

  const base = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(base, 'hwp-multi-'));
  try {
    const { args, input } = await runner.prepare({ dir, system, prompt, schema, model, effort, checked });
    const env = { ...runner.env(process.env), TEMP: dir, TMP: dir, TMPDIR: dir };
    let out;
    try {
      out = await runProcess(await runner.resolve(command), args, { env, cwd: dir, input, signal, timeoutMs });
    } catch (err) {
      if (err.code === 'ABORTED') throw fault('검토를 취소했습니다.', 'ABORTED');
      if (err.code === 'CODEX_TIMEOUT') throw fault(`${name}가 ${Math.round(timeoutMs / 60_000)}분 안에 답하지 않아 멈췄습니다. 파일 수를 줄여 다시 시도해 주세요.`);
      throw fault(`${name}를 실행하지 못했습니다.`);
    }
    const { text, failed, said = '' } = runner.answer(out.stdout);
    if (out.code !== 0 || failed || !text.trim()) {
      const hint = `${text} ${said} ${out.stdout.slice(-4000)} ${out.stderr.slice(-2000)}`;
      if (/usage limit|rate.?limit|quota|한도/i.test(hint)) throw fault(`${name} 사용 한도에 도달했습니다. 한도가 풀린 뒤 다시 시도하거나 설정에서 다른 AI를 골라 주세요.`);
      if (/not logged in|log ?in again|authenticat|unauthorized/i.test(hint)) throw fault(`${name} 로그인이 끊겼습니다. 설정에서 다시 연결해 주세요.`, 'AI_NOT_READY');
      if (/context.{0,20}(length|window|limit)|too long|too many tokens/i.test(hint)) throw fault(`보낸 글이 ${name}의 한도보다 깁니다. 연결한 파일 수를 줄여 주세요.`);
      throw fault(`${name}가 검토를 끝내지 못했습니다. 로그인·모델·사용 한도를 확인해 주세요.`);
    }
    return text;
  } finally {
    await cleanupRunDirectory(dir, '다중파일 검토');
  }
}
