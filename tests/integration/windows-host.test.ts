import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createHostPlatform } from '../../apps/host/platform/index.ts';
import { hostTransport } from '../../apps/host/mcp/transport.ts';
import type { TerminalRecord, TerminalUpdate } from '../../packages/sessions/index.ts';

test('Windows host replacement reconnects to the same keeper and preserves runtime identity', {
  skip: process.platform !== 'win32' && 'Requires native Windows host, ACLs, named pipes and ConPTY', timeout: 60000,
}, async t => {
  const parent = mkdtempSync(join(tmpdir(), 'viffr host ')), data = join(parent, 'private data');
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const env = { ...process.env, VIFFR_WINDOWS_PREVIEW: '1', WORKSPACE_DATA_DIR: data, WORKSPACE_HOST_PORT: String(port) };
  const platform = createHostPlatform('win32', { env, home: tmpdir() });
  const call = hostTransport(data, port);
  let host: ChildProcess | undefined, logs = '', terminal: TerminalRecord | undefined;
  async function stopHost() {
    if (!host || host.exitCode !== null || host.signalCode !== null) return;
    const exited = new Promise<void>(resolve => host!.once('exit', () => resolve()));
    // Windows terminate-process affects only this host, never a process tree.
    host.kill(); await exited;
  }
  async function startHost() {
    host = spawn(process.execPath, [join(source, 'apps/host/server.ts')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    host.stdout!.on('data', bytes => { logs += bytes; }); host.stderr!.on('data', bytes => { logs += bytes; });
    for (let i = 0; i < 150; i++) {
      if (host.exitCode !== null) assert.fail(logs);
      try { await call('/api/host'); return; } catch { await delay(50); }
    }
    assert.fail(`Host did not start: ${logs}`);
  }
  t.after(async () => {
    try { if (terminal) await platform.prepareRuntimeCleanup(data, terminal.runtimeId)(); }
    finally { await stopHost(); rmSync(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  });
  await startHost();
  await call('/api/workspace-state/create', { id: 'windows-work', name: 'Windows work', description: '' });
  await call('/api/terminal-types', { revision: 0, types: [{ id: 'echo-test', name: 'Node fixture', command: process.execPath,
    args: ['-e', 'console.log("READY"); require("node:readline").createInterface({input:process.stdin}).on("line", line => setTimeout(() => console.log("RESULT:" + line), 300));'],
    profile: 'shell', icon: { kind: 'text', text: 'T' }, startupInput: '', submitStartupInput: false }] });
  terminal = await call<TerminalRecord>('/api/terminals', { requestId: randomUUID(), workspaceId: 'windows-work', workspaceName: 'Windows work', profile: 'shell', typeId: 'echo-test', name: 'Restart test' });
  assert.equal(terminal.state, 'running', logs);
  const directory = join(data, 'runtimes', terminal.runtimeId);
  const original = readFileSync(join(directory, 'started.json'), 'utf8');
  const base = `/api/terminals/${terminal.id}`;
  const read = () => call<TerminalUpdate>(`${base}/read?workspaceId=windows-work&client=human&after=-1`);
  await read();
  await call(`${base}/write?workspaceId=windows-work`, { runtimeId: terminal.runtimeId, client: 'human', commandId: randomUUID(), data: 'SURVIVED\r' });
  await stopHost();
  await delay(500);
  await startHost();
  let screen = '';
  for (let i = 0; i < 100; i++) {
    const update = await read(); assert.equal(update.runtimeId, terminal.runtimeId); assert.equal(update.state, 'running');
    screen = update.snapshot ?? ''; if (screen.includes('RESULT:SURVIVED')) break;
    await delay(50);
  }
  assert.match(screen, /RESULT:SURVIVED/);
  assert.equal(readFileSync(join(directory, 'started.json'), 'utf8'), original, 'Host restart replaced the terminal process');
  await call(`${base}/kill?workspaceId=windows-work`, { runtimeId: terminal.runtimeId, confirmTerminalId: terminal.id });
  terminal = undefined;
});

test('Windows installed native launcher starts, stops and restarts the managed host without stopping terminals', {
  skip: process.platform !== 'win32' && 'Requires native Windows executable launcher and service lifecycle', timeout: 90000,
}, async t => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { servicePaths } = await import('../../apps/host/platform/service.ts');
  const { writeConfig } = await import('../../apps/host/service/config.ts');
  const exec = promisify(execFile);
  const parent = mkdtempSync(join(tmpdir(), 'viffr installed ')), data = join(parent, 'private-data');
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const env = { ...process.env, VIFFR_WINDOWS_PREVIEW: '1', LOCALAPPDATA: parent };
  const paths = servicePaths(parent, env, 'win32');
  const freePort = async () => {
    const server = createServer(); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port; await new Promise<void>(resolve => server.close(() => resolve())); return port;
  };
  const port = await freePort(), webPort = await freePort();
  await exec(process.execPath, [join(source, 'scripts/viffr.ts'), 'init', '--checkout', source, '--data-dir', data, '--headless'], { env });
  const config = JSON.parse(readFileSync(paths.config, 'utf8'));
  writeConfig(paths.config, { ...config, hostPort: port, webPort });
  await exec(process.execPath, [join(source, 'scripts/viffr.ts'), 'install'], { env });
  // The copied native launcher reads its private registration; no shell shim or
  // preview environment variable is needed by its caller after installation.
  const callerEnv = { ...env, VIFFR_WINDOWS_PREVIEW: undefined };
  const command = async (action: string) => {
    try {
      const result = await exec(paths.command, [action], { env: callerEnv, timeout: 20000 });
      t.diagnostic(`${action}: ${result.stdout.trim()}`); return result;
    } catch (error) {
      let log = ''; try { log = readFileSync(join(paths.logs, 'server.log'), 'utf8'); } catch { /* startup may precede the log */ }
      throw new Error(`${action}: ${String(error)}\nHost log: ${log}`, { cause: error });
    }
  };
  const call = hostTransport(data, port);
  let terminal: TerminalRecord | undefined;
  t.after(async () => {
    try {
      if (terminal) await createHostPlatform('win32', { env, home: parent }).prepareRuntimeCleanup(data, terminal.runtimeId)();
    } finally { await command('stop'); rmSync(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  });
  await command('start');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const mcp = new Client({ name: 'windows-launcher-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: paths.command, args: ['mcp', '--access', 'read-only'],
    env: Object.fromEntries(Object.entries(callerEnv).filter((entry): entry is [string, string] => entry[1] !== undefined)), stderr: 'pipe' });
  try {
    await mcp.connect(transport);
    assert.ok((await mcp.listTools()).tools.length > 0, 'Native launcher must preserve the MCP stdio protocol');
  } finally { await mcp.close(); await transport.close(); }
  await call('/api/workspace-state/create', { id: 'managed-work', name: 'Managed work', description: '' });
  terminal = await call<TerminalRecord>('/api/terminals', { requestId: randomUUID(), workspaceId: 'managed-work', workspaceName: 'Managed work', profile: 'shell', name: 'Managed terminal' });
  assert.equal(terminal.state, 'running');
  const marker = join(data, 'runtimes', terminal.runtimeId, 'started.json'), original = readFileSync(marker, 'utf8');
  await command('stop');
  assert.match((await command('status')).stdout, /stopped/);
  await command('start');
  assert.equal(readFileSync(marker, 'utf8'), original);
  const update = await call<TerminalUpdate>(`/api/terminals/${terminal.id}/read?workspaceId=managed-work&client=human&after=-1`);
  assert.equal(update.state, 'running');
  await command('restart');
  assert.equal(readFileSync(marker, 'utf8'), original);
});
