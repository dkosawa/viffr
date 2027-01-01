// Retain the upstream license/notice texts for the installed Notes dependency tree.
import { readFileSync, readdirSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
const root = process.cwd();
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const all = process.argv.includes('--all');
const roots = all ? Object.keys(manifest.dependencies) : Object.keys(manifest.dependencies).filter(name => name.startsWith('@tiptap/') || ['@modelcontextprotocol/sdk', 'zod'].includes(name));
const packages = new Map();
function locate(name, from) {
  let at = from;
  while (at.startsWith(root)) {
    const candidate = join(at, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (at === root) break;
    at = dirname(at);
  }
  return null;
}
function visit(name, from, optional = false) {
  const directory = locate(name, from);
  if (!directory) {
    if (optional) return;
    throw new Error(`Install dependencies before generating notices: missing ${name}`);
  }
  if (packages.has(directory)) return;
  const pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  const lockKey = directory.slice(root.length + 1).replaceAll('\\', '/');
  if (lock.packages[lockKey]?.version !== pkg.version) throw new Error(`Installed version differs from lockfile: ${name}`);
  const files = readdirSync(directory).filter(file => /^(licen[cs]e|copying|notice|third[-_]?party)/i.test(file));
  if (pkg.name === 'node-pty') files.push('deps/winpty/LICENSE');
  function licenseFiles(file) {
    if (statSync(join(directory, file)).isDirectory()) return readdirSync(join(directory, file)).sort().flatMap(child => licenseFiles(`${file}/${child}`));
    return /^(licen[cs]e|copying|notice|third[-_]?party)/i.test(basename(file)) && !/\.(json|exe|dll|node)$/i.test(file) ? [file] : [];
  }
  const texts = files.sort().flatMap(licenseFiles).map(file => {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(join(directory, file)));
    if (text.includes('\0')) throw new Error(`Binary file in license inventory: ${name}/${file}`);
    return { file, text };
  });
  const fallback = { '@xterm/headless@5.5.0': 'xterm-5.5.0.txt', '@xterm/addon-serialize@0.13.0': 'xterm-5.5.0.txt', 'remark-math@6.0.0': 'remark-math.txt', 'rehype-katex@7.0.1': 'remark-math.txt' }[`${pkg.name}@${pkg.version}`];
  if (fallback && !texts.some(({ file }) => /^(licen[cs]e|copying)/i.test(file))) texts.push({ file: `LICENSE (upstream ${fallback === 'xterm-5.5.0.txt' ? 'xterm.js 5.5.0' : 'remark-math'})`, text: readFileSync(join(root, 'third-party', fallback), 'utf8') });
  if (!texts.some(({ file }) => /^(licen[cs]e|copying)/i.test(file))) throw new Error(`Review missing license text: ${name}`);
  packages.set(directory, { name: pkg.name, version: pkg.version, license: pkg.license, texts });
  const dependencies = { ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
  for (const dependency of Object.keys(dependencies).sort()) {
    visit(dependency, directory, dependency in (pkg.optionalDependencies ?? {}) || !!pkg.peerDependenciesMeta?.[dependency]?.optional);
  }
}
for (const name of roots.sort()) visit(name, root);
const records = [...packages.values()].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'));
const output = (all ? 'Third-party licenses for Viffr runtime dependencies\n' : 'Third-party licenses for the Notes editor and MCP dependency tree\n') + 'Generated from package-lock.json and installed package files by npm run licenses:notes.\nThese components retain their upstream licenses. This file includes shared dependencies.\n\n' + records.map(pkg => `${'='.repeat(72)}\n${pkg.name}@${pkg.version} (${pkg.license})\n\n` + pkg.texts.map(({ file, text }) => `--- ${file} ---\n${text}\n`).join('\n')).join('\n');
const target = all ? 'apps/web/public/licenses/runtime-dependencies.txt' : 'apps/web/public/licenses/notes-dependencies.txt';
if (process.argv.includes('--check')) {
  if (!existsSync(target) || readFileSync(target, 'utf8') !== output) throw new Error('Notes notices are stale. Run npm run licenses:notes and review the changes.');
} else writeFileSync(target, output);
console.log(`${all ? 'Runtime' : 'Notes'} notices ${process.argv.includes('--check') ? 'verified' : 'generated'} for ${records.length} packages.`);
