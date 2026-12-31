import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, statSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { prepareNativeDependencies } from '../apps/host/platform/index.ts';

function fixture(t: { after: (fn: () => void) => void }, architecture: string) {
  const root = mkdtempSync(join(tmpdir(), 'vf-native-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'node-pty', version: '1.1.0' }));
  const helper = join(root, 'prebuilds', `darwin-${architecture}`, 'spawn-helper');
  mkdirSync(dirname(helper), { recursive: true });
  writeFileSync(join(dirname(helper), 'pty.node'), 'native fixture');
  writeFileSync(helper, 'helper fixture'); chmodSync(helper, 0o644);
  return { root, helper };
}
for (const arch of ['arm64', 'x64']) test(`macOS ${arch} helper becomes executable without changing its bytes`, { skip: process.platform === 'win32' }, t => {
  const { root, helper } = fixture(t, arch);
  const before = readFileSync(helper);
  assert.deepEqual(prepareNativeDependencies(root, 'darwin', arch), [helper]);
  assert.equal(statSync(helper).mode & 0o777, 0o755);
  assert.deepEqual(readFileSync(helper), before);
  prepareNativeDependencies(root, 'darwin', arch);
  assert.deepEqual(readFileSync(helper), before);
});
test('native helper preparation leaves Linux and Windows dependencies untouched', () => {
  assert.deepEqual(prepareNativeDependencies('/does-not-exist', 'linux', 'arm64'), []);
  assert.deepEqual(prepareNativeDependencies('/does-not-exist', 'win32', 'x64'), []);
});
test('missing helpers, symlink helpers and unreviewed versions fail before launching', { skip: process.platform === 'win32' }, t => {
  const { root, helper } = fixture(t, 'arm64');
  unlinkSync(helper);
  assert.throws(() => prepareNativeDependencies(root, 'darwin', 'arm64'), /ENOENT/);
  const external = join(root, 'external'); writeFileSync(external, 'untouched'); chmodSync(external, 0o644);
  symlinkSync(external, helper);
  assert.throws(() => prepareNativeDependencies(root, 'darwin', 'arm64'), /regular file/);
  assert.equal(statSync(external).mode & 0o777, 0o644);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'node-pty', version: '2.0.0' }));
  assert.throws(() => prepareNativeDependencies(root, 'darwin', 'arm64'), /Review/);
});
