import test from 'node:test';
import assert from 'node:assert/strict';
import { TerminalTiming } from '../apps/web/src/sessions/terminal-timing.ts';

test('terminal timing is opt-in and reports bounded numeric peaks until reset', () => {
  const timing = new TerminalTiming();
  timing.record('ack', 3000);
  assert.match(timing.summary('WebSocket'), /ack —/);
  timing.enabled = true;
  timing.record('ack', 20); timing.record('ack', 10); timing.record('ack', NaN);
  timing.record('queue', -1); timing.record('queue', Infinity);
  assert.match(timing.summary('WebSocket'), /ack 20/);
  assert.match(timing.summary('WebSocket'), /queue —/);
  timing.reset();
  assert.match(timing.summary('HTTP'), /ack —/);
});
