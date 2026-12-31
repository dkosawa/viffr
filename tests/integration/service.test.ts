import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readConfig, writeConfig } from '../../apps/host/service/config.ts';
import type { TailscaleSettings } from '../../packages/contracts/index.ts';
import { prepareRuntimeCleanup } from '../../apps/host/runtime-cleanup.ts';
import type { ServiceConfig } from '../../apps/host/service/config.ts';
import type { TerminalRecord, TerminalType, TerminalUpdate } from '../../packages/sessions/index.ts';

test('release-to-development handoff preserves a live terminal and manages its old keeper safely', { timeout: 30000, skip: process.platform !== 'linux' }, async t => {
  async function freePort() {
    const probe = createServer();
    await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
    const port = (probe.address() as { port: number }).port;
    await new Promise<void>(resolve => probe.close(() => resolve())); return port;
  }
  let webPort: number, hostPort: number;
  try { webPort = await freePort(); do { hostPort = await freePort(); } while (webPort === hostPort); }
  catch (error) {
    if (!process.env.CI && ['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) { t.skip('Sandbox blocks service listeners; run on Linux outside the sandbox'); return; }
    throw error;
  }
  const root = mkdtempSync(join(tmpdir(), 'viffr-srv-'));
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const release = join(root, 'release'), checkout = join(root, 'checkout'), dataDirectory = join(root, 'data');
  for (const destination of [release, checkout]) {
    mkdirSync(destination);
    cpSync(join(source, 'apps/host'), join(destination, 'apps/host'), { recursive: true });
    cpSync(join(source, 'packages'), join(destination, 'packages'), { recursive: true });
    symlinkSync(join(source, 'node_modules'), join(destination, 'node_modules'));
    writeFileSync(join(destination, 'package.json'), '{"type":"module"}');
    mkdirSync(join(destination, 'apps/web/dist'), { recursive: true });
    writeFileSync(join(destination, 'apps/web/dist/index.html'), '<html>Release fixture</html>');
    writeFileSync(join(destination, 'apps/web/index.html'), '<html>Development fixture</html>');
    cpSync(join(source, 'apps/web/vite.config.ts'), join(destination, 'apps/web/vite.base.config.ts'));
    // node_modules is shared with the live checkout; Vite's default cache must
    // not be. Keep dependency optimization writes inside this temporary fixture.
    writeFileSync(join(destination, 'apps/web/vite.config.ts'),
      `import config from './vite.base.config.ts';\nexport default { ...config, cacheDir: ${JSON.stringify(join(destination, '.vite-cache'))} };\n`);
  }
  // The old installation launches Node; the replacement selects Rust for new terminals.
  // Copy immutable artifacts, never build over or restart a live runtime executable.
  const rustAvailable = existsSync(join(source, 'runtime-manifest.json'));
  if (rustAvailable) {
    cpSync(join(source, 'runtime-manifest.json'), join(checkout, 'runtime-manifest.json'));
    cpSync(join(source, 'bin/runtimes'), join(checkout, 'bin/runtimes'), { recursive: true });
  }
  writeFileSync(join(release, 'viffr-release.json'), '{"version":1,"dataVersion":1,"runtimeProtocol":1}');
  let gatewayPort: number;
  do { gatewayPort = await freePort(); } while ([webPort, hostPort].includes(gatewayPort));
  const config: ServiceConfig = { version: 1, mode: 'release', release, checkout, dataDirectory, runtimeSources: [release, checkout], webPort, hostPort,
    tailscale: { origin: 'https://fixture.tail123.ts.net', login: 'test@example.com', port: gatewayPort } };
  const configFile = join(root, 'service.json'); writeConfig(configFile, config);
  let child: ChildProcess | undefined, terminal: TerminalRecord | undefined, rustTerminal: TerminalRecord | undefined, typedTerminal: TerminalRecord | undefined, output = '';
  const exit = async (process: ChildProcess) => {
    if (process.exitCode !== null || process.signalCode !== null) return;
    const done = new Promise<void>(resolve => process.once('exit', () => resolve()));
    process.kill('SIGTERM'); await Promise.race([done, delay(5000)]);
    if (process.exitCode === null && process.signalCode === null) { process.kill('SIGKILL'); await done; throw new Error('Service did not stop gracefully'); }
  };
  const base = `http://127.0.0.1:${webPort}`;
  async function privateApi(path: string, input?: unknown) {
    return new Promise<{ status: number; value: Record<string, unknown> }>((resolve, reject) => {
      const call = httpRequest(`http://127.0.0.1:${gatewayPort}${path}`, { method: input === undefined ? 'GET' : 'POST', headers: {
        host: 'fixture.tail123.ts.net', origin: config.tailscale!.origin, 'x-forwarded-proto': 'https',
        'tailscale-user-login': config.tailscale!.login, 'x-workspace-client': '1',
        'content-type': 'application/json', 'x-viffr-access': 'local', // Spoofing must not enable remote writes.
      } }, response => {
        const chunks: Buffer[] = []; response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
        response.on('end', () => { try { resolve({ status: response.statusCode!, value: JSON.parse(Buffer.concat(chunks).toString()) }); } catch (error) { reject(error); } });
      });
      call.on('error', reject); call.setTimeout(5000, () => call.destroy(new Error('Private settings request timed out')));
      call.end(input === undefined ? undefined : JSON.stringify(input));
    });
  }
  async function desktopReady() {
    const response = await fetch(base + '/api/host', {
      headers: { host: `localhost:${webPort}`, 'x-workspace-client': '1' }, signal: AbortSignal.timeout(10000),
    });
    await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-viffr-host'), '1', 'The web port must preserve the desktop readiness marker');
    await new Promise<void>((resolve, reject) => {
      const call = httpRequest(`http://127.0.0.1:${gatewayPort}/api/host`, { headers: {
        host: 'fixture.tail123.ts.net', origin: config.tailscale!.origin, 'x-forwarded-proto': 'https',
        'tailscale-user-login': config.tailscale!.login, 'x-workspace-client': '1',
      } }, response => {
        response.resume(); response.on('error', reject);
        response.on('end', () => response.statusCode === 200 ? resolve() : reject(new Error(`Private gateway: ${response.statusCode}`)));
      });
      call.on('error', reject); call.setTimeout(5000, () => call.destroy(new Error('Private gateway timed out'))); call.end();
    });
  }
  async function api<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-workspace-client': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    const result = await response.json(); assert.equal(response.status, 200, JSON.stringify(result)); return result as T;
  }
  async function start() {
    output = '';
    const next = spawn(process.execPath, [join(source, 'scripts/viffr.ts'), 'run', '--config', configFile], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SHELL: '/bin/sh' } });
    child = next;
    next.stdout!.on('data', chunk => { output += String(chunk); }); next.stderr!.on('data', chunk => { output += String(chunk); });
    let spawnError: Error | undefined; next.on('error', error => { spawnError = error; });
    for (let i = 0; i < 80; i++) {
      if (spawnError) throw spawnError;
      if (next.exitCode !== null) throw new Error(`Service exited: ${output}`);
      try { const status = await api<{ executionMode: string }>('/api/host'); if (status.executionMode === config.mode) return; } catch {}
      await delay(100);
    }
    throw new Error(`Service did not start: ${output}`);
  }
  try {
    await start();
    await desktopReady();
    assert.match(await (await fetch(base)).text(), /Release fixture/);
    assert.equal((await fetch(base + '/api/host')).status, 403);
    assert.equal((await fetch(base + '/api/host', { headers: { 'x-workspace-client': '1', origin: 'https://evil.example' } })).status, 403);
    terminal = await api<TerminalRecord>('/api/terminals', { requestId: 'request-1', workspaceId: 'workspace-1', workspaceName: 'Test', name: 'Persistent shell', profile: 'shell' });
    assert.equal(terminal.state, 'running');
    const settingsPath = '/api/settings/tailscale';
    const initialSettings = await api<TailscaleSettings>(settingsPath);
    assert.equal(initialSettings.writable, true, 'Custom config path must be used for settings');
    assert.equal(initialSettings.active, true);
    const remoteSettings = await privateApi(settingsPath);
    assert.equal(remoteSettings.status, 200); assert.equal(remoteSettings.value.writable, false);
    const remoteSave = await privateApi(settingsPath, { enabled: false, revision: initialSettings.revision });
    assert.equal(remoteSave.status, 400); assert.match(String(remoteSave.value.error), /local Viffr dashboard/);
    const noClientSave = await fetch(base + settingsPath, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false, revision: initialSettings.revision }) });
    assert.equal(noClientSave.status, 403);
    const disabled = await api<TailscaleSettings>(settingsPath, { enabled: false, revision: initialSettings.revision });
    assert.equal(disabled.active, false);
    assert.equal(disabled.configuration.origin, config.tailscale!.origin);
    assert.equal(readConfig(configFile).tailscale!.enabled, false);
    await assert.rejects(fetch(`http://127.0.0.1:${gatewayPort}`, { signal: AbortSignal.timeout(2000) }));
    const stillRunning = await api<{ terminals: TerminalRecord[] }>('/api/sessions?workspaceId=workspace-1');
    assert.equal(stillRunning.terminals[0]?.runtimeId, terminal.runtimeId);
    assert.equal(stillRunning.terminals[0]?.state, 'running');
    await exit(child!); await start();
    const afterRestart = await api<TailscaleSettings>(settingsPath);
    assert.equal(afterRestart.active, false, 'Disabled gateway must stay disabled after restart');
    const enabled = await api<TailscaleSettings>(settingsPath, { ...afterRestart.configuration, enabled: true, revision: afterRestart.revision });
    assert.equal(enabled.active, true);
    await desktopReady();
    const renamed = await api<TerminalRecord>(`/api/terminals/${terminal.id}/rename?workspaceId=workspace-1`, {
      runtimeId: terminal.runtimeId, expectedName: terminal.name, name: 'Renamed persistent shell',
    });
    assert.equal(renamed.runtimeId, terminal.runtimeId);
    assert.equal(renamed.name, 'Renamed persistent shell');
    await exit(child!);
    config.mode = 'development'; writeConfig(configFile, config);
    await start();
    await desktopReady();
    assert.match(await (await fetch(base)).text(), /Development fixture/);
    const sessions = await api<{ terminals: TerminalRecord[] }>('/api/sessions?workspaceId=workspace-1');
    assert.equal(sessions.terminals[0]?.runtimeId, terminal.runtimeId);
    assert.equal(sessions.terminals[0]?.state, 'running');
    assert.equal(sessions.terminals[0]?.name, 'Renamed persistent shell');
    const prefix = `/api/terminals/${terminal.id}`;
    await api<TerminalUpdate>(`${prefix}/read?workspaceId=workspace-1&client=client-1&after=-1`);
    await api(`${prefix}/write?workspaceId=workspace-1`, { runtimeId: terminal.runtimeId, client: 'client-1', commandId: 'write-1', data: "printf 'MODE_%s\\n' 'SURVIVED'\r" });
    await delay(250);
    const screen = await api<TerminalUpdate>(`${prefix}/read?workspaceId=workspace-1&client=client-1&after=-1`);
    assert.match(screen.snapshot ?? '', /MODE_SURVIVED/);
    // A configured type launches its own command and types its startup prompt once the program is quiet.
    const types = await api<{ revision: number; types: (TerminalType & { available: boolean })[] }>('/api/terminal-types');
    assert.deepEqual(types.types.map(item => item.id), ['shell', 'codex', 'claude', 'antigravity', 'grok']);
    assert.equal(types.types.find(item => item.id === 'antigravity')?.command, 'agy');
    const sh: TerminalType = { id: 'plain-sh', name: 'Plain sh', command: 'sh', args: ['-i'], profile: 'shell', icon: { kind: 'text', text: 'sh' },
      startupInput: "printf 'STARTUP_%s\\n' 'TYPED'", submitStartupInput: true };
    const saved = await api<{ revision: number; types: (TerminalType & { available: boolean })[] }>('/api/terminal-types', { revision: types.revision, types: [...types.types.map(({ available: _, reason: _r, resolvedCommand: _c, ...item }: TerminalType & { available: boolean; reason?: string; resolvedCommand?: string }) => item), sh] });
    assert.equal(saved.types.find(item => item.id === 'plain-sh')?.available, true);
    typedTerminal = await api<TerminalRecord>('/api/terminals', { requestId: 'request-typed', workspaceId: 'workspace-1', workspaceName: 'Test', name: 'Typed', profile: 'shell', typeId: 'plain-sh' });
    assert.equal(typedTerminal.typeId, 'plain-sh');
    const typedPrefix = `/api/terminals/${typedTerminal.id}`;
    let typedScreen = '';
    for (let attempt = 0; attempt < 60 && !/STARTUP_TYPED/.test(typedScreen); attempt++) {
      await delay(250);
      typedScreen = (await api<TerminalUpdate>(`${typedPrefix}/read?workspaceId=workspace-1&client=viewer-typed&after=-1`)).snapshot ?? '';
    }
    assert.match(typedScreen, /STARTUP_TYPED/, 'The startup prompt must be typed and submitted');
    await api(`${typedPrefix}/kill?workspaceId=workspace-1`, { runtimeId: typedTerminal.runtimeId, confirmTerminalId: typedTerminal.id });
    typedTerminal = undefined;
    if (rustAvailable) {
      rustTerminal = await api<TerminalRecord>('/api/terminals', { requestId: 'request-2', workspaceId: 'workspace-1', workspaceName: 'Test', name: 'Rust shell', profile: 'shell' });
      assert.equal(rustTerminal.state, 'running');
      const rustPrefix = `/api/terminals/${rustTerminal.id}`;
      const readPath = `${rustPrefix}/read?workspaceId=workspace-1&client=client-2&after=-1`;
      const initial = await api<TerminalUpdate & { engine: string }>(readPath);
      assert.equal(initial.engine, 'rust');
      await api(`${rustPrefix}/write?workspaceId=workspace-1`, { runtimeId: rustTerminal.runtimeId, client: 'client-2', commandId: 'write-rust', data: "sleep 0.5; printf 'RUST_%s\\n' 'SURVIVED'\r" });
      await exit(child!); await start();
      const restored = await api<{ terminals: TerminalRecord[] }>('/api/sessions?workspaceId=workspace-1');
      assert.equal(restored.terminals.length, 2);
      assert.ok(restored.terminals.every(item => item.state === 'running'));
      let survived = false;
      for (let i = 0; i < 30; i++) {
        if ((await api<TerminalUpdate>(readPath)).snapshot?.includes('RUST_SURVIVED')) { survived = true; break; }
        await delay(100);
      }
      assert.equal(survived, true, 'Rust work must finish across a full service stop/start');
      let measured = false;
      for (let i = 0; i < 60; i++) {
        const list = await api<{ terminals: TerminalRecord[] }>('/api/sessions?workspaceId=workspace-1');
        if (list.terminals.every(item => {
          const sample = item.telemetry?.samples.at(-1);
          return sample && sample.cpuPercent !== null && sample.memoryBytes !== null && sample.memoryBytes > 0 && sample.tokens === null;
        })) { measured = true; break; }
        await delay(100);
      }
      assert.equal(measured, true, 'Both legacy and Rust terminals must expose measured resources after host handoff');
      assert.match((await api<TerminalUpdate>(`${prefix}/read?workspaceId=workspace-1&client=client-1&after=-1`)).snapshot ?? '', /MODE_SURVIVED/);
      const killed = rustTerminal;
      const killPath = `${rustPrefix}/kill?workspaceId=workspace-1`;
      await api(killPath, { runtimeId: killed.runtimeId, confirmTerminalId: killed.id });
      rustTerminal = undefined;
      assert.equal(existsSync(join(dataDirectory, 'runtimes', killed.runtimeId)), false);
      const remaining = await api<{ terminals: TerminalRecord[]; rootPath: string; deletedTerminalIds: string[] }>('/api/sessions?workspaceId=workspace-1');
      assert.deepEqual(remaining.terminals.map(item => item.id), [terminal.id]);
      assert.equal(remaining.terminals[0]?.state, 'running');
      assert.ok(existsSync(remaining.rootPath), 'Kill must preserve the workspace directory');
      assert.ok(remaining.deletedTerminalIds.includes(killed.id));
      // Lost responses can be retried, including after a host restart.
      await exit(child!); await start();
      await api(killPath, { runtimeId: killed.runtimeId, confirmTerminalId: killed.id });
      const recreate = await fetch(base + '/api/terminals', { method: 'POST', headers: { 'x-workspace-client': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ requestId: 'request-2', workspaceId: 'workspace-1', workspaceName: 'Test', name: 'Rust shell', profile: 'shell' }) });
      assert.equal(recreate.status, 400); assert.match((await recreate.json()).error, /killed terminal/);
    }
    // A stopped legacy shell can also be removed without needing an input lease.
    await api<TerminalUpdate>(`${prefix}/read?workspaceId=workspace-1&client=client-1&after=-1`);
    await api(`${prefix}/stop?workspaceId=workspace-1`, { runtimeId: terminal.runtimeId, client: 'client-1', commandId: 'stop-old' });
    const old = terminal;
    await api(`${prefix}/kill?workspaceId=workspace-1`, { runtimeId: old.runtimeId, confirmTerminalId: old.id });
    terminal = undefined;
    assert.equal(existsSync(join(dataDirectory, 'runtimes', old.runtimeId)), false);
    assert.deepEqual((await api<{ terminals: TerminalRecord[] }>('/api/sessions?workspaceId=workspace-1')).terminals, []);
    await api('/api/workspaces/workspace-1/delete', { confirmWorkspaceId: 'workspace-1' });
    terminal = undefined; rustTerminal = undefined;
  } finally {
    if (child) await exit(child);
    if (terminal || rustTerminal || typedTerminal) {
      const previous = process.env.WORKSPACE_RUNTIME_SOURCES;
      process.env.WORKSPACE_RUNTIME_SOURCES = JSON.stringify(config.runtimeSources);
      try { for (const current of [terminal, rustTerminal, typedTerminal]) if (current) await prepareRuntimeCleanup(dataDirectory, current.runtimeId)(); }
      finally { if (previous === undefined) delete process.env.WORKSPACE_RUNTIME_SOURCES; else process.env.WORKSPACE_RUNTIME_SOURCES = previous; }
    }
    rmSync(root, { recursive: true, force: true });
  }
});
