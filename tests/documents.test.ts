import test from "node:test";
import assert from "node:assert/strict";
import { DocumentSession, DraftJournal } from "../packages/documents/index.ts";
import type { Draft, DraftStorage } from "../packages/documents/index.ts";
import { MemoryFiles } from "../packages/memory-files/index.ts";
import type { FileAccess, FileDescriptor, FileSnapshot } from "../packages/contracts/index.ts";
import { languageForPath, modelPath } from "../apps/web/src/extensions/language.ts";

class Storage implements DraftStorage {
  data = new Map<string, string>();
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, value); }
  removeItem(key: string) { this.data.delete(key); }
}
const file: FileDescriptor = { id: "/a.txt", path: "/a.txt", name: "a.txt", mime: "text/plain", kind: "text", revision: "1", writable: true, size: 8 };
const snapshot = (text: string, descriptor = file): FileSnapshot => ({ file: descriptor, bytes: new TextEncoder().encode(text) });
const draft: Draft = { version: 1, text: "unsaved", baseText: "original", revision: "1", bom: false };
function fixture(text = "original") {
  const storage = new Storage(), access = new MemoryFiles([snapshot(text)]);
  const journal = () => new DraftJournal(storage, "workspace-1", file.id);
  return { storage, access, journal, doc: new DocumentSession(file, access, journal()) };
}
async function external(access: FileAccess, text: string) {
  const previous = await access.read(file.id);
  return access.write(file.id, new TextEncoder().encode(text), previous.file.revision);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test("a draft recovers after closing and reopening, and is removed after a save", async () => {
  const { doc, access, journal, storage } = fixture();
  await doc.load(); doc.edit("my draft"); assert.equal(doc.flush(), true);
  const reopened = new DocumentSession(file, access, journal()); await reopened.load();
  assert.equal(reopened.getSnapshot().text, "my draft"); assert.equal(reopened.getSnapshot().dirty, true);
  await reopened.save(); assert.equal(reopened.getSnapshot().dirty, false);
  assert.equal(new TextDecoder().decode((await access.read(file.id)).bytes), "my draft");
  assert.equal(storage.data.size, 0);
});
test("undoing edits clears the recovery draft without writing the file", async () => {
  const { doc, access, storage } = fixture();
  await doc.load(); doc.edit("edit"); doc.flush(); doc.edit("original"); doc.flush();
  assert.equal(doc.getSnapshot().dirty, false); assert.equal(storage.data.size, 0);
  assert.equal((await access.read(file.id)).file.revision, "1");
});
test("clean documents reload external edits; dirty documents compare without overwriting either side", async () => {
  const { doc, access } = fixture(); await doc.load();
  await external(access, "AI edit"); await doc.refresh(); assert.equal(doc.getSnapshot().text, "AI edit");
  doc.edit("user edit"); await external(access, "another AI edit"); await doc.refresh();
  assert.equal(doc.getSnapshot().text, "user edit"); assert.equal(doc.getSnapshot().conflict?.text, "another AI edit");
  await doc.save(); assert.equal(new TextDecoder().decode((await access.read(file.id)).bytes), "another AI edit");
  doc.resolveConflict(true); assert.equal(doc.getSnapshot().dirty, true); await doc.save();
  assert.equal(new TextDecoder().decode((await access.read(file.id)).bytes), "user edit");
});
test("using the disk version explicitly discards and clears a conflicting draft", async () => {
  const { doc, access, storage } = fixture(); await doc.load(); doc.edit("draft"); doc.flush();
  await external(access, "disk"); await doc.refresh(); doc.resolveConflict(false);
  assert.equal(doc.getSnapshot().text, "disk"); assert.equal(doc.getSnapshot().dirty, false); assert.equal(storage.data.size, 0);
});
test("recovering a draft after disk changes produces a conflict", async () => {
  const { doc, access, journal } = fixture(); await doc.load(); doc.edit("draft"); doc.flush(); await external(access, "disk");
  const reopened = new DocumentSession(file, access, journal()); await reopened.load();
  assert.equal(reopened.getSnapshot().text, "draft"); assert.equal(reopened.getSnapshot().conflict?.text, "disk");
});
test("a matching disk version marks a recovered draft clean", async () => {
  const { doc, access, journal } = fixture(); await doc.load(); doc.edit("draft"); doc.flush(); await external(access, "draft");
  const reopened = new DocumentSession(file, access, journal()); await reopened.load();
  assert.equal(reopened.getSnapshot().dirty, false); assert.equal(reopened.getSnapshot().conflict, null);
});
test("draft text remains available when the file is missing or the host is offline", async () => {
  const { doc, access, journal } = fixture(); await doc.load(); doc.edit("precious work"); doc.flush();
  const offline: FileAccess = { read: async () => { throw new Error("Host offline"); }, write: access.write.bind(access) };
  const recovered = new DocumentSession(file, offline, journal()); await recovered.load();
  assert.equal(recovered.getSnapshot().ready, true); assert.equal(recovered.getSnapshot().text, "precious work");
  assert.match(recovered.getSnapshot().error, /offline/);
});
test("edits made while a save is pending stay dirty and recoverable", async () => {
  const { access, journal } = fixture(); const gate = deferred<void>(); let writes = 0;
  const slow: FileAccess = { read: access.read.bind(access), write: async (...args) => { writes++; await gate.promise; return access.write(...args); } };
  const doc = new DocumentSession(file, slow, journal()); await doc.load(); doc.edit("first");
  const pending = doc.save(); doc.edit("second"); await doc.save(); gate.resolve(); await pending;
  assert.equal(writes, 1); assert.equal(doc.getSnapshot().baseText, "first"); assert.equal(doc.getSnapshot().text, "second");
  assert.equal(doc.getSnapshot().dirty, true); assert.equal(journal().load()?.text, "second");
});
test("an older poll cannot replace the document after a successful save", async () => {
  const { access, journal } = fixture(); const gate = deferred<FileSnapshot>(); let slow = false;
  const adapter: FileAccess = { read: (...args) => slow ? gate.promise : access.read(...args), write: access.write.bind(access) };
  const doc = new DocumentSession(file, adapter, journal()); await doc.load();
  slow = true; const poll = doc.refresh(); doc.edit("saved"); await doc.save();
  gate.resolve(snapshot("stale poll", { ...file, revision: "stale" })); await poll;
  assert.equal(doc.getSnapshot().text, "saved"); assert.equal(doc.getSnapshot().dirty, false);
});
test("a save racing an external edit fails, keeps the draft, and exposes the disk version", async () => {
  const { doc, access } = fixture(); await doc.load(); doc.edit("mine"); await external(access, "theirs");
  await doc.save(); assert.equal(doc.getSnapshot().text, "mine"); assert.equal(doc.getSnapshot().conflict?.text, "theirs");
});
test("a failed write remains visible even if the following disk read succeeds", async () => {
  const { access, journal } = fixture();
  const adapter: FileAccess = { read: access.read.bind(access), write: async () => { throw new Error("Disk full"); } };
  const doc = new DocumentSession(file, adapter, journal()); await doc.load(); doc.edit("mine"); await doc.save();
  await doc.refresh();
  assert.match(doc.getSnapshot().error, /Disk full/); assert.equal(doc.getSnapshot().dirty, true);
});
test("UTF-8 BOM, CRLF, and Unicode survive saves", async () => {
  const { doc, access } = fixture("\ufeffhéllo\r\nworld\r\n"); await doc.load();
  assert.equal(doc.getSnapshot().bom, true); assert.equal(doc.getSnapshot().text, "héllo\r\nworld\r\n");
  doc.edit("héllo\r\n🌍\r\n"); await doc.save();
  assert.deepEqual((await access.read(file.id)).bytes, new TextEncoder().encode("\ufeffhéllo\r\n🌍\r\n"));
});
test("read-only files and binary replacements cannot be saved as editable text", async () => {
  const storage = new Storage(); let writes = 0;
  const adapter: FileAccess = { read: async () => snapshot("locked", { ...file, writable: false }), write: async () => { writes++; return file; } };
  const doc = new DocumentSession(file, adapter, new DraftJournal(storage, "w", file.id)); await doc.load(); doc.edit("change"); await doc.save(); assert.equal(writes, 0);
  const binary = new DocumentSession(file, { ...adapter, read: async () => ({ file: { ...file, kind: "binary" }, bytes: new Uint8Array([0, 1]) }) }, new DraftJournal(storage, "b", file.id));
  await binary.load(); assert.equal(binary.getSnapshot().ready, false); assert.match(binary.getSnapshot().error, /hex viewer/);
});
test("aborted loads do not replace the active document", async () => {
  const { access, journal } = fixture(); const gate = deferred<FileSnapshot>();
  const doc = new DocumentSession(file, { read: () => gate.promise, write: access.write.bind(access) }, journal());
  const controller = new AbortController(); const pending = doc.load(controller.signal); controller.abort();
  gate.resolve(snapshot("late")); await pending; assert.equal(doc.getSnapshot().ready, false);
});
test("drafts are scoped by workspace and path", () => {
  const storage = new Storage(), first = new DraftJournal(storage, "w1", "/a"); first.load(); first.save(draft);
  assert.equal(new DraftJournal(storage, "w2", "/a").load(), null);
  assert.equal(new DraftJournal(storage, "w1", "/b").load(), null);
});
test("competing tabs do not overwrite or delete each other's drafts", () => {
  const storage = new Storage(), first = new DraftJournal(storage, "w", "/a"), second = new DraftJournal(storage, "w", "/a");
  first.load(); second.load(); first.save(draft);
  assert.throws(() => second.save({ ...draft, text: "other" }), /another tab/);
  assert.throws(() => second.save(null), /another tab/);
  assert.equal(new DraftJournal(storage, "w", "/a").load()?.text, "unsaved");
});
test("unknown draft formats are preserved and storage failures are reported", async () => {
  const { storage, journal, doc } = fixture(); const j = journal(); j.load(); j.save(draft);
  const key = [...storage.data.keys()][0]!; storage.setItem(key, '{"version":99}');
  await doc.load(); doc.edit("new"); assert.equal(doc.flush(), false); assert.equal(storage.getItem(key), '{"version":99}');
  const f = fixture(); await f.doc.load(); f.doc.edit("new"); f.storage.setItem = () => { throw new Error("Quota exceeded"); };
  assert.equal(f.doc.flush(), false); assert.match(f.doc.getSnapshot().recoveryError, /Quota/);
});
test("language detection handles source files, Markdown, dotfiles and unknown extensions", () => {
  for (const [path, language] of [["/src/main.tsx", "typescript"], ["/README.MARKDOWN", "markdown"], ["/app.py", "python"], ["/.bashrc", "shell"], ["/.env.local", "ini"], ["/Dockerfile.prod", "dockerfile"], ["/thing.custom", "plaintext"]]) assert.equal(languageForPath(path!), language);
});
test("model paths isolate workspaces while preserving extensions and sibling import paths", () => {
  assert.equal(modelPath("/src/main.tsx", "host/project"), "/host%2Fproject/src/main.tsx");
  assert.notEqual(modelPath("/src/main.tsx", "one"), modelPath("/src/main.tsx", "two"));
  assert.equal(new URL("./other.ts", `workspace-file:${modelPath("/src/main.tsx", "one")}`).pathname, modelPath("/src/other.ts", "one"));
});
test("discarding edits restores the disk text and removes the recovery draft, as after Save as", async () => {
  const { doc, journal } = fixture(); await doc.load();
  doc.edit("moved elsewhere"); doc.flush();
  assert.equal(journal().load()?.text, "moved elsewhere");
  doc.discardEdits();
  assert.equal(doc.getSnapshot().text, "original"); assert.equal(doc.getSnapshot().dirty, false);
  assert.equal(journal().load(), null);
});
