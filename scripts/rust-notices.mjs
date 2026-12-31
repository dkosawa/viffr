// Collect actual license/notice texts for this native Rust build, including std.
// Cargo's locked metadata is screened conservatively; unknown expressions fail closed.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { rustTool } from '../apps/host/platform/index.ts';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
export async function rustNotices(destination, options = {}) {
  const rustc = rustTool('rustc');
  const cargo = rustTool('cargo');
  const { stdout: compiler } = await exec(rustc, ['-vV']);
  const target = /^host: (.+)$/m.exec(compiler)?.[1];
  if (!target || !/(linux|darwin|windows)/.test(target)) throw new Error('Rust distribution notices currently support native Linux/macOS/Windows packages only.');
  const manifest = options.manifest ?? 'Cargo.toml';
  const metadata = JSON.parse((await exec(cargo, ['metadata', '--manifest-path', manifest, '--locked', '--offline', '--format-version', '1', '--filter-platform', target], { maxBuffer: 16 * 1024 * 1024 })).stdout);
  const nodes = new Map(metadata.resolve.nodes.map(node => [node.id, node]));
  const active = new Set();
  function visit(id) { if (active.has(id)) return; active.add(id); for (const dep of nodes.get(id)?.deps ?? []) visit(dep.pkg); }
  for (const member of metadata.workspace_members) visit(member);
  const permitted = new Set(['MIT', 'Apache-2.0', 'MIT OR Apache-2.0', 'Apache-2.0 OR MIT', 'MIT/Apache-2.0', 'Apache-2.0/MIT',
    'BSD-2-Clause OR Apache-2.0', 'Unlicense OR MIT', '(MIT OR Apache-2.0) AND Unicode-3.0']);
  const inventory = [], notices = [];
  for (const pkg of metadata.packages.filter(pkg => !metadata.workspace_members.includes(pkg.id) && active.has(pkg.id)).sort((a,b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`))) {
    if (!permitted.has(pkg.license)) throw new Error(`Review Rust license: ${pkg.name}@${pkg.version}: ${pkg.license}`);
    const root = dirname(pkg.manifest_path);
    const reviewedPatch = !pkg.source && pkg.name === 'vt100' && pkg.version === '0.16.2-viffr.1'
      && pkg.license === 'MIT' && resolve(root) === resolve('vendor/vt100');
    if (!reviewedPatch && !pkg.source?.startsWith('registry+https://github.com/rust-lang/crates.io-index')) throw new Error(`Review non-registry Rust dependency: ${pkg.name}`);
    if (reviewedPatch) readFileSync(join(root, 'NOTICE-VIFFR.md'), 'utf8');
    const files = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isFile() && /^(licen[sc]e|copying|copyright|notice)/i.test(entry.name)).map(entry => entry.name).sort();
    if (!files.some(file => /^(licen[sc]e|copying)/i.test(file))) throw new Error(`Missing packaged license text for ${pkg.name}`);
    inventory.push({ name: pkg.name, version: pkg.version, license: pkg.license, repository: pkg.repository,
      source: reviewedPatch ? 'vendor/vt100; modified upstream source, see NOTICE-VIFFR.md' : pkg.source, files });
    for (const file of files) notices.push(`${pkg.name}@${pkg.version} — ${file}\n${readFileSync(join(root, file), 'utf8')}`);
  }
  mkdirSync(destination, { recursive: true });
  writeFileSync(join(destination, 'rust-dependencies.txt'), notices.join('\n\n========================================\n\n') + '\n');
  writeFileSync(join(destination, 'rust-dependency-inventory.json'), JSON.stringify({ target, compiler, packages: inventory }, null, 2) + '\n');
  cpSync(join(dirname(manifest), 'Cargo.lock'), join(destination, 'Cargo.lock'));
  const sysroot = (await exec(rustc, ['--print', 'sysroot'])).stdout.trim();
  const rustDocs = join(sysroot, 'share', 'doc', 'rust');
  cpSync(join(rustDocs, 'COPYRIGHT-library.html'), join(destination, 'rust-standard-library-COPYRIGHT.html'));
  cpSync(join(rustDocs, 'licenses'), join(destination, 'rust-toolchain-licenses'), { recursive: true });
  console.log(`Rust notices collected for ${inventory.length} native/build dependencies and the standard library (${target}).`);
  return inventory;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await rustNotices(resolve('.local/rust-licenses'));
