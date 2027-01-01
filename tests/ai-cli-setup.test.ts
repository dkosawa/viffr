import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostPlatform, shellLine } from '../apps/host/platform/index.ts';
import { launchType, terminalTypeViews } from '../apps/host/profiles.ts';
import { advanceSetup, launchableType } from '../apps/host/terminal-setup.ts';
import type { Catalog } from '../apps/host/storage.ts';
import { defaultTerminalTypes, parseCreate } from '../packages/sessions/index.ts';
import type { TerminalRecord } from '../packages/sessions/index.ts';

const host = (id: NodeJS.Platform, paths: string[], env: NodeJS.ProcessEnv = { PATH: '/usr/bin' }, home = '/home/test') =>
  createHostPlatform(id, { env, home, executableExists: path => paths.includes(path) });
const view = (platform: ReturnType<typeof host>, id: string) => terminalTypeViews(defaultTerminalTypes(), platform).find(item => item.id === id)!;
const windowsEnv = { PATH: 'C:\\Windows', VIFFR_WINDOWS_PREVIEW: '1', LOCALAPPDATA: 'D:\\Local' }, powershell = 'C:\\Windows\\powershell.exe';

test('each missing AI CLI offers its vendor installer for the host, and the shell offers none', () => {
  for (const os of ['linux', 'darwin'] as const) {
    const platform = host(os, ['/bin/bash', '/bin/zsh', '/usr/bin/curl']);
    for (const [id, source] of [['codex', 'chatgpt.com/codex'], ['claude', 'claude.ai'], ['antigravity', 'antigravity.google/cli'], ['grok', 'x.ai/cli/unified']]) {
      const item = view(platform, id!);
      assert.equal(item.available, false);
      assert.ok(item.setup!.install.startsWith(`curl -fsSL https://${source}/install.sh | `), item.setup!.install);
      assert.equal(item.setup!.needsCurl, undefined); assert.equal(item.setup!.remoteSignIn, undefined);
    }
    assert.equal(view(platform, 'shell').setup, undefined);
  }
  const windows = view(host('win32', [powershell], windowsEnv, 'C:\\Users\\t'), 'codex').setup!;
  assert.equal(windows.install, "powershell -NoProfile -ExecutionPolicy Bypass -Command '$env:CODEX_NON_INTERACTIVE=1; irm https://chatgpt.com/codex/install.ps1 | iex'");
});
test('setup asks for curl first when it is missing, and is not offered where it cannot work', () => {
  assert.match(view(host('linux', ['/bin/bash', '/usr/bin/apt-get']), 'claude').setup!.needsCurl!.command!, /apt-get install -y curl/);
  assert.deepEqual(view(host('linux', ['/bin/bash']), 'claude').setup!.needsCurl, {});
  assert.equal(view(host('win32', [powershell], { PATH: 'C:\\Windows' }), 'claude').setup, undefined, 'hosting is unavailable');
  assert.equal(view(host('win32', ['C:\\Windows\\cmd.exe'], { ...windowsEnv, ComSpec: 'C:\\Windows\\cmd.exe' }), 'claude').setup, undefined);
  const [custom] = terminalTypeViews([{ ...defaultTerminalTypes()[1]!, command: '/opt/codex' }], host('linux', ['/bin/bash']));
  assert.equal(custom!.setup, undefined, 'a chosen path is never replaced');
});
test('a fresh install is found without restarting the host, wherever its installer puts it', () => {
  for (const [id, path] of [['codex', 'D:\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe'], ['claude', 'C:\\Users\\t\\.local\\bin\\claude.exe'],
    ['antigravity', 'D:\\Local\\agy\\bin\\agy.exe'], ['grok', 'C:\\Users\\t\\.grok\\bin\\grok.exe']]) {
    assert.equal(view(host('win32', [powershell, path!], windowsEnv, 'C:\\Users\\t'), id!).resolvedCommand, path);
  }
  assert.equal(view(host('darwin', ['/opt/homebrew/bin/codex']), 'codex').resolvedCommand, '/opt/homebrew/bin/codex');
  const installed = view(host('linux', ['/bin/bash', '/usr/bin/curl', '/home/test/.local/bin/codex']), 'codex');
  assert.equal(installed.available, true);
  assert.equal(installed.setup!.remoteSignIn!.command, '/home/test/.local/bin/codex login --device-auth');
});
test('shell lines quote paths and arguments, and refuse control characters and unknown shells', () => {
  const launch = { command: "/home/o'neil b/codex", args: ['--model', '$HOME;x'] };
  assert.equal(shellLine({ command: '/bin/zsh', args: [] }, launch, true), `exec '/home/o'\\''neil b/codex' --model '$HOME;x'`);
  assert.equal(shellLine({ command: 'C:\\pwsh.exe', args: [] }, { command: "C:\\O'N\\codex.exe", args: [] }, true), "& 'C:\\O''N\\codex.exe'; exit $LASTEXITCODE");
  assert.equal(shellLine({ command: '/bin/bash', args: [] }, { command: '/bin/x', args: ['a\nb'] }), undefined);
  assert.equal(shellLine({ command: '/bin/nu', args: [] }, launch), undefined);
});
test('a copy that does not run is reported, and custom programs are never probed', async () => {
  const codex = defaultTerminalTypes()[1]!, platform = host('linux', ['/usr/bin/codex', '/usr/bin/aider']);
  assert.equal(await launchableType(codex, platform, async () => 'env: node: No such file'), undefined);
  assert.equal((await launchableType(codex, platform, async () => undefined))?.command, '/usr/bin/codex');
  const probe = async () => { throw new Error('must not run'); };
  assert.equal((await launchableType({ ...codex, command: 'aider' }, platform, probe))?.command, '/usr/bin/aider');
});
test('starting replaces the setup shell once, and only for the exact terminal', async () => {
  const platform = host('linux', ['/bin/bash', '/home/test/.local/bin/codex']), lines: string[] = [];
  const record: TerminalRecord = { id: 't', runtimeId: 'r', workspaceId: 'w', sessionId: 's', name: 'Codex', profile: 'shell', typeId: 'codex', setup: 'install', state: 'running', createdAt: '' };
  let catalog: Catalog = { version: 1, sessions: [], terminals: [record], requests: {} };
  const api = { type: (id: string) => defaultTerminalTypes().find(item => item.id === id), write: async (_: TerminalRecord, line: string) => { lines.push(line); }, save: (next: Catalog) => { catalog = next; } };
  const step = (name: string, runtime = 'r', launchable: typeof launchableType = async type => launchType(type, platform)) => advanceSetup('t', 'w', runtime, name, catalog, api, platform, launchable);
  await assert.rejects(step('start', 'old'), /identity/); await assert.rejects(step('other'), /Unknown/);
  await assert.rejects(step('start', 'r', async () => undefined), /isn't installed yet/);
  assert.equal(catalog.terminals[0]!.setup, 'install'); assert.deepEqual(lines, []);
  const started = await step('start');
  assert.deepEqual([started.profile, started.setup], ['codex', 'sign-in']);
  await step('start'); assert.deepEqual(lines, ['exec /home/test/.local/bin/codex']);
  assert.equal('setup' in await step('done'), false);
  assert.equal(parseCreate({ requestId: 'r', workspaceId: 'w', profile: 'codex', setup: true }).setup, true);
  assert.equal('setup' in parseCreate({ requestId: 'r', workspaceId: 'w', profile: 'codex' }), false);
});
