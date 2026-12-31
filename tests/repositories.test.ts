import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultRepositoryLibrary, defaultTools, graphRows, objectId, parseCommits, parseRawChanges, parseRepositoryWindowId, repositoryWindowId, validateTools } from "../packages/repositories/index.ts";
import type { GitCommit } from "../packages/repositories/index.ts";
import { RepositoryLibraries } from "../apps/host/repos/library.ts";
import { RepositoryToolViews } from "../apps/web/src/repos/tools.ts";
import { parseRemotes, repositoryProjectName, parseRepositoryStatus } from "../packages/repositories/index.ts";
import { repositoryStatusSummary } from "../apps/web/src/repos/statusSummary.ts";

test("repository sidebar summarizes clean, changed and diverged tracking state", () => {
  assert.equal(repositoryStatusSummary(parseRepositoryStatus("## main...origin/main\0")).text, "main · Clean");
  const changed = repositoryStatusSummary(parseRepositoryStatus("## topic...origin/topic [ahead 2, behind 1]\0 M file\0"));
  assert.equal(changed.text, "topic · 1 change · ↑2 ↓1"); assert.equal(changed.tone, "changed");
  assert.equal(repositoryStatusSummary(parseRepositoryStatus("## main\0")).text, "main · Clean · No upstream");
});

test("repository sidebar distinguishes conflicts, unborn, detached and missing upstream states", () => {
  const conflicts = repositoryStatusSummary(parseRepositoryStatus("## main...origin/main\0AA conflict\0"));
  assert.equal(conflicts.tone, "conflict"); assert.match(conflicts.text, /Conflicts/);
  assert.equal(repositoryStatusSummary(parseRepositoryStatus("## No commits yet on main\0")).text, "main · No commits · Clean");
  assert.equal(repositoryStatusSummary(parseRepositoryStatus("## HEAD (no branch)\0")).text, "Detached HEAD · Clean");
  assert.equal(repositoryStatusSummary(parseRepositoryStatus("## main...origin/main [gone]\0")).text, "main · Clean · Upstream gone");
});

test("remote project names prefer origin and URL credentials are hidden", () => {
  const remotes = parseRemotes("remote.upstream.url\ngit@github.com:other/upstream.git\0remote.origin.url\nhttps://user:secret@github.com/dkosawa/viffr.git?token=secret#fragment\0remote.origin.pushurl\nssh://git@example.com/team/viffr.git\0");
  assert.equal(repositoryProjectName(remotes, "source"), "viffr");
  assert.equal(remotes[1]?.url, "https://github.com/dkosawa/viffr.git");
  assert.equal(remotes[2]?.kind, "push");
  assert.equal(repositoryProjectName([], "local-project"), "local-project");
  assert.equal(repositoryProjectName(remotes.slice(0, 1), "source"), "upstream");
  assert.throws(() => parseRemotes("broken\0"), /Invalid/);
});

test("status preserves branch tracking and rename paths while bounding large lists", () => {
  const status = parseRepositoryStatus("## main...origin/main [ahead 2, behind 1]\0 M changed.txt\0R  new\tname.txt\0old\nname.txt\0?? new-dir/\0");
  assert.equal(status.branch, "main...origin/main [ahead 2, behind 1]");
  assert.deepEqual(status.changes[1], { status: "R ", path: "new\tname.txt", oldPath: "old\nname.txt" });
  assert.equal(status.total, 3);
  assert.equal(parseRepositoryStatus("## No commits yet on main\0").total, 0);
  const large = parseRepositoryStatus("## HEAD (no branch)\0" + "?? file\0".repeat(501));
  assert.equal(large.changes.length, 500); assert.equal(large.total, 501); assert.equal(large.truncated, true);
  assert.throws(() => parseRepositoryStatus("## main\0R  new\0"), /Incomplete/);
});

const a = "a".repeat(40), b = "b".repeat(40), zero = "0".repeat(40);
test("Git raw records preserve unusual filenames and rename pairs", () => {
  const raw = `:100644 100644 ${a} ${b} M\0tab\tline\nfile.txt\0:100644 100644 ${a} ${a} R100\0old name\0new name\0:000000 100644 ${zero} ${b} A\0added\0`;
  const changes = parseRawChanges(raw);
  assert.equal(changes[0]?.path, "tab\tline\nfile.txt");
  assert.equal(changes[1]?.oldPath, "old name"); assert.equal(changes[1]?.path, "new name");
  assert.equal(changes[2]?.oldMode, "000000");
  assert.throws(() => parseRawChanges(raw.slice(0, -1)), /Incomplete/);
  assert.throws(() => parseRawChanges(`:100644 100644 ${a} ${b} R100\0old\0`));
});
test("commit metadata and messages are framed independently of spaces, tabs and newlines", () => {
  const raw = `${a}\0${b}\0Author Name\x002026-01-01T12:00:00+00:00\0Subject\0HEAD -> main\0Subject\n\nBody\n\0\n`;
  const commits = parseCommits(raw, true);
  assert.equal(commits[0]?.message, "Subject\n\nBody\n");
  assert.deepEqual(commits[0]?.parents, [b]);
  assert.throws(() => objectId("HEAD; command"));
  assert.throws(() => objectId("--output=file"));
  assert.equal(objectId("f".repeat(64)).length, 64);
  assert.deepEqual(parseCommits(""), []);
});
test("graph lanes express branch splits, merge convergence and disconnected roots", () => {
  const commit = (id: string, parents: string[]): GitCommit => ({ id, parents, author: "a", date: "", subject: "", refs: "" });
  const rows = graphRows([commit("merge", ["left", "right"]), commit("left", ["root"]), commit("right", ["root"]), commit("root", []), commit("unrelated", [])]);
  assert.equal(rows[0]?.edges.filter(edge => edge.parent).length, 2);
  assert.equal(rows[1]?.lanes, 2);
  assert.ok(rows[2]?.edges.some(edge => edge.parent && edge.to === 0));
  assert.equal(rows[3]?.incoming, true);
  assert.equal(rows[4]?.incoming, false);
  assert.ok(rows.every(row => row.edges.every(edge => edge.to >= 0 && edge.from >= 0)));
});
test("tool settings validate schemas, defaults and unknown extensions without sharing mutable defaults", () => {
  const tools = defaultTools(); tools["git-history"]!.options.pageSize = 50;
  assert.equal(defaultTools()["git-history"]!.options.pageSize, 100);
  assert.equal(validateTools(tools)["git-history"]!.options.pageSize, 50);
  assert.throws(() => validateTools({ script: { enabled: true, options: {} } }), /Unknown/);
  tools["git-history"]!.options.pageSize = 999;
  assert.throws(() => validateTools(tools), /Invalid setting/);
  assert.throws(() => validateTools({ "git-history": { enabled: true, options: { shell: true } } }));
  assert.deepEqual(validateTools({}), defaultTools());
});
test("tool registration is lazy and cannot override another tool", () => {
  const registry = new RepositoryToolViews(); let loaded = false;
  const load = async () => { loaded = true; return { default: () => null }; };
  registry.register("git-history", load);
  assert.ok(registry.get("git-history")); assert.equal(loaded, false);
  assert.throws(() => registry.register("git-history", load), /Duplicate/);
  assert.throws(() => registry.register("unregistered", load), /definition/);
  assert.deepEqual(parseRepositoryWindowId(repositoryWindowId("repo-1", "git-history")), { repoId: "repo-1", toolId: "git-history" });
  assert.equal(parseRepositoryWindowId("host-file:/tmp/file"), null);
});
test("repository settings persist per workspace and reject stale writers or corrupt stored data", t => {
  const root = mkdtempSync(join(tmpdir(), "repo-library-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new RepositoryLibraries(root), initial = defaultRepositoryLibrary();
  const saved = store.save("workspace-1", initial, 0);
  assert.equal(new RepositoryLibraries(root).load("workspace-1").revision, saved.revision);
  assert.equal(store.load("workspace-2").revision, 0);
  assert.throws(() => store.save("workspace-1", initial, 0), /another view/);
  assert.throws(() => store.load("../escape"));
  const file = join(root, "repo-state", "workspace-1.json");
  for (const invalid of ["null", "{bad", JSON.stringify({ ...initial, version: 2 }), JSON.stringify({ ...initial, repositories: [{ id: "a", name: "x", path: "relative" }] })]) {
    writeFileSync(file, invalid); assert.throws(() => store.load("workspace-1"));
    assert.equal(readFileSync(file, "utf8"), invalid);
  }
});
