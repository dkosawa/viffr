import { servicePaths } from '../apps/host/platform/service.ts';
import { readConfig } from '../apps/host/service/config.ts';
// Local release snapshots use the existing Node installation. Public installers are future work.
import { build } from 'vite';
import { existsSync, cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname, relative, isAbsolute, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { verifyRustRuntime } from '../apps/host/platform/index.ts';
import { readFileSync } from 'node:fs';
const source = process.cwd();
await verifyRustRuntime(source);
const runtimeManifest = JSON.parse(readFileSync('runtime-manifest.json', 'utf8'));
if (!process.argv[2]) throw new Error('Provide a new release directory outside the checkout and workspace data.');
const output = resolve(process.argv[2]);
const rel = relative(source, output);
if (!rel || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) throw new Error('A release must be outside its source checkout.');
if (existsSync(output)) throw new Error('Release directory already exists; existing releases are never overwritten.');
if (existsSync(servicePaths().config)) {
  const data = readConfig(servicePaths().config).dataDirectory;
  const within = relative(data, output);
  if (!within || (within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within))) throw new Error('Keep release files outside workspace data so deleting a workspace cannot remove its server.');
}
const buildDirectory = mkdtempSync(join(tmpdir(), 'viffr-release-build-'));
const staging = join(dirname(output), `.viffr-release-${randomUUID()}`);
try {
  await build({ root: join(source, 'apps/web'), configFile: join(source, 'apps/web/vite.config.ts'),
    build: { outDir: buildDirectory, emptyOutDir: true } });
  // Only publish the marker after a successful build and a complete independent copy.
  mkdirSync(staging, { recursive: true, mode: 0o700 });
  for (const path of ['apps/host', 'packages', 'node_modules', 'LICENSE', 'NOTICE', 'package.json', 'package-lock.json']) {
    cpSync(join(source, path), join(staging, path), { recursive: true, verbatimSymlinks: true });
  }
  cpSync('third-party', join(staging, 'licenses'), { recursive: true });
  if (existsSync('bin/whisper')) cpSync('bin/whisper', join(staging, 'bin/whisper'), { recursive: true });
  cpSync(buildDirectory, join(staging, 'apps/web/dist'), { recursive: true });
  cpSync('runtime-manifest.json', join(staging, 'runtime-manifest.json'));
  cpSync(dirname(runtimeManifest.executable), join(staging, dirname(runtimeManifest.executable)), { recursive: true });
  writeFileSync(join(staging, 'viffr-release.json'), JSON.stringify({ version: 1, dataVersion: 1, runtimeProtocol: 1, runtimeEngine: 'rust',
    createdAt: new Date().toISOString(), nodeVersion: process.version, source }, null, 2));
  if (existsSync(output)) throw new Error('Release destination was created by another operation.');
  renameSync(staging, output);
  console.log(`Local release snapshot: ${output}\nTest this candidate before relying on it for recovery. It contains no workspace data.`);
} finally {
  rmSync(buildDirectory, { recursive: true, force: true });
  rmSync(staging, { recursive: true, force: true });
}
