export { distributionLayout, releaseTarget, releaseInstaller } from './distribution.ts';
export { unavailableDirectoryEntry } from './filesystem.ts';
export { rustTool, runtimeBuildArguments } from './toolchain.ts';
import { spawn } from "node:child_process";
import { chmodSync, closeSync, existsSync, openSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from 'node:url';
import { commandResolver } from "./launch.ts";
import type { LaunchEnvironment } from "./launch.ts";
import type { Capability, HostPlatform } from "./types.ts";
import { prepareLinuxRuntimeCleanup, recordLinuxRuntimeBoot } from "./linux-cleanup.ts";
import { runtimeSourceRoot, verifyRustRuntime } from "./runtime.ts";
import { prepareNativeDependencies } from './native.ts';
import { windowsPrivatePath, windowsRuntimeEndpoint, prepareWindowsRuntimeCleanup, createWindowsPrivateFile } from './windows.ts';
/** Private Windows storage is created by the native helper with a protected inheritable ACL. */
export function ensurePrivateDirectory(path: string, root = runtimeSourceRoot) {
  if (process.platform === 'win32') windowsPrivatePath(path, 'ensure-private-directory', root);
  else mkdirSync(path, { recursive: true, mode: 0o700 });
}
export function validatePrivateFile(path: string) {
  if (process.platform === 'win32') windowsPrivatePath(path, 'validate-private-file');
}
/** Exclusive creation preserves file ownership even under an elevated Windows token. */
export function createPrivateFile(path: string, contents: string, root = runtimeSourceRoot) {
  if (process.platform === 'win32') createWindowsPrivateFile(path, contents, root);
  else writeFileSync(path, contents, { mode: 0o600, flag: 'wx' });
}
export { prepareNativeDependencies } from "./native.ts";
export { runtimeSelection, verifyRustRuntime, trustedRustExecutable } from "./runtime.ts";
export { managedSshCapability, openSshTunnel } from './ssh.ts';
export type { SshTunnel } from './ssh.ts';
export type { Command, HostPlatform, PlatformCapabilities, RuntimeSelection } from "./types.ts";

function requireCapability(capability: Capability) {
  if (!capability.available) throw new Error(capability.reason);
}
export function createHostPlatform(id: NodeJS.Platform, context: LaunchEnvironment = { env: process.env, home: homedir() }): HostPlatform {
  const posixHost = id === "linux" || id === "darwin";
  const windowsPreview = id === "win32" && context.env.VIFFR_WINDOWS_PREVIEW === "1";
  const host: Capability = posixHost || windowsPreview ? { available: true } : { available: false, reason: id === "win32"
    ? "Native Windows hosting is awaiting native acceptance tests. Set VIFFR_WINDOWS_PREVIEW=1 only for Windows preview testing; a built Rust runtime is required."
    : `Hosting on ${id} is not implemented.` };
  const cleanup: Capability = id === "linux" || windowsPreview ? { available: true } : { available: false,
    reason: `Verified terminal process-tree cleanup is not implemented on ${id}; workspace files were preserved.` };
  const commands = commandResolver(id, context);
  return {
    id, capabilities: { host, terminalRuntime: { ...host }, runtimeCleanup: cleanup },
    assertHostAvailable: () => requireCapability(host),
    resolveExecutable: commands.executable, resolveProgram: commands.program, shell: commands.shell, tool: commands.tool,
    runtimeEndpoint(directory) {
      requireCapability(host);
      // Keep version-1 endpoints unchanged: running keepers survive a host upgrade.
      return id === "win32" ? windowsRuntimeEndpoint(directory) : posix.join(directory, "control.sock");
    },
    protectRuntimeEndpoint(endpoint) { requireCapability(host); if (id === "win32") throw new Error("Windows endpoints must be created privately by the Rust runtime"); chmodSync(endpoint, 0o600); },
    async verifyTerminalRuntime() {
      requireCapability(host);
      if (id === 'win32' || existsSync(join(runtimeSourceRoot, 'runtime-manifest.json'))) return verifyRustRuntime();
      // Transitional source checkout: building/selecting Rust is explicit. An absent build
      // must not break the developer's installed app while native validation is pending.
      prepareNativeDependencies(); await import('node-pty'); return undefined;
    },
    launchKeeper({ configPath, cwd, logPath, runtime, onError }) {
      requireCapability(host);
      if (id === "win32" && !runtime) throw new Error("Windows terminals require the verified Rust runtime");
      if (runtime && (runtime.engine !== 'rust' || runtime.protocol !== 1)) throw new Error('A verified Rust runtime is required to start a new terminal.');
      if (id === "linux") recordLinuxRuntimeBoot(dirname(configPath));
      const log = openSync(logPath, "a", 0o600);
      try {
        const child = spawn(runtime?.executable ?? process.execPath, runtime ? ['--config', configPath] : [fileURLToPath(new URL('../keeper.ts', import.meta.url)), configPath], {
          cwd, detached: true, windowsHide: true, stdio: ["ignore", log, log], env: context.env,
        });
        child.on("error", onError); child.unref();
      } finally { closeSync(log); }
    },
    onShutdown(handler) {
      requireCapability(host);
      process.once("SIGTERM", handler); process.once("SIGINT", handler);
      return () => { process.removeListener("SIGTERM", handler); process.removeListener("SIGINT", handler); };
    },
    prepareRuntimeCleanup(dataRoot, runtimeId, laterRuntimes) {
      requireCapability(cleanup);
      return id === "win32" ? prepareWindowsRuntimeCleanup(dataRoot, runtimeId) : prepareLinuxRuntimeCleanup(dataRoot, runtimeId, laterRuntimes);
    },
  };
}

export const hostPlatform = createHostPlatform(process.platform);
export { localTranscriptionCapability, localWhisperUnit, localTranscriptionUnitPath, installLocalWhisperService, localTranscriptionService } from './transcription.ts';
export type { LocalWhisperService } from './transcription.ts';
export { bundledWhisperCapability, runBundledWhisper, whisperAssets, whisperModel, installWhisperModel } from './whisper.ts';
export { AgentTimeout, runAgent } from './agent-run.ts';
export type { AgentRun } from './agent-run.ts';
export { aiCli, aiCliSetup, brokenProgram, checkedVersion, checkProgram, shellLine } from './ai-cli.ts';
export { serviceVersions } from './versions.ts';
