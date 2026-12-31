import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deleteWorkspace } from "../apps/host/workspace-deletion.ts";
import { WorkspaceDirectories } from "../apps/host/workspace-directories.ts";
import type { Catalog } from "../apps/host/storage.ts";

function fixture(t: TestContext) {
  const dataRoot = mkdtempSync(join(tmpdir(), "workspace-delete-"));
  t.after(() => rmSync(dataRoot, { recursive: true, force: true }));
  const directories = new WorkspaceDirectories(dataRoot);
  const root = directories.ensure("workspace-1", "Project");
  const other = directories.ensure("workspace-2", "Keep Me");
  const runtime = join(dataRoot, "runtimes", "runtime-1"); mkdirSync(runtime, { recursive: true });
  writeFileSync(join(root, "work.txt"), "work"); writeFileSync(join(other, "keep.txt"), "keep");
  symlinkSync(other, join(root, "external"), process.platform === "win32" ? "junction" : "dir");
  let catalog: Catalog = { version: 1,
    sessions: [{ id: "session-1", workspaceId: "workspace-1", name: "Session", createdAt: "today" }, { id: "session-2", workspaceId: "workspace-2", name: "Session", createdAt: "today" }],
    terminals: [{ id: "terminal-1", workspaceId: "workspace-1", sessionId: "session-1", runtimeId: "runtime-1", name: "Shell", profile: "shell", createdAt: "today", state: "running" }],
    requests: { request: { fingerprint: "input", terminalId: "terminal-1" } },
  };
  const phases: string[] = [];
  const dependencies = { dataRoot, directories, save: (next: Catalog) => { catalog = next; phases.push(next.workspaceDeletions?.[0]?.phase ?? ""); } };
  return { root, other, runtime, dependencies, phases, catalog: () => catalog };
}

test("workspace deletion stops runtimes before removing files and preserves external symlink targets", async t => {
  const f = fixture(t); let stopped = false;
  const fileState = join(f.dependencies.dataRoot, "file-state"); mkdirSync(fileState);
  writeFileSync(join(fileState, "workspace-1.json"), JSON.stringify({ bookmarks: [{ path: f.other }] }));
  writeFileSync(join(fileState, "workspace-2.json"), "keep");
  const appState = join(f.dependencies.dataRoot, "workspace-apps");
  mkdirSync(join(appState, "workspace-1"), { recursive: true });
  mkdirSync(join(appState, "workspace-2"), { recursive: true });
  writeFileSync(join(appState, "workspace-1", "counter.json"), "delete");
  writeFileSync(join(appState, "workspace-2", "counter.json"), "keep");
  const notes = join(f.dependencies.dataRoot, "notes");
  mkdirSync(join(notes, "workspace-1"), { recursive: true });
  mkdirSync(join(notes, "workspace-2"), { recursive: true });
  writeFileSync(join(notes, "workspace-1", "note.json"), "delete");
  writeFileSync(join(notes, "workspace-2", "note.json"), "keep");
  const repoState = join(f.dependencies.dataRoot, "repo-state"); mkdirSync(repoState);
  writeFileSync(join(repoState, "workspace-1.json"), JSON.stringify({ repositories: [{ path: f.other }] }));
  writeFileSync(join(repoState, "workspace-2.json"), "keep");
  await deleteWorkspace("workspace-1", "workspace-1", f.catalog(), { ...f.dependencies, prepareStop: id => {
    assert.equal(id, "runtime-1");
    return async () => { assert.ok(existsSync(f.root)); assert.equal(f.catalog().workspaceDeletions?.[0]?.phase, "stopping"); stopped = true; };
  } });
  assert.ok(stopped); assert.ok(!existsSync(f.root)); assert.ok(!existsSync(f.runtime));
  assert.ok(!existsSync(join(fileState, "workspace-1.json")));
  assert.equal(readFileSync(join(fileState, "workspace-2.json"), "utf8"), "keep");
  assert.ok(!existsSync(join(repoState, "workspace-1.json")));
  assert.ok(!existsSync(join(appState, "workspace-1")));
  assert.equal(readFileSync(join(appState, "workspace-2", "counter.json"), "utf8"), "keep");
  assert.ok(!existsSync(join(notes, "workspace-1")));
  assert.equal(readFileSync(join(notes, "workspace-2", "note.json"), "utf8"), "keep");
  assert.equal(readFileSync(join(repoState, "workspace-2.json"), "utf8"), "keep");
  assert.equal(readFileSync(join(f.other, "keep.txt"), "utf8"), "keep");
  assert.equal(f.catalog().sessions.length, 1); assert.equal(f.catalog().sessions[0]?.workspaceId, "workspace-2");
  assert.deepEqual(f.catalog().terminals, []); assert.deepEqual(f.catalog().requests, {});
  assert.deepEqual(f.phases, ["stopping", "removing", "deleted"]);
  await deleteWorkspace("workspace-1", "workspace-1", f.catalog(), { ...f.dependencies, prepareStop: () => { throw new Error("should not restart cleanup"); } });
});

test("confirmation and runtime preflight failures never remove data", async t => {
  const f = fixture(t);
  const prepareStop = () => { throw new Error("Unreachable runtime"); };
  await assert.rejects(deleteWorkspace("workspace-1", "workspace-2", f.catalog(), { ...f.dependencies, prepareStop }), /confirmation/);
  await assert.rejects(deleteWorkspace("workspace-1", "workspace-1", f.catalog(), { ...f.dependencies, prepareStop }), /Unreachable/);
  assert.ok(existsSync(f.root)); assert.deepEqual(f.phases, []);
});

test("failed stop preserves files and the journal permits a successful retry", async t => {
  const f = fixture(t);
  await assert.rejects(deleteWorkspace("workspace-1", "workspace-1", f.catalog(), { ...f.dependencies, prepareStop: () => async () => { throw new Error("still running"); } }), /Deletion paused/);
  assert.ok(existsSync(f.root)); assert.equal(f.catalog().workspaceDeletions?.[0]?.phase, "stopping");
  await deleteWorkspace("workspace-1", "workspace-1", f.catalog(), { ...f.dependencies, prepareStop: () => async () => {} });
  assert.ok(!existsSync(f.root));
});

test("retry after interrupted file removal does not attempt to stop deleted runtime records", async t => {
  const f = fixture(t);
  const removing: Catalog = { ...f.catalog(), workspaceDeletions: [{ workspaceId: "workspace-1", phase: "removing" }] };
  rmSync(f.root, { recursive: true }); rmSync(f.runtime, { recursive: true });
  await deleteWorkspace("workspace-1", "workspace-1", removing, { ...f.dependencies, prepareStop: () => { throw new Error("already stopped"); } });
  assert.equal(f.catalog().workspaceDeletions?.[0]?.phase, "deleted");
});

test("a root replaced with a symlink blocks deletion before any terminal stops", async t => {
  const f = fixture(t);
  rmSync(f.root, { recursive: true }); symlinkSync(f.other, f.root, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(deleteWorkspace("workspace-1", "workspace-1", f.catalog(), { ...f.dependencies, prepareStop: () => { throw new Error("must not run"); } }), /symbolic link/);
  assert.equal(readFileSync(join(f.other, "keep.txt"), "utf8"), "keep");
});

test("a browser-only workspace with no terminals or directory can be deleted", async t => {
  const f = fixture(t);
  await deleteWorkspace("empty-workspace", "empty-workspace", f.catalog(), f.dependencies);
  assert.equal(f.catalog().workspaceDeletions?.[0]?.phase, "deleted");
  assert.ok(existsSync(f.root));
});

test('workspace deletion completes an interrupted Kill without reopening a removed runtime', async t => {
  const f = fixture(t);
  const catalog: Catalog = { ...f.catalog(), terminalDeletions: [{ terminalId: 'terminal-1', workspaceId: 'workspace-1', runtimeId: 'runtime-1', phase: 'removing' }] };
  rmSync(f.runtime, { recursive: true });
  await deleteWorkspace('workspace-1', 'workspace-1', catalog, { ...f.dependencies, prepareStop: () => { throw new Error('Already stopped and removed'); } });
  assert.deepEqual(f.catalog().terminals, []);
  assert.equal(f.catalog().terminalDeletions?.[0]?.phase, 'deleted');
  assert.ok(!existsSync(f.root));
});
