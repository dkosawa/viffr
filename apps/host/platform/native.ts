import { accessSync, chmodSync, constants, existsSync, lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** node-pty 1.1.0 omits execute bits on its macOS spawn-helper prebuilds.
 * Repair only the known helper files; never patch the binary or retry a spawn.
 * https://github.com/microsoft/node-pty/issues/919
 */
export function prepareNativeDependencies(packageRoot?: string, id: NodeJS.Platform = process.platform, arch: string = process.arch): string[] {
  if (id !== 'darwin') return [];
  if (!['arm64', 'x64'].includes(arch)) throw new Error(`Unsupported macOS terminal architecture: ${arch}`);
  const root = packageRoot ?? dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (manifest.name !== 'node-pty' || manifest.version !== '1.1.0') throw new Error('Review macOS terminal helper preparation when upgrading node-pty.');
  const helpers: string[] = [];
  // Match the pinned dependency's native-module search locations. A rebuilt
  // module can coexist with prebuilds; prepare each candidate for this host.
  for (const directory of ['build/Release', 'build/Debug', `prebuilds/darwin-${arch}`]) {
    const native = join(root, directory, 'pty.node');
    if (!existsSync(native)) continue;
    const helper = join(root, directory, 'spawn-helper');
    const stat = lstatSync(helper);
    if (!stat.isFile()) throw new Error(`Terminal helper must be a regular file: ${helper}`);
    if ((stat.mode & 0o111) !== 0o111) {
      try { chmodSync(helper, (stat.mode & 0o777) | 0o111); }
      catch (error) { throw new Error(`Cannot make the macOS terminal helper executable: ${helper}. Reinstall into a directory you own.`, { cause: error }); }
    }
    accessSync(helper, constants.X_OK);
    helpers.push(helper);
  }
  if (!helpers.length) throw new Error('No macOS node-pty native build found. Reinstall dependencies for this architecture.');
  return helpers;
}
