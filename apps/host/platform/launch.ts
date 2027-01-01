import { accessSync, constants, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import type { Command } from "./types.ts";
import { userProgramDirectories } from "./ai-cli.ts";
import { builtInTerminals, type TerminalProfile } from "../../../packages/sessions/index.ts";

export interface LaunchEnvironment {
  env: NodeJS.ProcessEnv;
  home: string;
  executableExists?: (path: string) => boolean;
}

/** Explicit environment and path flavor let every OS policy be tested on any runner. */
export function commandResolver(platform: NodeJS.Platform, context: LaunchEnvironment) {
  const windows = platform === "win32", path = windows ? win32 : posix;
  const env = (name: string) => windows
    ? Object.entries(context.env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
    : context.env[name];
  const exists = context.executableExists ?? ((candidate: string) => {
    try {
      if (!statSync(candidate).isFile()) return false;
      accessSync(candidate, windows ? constants.F_OK : constants.X_OK);
      return true;
    } catch { return false; }
  });
  function candidates(command: string): string[] {
    if (!command || command.includes("\0")) return [];
    // Never resolve relative paths or empty PATH entries against the service's cwd.
    if (!path.isAbsolute(command) && /[/\\:]/.test(command)) return [];
    const extensions = windows ? (env("PATHEXT") ?? ".COM;.EXE").split(";")
      .map(ext => ext.toLowerCase()).filter(ext => [".exe", ".com"].includes(ext)) : [];
    const suffix = path.extname(command).toLowerCase();
    // Batch/PowerShell scripts require an explicitly designed quoting/launcher policy.
    if (windows && suffix && ![".exe", ".com"].includes(suffix)) return [];
    const names = windows && !suffix ? extensions.map(ext => command + ext) : [command];
    const directories = path.isAbsolute(command) ? [""] : (env("PATH") ?? "").split(path.delimiter)
      .map(dir => windows ? dir.replace(/^"(.*)"$/, "$1") : dir).filter(dir => path.isAbsolute(dir));
    return directories.flatMap(dir => names.map(name => dir ? path.join(dir, name) : name));
  }
  function executable(command: string): string | undefined { return candidates(command).find(exists); }
  function shell(): Command | undefined {
    if (windows) {
      for (const name of ["pwsh", "powershell", env("ComSpec") ?? "cmd.exe"]) {
        const command = executable(name);
        if (command) return { command, args: path.basename(command).toLowerCase() === "cmd.exe" ? ["/D"] : ["-NoLogo"] };
      }
      return undefined;
    }
    const command = executable(env("SHELL") || (platform === "darwin" ? "/bin/zsh" : "/bin/bash"));
    return command ? { command, args: ["-i"] } : undefined;
  }
  /** A configured terminal program: an absolute path, or a name on PATH or where AI CLIs install. `skip` passes over copies that don't run. */
  function program(command: string, skip?: (path: string) => boolean): string | undefined {
    const directories = !command || /[/\\:]/.test(command) ? [] : userProgramDirectories(platform, context.home, env);
    return [command, ...directories.map(dir => path.join(dir, command))].flatMap(candidates).find(found => exists(found) && !skip?.(found));
  }
  function tool(name: Exclude<TerminalProfile, "shell">): Command | undefined {
    const command = program(builtInTerminals[name].command);
    return command ? { command, args: [] } : undefined;
  }
  return { executable, program, shell, tool };
}
