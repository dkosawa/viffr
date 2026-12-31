import test from "node:test";
import assert from "node:assert/strict";
import { FileHandlerRegistry } from "../packages/file-handlers/index.ts";
import type { FileHandler } from "../packages/file-handlers/index.ts";
import type { FileDescriptor } from "../packages/contracts/index.ts";

const file: FileDescriptor = { id: "a", name: "README.MD", path: "/README.MD", kind: "text", mime: "text/markdown", revision: "1", size: 12, writable: true };
const handler = (id: string, priority = 0): FileHandler<string> => ({ id, title: id, priority,
  matches: [{ kind: "text" }], capabilities: ["view"], load: async () => id });

test("specific handler wins while other compatible viewers remain available", () => {
  const registry = new FileHandlerRegistry<string>();
  registry.register(handler("text", 10));
  registry.register({ ...handler("markdown", 20), matches: [{ extension: ".md", kind: "text" }] });
  assert.equal(registry.select(file)?.id, "markdown");
  assert.deepEqual(registry.candidates(file).map(item => item.id), ["markdown", "text"]);
});
test("user preference wins over priority only when compatible", () => {
  const registry = new FileHandlerRegistry<string>();
  registry.register(handler("text", 10));
  registry.register({ ...handler("binary", 20), matches: [{ kind: "binary" }] });
  registry.register(handler("alternate", 30));
  assert.equal(registry.select(file, "text")?.id, "text");
  assert.equal(registry.select(file, "binary")?.id, "alternate");
});
test("extension and content kind in a rule must both match", () => {
  const registry = new FileHandlerRegistry<string>();
  registry.register({ ...handler("markdown"), matches: [{ extension: ".md", kind: "text" }] });
  assert.equal(registry.select({ ...file, kind: "binary" }), undefined);
});
test("matching does not load viewer code", () => {
  let loaded = false;
  const registry = new FileHandlerRegistry<string>();
  registry.register({ ...handler("text"), load: async () => { loaded = true; return "text"; } });
  registry.select(file);
  assert.equal(loaded, false);
});
test("duplicate IDs fail explicitly", () => {
  const registry = new FileHandlerRegistry<string>();
  registry.register(handler("text"));
  assert.throws(() => registry.register(handler("text")), /Duplicate/);
});
test("unsupported files have no implicit text fallback", () => {
  const registry = new FileHandlerRegistry<string>();
  registry.register(handler("text"));
  assert.equal(registry.select({ ...file, kind: "binary" }), undefined);
});
test("ties are deterministic rather than registration-order dependent", () => {
  const registry = new FileHandlerRegistry<string>();
  registry.register(handler("z")); registry.register(handler("a"));
  assert.equal(registry.select(file)?.id, "a");
});
test("caller mutation cannot change registered rules", () => {
  const registry = new FileHandlerRegistry<string>();
  const contribution = handler("text");
  registry.register(contribution);
  contribution.matches[0]!.kind = "binary";
  assert.equal(registry.select(file)?.id, "text");
});
