import test from 'node:test';
import assert from 'node:assert/strict';
import { LineGate } from '../apps/host/web/parental.ts';

test('parental gate holds typed lines and passes control keys', () => {
  const gate = new LineGate();
  assert.deepEqual(gate.feed('hel'), { pass: '', lines: [] });
  assert.deepEqual(gate.feed('lo\x7f\x7fp me\r'), { pass: '', lines: ['help me'] });
  // Enter on an empty line, arrows, Escape and Ctrl+C answer menus and interrupt without approval.
  assert.deepEqual(gate.feed('\x1b[B\r\x03\x1b'), { pass: '\x1b[B\r\x03\x1b', lines: [] });
  assert.deepEqual(gate.feed('\x7f'), { pass: '\x7f', lines: [] });
  // A paste is held whole, newlines included, until submitted.
  assert.deepEqual(gate.feed('\x1b[200~one\ntwo\x1b[201~'), { pass: '', lines: [] });
  assert.deepEqual(gate.feed('\r'), { pass: '', lines: ['one\ntwo'] });
  // Single keys never add up to a bypass: they join the held line.
  for (const key of 'ls') gate.feed(key);
  assert.deepEqual(gate.feed('\r'), { pass: '', lines: ['ls'] });
  gate.feed('draft');
  assert.equal(gate.take(), 'draft');
  assert.equal(gate.take(), '');
});
