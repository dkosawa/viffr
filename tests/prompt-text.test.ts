import test from "node:test";
import assert from "node:assert/strict";
import { visiblePrompt } from "../apps/host/prompt-text.ts";
import type { PromptLine } from "../apps/host/prompt-text.ts";
const line = (text: string, wrapped = false): PromptLine => ({ text, wrapped });

test("visible shell, Codex and Claude input excludes prompt decorations and surrounding output", () => {
  assert.equal(visiblePrompt("shell", [line("old output"), line("user@host:~/project$ npm run test")], 1)?.text, "npm run test");
  assert.equal(visiblePrompt("codex", [line("Previous reply"), line("› Fix the failing tests"), line("  ? for shortcuts")], 1, 10)?.text, "Fix the failing tests");
  assert.equal(visiblePrompt("claude", [line("──────────────────"), line("❯ Review this code"), line("──────────────────")], 1, 10)?.text, "Review this code");
});
test("wrapped and multiline input is retained while editing an earlier line", () => {
  assert.equal(visiblePrompt("shell", [line("$ echo long"), line("er command", true)], 1)?.text, "echo longer command");
  assert.equal(visiblePrompt("codex", [line("› First line"), line("  Second line"), line("  Third line"), line("")], 1, 8)?.text, "First line\nSecond line\nThird line");
  assert.equal(visiblePrompt("shell", [line("$ for i in a b; do"), line("> echo $i"), line("> done")], 2)?.text, "for i in a b; do\necho $i\ndone");
});
test("hidden fields, empty prompts, suggestions, and unrelated cursor positions are not captured", () => {
  assert.equal(visiblePrompt("shell", [line("Password: ")], 0), null);
  assert.equal(visiblePrompt("codex", [line("› Secret"), { ...line("  concealed"), hidden: true }], 1), null);
  assert.equal(visiblePrompt("shell", [line("$ ")], 0), null);
  assert.equal(visiblePrompt("codex", [line("› Explain this codebase")], 0, 2), null);
  assert.equal(visiblePrompt("codex", [line("› Previous prompt"), line("Working…"), line("1. Approve")], 2), null);
  assert.equal(visiblePrompt("shell", [line("$ old command"), line("Enter password:")], 1), null);
});
test("captured prompts have a size limit and identify collapsed paste placeholders", () => {
  const result = visiblePrompt("codex", [line(`› ${"a".repeat(17000)}`)], 0, 10);
  assert.equal(result?.text.length, 16000); assert.equal(result?.truncated, true);
  assert.equal(visiblePrompt("claude", [line("❯ [Pasted text #1 +30 lines]")], 0, 10)?.truncated, true);
});
