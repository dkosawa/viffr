import test from 'node:test';
import assert from 'node:assert/strict';
import { browserIsMac, isTerminalPasteKey } from '../apps/web/src/sessions/terminal-keys.ts';

const key = (key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}, type = 'keydown') =>
  ({ type, key, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: !!mods.meta });

test('Ctrl+V and Ctrl+Shift+V paste in Linux and Windows browsers; macOS keeps Ctrl+V for the terminal', () => {
  assert.equal(isTerminalPasteKey(key('v', { ctrl: true }), false), true);
  assert.equal(isTerminalPasteKey(key('V', { ctrl: true, shift: true }), false), true);
  assert.equal(isTerminalPasteKey(key('v', { ctrl: true }, 'keyup'), false), false);
  assert.equal(isTerminalPasteKey(key('v', { ctrl: true, alt: true }), false), false);
  assert.equal(isTerminalPasteKey(key('c', { ctrl: true }), false), false);
  assert.equal(isTerminalPasteKey(key('v'), false), false);
  assert.equal(isTerminalPasteKey(key('v', { ctrl: true }), true), false);
  assert.equal(browserIsMac({ platform: 'MacIntel', userAgent: '' }), true);
  assert.equal(browserIsMac({ platform: 'iPhone', userAgent: '' }), true);
  assert.equal(browserIsMac({ platform: 'Linux aarch64', userAgent: '' }), false);
  assert.equal(browserIsMac({ platform: 'Win32', userAgent: '' }), false);
  assert.equal(browserIsMac({ platform: '', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }), true);
});
