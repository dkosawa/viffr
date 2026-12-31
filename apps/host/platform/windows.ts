import { execFileSync, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { resourceId } from '../../../packages/sessions/index.ts';
import { runtimeSelection, runtimeSourceRoot, trustedRustExecutable } from './runtime.ts';
import type { KeeperConfig } from '../runtime-config.ts';

const exec = promisify(execFile);
/** Hash the exact configured directory in both runtimes; tokens never appear in object names. */
export function windowsRuntimeEndpoint(directory: string) {
  return `\\\\.\\pipe\\viffr-runtime-${createHash('sha256').update(directory).digest('hex')}`;
}
export function windowsPrivatePath(path: string, operation: 'ensure-private-directory' | 'validate-private-directory' | 'validate-private-file', root = runtimeSourceRoot) {
  const runtime = runtimeSelection(root);
  try { execFileSync(runtime.executable, [`--${operation}`, path], { timeout: 10000, maxBuffer: 65536, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (error) {
    const detail = (error as { stderr?: Buffer }).stderr?.toString().trim();
    throw new Error(`Windows private storage check failed: ${detail || String(error)}`);
  }
}
/** Preflight is read-only. Cleanup uses the private job, never a persisted PID or taskkill. */
export function prepareWindowsRuntimeCleanup(dataRoot: string, runtimeId: string): () => Promise<void> {
  resourceId(runtimeId);
  const directory = join(dataRoot, 'runtimes', runtimeId), configPath = join(directory, 'config.json');
  windowsPrivatePath(configPath, 'validate-private-file');
  const bytes = readFileSync(configPath, 'utf8');
  const config = JSON.parse(bytes) as KeeperConfig;
  const roots: unknown = JSON.parse(process.env.WORKSPACE_RUNTIME_SOURCES ?? '[]');
  if (!Array.isArray(roots) || roots.some(path => typeof path !== 'string' || !isAbsolute(path))) throw new Error('Invalid trusted runtime sources');
  if (config.version !== 1 || config.runtimeId !== runtimeId || config.directory !== directory || config.runtime?.engine !== 'rust'
      || config.runtime.protocol !== 1 || !trustedRustExecutable(config.runtime.executable, [runtimeSourceRoot, ...roots])) {
    throw new Error('Invalid Windows runtime identity; workspace files were preserved');
  }
  // Use the currently verified helper, with the unchanged version-1 configuration.
  const helper = runtimeSelection();
  execFileSync(helper.executable, ['--check-cleanup-runtime', configPath], { timeout: 10000, maxBuffer: 65536, windowsHide: true });
  return async () => {
    if (readFileSync(configPath, 'utf8') !== bytes) throw new Error('Runtime configuration changed; workspace files were preserved');
    await exec(helper.executable, ['--cleanup-runtime', configPath], { timeout: 15000, maxBuffer: 65536, windowsHide: true });
  };
}

export function createWindowsPrivateFile(path: string, contents: string, root = runtimeSourceRoot) {
  const runtime = runtimeSelection(root);
  execFileSync(runtime.executable, ['--create-private-file', path], { input: contents, timeout: 10000, maxBuffer: 65536, windowsHide: true });
}
