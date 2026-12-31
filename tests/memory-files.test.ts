import test from "node:test";
import assert from "node:assert/strict";
import { MemoryFiles } from "../packages/memory-files/index.ts";
function create(writable = true) {
  return new MemoryFiles([{ file: { id: "a", name: "a.txt", path: "/a.txt", mime: "text/plain", kind: "text", size: 1, revision: "memory-1", writable }, bytes: new Uint8Array([65]) }]);
}
test("saving produces a new revision and preserves bytes", async () => {
  const files = create();
  const saved = await files.write("a", new Uint8Array([66, 67]), "memory-1");
  assert.notEqual(saved.revision, "memory-1");
  assert.equal(saved.size, 2);
  assert.deepEqual([...(await files.read("a")).bytes], [66, 67]);
});
test("stale writes are rejected without replacing newer content", async () => {
  const files = create();
  await files.write("a", new Uint8Array([66]), "memory-1");
  await assert.rejects(files.write("a", new Uint8Array([67]), "memory-1"), /Revision conflict/);
  assert.equal((await files.read("a")).bytes[0], 66);
});
test("concurrent writes cannot both consume the same revision", async () => {
  const files = create();
  const results = await Promise.allSettled([files.write("a", new Uint8Array([66]), "memory-1"), files.write("a", new Uint8Array([67]), "memory-1")]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
});
test("read-only files reject mutations", async () => {
  await assert.rejects(create(false).write("a", new Uint8Array(), "memory-1"), /read-only/);
});
test("read results cannot mutate stored bytes or metadata", async () => {
  const files = create();
  const snapshot = await files.read("a");
  snapshot.bytes[0] = 99; snapshot.file.writable = false;
  assert.equal((await files.read("a")).bytes[0], 65);
  assert.equal((await files.read("a")).file.writable, true);
});
test("missing files and cancelled requests fail explicitly", async () => {
  const files = create();
  await assert.rejects(files.read("missing"), /not found/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(files.read("a", controller.signal), { name: "AbortError" });
});
