import type { TerminalProfile } from "../../../packages/sessions/index.ts";

export interface Command { command: string; args: string[] }
export interface Capability { available: boolean; reason?: string }
export interface PlatformCapabilities {
  host: Capability;
  terminalRuntime: Capability;
  runtimeCleanup: Capability;
}
export interface RuntimeSelection { engine: 'rust'; executable: string; protocol: 1; sha256: string }
export interface KeeperLaunch { configPath: string; cwd: string; logPath: string; runtime?: RuntimeSelection; onError: (error: Error) => void }
export interface HostPlatform {
  readonly id: NodeJS.Platform;
  readonly capabilities: PlatformCapabilities;
  assertHostAvailable(): void;
  resolveExecutable(command: string): string | undefined;
  /** Resolves a configured terminal program; see `commandResolver`. */
  resolveProgram(command: string, skip?: (path: string) => boolean): string | undefined;
  shell(): Command | undefined;
  tool(name: Exclude<TerminalProfile, "shell">): Command | undefined;
  runtimeEndpoint(directory: string): string;
  protectRuntimeEndpoint(endpoint: string): void;
  verifyTerminalRuntime(): Promise<RuntimeSelection | undefined>;
  launchKeeper(input: KeeperLaunch): void;
  onShutdown(handler: () => void): () => void;
  prepareRuntimeCleanup(dataRoot: string, runtimeId: string, laterRuntimes?: () => string[]): () => Promise<void>;
}
