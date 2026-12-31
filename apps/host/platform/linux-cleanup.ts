import { lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { resourceId } from "../../../packages/sessions/index.ts";
import { readJson, writeJson } from "../json-storage.ts";
import { runtimeSourceRoot, trustedRustExecutable } from './runtime.ts';
import type { RuntimeSelection } from './types.ts';

interface ProcessIdentity { pid: number; parent: number; started: string; state: string }
function identity(pid: number): ProcessIdentity | null {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = raw.slice(raw.lastIndexOf(")") + 2).split(" ");
    return { pid, parent: Number(fields[1]), state: fields[0]!, started: fields[19]! };
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ESRCH") return null; throw error; }
}
function processes(): ProcessIdentity[] {
  return readdirSync("/proc").filter(name => /^\d+$/.test(name)).flatMap(name => {
    try {
      if (statSync(`/proc/${name}`).uid !== process.getuid!()) return [];
      const entry = identity(Number(name)); return entry ? [entry] : [];
    } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ESRCH") return []; throw error; }
  });
}
function alive(entry: ProcessIdentity): boolean {
  const current = identity(entry.pid);
  return !!current && current.started === entry.started && !["Z", "X"].includes(current.state);
}
function signal(entry: ProcessIdentity, value: NodeJS.Signals) {
  if (entry.pid === process.pid) throw new Error("Refusing to stop the host process");
  if (!alive(entry)) return;
  try { process.kill(entry.pid, value); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
}

const bootIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function currentBootId(): string {
  const value = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  if (!bootIdPattern.test(value)) throw new Error("Kernel boot ID is unreadable");
  return value;
}
/** Written before a keeper launches. A reboot ends every process, so a keeper launched during an
 *  earlier boot cannot have survivors; wall-clock times are not trusted for this. */
export function recordLinuxRuntimeBoot(directory: string) {
  writeJson(join(directory, "boot.json"), { version: 1, bootId: currentBootId() });
}

interface BootRecord { version: number; bootId: string }
function previousBoot(boot: BootRecord | null, current: string): boolean {
  return boot?.version === 1 && typeof boot.bootId === "string" && bootIdPattern.test(boot.bootId) && boot.bootId !== current;
}

// A later launch during a previous boot bounds the lifetime of a legacy runtime.
// Use only private, identity-matched sibling records. Never follow a replacement link.
function launchedBeforeReboot(dataRoot: string, runtimeId: string, current: string): boolean {
  try {
    const directory = join(dataRoot, "runtimes", resourceId(runtimeId));
    const configPath = join(directory, "config.json"), bootPath = join(directory, "boot.json");
    for (const path of [directory, configPath, bootPath]) {
      const info = lstatSync(path);
      if (info.uid !== process.getuid!() || (info.mode & 0o022) || !(path === directory ? info.isDirectory() : info.isFile())) return false;
    }
    const config = readJson<{ version: number; runtimeId: string; directory: string }>(configPath);
    return config?.version === 1 && config.runtimeId === runtimeId && config.directory === directory
      && previousBoot(readJson<BootRecord>(bootPath), current);
  } catch { return false; }
}

/** Preflight without stopping anything. Supports keepers created before deletion existed. */
export function prepareLinuxRuntimeCleanup(dataRoot: string, runtimeId: string, laterRuntimes?: () => string[]): () => Promise<void> {
  resourceId(runtimeId);
  if (process.platform !== "linux") throw new Error("Workspace deletion with terminals currently requires Linux");
  const directory = join(dataRoot, "runtimes", runtimeId);
  const configPath = join(directory, "config.json");
  const config = readJson<{ version: number; runtimeId: string; directory: string; runtime?: RuntimeSelection }>(configPath);
  if (!config || config.version !== 1 || config.runtimeId !== runtimeId || config.directory !== directory) {
    throw new Error("Runtime configuration is missing or invalid; workspace files were preserved");
  }
  const keeperPath = fileURLToPath(new URL("../keeper.ts", import.meta.url));
  const configured: unknown = JSON.parse(process.env.WORKSPACE_RUNTIME_SOURCES ?? '[]');
  if (!Array.isArray(configured) || configured.some(path => typeof path !== 'string' || !isAbsolute(path))) throw new Error('Invalid trusted runtime source configuration');
  const keeperPaths = new Set([keeperPath, ...configured.map(path => join(path, 'apps', 'host', 'keeper.ts'))]);
  if (config.runtime && (config.runtime.engine !== 'rust' || !trustedRustExecutable(config.runtime.executable, [runtimeSourceRoot, ...configured]))) {
    throw new Error('Untrusted runtime executable; workspace files were preserved');
  }
  const matches = processes().filter(entry => {
    try {
      const args = readFileSync(`/proc/${entry.pid}/cmdline`, "utf8").split("\0").filter(Boolean);
      if (config.runtime) return args.length === 3 && args[0] === config.runtime.executable && args[1] === '--config' && args[2] === configPath;
      return args.length === 3 && keeperPaths.has(args[1]!) && args[2] === configPath;
    } catch (error) { if (["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) return false; throw error; }
  });
  if (matches.length > 1) throw new Error("Multiple keepers claim this terminal; workspace files were preserved");
  const journalPath = join(directory, "cleanup.json");
  const saved = readJson<{ version: number; runtimeId: string; processes: ProcessIdentity[] }>(journalPath);
  if (saved && (saved.version !== 1 || saved.runtimeId !== runtimeId || !Array.isArray(saved.processes)
      || saved.processes.some(entry => !entry || !Number.isInteger(entry.pid) || entry.pid <= 1 || !/^\d+$/.test(entry.started)))) {
    throw new Error("Invalid runtime cleanup checkpoint; workspace files were preserved");
  }
  const initial = [...(saved?.processes ?? []), ...matches];
  if (!initial.length) {
    const checkpoint = readJson<{ state: string }>(join(directory, "state.json"));
    if (checkpoint?.state === "exited") return async () => {};
    const bootPath = join(directory, "boot.json");
    const current = currentBootId();
    const marker = lstatSync(bootPath, { throwIfNoEntry: false });
    if (marker) {
      // Never override a same-boot or malformed launch record with indirect evidence.
      if (marker.isFile() && previousBoot(readJson<BootRecord>(bootPath), current)) return async () => {};
    } else if (laterRuntimes?.().some(id => launchedBeforeReboot(dataRoot, id, current))) {
      return async () => {};
    }
    throw new Error("Cannot verify that an unavailable terminal has stopped. It may still have running processes. The terminal and workspace files were preserved.");
  }
  return async () => {
    const stopped = new Map<number, ProcessIdentity>();
    const waitForFreeze = async () => {
      for (let attempt = 0; attempt < 40; attempt++) {
        const pending = [...stopped.values()].some(entry => {
          const current = identity(entry.pid);
          return current?.started === entry.started && !["T", "t", "Z", "X"].includes(current.state);
        });
        if (!pending) return;
        await delay(25);
      }
      throw new Error("A terminal process could not be paused for cleanup; workspace files were preserved");
    };
    try {
      // Freeze the keeper and descendants before killing, so shells cannot fork during cleanup.
      for (const entry of initial) { signal(entry, "SIGSTOP"); stopped.set(entry.pid, entry); }
      await waitForFreeze();
      let stable = false;
      for (let pass = 0; pass < 10; pass++) {
        const all = processes();
        const descendants = new Set([...stopped.values()].filter(alive).map(entry => entry.pid));
        let expanded = true;
        while (expanded) {
          expanded = false;
          for (const entry of all) if (descendants.has(entry.parent) && !descendants.has(entry.pid)) { descendants.add(entry.pid); expanded = true; }
        }
        const added = all.filter(entry => descendants.has(entry.pid) && !stopped.has(entry.pid));
        for (const entry of added) { signal(entry, "SIGSTOP"); stopped.set(entry.pid, entry); }
        await waitForFreeze();
        if (!added.length) { stable = true; break; }
      }
      if (!stable) throw new Error("Terminal processes changed during cleanup; retry deletion");
      writeJson(journalPath, { version: 1, runtimeId, processes: [...stopped.values()] });
      for (const entry of [...stopped.values()].reverse()) signal(entry, "SIGKILL");
      for (let attempt = 0; attempt < 80; attempt++) {
        if (![...stopped.values()].some(alive)) return;
        await delay(25);
      }
      throw new Error("A terminal process has not stopped; workspace files were preserved");
    } finally {
      // A failed freeze/kill must not leave remaining work suspended.
      for (const entry of stopped.values()) { try { signal(entry, "SIGCONT"); } catch {} }
    }
  };
}
