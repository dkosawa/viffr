import test from "node:test";
import assert from "node:assert/strict";
import { terminalActivity } from "../packages/sessions/index.ts";

test("a running AI process alone does not mean the AI is working", () => {
  assert.equal(terminalActivity("codex", "running", 5000).state, "unknown");
  assert.equal(terminalActivity("codex", "running", 5000, "› Explain this code\n? for shortcuts", 0).state, "quiet");
});
test("a visible AI interrupt indicator infers working even during silent output", () => {
  for (const profile of ["codex", "claude"] as const) {
    const result = terminalActivity(profile, "running", 60000, "• Working (2s • esc to interrupt)", 0);
    assert.equal(result.state, "working"); assert.equal(result.source, "screen");
  }
});
test("Antigravity distinguishes setup, active generation and idle text", () => {
  const state = (screen: string) => terminalActivity("antigravity", "running", 6000, screen, 0);
  const login = "Select login method:\n > 1. Continue with Google\n   2. Use enterprise SSO\n   ↑/↓ Navigate · enter Select";
  assert.equal(state(login).state, "attention");
  assert.equal(state(login).request, undefined);
  assert.equal(state("Trust this folder?\n> 1. Yes, I trust this folder\n  2. No").state, "attention");
  assert.equal(state("Press esc to interrupt generation.").state, "working");
  assert.equal(state("Thinking... (Enter/Esc to cancel)").state, "working");
  assert.equal(state("Select a model · esc to cancel").state, "quiet");
  assert.equal(state("Permission granted yesterday. Yes.").state, "quiet");
});
test("approval choices take priority over a lingering working indicator", () => {
  assert.equal(terminalActivity("codex", "running", 2000, "esc to interrupt\nWould you like to run the following command?\n1. Yes, proceed\nEsc to cancel", 1000).state, "attention");
  assert.equal(terminalActivity("claude", "running", 2000, "Do you want to proceed?\n1. Yes\n2. No", 1000).state, "attention");
});
test("ordinary output and shell echoes are never labeled AI work", () => {
  assert.equal(terminalActivity("shell", "running", 2000, "esc to interrupt", 1000).state, "output");
  assert.equal(terminalActivity("codex", "running", 2000, "Hello", 1000).state, "output");
  assert.equal(terminalActivity("codex", "running", 5000, "Hello", 1000).state, "quiet");
});
test("old transcript status lines outside the footer do not keep working lit", () => {
  const transcript = "Working (esc to interrupt)\n" + Array(15).fill("Completed output").join("\n");
  assert.equal(terminalActivity("codex", "running", 6000, transcript, 0).state, "quiet");
});
test("exit and unavailable states override stale busy screens", () => {
  for (const state of ["starting", "exited", "unavailable"] as const) {
    const result = terminalActivity("codex", state, 2000, "esc to interrupt", 1000);
    assert.equal(result.state, state); assert.equal(result.source, "process");
  }
});
test("clock skew does not manufacture recent output", () => {
  assert.equal(terminalActivity("codex", "running", 1000, "", 2000).state, "quiet");
});

test("Grok Build distinguishes user choices from model activity and ordinary output", () => {
  const state = (screen: string) => terminalActivity("grok", "running", 6000, screen, 0);
  for (const prompt of ["Choose a sign-in method", "  ▶ Sign in with Grok", "Trust this folder?", "Do you trust the contents of this directory?",
    "  Yes, proceed             y  \n  No, quit                 n  \n\n\nGrok Build  2.0.21 [unified]", "Select ↑/↓ | Continue Enter"]) {
    assert.equal(state(prompt).state, "attention");
    assert.equal(state(prompt).request, undefined);
  }
  assert.equal(state("  ⠼ Responding… 0.8s").state, "working");
  assert.equal(state("  Worked for 12s").state, "quiet");
});
