import { posix } from 'node:path';
interface LockEntry { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string>; dev?: boolean; devOptional?: boolean; [key: string]: unknown }
interface Lock { name: string; lockfileVersion: number; packages: Record<string, LockEntry>; [key: string]: unknown }
interface Package { name: string; dependencies: Record<string, string>; [key: string]: unknown }
/** Derive a locked service dependency graph; no new versions or network resolution. */
export function servicePackage(pkg: Package, lock: Lock) {
  if (lock.lockfileVersion !== 3) throw new Error('Service packaging requires lockfile version 3.');
  // Releases launch the bundled Rust runtime; legacy Node-keeper dev dependencies
  // (node-pty and addon-serialize) are not needed by the service process.
  const roots = ['@xterm/headless', '@modelcontextprotocol/sdk', 'zod', 'ws', 'quickjs-emscripten'];
  const dependencies = Object.fromEntries(roots.map(name => {
    if (!pkg.dependencies[name]) throw new Error(`Missing service dependency ${name}`);
    return [name, pkg.dependencies[name]];
  }));
  const manifest: Package = { ...pkg, name: 'viffr-service', dependencies };
  delete manifest.devDependencies; delete manifest.scripts;
  const root: LockEntry = { ...lock.packages[''], name: manifest.name, dependencies };
  delete root.devDependencies; delete root.hasInstallScript;
  const packages: Record<string, LockEntry> = { '': root };
  function locate(name: string, from: string): string | undefined {
    let base = from;
    for (;;) {
      const candidate = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
      if (lock.packages[candidate]) return candidate;
      if (!base) return undefined;
      base = posix.dirname(base); if (base === '.') base = '';
    }
  }
  function visit(name: string, from: string, optional = false) {
    const path = locate(name, from);
    if (!path) { if (optional) return; throw new Error(`Missing locked service dependency ${name} from ${from}`); }
    if (packages[path]) return;
    const entry = { ...lock.packages[path]! }; delete entry.dev; delete entry.devOptional; packages[path] = entry;
    for (const name of Object.keys(entry.dependencies ?? {})) visit(name, path);
    for (const name of Object.keys(entry.optionalDependencies ?? {})) visit(name, path, true);
    for (const name of Object.keys(entry.peerDependencies ?? {})) visit(name, path, true);
  }
  roots.forEach(name => visit(name, ''));
  for (const name of Object.keys(root.optionalDependencies ?? {})) visit(name, '');
  return { manifest, lock: { ...lock, name: manifest.name, packages } };
}
