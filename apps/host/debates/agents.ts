import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isAiTerminalType } from '../../../packages/sessions/index.ts';
import type { TerminalProfile, TerminalType, TerminalTypeView } from '../../../packages/sessions/index.ts';

type AgentProfile = Exclude<TerminalProfile, 'shell'>;
export interface AgentChoice { model?: string; effort?: string }
export interface AgentCommand { args: string[]; input?: string; answer: (stdout: string) => string }

/**
 * How each CLI answers one prompt without a terminal. A debater may read the workspace folder and search the web, and
 * nothing else: no file changes, and none of the person's connected apps or MCP servers (which can include mail, money
 * and Viffr's own terminal controls). Codex and Antigravity otherwise allow some of these even in a read-only sandbox.
 */
const commands: Record<AgentProfile, (prompt: string, promptFile: string, choice: AgentChoice) => AgentCommand> = {
  claude: (prompt, _file, { model }) => ({
    args: ['-p', '--restricted', '--strict-mcp-config', '--disable-slash-commands', '--tools', 'Read,Grep,Glob,WebSearch', '--allowedTools', 'WebSearch',
      '--permission-prompts', 'none', '--no-session-persistence', '--output-format', 'text', ...(model ? ['--model', model] : [])],
    input: prompt, answer: text => text,
  }),
  // The user's config also holds their MCP servers, so it is skipped and the model settings are passed back in.
  codex: (prompt, _file, { model, effort }) => ({
    args: ['exec', '--ignore-user-config', '--ignore-rules', '--disable', 'apps', '--disable', 'plugins', '--disable', 'hooks', '--sandbox', 'read-only',
      '--skip-git-repo-check', '--ephemeral', '--color', 'never', '-c', 'approval_policy="never"', '-c', 'web_search="live"',
      ...(effort ? ['-c', `model_reasoning_effort=${JSON.stringify(effort)}`] : []), ...(model ? ['--model', model] : []), '-'],
    input: prompt, answer: text => text,
  }),
  antigravity: (prompt, _file, { model }) => ({
    args: ['--sandbox', '--no-server', '--settings', JSON.stringify({ permissions: {
      deny: ['write_file(*)', 'command(*)', 'mcp(*)', 'execute_url(*)', 'download_url(*)'], allow: ['read_url(*)'] } }),
      '--input-format', 'stream-json', '--output-format', 'stream-json', ...(model ? ['--model', model] : [])],
    input: JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n',
    answer: text => {
      const events = text.split('\n').filter(line => line.trim()).map(line => { try { return JSON.parse(line); } catch { return undefined; } });
      const result = events.findLast(event => event?.event === 'result')?.result;
      if (result?.status !== 'SUCCESS') throw new Error(String(result?.error || 'Antigravity did not finish its answer.').slice(0, 600));
      return String(result.response ?? '');
    },
  }),
  grok: (_prompt, file, { model }) => ({
    args: ['--prompt-file', file, '--tools', 'read_file,grep,list_dir,web_search,web_fetch', '--disallowed-tools', 'CallMcpTool,GetMcpTools,CallDynamicTool,search_tool,use_tool',
      '--deny', 'MCPTool', '--deny', 'MCPTool(*)', '--no-subagents', '--no-memory', '--no-plan', '--permission-mode', 'dontAsk', '--sandbox', 'read-only',
      '--no-auto-update', '--output-format', 'plain', ...(model ? ['--model', model] : [])],
    answer: text => text,
  }),
};
export function agentCommand(profile: TerminalProfile, prompt: string, promptFile: string, choice: AgentChoice): AgentCommand {
  if (profile === 'shell') throw new Error('This terminal type has no AI activity profile, so it can’t debate.');
  return commands[profile](prompt, promptFile, choice);
}

/** Why a terminal type can't debate, or undefined when it can. Sign-in isn't checked: only a real answer shows that. */
export function unavailableReason(type: TerminalTypeView): string | undefined {
  if (!type.available) return type.reason ?? 'Its program was not found.';
  return type.profile === 'shell' ? 'Debates support the Codex, Claude Code, Antigravity and Grok CLI activity profiles.' : undefined;
}
export const debatable = (types: readonly TerminalTypeView[]) => types.filter(type => isAiTerminalType(type) || type.profile !== 'shell');

/** Only the model carries over from a type's arguments; others could widen what a debater may do. */
export function typeModel(args: readonly string[]): string | undefined {
  for (const [i, arg] of args.entries()) {
    if (['--model', '-m'].includes(arg)) return validModel(args[i + 1]);
    if (arg.startsWith('--model=')) return validModel(arg.slice(8));
  }
  return undefined;
}
const validModel = (value: unknown) => typeof value === 'string' && /^[\w][\w.:/@[\] ()-]{0,99}$/.test(value) ? value : undefined;

/** The person's own default model, for the CLIs whose settings files a debater skips. */
export function defaultChoice(profile: TerminalProfile, env: NodeJS.ProcessEnv = process.env, home = homedir()): AgentChoice {
  try {
    if (profile === 'codex') {
      const top = readFileSync(join(env.CODEX_HOME || join(home, '.codex'), 'config.toml'), 'utf8').split(/^\s*\[/m)[0]!;
      const value = (key: string) => validModel(new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm').exec(top)?.[1]);
      return { model: value('model'), effort: value('model_reasoning_effort') };
    }
    if (profile === 'claude') return { model: validModel(JSON.parse(readFileSync(join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json'), 'utf8')).model) };
  } catch { /* No settings file, or not one we can read: the CLI's default applies. */ }
  return {};
}
export function agentChoice(type: TerminalType, model?: string): AgentChoice {
  const defaults = defaultChoice(type.profile);
  return { ...defaults, model: model ?? typeModel(type.args) ?? defaults.model };
}
