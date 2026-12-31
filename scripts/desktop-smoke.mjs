// Run the built desktop's --describe handshake. Needs no display, service or installation.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
const dist = 'apps/desktop/dist';
const candidates = (process.argv[2] ? [resolve(process.argv[2])] : readdirSync(dist).flatMap(dir => [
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
}
