import { execFile } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';
import { runtimeSourceRoot, trustedRustExecutable } from './runtime.ts';
import type { KeeperConfig } from '../runtime-config.ts';

export interface ResourceTarget { id: string; configPath: string; config: KeeperConfig }
export interface ProcessResource { pid: number; parent: number; started: string; ticks: number; memoryBytes: number; args: string[] }
export interface ResourceSnapshot { elapsedAt: number; ticksPerSecond: number; processes: Map<string, ProcessResource[]>; reason?: string }

export function parseProcessStat(raw: string, pageSize: number): Omit<ProcessResource, 'args'> {
  const fields = raw.slice(raw.lastIndexOf(')') + 2).trim().split(/\s+/);
  const entry = { pid: Number(raw.slice(0, raw.indexOf(' '))), parent: Number(fields[1]), started: fields[19]!,
    ticks: Number(fields[11]) + Number(fields[12]), memoryBytes: Math.max(0, Number(fields[21])) * pageSize };
  if (!/^\d+$/.test(entry.started) || ![entry.pid, entry.parent, entry.ticks, entry.memoryBytes].every(Number.isFinite)) throw new Error('Invalid process resource data');
  return entry;
}
export function processTree(all: ProcessResource[], root: ProcessResource): ProcessResource[] {
  const ids = new Set([root.pid]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const entry of all) if (ids.has(entry.parent) && !ids.has(entry.pid)) { ids.add(entry.pid); expanded = true; }
  }
  return all.filter(entry => ids.has(entry.pid));
}

/** Read-only adapter: no signals, attachment, terminal input, or runtime upgrades. */
export function createResourceSampler(id: NodeJS.Platform, executable: (name: string) => string | undefined) {
  let units: Promise<number[]> | undefined;
  return async (targets: ResourceTarget[]): Promise<ResourceSnapshot> => {
    const unavailable = (reason: string): ResourceSnapshot => ({ elapsedAt: performance.now(), ticksPerSecond: 1, processes: new Map(), reason });
    if (id !== 'linux') return unavailable(`Process resource measurements are not implemented on ${id}.`);
    if (!targets.length) return unavailable('No terminals to sample.');
    try {
      units ??= (async () => {
        const command = executable('getconf');
        if (!command) throw new Error('getconf is required for process measurements.');
        return Promise.all(['CLK_TCK', 'PAGESIZE'].map(async key => {
          const result = await promisify(execFile)(command, [key], { timeout: 2000, maxBuffer: 1024 });
          const value = Number(result.stdout.trim());
          if (!Number.isFinite(value) || value <= 0) throw new Error('Invalid process measurement units.');
          return value;
        }));
      })();
      const [ticksPerSecond, pageSize] = await units;
      const configured: unknown = JSON.parse(process.env.WORKSPACE_RUNTIME_SOURCES ?? '[]');
      if (!Array.isArray(configured) || configured.some(value => typeof value !== 'string' || !isAbsolute(value))) throw new Error('Invalid trusted runtime sources.');
      const roots = [runtimeSourceRoot, ...configured as string[]];
      const keepers = new Set(roots.map(root => join(root, 'apps', 'host', 'keeper.ts')));
      const names = (await readdir('/proc')).filter(name => /^\d+$/.test(name));
      const all: ProcessResource[] = [];
      // Bound filesystem concurrency even on hosts with large process tables.
      for (let offset = 0; offset < names.length; offset += 32) {
        await Promise.all(names.slice(offset, offset + 32).map(async name => {
          try {
            const path = `/proc/${name}`;
            if ((await stat(path)).uid !== process.getuid!()) return;
            const before = parseProcessStat(await readFile(`${path}/stat`, 'utf8'), pageSize!);
            const args = (await readFile(`${path}/cmdline`, 'utf8')).split('\0').filter(Boolean);
            const after = parseProcessStat(await readFile(`${path}/stat`, 'utf8'), pageSize!);
            if (before.started === after.started) all.push({ ...after, args });
          } catch (error) {
            if (!['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          }
        }));
      }
      const processes = new Map<string, ProcessResource[]>();
      for (const target of targets) {
        const runtime = target.config.runtime;
        if (runtime && !trustedRustExecutable(runtime.executable, roots)) continue;
        const matches = all.filter(({ args }) => args.length === 3 && args[2] === target.configPath && (runtime
          ? args[0] === runtime.executable && args[1] === '--config' : keepers.has(args[1]!)));
        if (matches.length === 1) processes.set(target.id, processTree(all, matches[0]!));
      }
      return { elapsedAt: performance.now(), ticksPerSecond: ticksPerSecond!, processes };
    } catch (error) { units = undefined; return unavailable(error instanceof Error ? error.message : 'Process measurements unavailable.'); }
  };
}
