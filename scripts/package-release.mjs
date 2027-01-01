// Run on each native CI runner after check, integration tests and the web build.
// Nothing in this script installs or restarts the user's service.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { verifyRustRuntime, distributionLayout, releaseTarget, releaseInstaller, whisperAssets, whisperModel } from '../apps/host/platform/index.ts';
import { servicePackage } from './service-package.ts';
const exec = promisify(execFile);
const source = process.cwd();
await verifyRustRuntime(source);
const runtimeManifest = JSON.parse(readFileSync('runtime-manifest.json', 'utf8'));
const runtimeNotices = join(dirname(runtimeManifest.executable), 'licenses');
if (!existsSync(join(runtimeNotices, 'rust-dependencies.txt'))) throw new Error('Build the runtime with reviewed notices before packaging.');
const rustInventory = JSON.parse(readFileSync(join(runtimeNotices, 'rust-dependency-inventory.json'), 'utf8'));
const serviceOnly = process.argv.includes('--service-only');
const version = process.argv.slice(2).find(value => !value.startsWith('--'));
if (!/^\d+\.\d+\.\d+-alpha\.\d+$/.test(version ?? '')) throw new Error('Use an explicit preview version, e.g. 0.1.0-alpha.1.');
if (!releaseTarget(process.platform, process.arch)) throw new Error('Unsupported release target.');
if (!process.version.startsWith('v24.')) throw new Error('Build with Node 24.');
const name = `viffr-${serviceOnly ? 'service-' : ''}${version}-${process.platform}-${process.arch}`;
const target = resolve('dist', name);
if (existsSync(target)) throw new Error('Release destination already exists.');
if (!serviceOnly && !existsSync('apps/web/dist/index.html')) throw new Error('Build the web application before packaging.');
const layout = distributionLayout(process.execPath);
const nodeLicense = layout.license;
if (!existsSync(nodeLicense)) throw new Error('The official Node distribution LICENSE must accompany its executable.');
mkdirSync(target, { recursive: true });
for (const path of ['apps/host', 'packages', ...(!serviceOnly ? ['apps/web/dist'] : []), 'LICENSE', 'NOTICE', 'README.md', 'docs', 'package.json', 'package-lock.json']) {
  cpSync(join(source, path), join(target, path), { recursive: true });
}
if (serviceOnly) {
  const service = servicePackage(JSON.parse(readFileSync('package.json', 'utf8')), JSON.parse(readFileSync('package-lock.json', 'utf8')));
  writeFileSync(join(target, 'package.json'), JSON.stringify(service.manifest, null, 2) + '\n');
  writeFileSync(join(target, 'package-lock.json'), JSON.stringify(service.lock, null, 2) + '\n');
}
mkdirSync(join(target, 'bin'));
cpSync('runtime-manifest.json', join(target, 'runtime-manifest.json'));
cpSync(dirname(runtimeManifest.executable), join(target, dirname(runtimeManifest.executable)), { recursive: true });
cpSync('third-party', join(target, 'licenses'), { recursive: true });
cpSync(runtimeNotices, join(target, 'licenses/rust'), { recursive: true });
cpSync(process.execPath, join(target, layout.node)); chmodSync(join(target, layout.node), 0o755);
cpSync(nodeLicense, join(target, 'licenses/node-LICENSE'));
cpSync('apps/web/public/licenses', join(target, 'licenses'), { recursive: true });
cpSync('apps/web/public/third-party-notices.txt', join(target, 'licenses/integration-notices.txt'));
await build({ entryPoints: ['scripts/viffr.ts'], outfile: join(target, 'viffr.mjs'), define: { __VIFFR_LAUNCHER_VERSION__: JSON.stringify(version) }, bundle: true, platform: 'node', format: 'esm', packages: 'external' });
// npm installs the locked production tree using this runner's matching Node ABI.
const npmCli = layout.npm;
await exec(process.execPath, [npmCli, 'ci', '--omit=dev', '--no-audit', '--no-fund'], {
  cwd: target, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, VIFFR_SKIP_WHISPER: '1' },
});
// Both full and headless archives must work offline after extraction.
await exec(process.execPath, [join(target, 'apps/host/platform/install-whisper.ts')], {
  cwd: target, env: { ...process.env, VIFFR_WHISPER_MODEL: whisperAssets(source).model },
});
if (existsSync(join(target, 'node_modules/node-pty'))) throw new Error('Native Node PTYs must not be included in Rust-runtime releases.');
if (serviceOnly && ['apps/web', 'apps/desktop', 'node_modules/react', 'node_modules/monaco-editor', 'node_modules/vite'].some(path => existsSync(join(target, path)))) throw new Error('Service-only package unexpectedly contains a frontend.');
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const inventory = Object.entries(lock.packages).filter(([path]) => path && existsSync(join(target, path, 'package.json'))).map(([path, record]) => {
  const pkg = JSON.parse(readFileSync(join(target, path, 'package.json'), 'utf8'));
  if (pkg.version !== record.version) throw new Error(`Packaged dependency differs from lockfile: ${path}`);
  return { path, name: pkg.name, version: pkg.version, license: pkg.license, integrity: record.integrity };
});
const rustPackages = rustInventory.packages;
writeFileSync(join(target, 'licenses/dependency-inventory.json'), JSON.stringify({ node: process.version, packages: inventory, rust: rustInventory }, null, 2) + '\n');
writeFileSync(join(target, 'licenses/sbom.cdx.json'), JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
  serialNumber: `urn:uuid:${randomUUID()}`,
  metadata: { component: { type: 'application', name: 'viffr', version, licenses: [{ license: { id: 'Apache-2.0' } }] } },
  components: [{ type: 'application', name: 'node', version: process.version.slice(1), licenses: [{ license: { name: 'Node.js and bundled dependencies; see node-LICENSE' } }] },
    { type: 'application', name: 'viffr-runtime', version: runtimeManifest.engineVersion, hashes: [{ alg: 'SHA-256', content: runtimeManifest.sha256 }], licenses: [{ license: { id: 'Apache-2.0' } }] },
    { type: 'file', name: whisperModel.name, hashes: [{ alg: 'SHA-256', content: whisperModel.sha256 }], licenses: [{ license: { id: 'MIT' } }] },
    ...rustPackages.map(pkg => ({ type: 'library', 'bom-ref': `cargo:${pkg.name}@${pkg.version}`, name: pkg.name, version: pkg.version,
      purl: `pkg:cargo/${pkg.name}@${pkg.version}`, licenses: [{ expression: pkg.license.replaceAll('/', ' OR ') }] })),
    ...inventory.map(pkg => ({ type: 'library', 'bom-ref': pkg.path, name: pkg.name, version: pkg.version,
      purl: `pkg:npm/${pkg.name.replace('@', '%40')}@${pkg.version}`, licenses: [{ license: { id: pkg.license } }] }))],
}, null, 2) + '\n');
const installer = releaseInstaller();
writeFileSync(join(target, installer.name), installer.content, { mode: 0o755 });
writeFileSync(join(target, 'viffr-release.json'), JSON.stringify({ version: 1, dataVersion: 1, runtimeProtocol: 1, runtimeEngine: 'rust', releaseVersion: version,
  distribution: serviceOnly ? 'service' : 'full',
  platform: process.platform, arch: process.arch, nodeVersion: process.version, commit: process.env.GITHUB_SHA ?? null }, null, 2) + '\n');
console.log(target);
