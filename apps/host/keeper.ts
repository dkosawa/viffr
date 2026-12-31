import { createServer } from "node:http";
import { join } from "node:path";
import headless from "@xterm/headless";
import serialization from "@xterm/addon-serialize";
import { dimensions, InputLease, OutputBuffer, resourceId } from "../../packages/sessions/index.ts";
import { body } from "./transport.ts";
import { readJson, writeJson } from "./storage.ts";
import { hostPlatform } from "./platform/index.ts";
import { spawnTerminal, stopTerminal } from "./platform/pty.ts";

export interface KeeperConfig { version: 1; runtimeId: string; token: string; directory: string; command: string; args: string[]; cwd: string }
hostPlatform.assertHostAvailable();
const config = readJson<KeeperConfig>(process.argv[2] ?? "");
if (!config || config.version !== 1) throw new Error("Missing runtime configuration");
const runtime = config;
const screen = new headless.Terminal({ cols: 100, rows: 28, scrollback: 2000, allowProposedApi: true });
const serializer = new serialization.SerializeAddon(); screen.loadAddon(serializer);
const output = new OutputBuffer();
const lease = new InputLease();
let exited = false, exitCode: number | undefined;
let work = Promise.resolve();
let pendingBytes = 0;
let lastOutputAt: number | undefined;
const applied = new Map<string, string>();
let pty: ReturnType<typeof spawnTerminal>;
try {
  pty = spawnTerminal(runtime);
} catch (error) {
  writeJson(join(runtime.directory, "state.json"), { state: "unavailable", error: String(error) });
  process.exit(1);
}
// The keeper is the sole terminal-query responder, including while no browser is attached.
screen.onData(data => { if (!exited) pty.write(data); });
function checkpoint() {
  writeJson(join(runtime.directory, "state.json"), { version: 1, runtimeId: runtime.runtimeId,
    state: exited ? "exited" : "running", exitCode, sequence: output.sequence,
    cols: screen.cols, rows: screen.rows, snapshot: serializer.serialize() });
}
pty.onData(data => {
  lastOutputAt = Date.now();
  pendingBytes += data.length;
  if (pendingBytes > 1024 * 1024) pty.pause();
  work = work.then(() => new Promise<void>(resolve => screen.write(data, () => {
    output.append(data); pendingBytes -= data.length;
    if (pendingBytes < 256 * 1024 && !exited) pty.resume();
    resolve();
  })));
});
pty.onExit(event => { exited = true; exitCode = event.exitCode; void work.then(checkpoint).catch(error => console.error("Final checkpoint failed", String(error))); });
const timer = setInterval(() => { void work.then(checkpoint).catch(error => console.error("Checkpoint failed", String(error))); }, 2000);
const server = createServer(async (request, response) => {
  response.setHeader("content-type", "application/json");
  response.setHeader("cache-control", "no-store");
  if (request.headers.authorization !== `Bearer ${runtime.token}`) { response.writeHead(401).end('{}'); return; }
  try {
    const url = new URL(request.url ?? "/", "http://runtime");
    if (request.method === "GET" && url.pathname === "/status") {
      await work;
      const buffer = screen.buffer.active;
      const screenTail = Array.from({ length: screen.rows }, (_, index) =>
        buffer.getLine(buffer.baseY + index)?.translateToString(true) ?? "").join("\n").trimEnd().split("\n").slice(-12).join("\n");
      response.end(JSON.stringify({ state: exited ? "exited" : "running", exitCode, runtimeId: runtime.runtimeId,
        screenTail, lastOutputAt })); return;
    }
    if (request.method === "GET" && url.pathname === "/read") {
      const client = resourceId(url.searchParams.get("client"));
      const control = lease.acquire(client, Date.now());
      await work;
      const after = Number(url.searchParams.get("after") ?? -1);
      const data = output.read(after);
      response.end(JSON.stringify({ version: 1, runtimeId: runtime.runtimeId, sequence: output.sequence,
        state: exited ? "exited" : "running", exitCode, cols: screen.cols, rows: screen.rows, control,
        ...(data === null ? { snapshot: serializer.serialize() } : { output: data }) })); return;
    }
    if (request.method !== "POST") throw new Error("Unknown runtime operation");
    const input = await body(request);
    if (input.runtimeId !== runtime.runtimeId) throw new Error("Stale runtime instance");
    const client = resourceId(input.client);
    if (url.pathname === "/release") { lease.release(client); response.end('{}'); return; }
    if (!lease.owns(client, Date.now())) throw new Error("This terminal is controlled by another view. Close that view and wait five seconds.");
    if (exited) throw new Error("Terminal has exited");
    const commandId = resourceId(input.commandId);
    const fingerprint = JSON.stringify({ operation: url.pathname, ...input });
    if (applied.has(commandId)) {
      if (applied.get(commandId) !== fingerprint) throw new Error("Command ID reused for a different action");
      response.end('{}'); return;
    }
    if (url.pathname === "/write") {
      if (typeof input.data !== "string" || input.data.length > 16384) throw new Error("Invalid terminal input");
      pty.write(input.data);
    } else if (url.pathname === "/resize") {
      const size = dimensions(input.cols, input.rows);
      work = work.then(() => { screen.resize(size.cols, size.rows); pty.resize(size.cols, size.rows); });
      await work;
      // Invalidate prior cursors: clients obtain the canonical resized screen.
      output.invalidate();
    } else if (url.pathname === "/stop") {
      stopTerminal(pty);
      setTimeout(() => { if (!exited) stopTerminal(pty, true); }, 1500).unref();
    } else throw new Error("Unknown runtime operation");
    applied.set(commandId, fingerprint);
    if (applied.size > 2048) applied.delete(applied.keys().next().value!);
    response.end('{}');
  } catch (error) { response.writeHead(409).end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) })); }
});
const endpoint = hostPlatform.runtimeEndpoint(runtime.directory);
server.listen(endpoint, () => { hostPlatform.protectRuntimeEndpoint(endpoint); checkpoint(); });
server.on("error", error => { console.error(error); stopTerminal(pty, true); clearInterval(timer); process.exit(1); });

function shutdown() {
  clearInterval(timer);
  if (!exited) { try { stopTerminal(pty, true); } catch {} }
  server.close();
  setTimeout(() => process.exit(0), 250).unref();
}
hostPlatform.onShutdown(shutdown);
