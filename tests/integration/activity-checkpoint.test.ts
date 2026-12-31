import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CheckpointActivity } from "../../apps/host/activity.ts";
import { terminalActivity } from "../../packages/sessions/index.ts";

test("older runtimes can be monitored from ANSI snapshots without attaching or writing input", async () => {
  const directory = mkdtempSync(join(tmpdir(), "workspace-activity-"));
  const path = join(directory, "state.json");
  const monitor = new CheckpointActivity();
  const now = Date.now();
  const save = (sequence: number, snapshot: string, runtimeId = "runtime-1") => writeFileSync(path, JSON.stringify({ runtimeId, sequence, cols: 100, rows: 28, snapshot }));
  try {
    save(1, "\x1b[32m• Working (2s • esc to interrupt)\x1b[0m");
    const first = await monitor.read("runtime-1", path, now);
    assert.ok(first); assert.equal(first.lastOutputAt, undefined);
    assert.equal(terminalActivity("codex", "running", now, first.screenTail).state, "working");
    assert.equal(first.screenTail.includes("\x1b"), false);
    const repeated = await monitor.read("runtime-1", path, now + 1000);
    assert.equal(repeated, first, "Unchanged output must not invent activity from checkpoint writes");
    // An erased busy line must not survive in the reconstructed screen.
    save(2, "• Working (esc to interrupt)\r\x1b[2K› Ask a question");
    const next = await monitor.read("runtime-1", path, now + 2000);
    assert.ok(next); assert.equal(next.lastOutputAt, now + 2000);
    assert.equal(next.screenTail.includes("interrupt"), false);
    assert.equal(terminalActivity("codex", "running", now + 7000, next.screenTail, next.lastOutputAt).state, "quiet");
    save(3, "esc to interrupt", "wrong-runtime");
    assert.equal(await monitor.read("runtime-1", path, now), undefined);
    save(3, "esc to interrupt");
    utimesSync(path, new Date(now - 20000), new Date(now - 20000));
    assert.equal(await monitor.read("runtime-1", path, now), undefined, "Stale checkpoints must not imply current work");
    writeFileSync(path, "broken JSON");
    assert.equal(await monitor.read("runtime-1", path, now), undefined);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
