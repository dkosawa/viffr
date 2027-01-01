import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import { builtInTerminals, type TerminalProfile, type TerminalSetup } from '../../../packages/sessions/index.ts';
import type { Command } from './types.ts';

/** AI CLIs Viffr can help install, keyed by the command a terminal type starts. */
type Cli = Exclude<TerminalProfile, 'shell'>;
interface Recipe {
  posix: string; windows: string; docs: string; account: string; steps: string[];
  /** Arguments that sign in from a browser on another device. */
  remoteSignIn?: { args: string[]; note: string };
}
// The vendors' own installers, checked against their install pages in January 2027.
const recipes: Record<Cli, Recipe> = {
  codex: {
    // Without this setting the installer stops to offer starting Codex itself.
    posix: 'curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh',
    windows: '$env:CODEX_NON_INTERACTIVE=1; irm https://chatgpt.com/codex/install.ps1 | iex',
    docs: 'https://developers.openai.com/codex/cli',
    account: 'A ChatGPT plan that includes Codex, or an OpenAI API key.',
    steps: ['Choose “Sign in with ChatGPT” and finish in the browser.', 'If asked, confirm that you trust this folder.', 'Type what you want done and press Enter.'],
    remoteSignIn: { args: ['login', '--device-auth'], note: 'First turn on device code login in ChatGPT’s security settings.' },
  },
  claude: {
    posix: 'curl -fsSL https://claude.ai/install.sh | bash',
    windows: 'irm https://claude.ai/install.ps1 | iex',
    docs: 'https://code.claude.com/docs/en/setup',
    account: 'A paid Claude plan or a Claude Console account. The free plan doesn’t include Claude Code.',
    steps: ['Pick a color theme, then choose how to sign in.', 'Finish in the browser. If it shows a code, paste it into this terminal.', 'If asked, confirm that you trust this folder.', 'Type what you want done and press Enter.'],
  },
  antigravity: {
    posix: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    windows: 'irm https://antigravity.google/cli/install.ps1 | iex',
    docs: 'https://antigravity.google/docs/cli',
    account: 'A Google account.',
    steps: ['Choose “Continue with Google” and finish in the browser.', 'If asked, confirm that you trust this folder.', 'Type what you want done and press Enter.'],
    remoteSignIn: { args: ['login', '--no-browser'], note: 'Open the link it prints, then paste the code back into this terminal.' },
  },
  grok: {
    posix: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash',
    windows: 'irm https://x.ai/cli/unified/install.ps1 | iex',
    docs: 'https://docs.grok.com/build/overview',
    account: 'A Grok account, or an xAI API key.',
    steps: ['Finish signing in with the browser page that opens.', 'If asked, confirm that you trust this folder.', 'Type what you want done and press Enter.'],
    remoteSignIn: { args: ['login', '--device-auth'], note: 'Open the link it prints and enter the code. The page may say Cursor.' },
  },
};
export function aiCli(command: string): Cli | undefined {
  return (Object.keys(recipes) as Cli[]).find(id => builtInTerminals[id].command === command);
}

/** Where the official installers put programs. A running service doesn't see PATH changes an installer makes. */
export function userProgramDirectories(platform: NodeJS.Platform, home: string, env: (name: string) => string | undefined): string[] {
  if (platform !== 'win32') return [posix.join(home, '.local', 'bin'), ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [])];
  const local = env('LOCALAPPDATA') || win32.join(home, 'AppData', 'Local');
  return [win32.join(home, '.local', 'bin'), win32.join(local, 'Programs', 'OpenAI', 'Codex', 'bin'),
    win32.join(local, 'agy', 'bin'), win32.join(home, '.grok', 'bin')];
}

function shellKind(shell: Command): 'posix' | 'powershell' | undefined {
  const name = win32.basename(shell.command).toLowerCase().replace(/\.exe$/, '');
  if (name === 'pwsh' || name === 'powershell') return 'powershell';
  return ['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh'].includes(name) ? 'posix' : undefined;
}
/** One line for an interactive shell. `replace` ends the shell with the program, like a terminal started from its type. */
export function shellLine(shell: Command, launch: Command, replace = false): string | undefined {
  const kind = shellKind(shell), words = [launch.command, ...launch.args];
  if (!kind || words.some(word => /[\0-\x1f\x7f]/.test(word))) return undefined;
  if (kind === 'powershell') return `& ${words.map(word => `'${word.replaceAll("'", "''")}'`).join(' ')}${replace ? '; exit $LASTEXITCODE' : ''}`;
  return (replace ? 'exec ' : '') + words.map(word => /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`).join(' ');
}

export function aiCliSetup(platform: NodeJS.Platform, command: string, shell: Command | undefined, resolve: (name: string) => string | undefined, installed?: string): TerminalSetup | undefined {
  const cli = aiCli(command), kind = shell && shellKind(shell);
  if (!cli || !kind || (platform === 'win32') !== (kind === 'powershell')) return undefined;
  const recipe = recipes[cli];
  // A child PowerShell, so an installer that calls `exit` can't close the user's terminal.
  const install = kind === 'posix' ? recipe.posix : `powershell -NoProfile -ExecutionPolicy Bypass -Command '${recipe.windows}'`;
  const signIn = installed && recipe.remoteSignIn && shellLine(shell, { command: installed, args: recipe.remoteSignIn.args });
  return { install, docs: recipe.docs, account: recipe.account, steps: [...recipe.steps],
    ...(signIn ? { remoteSignIn: { command: signIn, note: recipe.remoteSignIn!.note } } : {}),
    ...(kind === 'posix' && !resolve('curl') ? { needsCurl: curlInstall(resolve) } : {}) };
}
function curlInstall(resolve: (name: string) => string | undefined): { command?: string } {
  if (resolve('apt-get')) return { command: 'sudo apt-get update && sudo apt-get install -y curl' };
  if (resolve('dnf')) return { command: 'sudo dnf install -y curl' };
  if (resolve('pacman')) return { command: 'sudo pacman -S --needed curl' };
  return {};
}

const working = new Map<string, { stamp: string; version?: string }>(), broken = new Map<string, { stamp: string; reason: string; at: number }>();
const stamp = (path: string) => { try { const file = statSync(path); return `${file.ino}:${file.size}:${file.mtimeMs}`; } catch { return ''; } };
/** Why this program recently failed to run. Forgotten once it is replaced, or after a minute, as what it depends on may have been fixed. */
export function brokenProgram(path: string): string | undefined {
  const known = broken.get(path);
  return known && known.stamp === stamp(path) && Date.now() - known.at < 60_000 ? known.reason : undefined;
}
// Reuse the normal launch check. Opening About must never launch a program.
export function checkedVersion(path: string) {
  const known = working.get(path);
  return known?.version && known.stamp === stamp(path) ? known.version : undefined;
}
/** Runs `--version` once per installed copy. Undefined means it runs; a slow start counts as running, since a busy computer isn't a broken program. */
export async function checkProgram(path: string, timeoutMs = 5000): Promise<string | undefined> {
  const current = stamp(path);
  if (current && working.get(path)?.stamp === current) return undefined;
  let version: string | undefined;
  const reason = await new Promise<string | undefined>(done => {
    execFile(path, ['--version'], { cwd: homedir(), timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) version = (stdout || stderr).trim().split('\n')[0]?.match(/\b[vV]?(\d+\.\d+\.\d+(?:[-+][\w.-]{1,48})?)\b/)?.[1];
      done(!error || error.killed ? undefined : (stderr.trim() || error.message).split('\n').at(-1)!.slice(0, 200));
    }).stdin?.end();
  });
  if (reason) { working.delete(path); broken.set(path, { stamp: current, reason, at: Date.now() }); }
  else { broken.delete(path); working.set(path, { stamp: current, version }); }
  return reason;
}
