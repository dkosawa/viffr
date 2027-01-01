// Run the built desktop's --describe handshake. Needs no display, service or installation.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
const dist = 'apps/desktop/dist';
const version = process.argv[2] === '--bundle' ? process.argv[3] : undefined;
const installed = process.argv[version ? 4 : 2];
const candidates = (installed ? [resolve(installed)] : readdirSync(dist).flatMap(dir => [
  join(dist, dir, 'viffr-desktop'), join(dist, dir, 'viffr-desktop.exe'),
  ...(existsSync(join(dist, dir)) && dir.startsWith('mac') ? readdirSync(join(dist, dir)).filter(app => app.endsWith('.app')).map(app => join(dist, dir, app, 'Contents/MacOS', app.slice(0, -4))) : []),
])).filter(existsSync);
if (!candidates.length) throw new Error('No built desktop found. Run npm run desktop:build first.');
// An unpacked Linux build has no root-owned sandbox helper; --describe exits before loading any page.
const args = process.platform === 'linux' ? ['--no-sandbox', '--describe'] : ['--describe'];
for (const executable of candidates) {
  const output = execFileSync(executable, args, { encoding: 'utf8', timeout: 30000 }).trim();
  if (output !== '{"application":"viffr-desktop","protocol":1}') throw new Error(`${executable} returned ${output}`);
  console.log(`${executable}: ${output}`);
  const resources = join(dirname(executable), process.platform === 'darwin' ? '../Resources' : 'resources');
  for (const name of ['LICENSE', 'NOTICE']) {
    if (!readFileSync(join(resources, name)).equals(readFileSync(new URL(`../${name}`, import.meta.url)))) {
      throw new Error(`Desktop ${name} differs from the source.`);
    }
  }
  if (version) {
    const { extractService } = await import(pathToFileURL(join(resources, 'desktop-service.mjs')).href);
    const temp = mkdtempSync(join(tmpdir(), 'viffr-desktop-'));
    try {
      const { node, directory } = await extractService(resources, version, temp);
      const launcher = execFileSync(node, [join(directory, 'viffr.mjs'), '--version'], { encoding: 'utf8', timeout: 30000 });
      if (launcher.trim() !== `Viffr launcher ${version}`) throw new Error('Launcher and bundled service versions differ.');
      const help = execFileSync(node, [join(directory, 'viffr.mjs'), 'help'], { encoding: 'utf8', timeout: 30000 });
      if (!help.includes('Viffr service commands')) throw new Error('Bundled service CLI failed.');
      console.log(`Verified bundled Viffr service ${version}`);
      if (process.platform === 'win32') {
        execFileSync(process.execPath, [fileURLToPath(new URL('./smoke-desktop-upgrade.mjs', import.meta.url)),
          temp, resources, version, directory, node], {
          env: { ...process.env, LOCALAPPDATA: temp }, stdio: 'inherit', timeout: 180000,
        });
      }
    } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  }
}
