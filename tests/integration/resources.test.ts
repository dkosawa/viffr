import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createResourceSampler, hostPlatform } from '../../apps/host/platform/index.ts';
import { TerminalTelemetryHistory } from '../../apps/host/terminal-telemetry.ts';
import type { KeeperConfig } from '../../apps/host/runtime-config.ts';
import type { TerminalRecord } from '../../packages/sessions/index.ts';

test('Linux telemetry reads a live owned process without attaching or changing it', { skip: process.platform !== 'linux', timeout: 15000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-metrics-'));
  mkdirSync(join(root, 'apps/host'), { recursive: true });
  const keeper = join(root, 'apps/host/keeper.ts'), configPath = join(root, 'config.json');
  writeFileSync(keeper, 'setInterval(() => { const end = Date.now() + 20; while (Date.now() < end) {} }, 40);');
  const config: KeeperConfig = { version: 1, runtimeId: 'runtime', token: 'unused', directory: root, command: 'unused', args: [], cwd: root };
  writeFileSync(configPath, JSON.stringify(config));
  const previous = process.env.WORKSPACE_RUNTIME_SOURCES;
  process.env.WORKSPACE_RUNTIME_SOURCES = JSON.stringify([root]);
  const child = spawn(process.execPath, [keeper, configPath], { stdio: 'ignore' });
  const done = new Promise<void>((resolve, reject) => { child.once('exit', () => resolve()); child.once('error', reject); });
  try {
    await delay(200);
    const sample = createResourceSampler('linux', hostPlatform.resolveExecutable);
    const target = [{ id: 'runtime', configPath, config }];
    const first = await sample(target);
    assert.equal(first.reason, undefined);
    assert.equal(first.processes.get('runtime')?.[0]?.pid, child.pid);
    await delay(400);
    const second = await sample(target);
    const terminal: TerminalRecord = { id: 'terminal', runtimeId: 'runtime', workspaceId: 'workspace', sessionId: 'session', name: 'Test', profile: 'shell', state: 'running', createdAt: '' };
    const history = new TerminalTelemetryHistory();
    history.record([terminal], first, 1000); history.record([terminal], second, 2000);
    const latest = history.get('runtime')!.samples.at(-1)!;
    assert.ok(latest.cpuPercent! > 0); assert.ok(latest.memoryBytes! > 0); assert.equal(latest.tokens, null);
    assert.equal(child.exitCode, null);
    // Matching is exact: another config path cannot claim these measurements.
    assert.equal((await sample([{ ...target[0]!, configPath: join(root, 'other.json') }])).processes.size, 0);
  } finally {
    if (previous === undefined) delete process.env.WORKSPACE_RUNTIME_SOURCES; else process.env.WORKSPACE_RUNTIME_SOURCES = previous;
    child.kill(); await done;
    rmSync(root, { recursive: true, force: true });
  }
});
