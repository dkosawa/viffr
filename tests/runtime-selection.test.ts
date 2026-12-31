import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { runtimeSelection, trustedRustExecutable } from '../apps/host/platform/index.ts';

test('runtime selection retains old binaries and rejects incompatible or modified builds', t => {
  // Service registration canonicalizes its source roots. macOS /var is a symlink.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vf-runtime-selection-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(() => runtimeSelection(root), /runtime:build/);
  function install(content: string) {
    const sha256 = createHash('sha256').update(content).digest('hex');
    const executable = join('bin', 'runtimes', sha256, 'viffr-runtime');
    mkdirSync(join(root, 'bin', 'runtimes', sha256), { recursive: true });
    writeFileSync(join(root, executable), content); chmodSync(join(root, executable), 0o755);
    const manifest = { version: 1, protocol: 1, executable, sha256 };
    writeFileSync(join(root, 'runtime-manifest.json'), JSON.stringify(manifest)); return manifest;
  }
  install('build one'); const first = runtimeSelection(root);
  const manifest = install('build two'); const second = runtimeSelection(root);
  assert.notEqual(first.executable, second.executable);
  assert.equal(trustedRustExecutable(first.executable, [root]), true);
  assert.equal(trustedRustExecutable(first.executable, ['/untrusted']), false);
  assert.equal(trustedRustExecutable(join(root, 'bin', 'runtimes', '..', 'elsewhere'), [root]), false);
  writeFileSync(join(root, 'runtime-manifest.json'), JSON.stringify({ ...manifest, protocol: 99 }));
  assert.throws(() => runtimeSelection(root), /Unsupported/);
  writeFileSync(join(root, 'runtime-manifest.json'), JSON.stringify(manifest));
  writeFileSync(second.executable, 'modified'); assert.throws(() => runtimeSelection(root), /checksum/);
});
