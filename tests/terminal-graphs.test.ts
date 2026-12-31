import test from 'node:test';
import assert from 'node:assert/strict';
import { cpuActivity, graphCeiling, graphSamples } from '../apps/web/src/sessions/graph-data.ts';
import type { TerminalMetricSample } from '../packages/sessions/index.ts';

const sample = (at: number, cpuPercent: number | null): TerminalMetricSample => ({ at, cpuPercent, memoryBytes: null, tokens: null });

test('CPU activity distinguishes quiet and busy terminals and never treats stale or missing data as active', () => {
  assert.equal(cpuActivity(0.2, false).id, 'idle');
  assert.equal(cpuActivity(2, false).id, 'light');
  assert.equal(cpuActivity(7, false).id, 'active');
  assert.equal(cpuActivity(180, false).id, 'busy');
  assert.equal(cpuActivity(180, true).id, 'stale');
  assert.equal(cpuActivity(null, false).id, 'unavailable');
  assert.equal(cpuActivity(NaN, false).id, 'unavailable');
});

test('low CPU readings are legible without altering measured percentages or inventing idle activity', () => {
  const readings = [sample(0, 0), sample(1000, 7)];
  const ceiling = graphCeiling('cpuPercent', readings);
  assert.equal(7 / ceiling, 0.7);
  assert.equal(readings[1]!.cpuPercent, 7);
  assert.equal(graphCeiling('cpuPercent', [sample(0, 0)]), 10);
  assert.equal(graphCeiling('cpuPercent', [sample(0, null)]), 10);
  assert.equal(graphCeiling('cpuPercent', []), 10);
});
test('automatic CPU scale accommodates multi-core load with headroom', () => {
  for (const load of [11, 80, 100, 250, 800]) {
    assert.ok(graphCeiling('cpuPercent', [sample(0, load)]) > load);
  }
});
test('old spikes stop suppressing recent CPU detail while missing readings remain gaps', () => {
  const history = [sample(0, 300), sample(1000, null), sample(30000, 5), sample(31000, 7)];
  const visible = graphSamples(history);
  assert.deepEqual(visible, history.slice(1));
  assert.equal(visible[0]!.cpuPercent, null);
  assert.equal(graphCeiling('cpuPercent', visible), 10);
  assert.equal(history.length, 4);
  assert.deepEqual(graphSamples([]), []);
});
