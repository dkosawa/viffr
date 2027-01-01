import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkProgram, checkedVersion, serviceVersions } from '../apps/host/platform/index.ts';

test('display versions come from the release, not its format version or the package baseline', t => {
  const root = mkdtempSync(join(tmpdir(), 'viffr versions '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (name: string, value: object) => writeFileSync(join(root, name), JSON.stringify(value));
  put('package.json', { version: '0.1.0' });
  put('viffr-release.json', { version: 1, distribution: 'service', commit: 'd'.repeat(40), releaseVersion: '0.1.0-alpha.3' });
  put('runtime-manifest.json', { version: 1, protocol: 1, engineVersion: '0.1.2', sha256: 'a'.repeat(64), executable: 'private' });
  const info = serviceVersions(root);
  assert.equal(info.service, '0.1.0-alpha.3');
  assert.equal(info.source, undefined);
  assert.equal(info.distribution, 'headless');
  assert.equal(info.build, 'dddddddddddd');
  assert.equal(info.runtimeVersion, '0.1.2');
  assert.equal(info.runtimeBuild, 'aaaaaaaaaaaa');
  assert.equal(info.node, process.versions.node);
  assert.equal(JSON.stringify(info).includes('private'), false);
  put('viffr-release.json', { version: 1 });
  assert.equal(serviceVersions(root).service, undefined);
  assert.equal(serviceVersions(root).source, undefined);
  assert.equal(info.service, '0.1.0-alpha.3');
});

test('the agent launch check retains just the parsed version', async () => {
  assert.equal(await checkProgram(process.execPath), undefined);
  assert.equal(checkedVersion(process.execPath), process.versions.node);
});
