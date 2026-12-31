import type { RuntimeSelection } from './platform/index.ts';

/** Version 1 remains readable by old hosts; additive ownership metadata never replaces an instance. */
export interface KeeperConfig {
  version: 1; runtimeId: string; token: string; directory: string;
  command: string; args: string[]; cwd: string;
  runtime?: RuntimeSelection;
}
