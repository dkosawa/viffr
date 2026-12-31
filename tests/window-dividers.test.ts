import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, dividerLimits, LayoutStore, resizeDivider, windowDividers } from '../packages/window-state/index.ts';
import type { Bounds, WindowState } from '../packages/window-state/index.ts';

const viewport = { width: 1200, height: 800 };
function window(id: string, bounds: Bounds): WindowState {
  return { id, resourceId: id, bounds, floatingBounds: bounds, mode: 'floating' };
}
const initial = window('a', { x: 30, y: 40, width: 500, height: 300 });
function pair() {
  return [arrange(initial, 'left', viewport), arrange({ ...initial, id: 'b', resourceId: 'b' }, 'right', viewport)];
}

test('shared snap divider resizes both windows, survives rendering/storage and restores floating bounds', () => {
  const before = pair(), divider = windowDividers(before)[0]!;
  assert.equal(windowDividers(before).length, 1);
  const after = resizeDivider(before, divider, 125, viewport);
  assert.deepEqual(after.map(window => window.bounds), [
    { x: 0, y: 0, width: 725, height: 800 }, { x: 725, y: 0, width: 475, height: 800 },
  ]);
  for (const state of after) {
    assert.deepEqual(arrange(state, state.mode, viewport), state);
    assert.deepEqual(arrange(state, 'floating', viewport).bounds, initial.bounds);
  }
  let value: string | null = null;
  const storage = { getItem: () => value, setItem: (_key: string, next: string) => { value = next; } };
  new LayoutStore(storage).save('host', 'workspace', after, 0);
  const saved = new LayoutStore(storage).load('host', 'workspace').windows;
  assert.deepEqual(saved, after);
  const wider = saved.map(window => arrange(window, window.mode, { width: 1800, height: 900 }));
  assert.equal(wider[0]!.bounds.width, 1088);
  assert.equal(wider[0]!.bounds.width, wider[1]!.bounds.x);
  assert.equal(wider[0]!.bounds.width + wider[1]!.bounds.width, 1800);
  const small = saved.map(window => arrange(window, window.mode, { width: 500, height: 300 }));
  assert.equal(small[1]!.bounds.width, 240);
  assert.deepEqual(small.map(window => arrange(window, window.mode, viewport)), after);
  assert.equal(arrange(after[0]!, 'right', viewport).bounds.x, 600);
});

test('T junction moves both stacked windows and the opposite window without gaps or moving outer edges', () => {
  const before = [window('top', { x: 0, y: 0, width: 600, height: 396 }),
    window('bottom', { x: 0, y: 404, width: 600, height: 396 }),
    window('right', { x: 608, y: 0, width: 592, height: 800 })];
  const divider = windowDividers(before).find(divider => divider.axis === 'x')!;
  assert.deepEqual(divider.before, ['bottom', 'top']);
  const after = resizeDivider(before, divider, -150, viewport);
  assert.deepEqual(after.map(window => window.bounds), [
    { x: 0, y: 0, width: 450, height: 396 }, { x: 0, y: 404, width: 450, height: 396 }, { x: 458, y: 0, width: 742, height: 800 },
  ]);
  assert.deepEqual(after.map(window => arrange(window, window.mode, viewport)), after);
  const horizontal = windowDividers(after).find(divider => divider.axis === 'y')!;
  const taller = resizeDivider(after, horizontal, 100, viewport);
  assert.equal(taller[0]!.bounds.height, 496);
  assert.equal(taller[1]!.bounds.y, 504);
  assert.equal(taller[1]!.bounds.height, 296);
  assert.equal(taller[2], after[2]);
});

test('divider stops at every participating window minimum size, ignores hidden and distant windows', () => {
  const before = pair(), divider = windowDividers(before)[0]!;
  assert.deepEqual(dividerLimits(before, divider), { min: -360, max: 360 });
  assert.equal(resizeDivider(before, divider, 5000, viewport)[1]!.bounds.width, 240);
  assert.equal(resizeDivider(before, divider, -5000, viewport)[0]!.bounds.width, 240);
  assert.deepEqual(windowDividers([before[0]!, { ...before[1]!, minimized: true }]), []);
  assert.deepEqual(windowDividers([initial, window('far', { x: 800, y: 0, width: 300, height: 400 })]), []);
  assert.throws(() => resizeDivider(before, divider, NaN, viewport), /Invalid/);
});

test('dividers do not capture input through floating windows covering the shared edge', () => {
  const cover = window('cover', { x: 500, y: 200, width: 400, height: 300 });
  assert.deepEqual(windowDividers([...pair(), cover])[0]!.segments, [{ start: 0, end: 200 }, { start: 500, end: 800 }]);
  assert.deepEqual(windowDividers([...pair(), { ...cover, bounds: { x: 500, y: 0, width: 400, height: 800 } }]), []);
  assert.deepEqual(windowDividers([cover, ...pair()])[0]!.segments, [{ start: 0, end: 800 }]);
});

test('invalid saved split proportions are rejected', () => {
  const store = new LayoutStore({ getItem: () => null, setItem: () => {} });
  for (const snapRatio of [0, 1, -0.1, NaN, Infinity]) {
    assert.throws(() => store.save('host', 'workspace', [{ ...initial, snapRatio }], 0), /Invalid/);
  }
});

test('odd viewport sizes and fractional proportions do not drift when rendered again', () => {
  const viewport = { width: 1201, height: 800 };
  const before = pair().map(window => arrange(window, window.mode, viewport));
  const divider = windowDividers(before)[0]!;
  for (let delta = -360; delta <= 360; delta++) {
    const resized = resizeDivider(before, divider, delta, viewport);
    assert.deepEqual(resized.map(window => arrange(window, window.mode, viewport)), resized);
  }
});
