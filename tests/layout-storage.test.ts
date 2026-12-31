import test from "node:test";
import assert from "node:assert/strict";
import { LayoutStore, arrange, layoutKey } from "../packages/window-state/index.ts";
import type { LayoutStorage, WindowState } from "../packages/window-state/index.ts";

function fixture() {
  const values = new Map<string, string>();
  const storage: LayoutStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
  return { values, storage, store: new LayoutStore(storage) };
}
function window(id: string): WindowState {
  const bounds = { x: 250, y: 100, width: 700, height: 400 };
  return { id, resourceId: `terminal:${id}`, bounds: { ...bounds }, floatingBounds: { ...bounds }, mode: "floating" };
}
test("a fresh store restores open terminal identities, positions, sizes, modes and stacking order", () => {
  const { store, storage } = fixture();
  const windows = [arrange(window("a"), "right", { width: 1400, height: 900 }), window("b")];
  store.save("host", "project", windows, 0);
  const restored = new LayoutStore(storage).load("host", "project");
  assert.deepEqual(restored.windows, windows);
  assert.equal(restored.windows.at(-1)?.id, "b");
  assert.deepEqual(arrange(restored.windows[0]!, "floating", { width: 1400, height: 900 }).bounds, window("a").bounds);
});
test("layout reads do not write empty defaults over storage", () => {
  const { store, values } = fixture();
  assert.deepEqual(store.load("host", "new"), { version: 1, revision: 0, windows: [] });
  assert.equal(values.size, 0);
});
test("workspace and host layouts are isolated, including names containing delimiters", () => {
  const { store } = fixture();
  store.save("host", "a", [window("one")], 0);
  store.save("host", "b", [window("two")], 0);
  store.save("other-host", "a", [window("three")], 0);
  assert.equal(store.load("host", "a").windows[0]?.id, "one");
  assert.equal(store.load("host", "b").windows[0]?.id, "two");
  assert.equal(store.load("other-host", "a").windows[0]?.id, "three");
  assert.notEqual(layoutKey("a:b", "c"), layoutKey("a", "b:c"));
});
test("closing the final view persists an intentionally empty workspace", () => {
  const { store, storage } = fixture();
  const first = store.save("host", "project", [window("a")], 0);
  store.save("host", "project", [], first.revision);
  assert.deepEqual(new LayoutStore(storage).load("host", "project").windows, []);
});
test("focusing a view persists its position in the stacking order", () => {
  const { store } = fixture();
  const first = store.save("host", "project", [window("a"), window("b")], 0);
  store.save("host", "project", [first.windows[1]!, first.windows[0]!], first.revision);
  assert.deepEqual(store.load("host", "project").windows.map(item => item.id), ["b", "a"]);
});
test("rendering on a smaller viewport preserves the stored desktop geometry", () => {
  const { store } = fixture();
  store.save("host", "project", [window("a")], 0);
  const saved = store.load("host", "project").windows[0]!;
  const small = arrange(saved, saved.mode, { width: 320, height: 240 });
  assert.deepEqual(small.bounds, { x: 0, y: 0, width: 320, height: 240 });
  assert.deepEqual(store.load("host", "project").windows[0], window("a"));
});
test("corrupt and unsupported layouts are preserved rather than overwritten", () => {
  const { store, values } = fixture();
  for (const raw of ["not-json", JSON.stringify({ version: 9, revision: 1, windows: [] }), JSON.stringify({ version: 1, revision: 1, windows: [{ ...window("a"), mode: "invalid" }] })]) {
    values.set(layoutKey("host", "project"), raw);
    assert.throws(() => store.load("host", "project"), /preserved/);
    assert.throws(() => store.save("host", "project", [], 0), /preserved/);
    assert.equal(values.get(layoutKey("host", "project")), raw);
  }
});
test("invalid geometry and duplicate window or resource IDs are rejected before writing", () => {
  const { store, values } = fixture();
  const a = window("a");
  for (const windows of [[{ ...a, bounds: { ...a.bounds, width: NaN } }], [a, a], [a, { ...a, id: "other" }], [{ ...a, floatingBounds: { ...a.bounds, x: -1 } }]]) {
    assert.throws(() => store.save("host", "project", windows, 0), /Invalid/);
  }
  assert.equal(values.size, 0);
});
test("storage failures do not report a new saved revision or destroy the old arrangement", () => {
  const { store, storage } = fixture();
  const saved = store.save("host", "project", [window("a")], 0);
  const failing = new LayoutStore({ ...storage, setItem: () => { throw new Error("Quota exceeded"); } });
  assert.throws(() => failing.save("host", "project", [], saved.revision), /Could not save/);
  assert.deepEqual(store.load("host", "project"), saved);
});
test("a stale tab cannot overwrite a layout saved since it was loaded", () => {
  const { store, storage } = fixture();
  const secondTab = new LayoutStore(storage);
  const stale = secondTab.load("host", "project");
  store.save("host", "project", [window("a")], 0);
  assert.throws(() => secondTab.save("host", "project", [], stale.revision), /another tab/);
  assert.equal(store.load("host", "project").windows[0]?.id, "a");
});
test("caller mutations cannot modify persisted or returned window geometry", () => {
  const { store } = fixture();
  const original = window("a");
  const saved = store.save("host", "project", [original], 0);
  original.bounds.x = 0;
  assert.equal(saved.windows[0]?.bounds.x, 250);
  saved.windows[0]!.bounds.x = 10;
  assert.equal(store.load("host", "project").windows[0]?.bounds.x, 250);
});
test("minimized windows round-trip, and the flag must be a boolean", () => {
  const { store } = fixture();
  const saved = store.save("host", "project", [{ ...window("a"), minimized: true }, window("b")], 0);
  assert.equal(store.load("host", "project").windows[0]!.minimized, true);
  assert.throws(() => store.save("host", "project", [{ ...window("a"), minimized: "yes" as unknown as boolean }], saved.revision), /Invalid/);
});
