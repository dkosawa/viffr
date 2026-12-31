import test from "node:test";
import assert from "node:assert/strict";
import { arrange, clampBounds, frontWindow, minimizeWindow, moveWindow, openWindow, raiseWindow, titleBarSnapMode } from "../packages/window-state/index.ts";
import type { WindowState } from "../packages/window-state/index.ts";
const viewport = { width: 1201, height: 800 };
function initial(): WindowState {
  const bounds = { x: 30, y: 40, width: 500, height: 300 };
  return { id: "w", resourceId: "file", mode: "floating", bounds, floatingBounds: bounds };
}
test("left and right occupy an odd-width viewport without gaps or overlap", () => {
  const left = arrange(initial(), "left", viewport).bounds;
  const right = arrange(initial(), "right", viewport).bounds;
  assert.equal(left.width + right.width, viewport.width);
  assert.equal(right.x, left.width);
});
test("restore remembers floating position across several snap operations", () => {
  const original = initial();
  const left = arrange(original, "left", viewport);
  const max = arrange(left, "maximized", viewport);
  assert.deepEqual(arrange(max, "floating", viewport).bounds, original.bounds);
  assert.equal(original.mode, "floating");
});
test("title bar thirds snap predictably at boundaries and preserve the floating restore position", () => {
  for (const width of [240, 600, 1200]) {
    assert.equal(titleBarSnapMode(0, width), "left");
    assert.equal(titleBarSnapMode(width / 3 - 0.1, width), "left");
    assert.equal(titleBarSnapMode(width / 3, width), "maximized");
    assert.equal(titleBarSnapMode(width / 2, width), "maximized");
    assert.equal(titleBarSnapMode(width * 2 / 3, width), "right");
    assert.equal(titleBarSnapMode(width, width), "right");
  }
  const original = initial();
  const full = arrange(original, titleBarSnapMode(250, 500), viewport);
  const again = arrange(full, titleBarSnapMode(600, viewport.width), viewport);
  assert.deepEqual(again, full); // Center double-click remains full size rather than toggling.
  assert.deepEqual(arrange(again, "floating", viewport).bounds, original.bounds);
  assert.throws(() => titleBarSnapMode(1, 0), /Invalid/);
  assert.throws(() => titleBarSnapMode(NaN, 500), /Invalid/);
});
test("moving to a small display keeps the entire window reachable", () => {
  const bounds = clampBounds({ x: 3000, y: -10, width: 900, height: 500 }, { width: 320, height: 240 });
  assert.deepEqual(bounds, { x: 0, y: 0, width: 320, height: 240 });
});
test("dragging each snapped mode restores its saved size under the grabbed title point", () => {
  for (const mode of ["left", "right", "maximized"] as const) {
    const original = initial();
    const snapped = arrange(original, mode, viewport);
    const start = { x: snapped.bounds.x + snapped.bounds.width / 2, y: 20 };
    const moved = moveWindow(snapped, start, { x: start.x + 30, y: 100 }, viewport);
    assert.equal(moved.mode, "floating");
    assert.equal(moved.bounds.width, original.bounds.width);
    assert.equal(moved.bounds.height, original.bounds.height);
    assert.equal(moved.bounds.x + moved.bounds.width / 2, start.x + 30);
    assert.equal(moved.bounds.y, 80);
    assert.deepEqual(moved.floatingBounds, moved.bounds);
    assert.deepEqual(arrange(arrange(moved, "right", viewport), "floating", viewport).bounds, moved.bounds);
    assert.equal(snapped.mode, mode);
  }
});
test("floating title dragging preserves the grab offset and permits returning to the starting point", () => {
  const original = initial();
  const start = { x: 85, y: 60 };
  const moved = moveWindow(original, start, { x: 185, y: 100 }, viewport);
  assert.deepEqual(moved.bounds, { ...original.bounds, x: 130, y: 80 });
  assert.deepEqual(moveWindow(original, start, start, viewport).bounds, original.bounds);
});
test("dragging a snapped window on a smaller display keeps it within the desktop", () => {
  const snapped = arrange(initial(), "maximized", viewport);
  const moved = moveWindow(snapped, { x: 1200, y: 20 }, { x: -100, y: 500 }, { width: 320, height: 240 });
  assert.equal(moved.mode, "floating");
  assert.deepEqual(moved.bounds, { x: 0, y: 0, width: 320, height: 240 });
});
test("opening the same resource focuses it without creating another window", () => {
  let windows = openWindow([], "a", "one", viewport);
  windows = openWindow(windows, "b", "two", viewport);
  windows = openWindow(windows, "a", "unused", viewport);
  assert.deepEqual(windows.map(window => window.id), ["two", "one"]);
});
test("duplicate window identity for different resources is rejected", () => {
  const windows = openWindow([], "a", "one", viewport);
  assert.throws(() => openWindow(windows, "b", "one", viewport), /Duplicate/);
});
test("invalid geometry does not enter layout state", () => {
  assert.throws(() => arrange(initial(), "left", { width: 0, height: 100 }), /Invalid/);
  assert.throws(() => clampBounds({ ...initial().bounds, x: NaN }, viewport), /Invalid/);
});
test("minimizing hides a window in place; raising or reopening restores it with its geometry", () => {
  const a = initial(), b = { ...initial(), id: "b", resourceId: "other", mode: "left" as const };
  const minimized = minimizeWindow([a, b], "b");
  assert.equal(minimized[1]!.minimized, true);
  assert.equal(frontWindow(minimized)?.id, "w");
  assert.equal(minimizeWindow(minimized, "b"), minimized);
  const raised = raiseWindow(minimized, "b");
  assert.deepEqual(raised, [a, b]);
  assert.equal("minimized" in raised[1]!, false);
  const reopened = openWindow(minimizeWindow([b, a], "b"), "other", "unused", viewport);
  assert.deepEqual(reopened, [a, b]);
});
