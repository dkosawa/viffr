import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { hostPlatform } from '../../apps/host/platform/index.ts';
import { prepareRuntimeCleanup } from '../../apps/host/runtime-cleanup.ts';
import { hostTransport } from '../../apps/host/mcp/transport.ts';
import type { TerminalRecord, TerminalTypeIndex, TerminalUpdate } from '../../packages/sessions/index.ts';

// A temporary home and a stand-in curl: the real install command runs, but nothing is downloaded and no installed AI tool is used.
test('a missing AI CLI installs, starts and becomes an AI console in the same real terminal', {
  timeout: 45000, skip: hostPlatform.id !== 'win32' && hostPlatform.capabilities.runtimeCleanup.available ? false : 'Needs a POSIX shell and ownership-checked cleanup.',
}, async t => {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const root = mkdtempSync(join(tmpdir(), 'viffr-cli-setup-')), home = join(root, 'home'), bin = join(root, 'bin'), data = join(root, 'data');
  for (const path of [home, bin, data]) mkdirSync(path, { mode: 0o700 });
  for (const name of ['sh', 'bash', 'mkdir', 'cat', 'chmod', 'sleep']) symlinkSync(hostPlatform.resolveExecutable(name)!, join(bin, name));
  // First a copy that can't run, as when Node is missing for an npm install.
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "node: not found" >&2\nexit 127\n', { mode: 0o755 });
  writeFileSync(join(bin, 'curl'), `#!/bin/sh
cat <<'INSTALLER'
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\\n[ "$1" = --version ] && exit 0\\necho FAKE_CODEX_READY\\nsleep 60\\n' > "$HOME/.local/bin/codex"
chmod 755 "$HOME/.local/bin/codex"
INSTALLER
`, { mode: 0o755 });
  const host = spawn(process.execPath, [fileURLToPath(new URL('../../apps/host/server.ts', import.meta.url))], {
    env: { ...process.env, HOME: home, PATH: bin, SHELL: join(bin, 'bash'), WORKSPACE_DATA_DIR: data, WORKSPACE_HOST_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; host.stdout.on('data', value => { logs += value; }); host.stderr.on('data', value => { logs += value; });
  const call = hostTransport(data, port);
  t.after(async () => {
    try { if (existsSync(join(data, 'runtimes'))) for (const runtime of readdirSync(join(data, 'runtimes'))) await (await prepareRuntimeCleanup(data, runtime))(); }
    finally {
      if (host.exitCode === null && host.signalCode === null) { const exited = new Promise(resolve => host.once('exit', resolve)); host.kill('SIGTERM'); await Promise.race([exited, delay(5000)]); }
      rmSync(root, { recursive: true, force: true });
    }
  });
  const until = async <T>(check: () => Promise<T | undefined | false>, what: string): Promise<T> => {
    for (let i = 0; i < 100; i++) { const value = await check().catch(() => undefined); if (value) return value; await delay(100); }
    throw new Error(`Timed out: ${what}\n${logs}`);
  };
  await until(() => call<object>('/api/host'), 'host');
  await call('/api/workspace-state/create', { id: 'w', name: 'Fixture', description: '' });
  const type = async (id: string) => (await call<TerminalTypeIndex>('/api/terminal-types')).types.find(item => item.id === id)!;
  const input = { workspaceId: 'w', workspaceName: 'Fixture', name: 'Codex', profile: 'codex', typeId: 'codex' };
  assert.equal((await type('codex')).available, false);
  await assert.rejects(call('/api/terminals', { ...input, requestId: 'plain' }), /was not found/, 'other clients still get an error, not an unexpected shell');
  await assert.rejects(call('/api/terminals', { ...input, requestId: 'broken', profile: 'claude', typeId: 'claude' }), /doesn’t run: node: not found/);
  assert.ok((await type('claude')).available === false && (await type('claude')).setup);

  const terminal = await call<TerminalRecord>('/api/terminals', { ...input, requestId: 'setup', setup: true });
  assert.deepEqual([terminal.profile, terminal.typeId, terminal.setup], ['shell', 'codex', 'install']);
  const url = (path: string, query = '') => `/api/terminals/${terminal.id}/${path}?workspaceId=w${query}`;
  const read = () => call<TerminalUpdate>(url('read', '&client=view&view=1&after=-1'));
  await until(async () => (await read()).control, 'view control');
  await assert.rejects(call(url('setup'), { runtimeId: terminal.runtimeId, step: 'start' }), /isn't installed yet/);
  await call(url('write'), { runtimeId: terminal.runtimeId, client: 'view', commandId: 'install', data: (await type('codex')).setup!.install + '\r' });
  const installed = await until(async () => { const item = await type('codex'); return item.available && item; }, 'install');
  assert.equal(installed.resolvedCommand, join(home, '.local/bin/codex'));
  // The view still holds input, so the host has to borrow it.
  assert.equal((await read()).control, true);
  const started = await call<TerminalRecord>(url('setup'), { runtimeId: terminal.runtimeId, step: 'start' });
  assert.deepEqual([started.runtimeId, started.profile, started.setup], [terminal.runtimeId, 'codex', 'sign-in']);
  await until(async () => (await read()).snapshot?.includes('FAKE_CODEX_READY'), 'started program');
  const done = await call<TerminalRecord>(url('setup'), { runtimeId: terminal.runtimeId, step: 'done' });
  assert.deepEqual([done.profile, done.setup], ['codex', undefined]);
});
