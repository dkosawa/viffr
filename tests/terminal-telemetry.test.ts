import test from 'node:test';
import assert from 'node:assert/strict';
import { TerminalTelemetryHistory } from '../apps/host/terminal-telemetry.ts';
import { parseProcessStat, processTree, createResourceSampler } from '../apps/host/platform/resources.ts';
import type { ProcessResource, ResourceSnapshot } from '../apps/host/platform/resources.ts';
import type { TerminalRecord } from '../packages/sessions/index.ts';

const terminal: TerminalRecord = { id: 'terminal', runtimeId: 'runtime', workspaceId: 'workspace', sessionId: 'session', name: 'Test', profile: 'codex', createdAt: '', state: 'running' };
const entry = (pid: number, ticks: number, started = '10', parent = 1): ProcessResource => ({ pid, parent, started, ticks, memoryBytes: 1024, args: [] });
const snapshot = (at: number, processes?: ProcessResource[]): ResourceSnapshot => ({ elapsedAt: at, ticksPerSecond: 100, processes: new Map(processes ? [['runtime', processes]] : []) });

test('process stat parsing handles parentheses in commands and host page sizes', () => {
  const fields = Array(22).fill('0');
  fields[0] = 'S'; fields[1] = '42'; fields[11] = '250'; fields[12] = '50'; fields[19] = '123456'; fields[21] = '3';
  assert.deepEqual(parseProcessStat(`123 (shell ) name) ${fields.join(' ')}`, 65536), { pid: 123, parent: 42, started: '123456', ticks: 300, memoryBytes: 196608 });
  assert.throws(() => parseProcessStat('invalid', 4096));
});
test('resource trees include nested children and exclude unrelated processes', () => {
  const root = entry(10, 1), child = entry(20, 1, '20', 10), grandchild = entry(30, 1, '30', 20), unrelated = entry(40, 1);
  assert.deepEqual(processTree([grandchild, unrelated, child, root], root).map(value => value.pid).sort(), [10, 20, 30]);
});
test('CPU uses elapsed time, supports multiple cores and ignores PID reuse and newly observed process counters', () => {
  const history = new TerminalTelemetryHistory();
  history.record([terminal], snapshot(1000, [entry(10, 100), entry(20, 900)]), 5000);
  assert.equal(history.get('runtime')!.samples[0]!.cpuPercent, null);
  history.record([terminal], snapshot(3000, [entry(10, 400), entry(20, 5000, '99'), entry(30, 8000)]), 7000);
  assert.deepEqual(history.get('runtime')!.samples.at(-1), { at: 7000, cpuPercent: 150, memoryBytes: 3072, tokens: null });
  assert.match(history.get('runtime')!.tokenReason, /not provided/);
});
test('missing samples are gaps, recovery re-baselines CPU, history is bounded and removed terminals are pruned', () => {
  const history = new TerminalTelemetryHistory(3);
  history.record([terminal], snapshot(1000, [entry(10, 100)]), 1000);
  history.record([terminal], { ...snapshot(2000), reason: 'Unavailable platform' }, 2000);
  assert.deepEqual(history.get('runtime')!.samples.at(-1), { at: 2000, cpuPercent: null, memoryBytes: null, tokens: null });
  assert.equal(history.get('runtime')!.resourceReason, 'Unavailable platform');
  history.record([terminal], snapshot(3000, [entry(10, 900)]), 3000);
  assert.equal(history.get('runtime')!.samples.at(-1)!.cpuPercent, null);
  history.record([terminal], snapshot(4000, [entry(10, 950)]), 4000);
  assert.equal(history.get('runtime')!.samples.length, 3);
  assert.equal(history.get('runtime')!.samples.at(-1)!.cpuPercent, 50);
  assert.equal(history.get('runtime')!.resourceReason, undefined);
  history.record([], snapshot(5000), 5000);
  assert.equal(history.get('runtime'), undefined);
});
test('unsupported platforms never execute Linux probes', async () => {
  for (const platform of ['darwin', 'win32'] as const) {
    const sample = await createResourceSampler(platform, () => { throw new Error('Must not resolve a command'); })([]);
    assert.match(sample.reason!, new RegExp(platform)); assert.equal(sample.processes.size, 0);
  }
});
