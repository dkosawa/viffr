import { spawn } from "node-pty";
import type { IPty } from "node-pty";
import { hostPlatform } from "./index.ts";
import { prepareNativeDependencies } from "./native.ts";

export function spawnTerminal(config: { command: string; args: string[]; cwd: string }): IPty {
  hostPlatform.assertHostAvailable();
  prepareNativeDependencies();
  return spawn(config.command, config.args, { name: "xterm-256color", cols: 100, rows: 28, cwd: config.cwd,
    env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" } as Record<string, string> });
}

/** POSIX signalling stays here; a ConPTY implementation must supply its own lifecycle. */
export function stopTerminal(pty: IPty, force = false): void {
  hostPlatform.assertHostAvailable();
  pty.kill(force ? "SIGKILL" : "SIGTERM");
}
