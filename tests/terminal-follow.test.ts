import test from 'node:test';
import assert from 'node:assert/strict';
import { TerminalFollow } from '../apps/web/src/sessions/terminal-follow.ts';

function fixture() {
  let time = 0;
  const active = { viewportY: 80, baseY: 80 };
  const follow = new TerminalFollow({ buffer: { active }, scrollToBottom: () => { active.viewportY = active.baseY; } }, () => time);
  return { active, follow, wait: (ms: number) => { time += ms; } };
}
test('a scroll caused by layout returns to the newest line', () => {
  const { active, follow } = fixture();
  active.viewportY = 78; follow.settle();
  assert.equal(active.viewportY, 80);
});
test('history a person scrolled to stays put through resizes and new output', () => {
  const { active, follow, wait } = fixture();
  follow.gesture(); active.viewportY = 40; follow.settle();
  wait(5000); active.baseY = 95; follow.settle();
  assert.equal(active.viewportY, 40);
  follow.gesture(); active.viewportY = 95; follow.settle();
  wait(5000); active.viewportY = 93; follow.settle();
  assert.equal(active.viewportY, 95, 'returning to the end follows again');
});
test('a slow scrollbar drag or selection counts as scrolling until it ends', () => {
  const { active, follow, wait } = fixture();
  follow.hold(true); wait(3000); active.viewportY = 20; follow.settle();
  follow.hold(false); wait(3000); follow.settle();
  assert.equal(active.viewportY, 20);
});
