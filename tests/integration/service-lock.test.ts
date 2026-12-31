import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireHostLock } from '../../apps/host/platform/service.ts';
import { hostPlatform } from '../../apps/host/platform/index.ts';
test('host ownership excludes a second host and aliases, and permits a clean handoff', async t => {
  if (!hostPlatform.capabilities.host.available) { t.skip('Native host unsupported'); return; }
  const root = mkdtempSync(join(tmpdir(), 'viffr-ownership-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let release: () => Promise<void>;
  try { release = await acquireHostLock(join(root, 'data')); }
  catch (error) {
    if (!process.env.CI && ['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) { t.skip('Sandbox blocks ownership socket listeners'); return; }
    throw error;
  }
  try {
    await assert.rejects(acquireHostLock(join(root, 'data')), /Another host/);
    symlinkSync(join(root, 'data'), join(root, 'alias'));
    await assert.rejects(acquireHostLock(join(root, 'alias')), /Another host/);
  } finally { await release(); }
  await (await acquireHostLock(join(root, 'data')))();
});
