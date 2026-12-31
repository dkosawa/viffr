import test from "node:test";
import assert from "node:assert/strict";
import { visiblePrompt, withPastes } from "../apps/host/prompt-text.ts";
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

test("breaks a CLI adds at the screen edge are undone, and the person's own are kept", () => {
  const at = (rows: string[], columns = 49) => visiblePrompt("claude", rows.map(row => line(row)), rows.length - 1, 20, columns)?.text;
  // From a real 49-column phone session.
  assert.equal(at(["❯\u00a0Let's test out the new header feature on", "  Biferre AI terminals."]), "Let's test out the new header feature on Biferre AI terminals.");
  assert.equal(at(["❯\u00a0Fix these:", "  - header", "  - dashboard"]), "Fix these:\n- header\n- dashboard");
  assert.equal(at(["❯\u00a0" + "a".repeat(47), "  " + "a".repeat(20)]), "a".repeat(67));
});
test("Claude Code paragraphs are captured only inside its ruled box", () => {
  const rows = ["────────────", "❯\u00a0First paragraph.", "", "  Second paragraph.", "────────────", "  auto mode on"];
  assert.equal(visiblePrompt("claude", rows.map(row => line(row)), 3, 19, 49)?.text, "First paragraph.\n\nSecond paragraph.");
  assert.equal(visiblePrompt("claude", rows.map(row => line(row)), 1, 5, 49)?.text, "First paragraph.\n\nSecond paragraph.");
  assert.equal(visiblePrompt("claude", rows.slice(1).map(row => line(row)), 2, 19, 49), null);
});
test("a prompt scrolled out of its input box is completed only from matching pasted text", () => {
  const rows = ["─── ↑ 3 more ──────────", "  so the header shows the whole", "  request on a phone.", "───────────────────────"];
  const captured = visiblePrompt("claude", rows.map(row => line(row)), 2, 21, 33)!;
  assert.equal(captured.clipped, true);
  const full = "Please rework the capture so the header shows the whole request on a phone.";
  assert.deepEqual(withPastes(captured, [full]), { text: full, truncated: true });
  assert.deepEqual(withPastes(captured, ["Please rework the capture ", "so the header shows the whole request on a phone. "]), { text: full, truncated: true });
  const unmatched = withPastes(captured, ["something else entirely"]);
  assert.equal(unmatched.text, "…so the header shows the whole request on a phone."); assert.equal(unmatched.truncated, true);
  const codex = visiblePrompt("codex", [line("› so the header shows the whole ↑"), line("  request on a phone.")], 1, 21, 34)!;
  assert.equal(withPastes(codex, [full]).text, full);
  const agy = visiblePrompt("antigravity", [line("> ↑ 2 more lines"), line("  so the header shows the whole"), line("  request on a phone.")], 2, 21, 33)!;
  assert.equal(withPastes(agy, [full]).text, full);
});
test("a collapsed paste is expanded only when every placeholder is accounted for", () => {
  const captured = { text: "Review this: [Pasted text #1 +30 lines] carefully", truncated: true };
  assert.deepEqual(withPastes(captured, ["one\ntwo"]), { text: "Review this: one\ntwo carefully", truncated: false });
  assert.deepEqual(withPastes(captured, []), captured);
  assert.deepEqual(withPastes(captured, ["one", "two"]), captured);
});
