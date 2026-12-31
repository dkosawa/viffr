import { execFile } from "node:child_process";
import { hostPlatform } from "./index.ts";

export class GitCommandError extends Error {
  readonly code: string | number | undefined;
  constructor(message: string, code?: string | number) { super(message); this.code = code; }
}
/** Internal read-only Git transport. HTTP clients never supply command arrays. */
export function readGit(cwd: string, args: readonly string[]): Promise<Buffer> {
  const remoteConfig = args.length === 4 && args[0] === "config" && args[1] === "--null" && args[2] === "--get-regexp" && args[3] === "^remote\\..*\\.(url|pushurl)$";
  if (!remoteConfig && !["rev-parse", "log", "show", "diff-tree", "cat-file", "for-each-ref", "status"].includes(args[0] ?? "")) throw new Error("Unsupported Git read operation.");
  const command = hostPlatform.resolveExecutable("git");
  if (!command) return Promise.reject(new Error("Git is not installed or is not on the host service's PATH."));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("GIT_")));
  return new Promise((resolve, reject) => {
    execFile(command, ["--no-pager", "--no-optional-locks", "--no-replace-objects", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false", "-c", "i18n.logOutputEncoding=utf-8", ...args], {
      cwd, env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", LC_ALL: "C" },
      encoding: "buffer", timeout: 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, shell: false,
    }, (error, stdout, stderr) => {
      if (error) reject(new GitCommandError(error.killed ? "Git operation timed out or exceeded the output limit." : stderr.toString("utf8").trim().slice(0, 600) || error.message, error.code ?? undefined));
      else resolve(stdout);
    });
  });
}
