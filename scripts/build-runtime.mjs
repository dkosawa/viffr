// Build a new immutable runtime. Never overwrite or stop an executable owning live sessions.
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFileSync, constants, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { rustTool, runtimeBuildArguments } from '../apps/host/platform/index.ts';
import { join, resolve } from 'node:path';
import { rustNotices } from './rust-notices.mjs';

const cargo = rustTool('cargo');
if (!existsSync('Cargo.lock')) throw new Error('Run cargo fetch once to create Cargo.lock, then review and commit it before building.');
for (const args of [['test', '--workspace', '--locked'], runtimeBuildArguments()]) {
  const result = spawnSync(cargo, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const name = process.platform === 'win32' ? 'viffr-runtime.exe' : 'viffr-runtime';
const built = resolve('target', 'release', name);
const description = JSON.parse((await promisify(execFile)(built, ['--describe'], { timeout: 5000 })).stdout);
if (description.protocol !== 1 || description.engine !== 'rust') throw new Error('Built runtime has an incompatible protocol.');
if (process.platform === 'win32' && description.staticCrt !== true) throw new Error('Windows release runtimes must include the static C runtime.');
const sha256 = createHash('sha256').update(readFileSync(built)).digest('hex');
const executable = join('bin', 'runtimes', sha256, name);
mkdirSync(join('bin', 'runtimes', sha256), { recursive: true });
if (!existsSync(executable)) {
  copyFileSync(built, executable, constants.COPYFILE_EXCL); chmodSync(executable, 0o755);
} else if (createHash('sha256').update(readFileSync(executable)).digest('hex') !== sha256) {
  throw new Error('An immutable runtime was modified. Existing runtime files were preserved.');
}
await rustNotices(join('bin', 'runtimes', sha256, 'licenses'));
const temporary = `runtime-manifest.${process.pid}.tmp`;
writeFileSync(temporary, JSON.stringify({ version: 1, protocol: 1, engineVersion: description.version, executable, sha256 }, null, 2) + '\n');
renameSync(temporary, 'runtime-manifest.json');
console.log(`New terminals will use ${executable}. Existing sessions keep their original executable.`);
