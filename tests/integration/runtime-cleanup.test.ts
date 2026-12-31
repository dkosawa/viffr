import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareRuntimeCleanup } from "../../apps/host/runtime-cleanup.ts";
import { killTerminal } from "../../apps/host/terminal-deletion.ts";
import type { Catalog } from "../../apps/host/storage.ts";

test("cleanup retry stops only its recorded process tree and is idempotent", { skip: process.platform !== "linux", timeout: 10000 }, async t => {
  const probe = spawnSync(process.execPath, ["-e", "process.exit(0)"], { encoding: "utf8" });
  if (probe.error) {
    if (!process.env.CI && ["EPERM", "EACCES"].includes((probe.error as NodeJS.ErrnoException).code ?? "")) { t.skip("Environment blocks subprocess creation; run integration tests in a normal terminal."); return; }
    throw probe.error;
  }
  const root = mkdtempSync(join(tmpdir(), "runtime-cleanup-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "runtimes", "runtime-1"); mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "config.json"), JSON.stringify({ version: 1, runtimeId: "runtime-1", directory }));
  const child = spawn(process.execPath, ["-e", "const c=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)']);process.stdout.write(String(c.pid)+'\\n');setInterval(()=>{},1000)"], { stdio: ["ignore", "pipe", "pipe"] });
  let descendant = 0;
  const exited = new Promise<void>(resolve => child.once("exit", () => resolve()));
  try {
    descendant = await new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Test child did not start")), 2000);
      child.stdout.once("data", () => clearTimeout(timeout));
      child.once("error", reject);
      child.stdout.once("data", chunk => resolve(Number(String(chunk).trim())));
    });
    assert.ok(descendant > 1); assert.ok(child.pid);
    const fields = readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ")[1]!.split(" ");
    writeFileSync(join(directory, "cleanup.json"), JSON.stringify({ version: 1, runtimeId: "runtime-1", processes: [{ pid: child.pid, parent: process.pid, state: fields[0], started: fields[19] }] }));
    await prepareRuntimeCleanup(root, "runtime-1")();
    await exited;
    assert.equal(child.signalCode, "SIGKILL");
    try {
      const state = readFileSync(`/proc/${descendant}/stat`, "utf8").split(") ")[1]!.split(" ")[0];
      assert.ok(state === "Z" || state === "X", `Descendant still running: ${state}`);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await prepareRuntimeCleanup(root, "runtime-1")();
    assert.ok(process.pid > 1); // The test/host process was not part of the stopped tree.
  } finally {
    child.kill("SIGKILL");
    if (descendant) { try { process.kill(descendant, "SIGKILL"); } catch {} }
  }
});

test("an unavailable runtime without proof of exit blocks cleanup", { skip: process.platform !== "linux" }, t => {
  const root = mkdtempSync(join(tmpdir(), "runtime-unavailable-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "runtimes", "runtime-1"); mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "config.json"), JSON.stringify({ version: 1, runtimeId: "runtime-1", directory }));
  assert.throws(() => prepareRuntimeCleanup(root, "runtime-1"), /Cannot verify/);
});

test("a runtime launched during an earlier boot needs no process cleanup", { skip: process.platform !== "linux" }, async t => {
  const root = mkdtempSync(join(tmpdir(), "runtime-rebooted-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "runtimes", "runtime-1"); mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "config.json"), JSON.stringify({ version: 1, runtimeId: "runtime-1", directory }));
  writeFileSync(join(directory, "state.json"), JSON.stringify({ state: "running" }));
  const current = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  writeFileSync(join(directory, "boot.json"), JSON.stringify({ version: 1, bootId: current }));
  assert.throws(() => prepareRuntimeCleanup(root, "runtime-1"), /Cannot verify/);
  writeFileSync(join(directory, "boot.json"), JSON.stringify({ version: 1, bootId: "not-a-boot-id" }));
  assert.throws(() => prepareRuntimeCleanup(root, "runtime-1"), /Cannot verify/);
  const earlier = current.startsWith("0") ? `1${current.slice(1)}` : `0${current.slice(1)}`;
  writeFileSync(join(directory, "boot.json"), JSON.stringify({ version: 1, bootId: earlier }));
  await prepareRuntimeCleanup(root, "runtime-1")();
});

test("a legacy offline terminal can be removed only with corroborated evidence of a later launch before reboot",
  { skip: process.platform !== "linux" }, async t => {
  const dataRoot = mkdtempSync(join(tmpdir(), "runtime-legacy-"));
  t.after(() => rmSync(dataRoot, { recursive: true, force: true }));
  const terminals = ["legacy", "later"].map(id => {
    const runtimeId = "runtime-" + id, directory = join(dataRoot, "runtimes", runtimeId);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(join(directory, "config.json"), JSON.stringify({ version: 1, runtimeId, directory }), { mode: 0o600 });
    writeFileSync(join(directory, "state.json"), JSON.stringify({ state: "running" }));
    return { id, runtimeId, workspaceId: "work", sessionId: "session", name: id, profile: "shell" as const,
      state: "starting" as const, createdAt: "clock unavailable" };
  });
  const first = { terminalId: "legacy", fingerprint: "one" }, second = { terminalId: "later", fingerprint: "two" };
  let catalog: Catalog = { version: 1, terminals, sessions: [], requests: { first, second } };
  const kill = () => killTerminal("legacy", "work", "runtime-legacy", "legacy", catalog, {
    dataRoot, save: next => { catalog = next; },
  });
  const current = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  const old = (current.startsWith("0") ? "1" : "0") + current.slice(1);
  const legacy = join(dataRoot, "runtimes", "runtime-legacy");
  const later = join(dataRoot, "runtimes", "runtime-later");
  const boot = (directory: string, bootId: string) => writeFileSync(join(directory, "boot.json"), JSON.stringify({ version: 1, bootId }), { mode: 0o600 });
  boot(later, current);
  await assert.rejects(kill(), /Cannot verify/);
  boot(later, old);
  catalog.requests = { "123": first, second };
  await assert.rejects(kill(), /Cannot verify/);
  catalog.requests = { second, first };
  await assert.rejects(kill(), /Cannot verify/);
  catalog.requests = { first, second };
  catalog.terminals = [...terminals].reverse();
  await assert.rejects(kill(), /Cannot verify/);
  catalog.terminals = terminals;
  for (const id of [current, "invalid"]) {
    boot(legacy, id);
    await assert.rejects(kill(), /Cannot verify/);
  }
  rmSync(join(legacy, "boot.json"));
  const config = join(later, "config.json"), valid = readFileSync(config);
  writeFileSync(config, JSON.stringify({ version: 1, runtimeId: "wrong", directory: later }));
  await assert.rejects(kill(), /Cannot verify/);
  writeFileSync(config, valid);
  renameSync(join(later, "boot.json"), join(later, "copy.json"));
  symlinkSync("copy.json", join(later, "boot.json"));
  await assert.rejects(kill(), /Cannot verify/);
  renameSync(join(later, "copy.json"), join(later, "boot.json"));
  assert.equal(catalog.terminalDeletions, undefined);
  await kill();
  assert.equal(existsSync(legacy), false);
  assert.equal(existsSync(later), true);
  assert.deepEqual(catalog.terminals.map(item => item.id), ["later"]);
});
