import test from "node:test";
import assert from "node:assert/strict";
import { WorkspaceCatalog, WORKSPACE_STORAGE_KEY } from "../packages/workspaces/index.ts";
import type { WorkspaceRecord, WorkspaceStorage } from "../packages/workspaces/index.ts";

const seed: WorkspaceRecord = { id: "welcome", name: "Getting started", description: "Sample files", hostId: "browser-local", rootPath: "", createdAt: "2026-10-15T00:00:00.000Z", template: "demo" };
function fixture() {
  const data = new Map<string, string>();
  const storage: WorkspaceStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } };
  let next = 0;
  const make = () => new WorkspaceCatalog(storage, [seed], () => `new-${++next}`, () => "2026-10-16T12:00:00.000Z");
  return { data, storage, make, catalog: make() };
}
test("creation preserves existing workspaces and survives a fresh catalog instance", () => {
  const { catalog, make } = fixture();
  const workspace = catalog.create("  Backend  ", "  API work  ");
  assert.equal(workspace.name, "Backend");
  assert.equal(workspace.description, "API work");
  assert.deepEqual(make().list(), [seed, workspace]);
});
test("new workspaces are empty and do not claim to provision a host directory", () => {
  const workspace = fixture().catalog.create("Research", "");
  assert.equal(workspace.template, "empty");
  assert.equal(workspace.rootPath, "");
  assert.equal(workspace.hostId, "browser-local");
});
test("invalid and duplicate names leave the stored catalog unchanged", () => {
  const { catalog, data } = fixture();
  catalog.create("Research", "");
  const before = data.get(WORKSPACE_STORAGE_KEY);
  for (const name of [" ", "a".repeat(81), " research "]) assert.throws(() => catalog.create(name, ""));
  assert.throws(() => catalog.create("Other", "a".repeat(501)), /description/);
  assert.equal(data.get(WORKSPACE_STORAGE_KEY), before);
});
test("storage failure does not report creation as successful", () => {
  const { storage, make } = fixture();
  const catalog = new WorkspaceCatalog({ ...storage, setItem: () => { throw new Error("quota"); } }, [seed], () => "new", () => seed.createdAt);
  assert.throws(() => catalog.create("Research", ""), /Could not save/);
  assert.deepEqual(make().list(), [seed]);
});
test("corrupt and unsupported saved catalogs are preserved, not overwritten", () => {
  const { catalog, data } = fixture();
  for (const raw of ["{broken", '{"version":2,"workspaces":[]}', '{"version":1,"workspaces":[{}]}']) {
    data.set(WORKSPACE_STORAGE_KEY, raw);
    assert.throws(() => catalog.create("Research", ""), /preserved/);
    assert.equal(data.get(WORKSPACE_STORAGE_KEY), raw);
  }
});
test("sequential writes from separate catalog instances retain both creations", () => {
  const { catalog, make } = fixture();
  const other = make();
  catalog.create("Backend", "");
  other.create("Frontend", "");
  assert.deepEqual(catalog.list().map(workspace => workspace.name), ["Getting started", "Backend", "Frontend"]);
});
test("an intentionally empty saved catalog stays empty instead of reseeding", () => {
  const { catalog, data } = fixture();
  data.set(WORKSPACE_STORAGE_KEY, JSON.stringify({ version: 1, workspaces: [] }));
  assert.deepEqual(catalog.list(), []);
});
test("ID collisions and duplicate stored IDs are rejected", () => {
  const { storage, data } = fixture();
  const catalog = new WorkspaceCatalog(storage, [seed], () => seed.id, () => seed.createdAt);
  assert.throws(() => catalog.create("Other", ""), /unique/);
  data.set(WORKSPACE_STORAGE_KEY, JSON.stringify({ version: 1, workspaces: [seed, seed] }));
  assert.throws(() => catalog.list(), /invalid/);
});
test("deletion removes only the selected workspace and does not reseed an empty catalog", () => {
  const { catalog, make } = fixture();
  const other = catalog.create("Keep me", "");
  catalog.remove(seed.id);
  assert.deepEqual(make().list(), [other]);
  catalog.remove(seed.id); // Retry after host success.
  catalog.remove(other.id);
  assert.deepEqual(make().list(), []);
});
test("workspace moves persist in both directions without changing workspace identities or metadata", () => {
  const { catalog, make } = fixture();
  const backend = catalog.create("Backend", "API work"), frontend = catalog.create("Frontend", "UI work");
  catalog.move(frontend.id, seed.id, "before");
  assert.deepEqual(make().list(), [frontend, seed, backend]);
  catalog.move(frontend.id, backend.id, "after");
  assert.deepEqual(make().list(), [seed, backend, frontend]);
  catalog.move(seed.id, frontend.id, "before");
  assert.deepEqual(make().list(), [backend, seed, frontend]);
});
test("moving from another catalog instance retains intervening creations and deletions", () => {
  const { catalog, make } = fixture();
  const backend = catalog.create("Backend", ""), frontend = catalog.create("Frontend", "");
  const older = make(); older.list();
  const latest = catalog.create("New elsewhere", "");
  catalog.remove(seed.id);
  older.move(frontend.id, backend.id, "before");
  assert.deepEqual(make().list(), [frontend, backend, latest]);
});
test("missing move targets, corrupt catalogs, and failed saves preserve the previous order", () => {
  const { catalog, data, storage } = fixture();
  const other = catalog.create("Other", "");
  const before = data.get(WORKSPACE_STORAGE_KEY);
  assert.throws(() => catalog.move("deleted", seed.id, "before"), /changed/);
  assert.throws(() => catalog.move(other.id, "deleted", "before"), /changed/);
  const failing = new WorkspaceCatalog({ ...storage, setItem: () => { throw new Error("quota"); } }, [], () => "unused", () => seed.createdAt);
  assert.throws(() => failing.move(other.id, seed.id, "before"), /previous order/);
  assert.equal(data.get(WORKSPACE_STORAGE_KEY), before);
  data.set(WORKSPACE_STORAGE_KEY, "{broken");
  assert.throws(() => catalog.move(other.id, seed.id, "before"), /preserved/);
  assert.equal(data.get(WORKSPACE_STORAGE_KEY), "{broken");
});
test("same-position moves avoid writes and newly created workspaces append to the saved order", () => {
  const { catalog, storage } = fixture();
  const other = catalog.create("Other", "");
  const noWrites = new WorkspaceCatalog({ ...storage, setItem: () => { throw new Error("unexpected write"); } }, [], () => "unused", () => seed.createdAt);
  noWrites.move(seed.id, seed.id, "after");
  noWrites.move(other.id, seed.id, "after");
  catalog.move(other.id, seed.id, "before");
  const newest = catalog.create("Newest", "");
  assert.deepEqual(catalog.list(), [other, seed, newest]);
});
