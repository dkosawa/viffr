import { execFile } from 'node:child_process';
import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { RuntimeSelection } from './types.ts';

const exec = promisify(execFile);
export const runtimeSourceRoot = fileURLToPath(new URL('../../../', import.meta.url));
export interface RuntimeManifest { version: 1; protocol: 1; executable: string; sha256: string }

/** Resolve only immutable, content-addressed binaries inside a trusted installation. */
export function runtimeSelection(root = runtimeSourceRoot): RuntimeSelection {
  let manifest: RuntimeManifest;
  try { manifest = JSON.parse(readFileSync(join(root, 'runtime-manifest.json'), 'utf8')) as RuntimeManifest; }
  catch { throw new Error('Rust terminal runtime is not built. Run npm run runtime:build in the source directory. Existing terminals are unaffected.'); }
  if (manifest.version !== 1 || manifest.protocol !== 1 || !/^[a-f0-9]{64}$/.test(manifest.sha256)
      || typeof manifest.executable !== 'string' || isAbsolute(manifest.executable)) throw new Error('Unsupported runtime manifest; existing sessions were preserved.');
  const executable = realpathSync(join(root, manifest.executable));
  const parent = realpathSync(join(root, 'bin', 'runtimes'));
  const local = relative(parent, executable);
  if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)
      || dirname(local) !== manifest.sha256 || !statSync(executable).isFile()) throw new Error('Runtime binary is outside its immutable installation directory.');
  accessSync(executable, constants.X_OK);
  if (createHash('sha256').update(readFileSync(executable)).digest('hex') !== manifest.sha256) throw new Error('Runtime binary checksum changed; existing sessions were preserved.');
  return { engine: 'rust', executable, protocol: 1, sha256: manifest.sha256 };
}

export async function verifyRustRuntime(root = runtimeSourceRoot): Promise<RuntimeSelection> {
  const selection = runtimeSelection(root);
  const { stdout } = await exec(selection.executable, ['--describe'], { timeout: 5000, maxBuffer: 16384 });
  const description = JSON.parse(stdout);
  if (description.engine !== 'rust' || description.protocol !== 1 || description.configVersion !== 1 || description.capabilities?.persistentPty !== true) {
    throw new Error('Runtime protocol or native hosting is incompatible; existing sessions were preserved.');
  }
  return selection;
}

/** Cleanup trusts installed roots plus the exact immutable executable recorded at creation. */
export function trustedRustExecutable(executable: unknown, roots: readonly string[]): executable is string {
  if (typeof executable !== 'string' || !isAbsolute(executable)) return false;
  return roots.some(root => {
    const path = relative(join(root, 'bin', 'runtimes'), executable).split(sep);
    return path.length === 2 && /^[a-f0-9]{64}$/.test(path[0]!) && ['viffr-runtime', 'viffr-runtime.exe'].includes(path[1]!);
  });
}
