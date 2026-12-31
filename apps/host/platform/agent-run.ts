import { execFile, spawn } from 'node:child_process';
import type { Command } from './types.ts';

export interface AgentRun { command: string; args: readonly string[]; cwd: string; input?: string; signal: AbortSignal; timeoutMs: number; env?: NodeJS.ProcessEnv }
const MAX_OUTPUT = 8 * 1024 * 1024, KILL_AFTER = 5000;
/** One agent's share of a small host. Reaching it ends that run only. */
export const AGENT_MEMORY = '1500M';

/**
 * On Linux a run gets its own memory-limited systemd scope. Without one it would share the Viffr service's cgroup,
 * where running out of memory stops the service itself. The scope also ends a run left behind by a host that crashed.
 */
export function agentScope(platform: NodeJS.Platform, systemdRun: string | undefined, launch: Command, timeoutMs: number): Command {
  if (platform !== 'linux' || !systemdRun) return launch;
  return { command: systemdRun, args: ['--user', '--scope', '--quiet', '--collect', '-p', `MemoryMax=${AGENT_MEMORY}`, '-p', `RuntimeMaxSec=${Math.ceil(timeoutMs / 1000) + 60}`, '--', launch.command, ...launch.args] };
}
let scopeSupport: Promise<boolean> | undefined;
const supportsScope = (systemdRun: string) => scopeSupport ??= new Promise(resolve => {
  const { command, args } = agentScope('linux', systemdRun, { command: systemdRun, args: ['--version'] }, 60_000);
  execFile(command, args, { timeout: 10_000 }, error => resolve(!error));
});

/** Runs one non-interactive agent to completion. Aborting or timing out ends the processes it started. */
export async function runAgent(run: AgentRun, resolveExecutable: (name: string) => string | undefined): Promise<string> {
  run.signal.throwIfAborted();
  const systemdRun = process.platform === 'linux' ? resolveExecutable('systemd-run') : undefined;
  const scoped = systemdRun && await supportsScope(systemdRun) ? systemdRun : undefined;
  run.signal.throwIfAborted();
  const launch = agentScope(process.platform, scoped, { command: run.command, args: [...run.args] }, run.timeoutMs);
  // An agent started from inside another one must not think it is nested in that session.
  const env = Object.fromEntries(Object.entries({ ...process.env, ...run.env }).filter(([key]) => !/^(CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|SSE_PORT))$/.test(key)));
  const posix = process.platform !== 'win32';
  return new Promise<string>((resolve, reject) => {
    // Its own process group on POSIX, so stopping it also stops the tools it started.
    const child = spawn(launch.command, launch.args, { cwd: run.cwd, env, detached: posix, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = []; let size = 0, errors = '', problem: Error | undefined, force: NodeJS.Timeout | undefined;
    const kill = (signal: NodeJS.Signals) => {
      try { if (posix && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* Already gone. */ }
    };
    const end = (error: Error) => {
      if (problem) return;
      problem = error; kill('SIGTERM');
      force = setTimeout(() => kill('SIGKILL'), KILL_AFTER);
    };
    const abort = () => end(new Error('Stopped.'));
    const timer = setTimeout(() => end(new AgentTimeout(`No answer after ${Math.round(run.timeoutMs / 60_000)} minutes.`)), run.timeoutMs);
    run.signal.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_OUTPUT) end(new Error('The agent wrote too much output.')); else out.push(chunk); });
    child.stderr.on('data', (chunk: Buffer) => { errors = (errors + chunk.toString('utf8')).slice(-4000); });
    child.stdin.on('error', () => { /* It can exit before reading its prompt; the exit code reports that. */ });
    const settle = () => { clearTimeout(timer); clearTimeout(force); run.signal.removeEventListener('abort', abort); };
    child.on('error', error => { settle(); reject(error); });
    child.on('close', (code, signal) => {
      settle();
      const text = Buffer.concat(out).toString('utf8');
      if (problem) reject(problem);
      else if (code === 0) resolve(text);
      else reject(new Error((errors.trim() || text.trim()).slice(-600) || (signal ? `It was ended by ${signal}, possibly for using too much memory.` : `It exited with code ${code}.`)));
    });
    child.stdin.end(run.input ?? '');
  });
}
export class AgentTimeout extends Error {}
