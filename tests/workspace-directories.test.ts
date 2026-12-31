import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { WorkspaceDirectories } from "../apps/host/workspace-directories.ts";
import { workspaceDirectoryName } from "../packages/workspaces/index.ts";
import { parseCreate } from "../packages/sessions/index.ts";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "workspace-directories-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, directories: new WorkspaceDirectories(root) };
}

test("directory names are readable, normalized single path components", () => {
  for (const [name, expected] of [
    ["  My API Project!  ", "my-api-project"], ["Café & Déjà Vu", "cafe-deja-vu"],
    ["../My\\Project//", "my-project"], ["开发 项目", "开发-项目"],
    ["🚀 !!!", "workspace"], ["NUL", "nul-workspace"], ["A__B...C", "a-b-c"],
  ]) assert.equal(workspaceDirectoryName(name!), expected);
  assert.equal(workspaceDirectoryName("a".repeat(80)), "a".repeat(60));
  assert.ok(Buffer.byteLength(workspaceDirectoryName("𐐀".repeat(80))) <= 240);
});

test("host persists a name-based path across restarts, retries and name changes", t => {
  const { root, directories } = fixture(t);
  assert.equal(directories.find("id-1"), "");
  const path = directories.ensure("id-1", "My API Project");
  assert.equal(path, join(root, "workspaces", "my-api-project"));
  writeFileSync(join(path, "work.txt"), "keep me");
  const restarted = new WorkspaceDirectories(root);
  assert.equal(restarted.find("id-1"), path);
  assert.equal(restarted.ensure("id-1", "Renamed Project"), path);
  assert.equal(readFileSync(join(path, "work.txt"), "utf8"), "keep me");
});

test("normalized collisions get numbered suffixes and never adopt existing files or symlinks", t => {
  const { root, directories } = fixture(t);
  const parent = join(root, "workspaces"); mkdirSync(parent);
  mkdirSync(join(parent, "my-project"));
  writeFileSync(join(parent, "my-project-2"), "unrelated");
  symlinkSync(root, join(parent, "my-project-3"), process.platform === "win32" ? "junction" : "dir");
  assert.equal(basename(directories.ensure("id-1", "My Project")), "my-project-4");
  assert.equal(basename(new WorkspaceDirectories(root).ensure("id-2", "My_Project")), "my-project-5");
  assert.equal(readFileSync(join(parent, "my-project-2"), "utf8"), "unrelated");
});

test("pre-upgrade directories and their contents stay in place", t => {
  const { root, directories } = fixture(t);
  const legacy = join(root, "workspaces", "old-id"); mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, "notes.md"), "saved work");
  assert.equal(directories.find("old-id"), legacy);
  assert.equal(directories.ensure("old-id", "New readable name"), legacy);
  assert.equal(directories.ensure("old-id"), legacy); // Older clients still work.
  assert.equal(readFileSync(join(legacy, "notes.md"), "utf8"), "saved work");
  assert.deepEqual(readdirSync(join(root, "workspaces")), ["old-id"]);
});

test("a workspace ID matching another workspace's slug cannot claim its files", t => {
  const { directories } = fixture(t);
  const first = directories.ensure("id-1", "Other ID");
  assert.equal(directories.find("other-id"), "");
  const second = directories.ensure("other-id", "Other ID");
  assert.notEqual(first, second);
  assert.equal(basename(second), "other-id-2");
});

test("missing or replaced saved roots fail instead of silently creating empty workspaces", t => {
  const { root, directories } = fixture(t);
  const path = directories.ensure("id-1", "Project");
  rmSync(path, { recursive: true });
  assert.throws(() => directories.ensure("id-1", "Project"), /missing/);
  symlinkSync(root, path, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => directories.ensure("id-1", "Project"), /symbolic link/);
});

test("invalid saved mappings are preserved, including traversal and duplicate ownership", t => {
  const { root, directories } = fixture(t);
  const catalog = join(root, "workspace-directories.json");
  for (const raw of ["null", "{broken", '{"version":2,"directories":[]}',
    JSON.stringify({ version: 1, directories: [{ workspaceId: "id-1", directory: "../outside" }] }),
    JSON.stringify({ version: 1, directories: [{ workspaceId: "id-1", directory: "project" }, { workspaceId: "id-2", directory: "project" }] }),
  ]) {
    writeFileSync(catalog, raw);
    assert.throws(() => directories.ensure("id-3", "Other project"), /preserved/);
    assert.equal(readFileSync(catalog, "utf8"), raw);
  }
});

test("new directories require a name and reject invalid identities before writing", t => {
  const { root, directories } = fixture(t);
  assert.throws(() => directories.ensure("id-1"), /Refresh/);
  assert.throws(() => directories.ensure("../outside", "Project"), /resource ID/);
  assert.throws(() => directories.ensure("id-1", "\n"), /Names/);
  assert.deepEqual(readdirSync(root), []);
  const input = { requestId: "request-1", workspaceId: "id-1", profile: "shell" };
  assert.equal(parseCreate({ ...input, workspaceName: "  My Project  " }).workspaceName, "My Project");
  for (const name of ["", "a\nb", "a".repeat(81), 1]) assert.throws(() => parseCreate({ ...input, workspaceName: name }), /Names/);
  assert.equal(parseCreate(input).workspaceName, undefined);
});
