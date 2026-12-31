import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { rpc } from "../../apps/host/transport.ts";
import { prepareRuntimeCleanup } from "../../apps/host/runtime-cleanup.ts";
import type { TerminalUpdate } from "../../packages/sessions/index.ts";
import { hostPlatform } from "../../apps/host/platform/index.ts";

// Uses a real shell only; never starts or authenticates an AI tool.
test("real PTY survives client detachment, restores output, arbitrates input, and stops explicitly", {
  timeout: 20000,
  skip: hostPlatform.capabilities.runtimeCleanup.available ? false : "This fixture requires verified process-tree cleanup; native lifecycle coverage is pending on this platform.",
}, async context => {
  const dataRoot = mkdtempSync(join(tmpdir(), "workspace-runtime-"));
  const runtimeId = randomUUID();
  const directory = join(dataRoot, "runtimes", runtimeId);
  mkdirSync(directory, { recursive: true });
  const socket = hostPlatform.runtimeEndpoint(directory);
  const probe = createServer();
  try {
    await new Promise<void>((resolve, reject) => { probe.once("error", reject); probe.listen(join(directory, "probe.sock"), resolve); });
    await new Promise<void>(resolve => probe.close(() => resolve()));
  } catch (error) {
    rmSync(dataRoot, { recursive: true, force: true });
    if (!process.env.CI && ["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) { context.skip("Environment blocks Unix socket listeners; run integration tests in a normal terminal."); return; }
    throw error;
  }
  const token = randomUUID(), client = randomUUID();
  writeFileSync(join(directory, "config.json"), JSON.stringify({ version: 1, runtimeId, token, directory, cwd: directory, command: "/bin/sh", args: ["-i"] }), { mode: 0o600 });
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../apps/host/keeper.ts", import.meta.url)), join(directory, "config.json")], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = ""; child.stderr.on("data", data => { stderr += String(data); });
  const command = (path: string, data: Record<string, unknown> = {}) => rpc(socket, token, path, { runtimeId, client, commandId: randomUUID(), ...data });
  const read = (cursor = -1, reader = client) => rpc<TerminalUpdate>(socket, token, `/read?client=${reader}&after=${cursor}`);
  try {
    let connected = false;
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) throw new Error(`Keeper exited: ${stderr}`);
      try { await read(); connected = true; break; } catch { await delay(100); }
    }
    assert.ok(connected, `Runtime did not become ready: ${stderr}`);
    await assert.rejects(rpc(socket, "wrong-token", "/status"));
    await assert.rejects(command("/write", { runtimeId: "stale", data: "echo BAD\r" }), /Stale/);
    const observer = randomUUID();
    assert.equal((await read(-1, observer)).control, false);
    await assert.rejects(command("/write", { client: observer, data: "echo BAD\r" }), /another view/);
    await command("/resize", { cols: 90, rows: 25 });
    assert.equal((await read()).cols, 90);
    await command("/write", { data: "sleep 0.3; printf 'TERMINAL_%s\\n' 'ALIVE'\r" });
    await command("/release");
    // No connected client while the shell completes its command.
    await delay(700);
    const reconnected = await read(-1, observer);
    assert.equal(reconnected.control, true);
    assert.match(reconnected.snapshot ?? "", /TERMINAL_ALIVE/);
    assert.equal(reconnected.runtimeId, runtimeId);
    assert.equal((await read(reconnected.sequence, observer)).output, "");
    await command("/stop", { client: observer });
    let state = "running";
    for (let i = 0; i < 40 && state === "running"; i++) { await delay(100); state = (await read(-1, observer)).state; }
    assert.equal(state, "exited");
    const keeperExited = new Promise<void>(resolve => child.once("exit", () => resolve()));
    await prepareRuntimeCleanup(dataRoot, runtimeId)();
    await keeperExited;
  } finally {
    child.kill("SIGTERM");
    await Promise.race([new Promise<void>(resolve => child.once("exit", () => resolve())), delay(2000)]);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    rmSync(dataRoot, { recursive: true, force: true });
  }
});
