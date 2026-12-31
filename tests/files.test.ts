import test from "node:test";
import assert from "node:assert/strict";
import { defaultFileLibrary, rememberFile, sortEntries, validFileName } from "../packages/files/index.ts";
import type { FileEntry } from "../packages/files/index.ts";
test("recent files are unique, ordered by use, and respect the configured limit", () => {
  let state = defaultFileLibrary(); state.preferences.historyLimit = 2;
  state = rememberFile(state, "/a", "a", "2026-01-01");
  state = rememberFile(state, "/b", "b", "2026-01-02");
  state = rememberFile(state, "/a", "a", "2026-01-03");
  assert.deepEqual(state.recent.map(r => r.path), ["/a", "/b"]);
  state = rememberFile(state, "/c", "c", "2026-01-04");
  assert.deepEqual(state.recent.map(r => r.path), ["/c", "/a"]);
  state.preferences.historyLimit = 0;
  assert.deepEqual(rememberFile(state, "/d", "d", "2026-01-05").recent, []);
});
test("file sorting keeps folders first and sorts names naturally in either direction", () => {
  const entries: FileEntry[] = ["file10", "folder", "file2"].map((name, i) => ({ name, path: "/" + name, kind: name === "folder" ? "directory" : "file", size: i, modifiedAt: "2026-01-01" }));
  assert.deepEqual(sortEntries(entries, "name").map(e => e.name), ["folder", "file2", "file10"]);
  assert.deepEqual(sortEntries(entries, "name", true).map(e => e.name), ["folder", "file10", "file2"]);
  assert.deepEqual(entries.map(e => e.name), ["file10", "folder", "file2"]);
});
test("names cannot escape their destination directory", () => {
  for (const name of ["", " ", ".", "..", "../escape", "/absolute", "x\\y", "bad\0", "line\n", "é".repeat(128)]) assert.throws(() => validFileName(name));
  assert.equal(validFileName("My project – notes.md"), "My project – notes.md");
});
