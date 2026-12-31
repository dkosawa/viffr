import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TailscaleSettingsController } from '../apps/host/service/tailscale-settings.ts';
import { readConfig, writeConfig } from '../apps/host/service/config.ts';
import type { ServiceConfig } from '../apps/host/service/config.ts';
import type { TailscaleAccess } from '../apps/host/web/tailscale.ts';

test('phone settings preserve working access on bind/write failure, reject stale saves, and retain disabled values', async () => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-settings-'));
  const file = join(root, 'service.json');
  const config: ServiceConfig = { version: 1, mode: 'development', checkout: root, dataDirectory: root, runtimeSources: [root], webPort: 5173, hostPort: 4317,
    tailscale: { origin: 'https://computer.tail123.ts.net', login: 'owner@example.com', port: 5180 } };
  writeConfig(file, config);
  const active = new Map<number, TailscaleAccess>();
  let failWrite = false;
  const start = async (access: TailscaleAccess) => {
    if (access.port === 5199) throw new Error('Address already in use');
    active.set(access.port, { ...access });
    return Object.assign(async () => { active.delete(access.port); }, { update(next: TailscaleAccess) { active.set(access.port, { ...next }); } });
  };
  const controller = new TailscaleSettingsController(config, file, start, (path, value) => {
    if (failWrite) throw new Error('Disk full');
    writeConfig(path, value);
  });
  try {
    await controller.start();
    const initial = controller.snapshot();
    const input = { ...initial.configuration, revision: initial.revision };
    await assert.rejects(controller.save({ ...input, port: 5199 }), /already in use/);
    assert.equal(controller.snapshot().revision, initial.revision);
    assert.deepEqual([...active.keys()], [5180]);
    failWrite = true;
    await assert.rejects(controller.save({ ...input, port: 5181 }), /Disk full/);
    assert.deepEqual([...active.keys()], [5180], 'Failed save closes replacement and preserves original');
    assert.deepEqual(readConfig(file), config);
    failWrite = false;
    await assert.rejects(controller.save({ ...input, origin: 'https://evil.example' }), /exact https/);
    await assert.rejects(controller.save({ ...input, port: 5173 }), /separate port/);
    const updated = await controller.save({ ...input, login: 'second@example.com' });
    assert.equal(active.get(5180)?.login, 'second@example.com');
    await assert.rejects(controller.save(input), /changed/);
    const moved = await controller.save({ ...updated.configuration, revision: updated.revision, port: 5181 });
    assert.deepEqual([...active.keys()], [5181]);
    const disabled = await controller.save({ enabled: false, revision: moved.revision });
    assert.equal(active.size, 0);
    assert.equal(disabled.configuration.login, 'second@example.com');
    assert.equal(disabled.configuration.port, 5181);
    assert.equal(readConfig(file).tailscale?.enabled, false);
    const competing = { ...disabled.configuration, enabled: true, revision: disabled.revision };
    const results = await Promise.allSettled([controller.save(competing), controller.save(competing)]);
    assert.equal(results[0]!.status, 'fulfilled'); assert.equal(results[1]!.status, 'rejected');
    writeConfig(file, { ...readConfig(file), webPort: 5174 });
    assert.equal(controller.snapshot().writable, false);
    await assert.rejects(controller.save({ enabled: false, revision: controller.snapshot().revision }), /outside/);
  } finally { await controller.close(); rmSync(root, { recursive: true, force: true }); }
});

test('unmanaged phone settings expose an unavailable capability', async () => {
  const root = tmpdir();
  const controller = new TailscaleSettingsController({ version: 1, mode: 'development', checkout: root, dataDirectory: root,
    runtimeSources: [], webPort: 5173, hostPort: 4317 }, undefined);
  assert.equal(controller.snapshot().available, false);
  await assert.rejects(controller.save({ enabled: true }), /service CLI/);
  await controller.close();
});
