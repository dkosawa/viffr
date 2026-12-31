import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promptFromSnapshot, TerminalPrompts } from "../../apps/host/terminal-prompts.ts";
import type { TerminalUpdate } from "../../packages/sessions/index.ts";

const snapshot = (text: string): TerminalUpdate => ({ version: 1, runtimeId: "runtime-1", sequence: 1, state: "running", control: true, cols: 100, rows: 28, snapshot: text });
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "terminal-prompts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "runtimes", "runtime-1"); mkdirSync(directory, { recursive: true });
  const store = new TerminalPrompts(root);
  const request = { runtimeId: "runtime-1", commandId: "command-1", profile: "codex" as const, data: "\r", capture: true,
    snapshot: async () => snapshot("› Fix this bug"), send: async () => ({}) };
  return { root, directory, store, request };
}

test("ANSI edits are resolved before capture and concealed text is not saved", async () => {
  assert.equal((await promptFromSnapshot("codex", snapshot("› Fix wrong\x1b[5D\x1b[Kright")))?.text, "Fix right");
  assert.equal(await promptFromSnapshot("shell", snapshot("$ \x1b[8msecret\x1b[0m")), null);
  assert.equal((await promptFromSnapshot("claude", snapshot("\x1b[32m❯\x1b[0m Review code")))?.text, "Review code");
  assert.equal((await promptFromSnapshot("antigravity", snapshot("> Review code")))?.text, "Review code");
  assert.equal(await promptFromSnapshot("antigravity", snapshot("Select login method:\r\n > 1. Continue with Google")), null);
  assert.equal(await promptFromSnapshot("antigravity", snapshot("Enter authorization code:\r\n> private")), null);
});
test("Codex captures an exact-width draft above a blank caret row without capturing unrelated or concealed text", async () => {
  const text = "Okay, just commit everything and push, please.";
  const capture = (draft: string) => promptFromSnapshot("codex", {
    ...snapshot("› " + draft + "\r\n\x1b[2C"), cols: 49,
  });
  assert.equal((await capture(text))?.text, text);
  assert.equal(await capture(text.slice(1)), null);
  assert.equal(await capture("\x1b[8m" + text + "\x1b[0m"), null);
});
test("only accepted Enter persists a prompt and a fresh host instance can read it", async t => {
  const { root, store, request } = fixture(t);
  const events: string[] = [];
  await store.write({ ...request, snapshot: async () => { events.push("snapshot"); return request.snapshot(); }, send: async () => {
    events.push("send"); assert.equal(store.read("runtime-1"), null);
  } });
  assert.deepEqual(events, ["snapshot", "send"]);
  assert.equal(new TerminalPrompts(root).read("runtime-1")?.text, "Fix this bug");
  await assert.rejects(store.write({ ...request, commandId: "command-2", snapshot: async () => snapshot("› Rejected edit"), send: async () => { throw new Error("lease lost"); } }), /lease lost/);
  assert.equal(store.read("runtime-1")?.text, "Fix this bug");
});
test("a repeated command preserves the original captured prompt", async t => {
  const { store, request } = fixture(t);
  await store.write(request);
  const original = store.read("runtime-1");
  await store.write({ ...request, snapshot: async () => { throw new Error("must not inspect post-submit output"); } });
  assert.deepEqual(store.read("runtime-1"), original);
});
test("typing, bracketed paste, Shift-Enter and automation input do not replace the last prompt", async t => {
  const { store, request } = fixture(t);
  await store.write(request);
  for (const data of ["new draft", "\x1b[200~multi\nline\x1b[201~", "\x1b[13;2u", "\n"]) {
    await store.write({ ...request, commandId: "next-command", data, snapshot: async () => { throw new Error("not a submission"); } });
  }
  await store.write({ ...request, commandId: "automated", capture: false });
  assert.equal(store.read("runtime-1")?.text, "Fix this bug");
});
test("capture and disk failures do not resend or block accepted input", async t => {
  const { store, request, directory } = fixture(t);
  let sends = 0;
  const failedRead = await store.write({ ...request, snapshot: async () => { throw new Error("no snapshot"); }, send: async () => { sends++; } });
  assert.match(failedRead.promptWarning ?? "", /could not be captured/); assert.equal(sends, 1);
  rmSync(directory, { recursive: true });
  const failedSave = await store.write({ ...request, send: async () => { sends++; } });
  assert.match(failedSave.promptWarning ?? "", /could not be saved/); assert.equal(sends, 2);
});
test("corrupt saved prompt data stays intact while input continues", async t => {
  const { store, request, directory } = fixture(t);
  const path = join(directory, "last-prompt.json"); writeFileSync(path, "broken");
  let sent = false;
  const result = await store.write({ ...request, send: async () => { sent = true; } });
  assert.ok(sent); assert.ok(result.promptWarning);
  assert.equal(readFileSync(path, "utf8"), "broken");
});

test("a collapsed paste is saved in full, and pastes from an earlier or abandoned draft are not", async t => {
  const { store, request } = fixture(t);
  const paste = (text: string) => store.write({ ...request, commandId: "paste-" + text.length, data: `\x1b[200~${text}\x1b[201~` });
  const enter = (commandId: string) => store.write({ ...request, commandId, snapshot: async () => snapshot("› [Pasted text #1 +3 lines]") });
  await paste("first\nlong\npaste"); await enter("one");
  assert.equal(store.read("runtime-1")?.text, "first\nlong\npaste");
  await enter("two");
  assert.equal(store.read("runtime-1")?.text, "[Pasted text #1 +3 lines]");
  await paste("abandoned draft"); await store.write({ ...request, commandId: "cancel", data: "\x03" }); await enter("three");
  assert.equal(store.read("runtime-1")?.text, "[Pasted text #1 +3 lines]");
});

test("Grok captures wrapped visible text inside its box and skips credentials and menus", async () => {
  const box = "  ╭────────────────────╮\r\n  │ ❯ Review the       │\r\n  │   code\x1b7           │\r\n  ╰──── Auto ──────────╯\x1b8";
  assert.equal((await promptFromSnapshot("grok", snapshot(box)))?.text, "Review the code");
  assert.equal(await promptFromSnapshot("grok", snapshot("Enter your xAI API key\r\n" + box)), null);
  assert.equal(await promptFromSnapshot("grok", snapshot("Choose a sign-in method\r\n▶ Sign in with Grok")), null);
});
