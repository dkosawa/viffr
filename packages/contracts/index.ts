export type ContentKind = "text" | "binary";
export const feedbackKeys = ['sounds', 'cardSounds', 'cardMedia', 'haptics'] as const;
export type DeviceFeedback = Record<typeof feedbackKeys[number], boolean>;
export interface TailscaleConfiguration { enabled: boolean; origin: string; login: string; port: number }
export interface TailscaleSettings {
  accountLogin?: boolean;
  available: boolean; writable: boolean; reason?: string; revision: string;
  configuration: TailscaleConfiguration; active: boolean; localUrl: string;
}
export interface FileDescriptor {
  id: string;
  name: string;
  path: string;
  mime: string;
  kind: ContentKind;
  size: number;
  revision: string;
  writable: boolean;
}
export interface FileSnapshot {
  file: FileDescriptor;
  bytes: Uint8Array;
}
/** Host adapters must authorize paths and reject revision conflicts themselves. */
export interface FileAccess {
  readonly persistence?: "memory" | "disk";
  read(id: string, signal?: AbortSignal): Promise<FileSnapshot>;
  write(id: string, bytes: Uint8Array, expectedRevision: string): Promise<FileDescriptor>;
}
export interface Workspace {
  id: string;
  hostId: string;
  name: string;
  rootPath: string;
}
export interface Session { id: string; workspaceId: string; name: string }
export interface Terminal {
  id: string;
  sessionId: string;
  runtimeId: string | null;
  name: string;
  integration: "shell" | "codex" | "claude" | "antigravity" | "grok" | "generic";
}
export interface ResourceAddress { hostId: string; workspaceId: string; entityId: string }
export interface RuntimeEvent {
  version: 1;
  runtimeId: string;
  sequence: number;
  type: "output" | "exit";
  data: string;
}

/** Product versions are independent of the host API and file format versions. */
export interface ServiceVersions {
  service?: string; launcher?: string; source?: string; build?: string; distribution?: 'full' | 'headless';
  platform: string; arch: string; node: string;
  runtime: 'Rust' | 'node-pty'; runtimeVersion?: string; runtimeBuild?: string;
  whisper?: string; model?: string;
}
