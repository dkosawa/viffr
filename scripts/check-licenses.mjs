import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const lockPath = resolve('package-lock.json');
if (!existsSync(lockPath)) {
  console.error('License inventory blocked: run npm install and commit package-lock.json first.');
  process.exit(1);
}
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
if (!lock.packages) throw new Error('A modern npm lockfile with package records is required');
const rootManifest = JSON.parse(readFileSync('package.json', 'utf8'));
for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
  const declared = rootManifest[group] ?? {}, locked = lock.packages['']?.[group] ?? {};
  if (Object.keys({ ...declared, ...locked }).some(name => declared[name] !== locked[name])) {
    console.error('License inventory blocked: package-lock.json is out of date. Run npm install first.');
    process.exit(1);
  }
}
const permitted = new Set(['MIT', 'Apache-2.0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'CC0-1.0', 'Unlicense', 'Python-2.0']);
// These dev-only SSH fixtures use legacy `licenses` metadata. Reviewed LICENSE
// texts are MIT; pin the fallback so an upgrade requires another review. Optional
// native accelerators may be absent on a CI host. See third-party/README.md.
const reviewedMetadata = { 'ssh2@1.17.0': 'MIT', 'cpu-features@0.0.10': 'MIT', 'buildcheck@0.0.7': 'MIT' };
const inventory = [], issues = [];
for (const [path, record] of Object.entries(lock.packages)) {
  if (!path || record.link) continue;
  const manifestPath = resolve(path, 'package.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
  const name = manifest.name ?? path.split('node_modules/').at(-1);
  const license = record.license ?? manifest.license ?? reviewedMetadata[`${name}@${record.version}`];
  inventory.push({ path, name: manifest.name ?? path.split('node_modules/').at(-1), version: record.version, license: license ?? 'UNKNOWN', dev: !!record.dev });
  // Deliberately conservative: compound expressions require an explicit policy review.
  if (typeof license !== 'string' || !permitted.has(license)) issues.push(`${path}: ${JSON.stringify(license ?? 'UNKNOWN')} requires review`);
}
// The desktop has its own lockfile. Only Electron ships (with Chromium's notices); its builder tools do not.
const desktopLock = JSON.parse(readFileSync('apps/desktop/package-lock.json', 'utf8'));
const desktopManifest = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'));
// Keep the project license and the shipped copies of upstream texts in sync.
for (const [name, manifest, file] of [['root', rootManifest, lock], ['desktop', desktopManifest, desktopLock]]) {
  if (manifest.license !== 'Apache-2.0' || file.packages['']?.license !== manifest.license) {
    issues.push(`${name}: review the project license and lockfile together`);
  }
}
for (const [original, copy] of [
  ['LICENSE', 'LICENSES/Apache-2.0.txt'],
  ...['LICENSE', 'ThirdPartyNotices.txt'].map(file =>
    [`node_modules/monaco-editor/${file}`, `apps/web/public/licenses/monaco-editor/${file}`]),
]) {
  if (!readFileSync(original).equals(readFileSync(copy))) issues.push(`${copy} differs from ${original}`);
}
const fonts = readFileSync('apps/web/public/licenses/fonts.txt', 'utf8');
for (const [pkg, version] of [['katex', '0.16.47'], ['monaco-editor', '0.52.2']]) {
  if (lock.packages[`node_modules/${pkg}`]?.version !== version) issues.push(`Review ${pkg} font attribution for this version`);
}
for (const term of ['CC BY 4.0', 'Reserved Font Names', 'SIL OPEN FONT LICENSE', 'Version 1.1']) {
  if (!fonts.includes(term)) issues.push(`Missing font notice: ${term}`);
}
for (const [name, version] of Object.entries(desktopManifest.devDependencies ?? {})) {
  if (desktopLock.packages?.[`node_modules/${name}`]?.version !== version) issues.push(`apps/desktop/package-lock.json is out of date for ${name}`);
}
if (desktopLock.packages?.['node_modules/electron']?.license !== 'MIT') issues.push('apps/desktop: electron license requires review');
mkdirSync('.local', { recursive: true });
writeFileSync('.local/dependency-inventory.json', JSON.stringify(inventory, null, 2) + '\n');
if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
else console.log(`Metadata screening passed for ${inventory.length} packages. This does not replace notice and license-text review.`);
