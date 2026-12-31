import test from "node:test";
import assert from "node:assert/strict";
import { consolidateSessions, dimensions, InputLease, OutputBuffer, parseCreate, resourceId } from "../packages/sessions/index.ts";
import type { TerminalRecord } from "../packages/sessions/index.ts";

const valid = { requestId: "request-1", workspaceId: "workspace-1", profile: "shell", name: " Terminal ", sessionName: " Build " };
test("legacy groups consolidate to one session per workspace without changing runtime identities", () => {
  const sessions = [
    { id: "first", workspaceId: "one", name: "First", createdAt: "2026-10-15" },
    { id: "second", workspaceId: "one", name: "Second", createdAt: "2026-10-15" },
    { id: "other", workspaceId: "two", name: "Other", createdAt: "2026-10-15" },
  ];
  const terminal: TerminalRecord = { id: "terminal", runtimeId: "runtime", workspaceId: "one", sessionId: "second", name: "Codex", profile: "codex", createdAt: "2026-10-15", state: "running" };
  const result = consolidateSessions(sessions, [terminal]);
  assert.deepEqual(result.sessions, [sessions[0], sessions[2]]);
  assert.deepEqual(result.terminals, [{ ...terminal, sessionId: "first" }]);
  assert.equal(terminal.sessionId, "second");
  assert.deepEqual(consolidateSessions(result.sessions, result.terminals), result);
  assert.throws(() => consolidateSessions([], [terminal]), /preserved/);
});
test("terminal creation normalizes names and retains explicit session ownership", () => {
  const request = parseCreate({ ...valid, profile: "codex", sessionId: "session-2" });
  assert.equal(request.name, "Terminal"); assert.equal(request.sessionName, "Build");
  assert.equal(request.sessionId, "session-2"); assert.equal(request.workspaceId, "workspace-1");
});
test("terminal profiles are an allowlist, never arbitrary shell commands", () => {
  for (const profile of ["bash -c touch /tmp/x", ";id", "generic", "", undefined]) assert.throws(() => parseCreate({ ...valid, profile }));
});
test("workspace and request IDs cannot escape host storage paths", () => {
  for (const id of ["../outside", "/tmp", "x/y", "a?x", "a\u0000b", "", "a".repeat(97), null]) {
    assert.throws(() => resourceId(id)); assert.throws(() => parseCreate({ ...valid, workspaceId: id }));
  }
});
test("creation rejects empty names and control characters", () => {
  for (const name of [" ", "a\nb", "a".repeat(81), 10]) assert.throws(() => parseCreate({ ...valid, name }));
});
test("terminal dimensions are bounded integer values", () => {
  assert.deepEqual(dimensions(100, 28), { cols: 100, rows: 28 });
  for (const [cols, rows] of [[1, 28], [401, 28], [80, 0], [80, 201], [2.5, 20], [NaN, 20]]) assert.throws(() => dimensions(cols, rows));
});
test("a second tab cannot write or resize while the controller holds its lease", () => {
  const lease = new InputLease();
  assert.equal(lease.acquire("first", 100), true);
  assert.equal(lease.acquire("second", 101), false);
  assert.equal(lease.owns("second", 102), false);
  assert.equal(lease.owns("first", 102), true);
});
test("heartbeat renews ownership and disconnect expiry admits a new controller", () => {
  const lease = new InputLease(); lease.acquire("first", 0); lease.acquire("first", 4000);
  assert.equal(lease.acquire("second", 6000), false);
  assert.equal(lease.acquire("second", 9001), true);
  assert.equal(lease.owns("first", 9001), false);
});
test("only the owner can release its lease", () => {
  const lease = new InputLease(); lease.acquire("first", 0); lease.release("other");
  assert.equal(lease.acquire("second", 1), false);
  lease.release("first"); assert.equal(lease.acquire("second", 2), true);
});
test("output cursors deliver only unseen output and never duplicate consumed chunks", () => {
  const buffer = new OutputBuffer(); buffer.append("hello"); const cursor = buffer.sequence; buffer.append(" world");
  assert.equal(buffer.read(0), "hello world"); assert.equal(buffer.read(cursor), " world"); assert.equal(buffer.read(buffer.sequence), "");
});
test("old cursors require a snapshot when replay retention is exceeded", () => {
  const buffer = new OutputBuffer(5); buffer.append("123"); buffer.append("456");
  assert.equal(buffer.read(0), null); assert.equal(buffer.read(1), "456");
});
test("resize invalidation forces old clients to restore a screen snapshot", () => {
  const buffer = new OutputBuffer(); buffer.append("old"); const cursor = buffer.sequence; buffer.invalidate(); buffer.append("new");
  assert.equal(buffer.read(cursor), null); assert.equal(buffer.read(buffer.sequence - 1), "new");
});
test("invalid cursors and a single oversized chunk are handled without unbounded replay", () => {
  const buffer = new OutputBuffer(4); buffer.append("oversized");
  assert.equal(buffer.read(0), null); assert.equal(buffer.read(-1), null); assert.equal(buffer.read(100), null); assert.equal(buffer.read(0.1), null);
  assert.equal(buffer.read(buffer.sequence), "");
});
