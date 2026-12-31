import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { DeviceSettings } from '../apps/host/device-settings.ts';
import { AppearanceStore } from '../apps/host/appearance.ts';
import { AppSettingsStore } from '../apps/host/app-settings.ts';
import { DictationService } from '../apps/host/dictation.ts';
import { ensurePrivateDirectory } from '../apps/host/platform/index.ts';

test('a device follows the host settings until it changes one, then keeps its own copy', () => {
  const parent = mkdtempSync(join(tmpdir(), 'viffr-device-settings-')), root = join(parent, 'data');
  // Windows requires private storage created by the native helper, as the host does at startup.
  ensurePrivateDirectory(root);
  const host = { appearance: new AppearanceStore(root), apps: new AppSettingsStore(root), voice: new DictationService(root) };
  const settings = new DeviceSettings(root, host);
  const from = (device?: string) => ({ headers: device ? { 'x-viffr-device': device } : {} }) as IncomingMessage;
  const phone = from('0123456789ab'), tablet = from('ba9876543210'), hostComputer = from();
  try {
    const defaults = host.voice.settings();
    const changed = settings.store(phone, 'voice', true).save({ ...defaults, enabled: false });
    assert.equal(changed.revision, 1);
    assert.equal(settings.store(phone, 'voice').settings().revision, 1);
    assert.equal(settings.store(tablet, 'voice').settings().revision, 0);
    assert.equal(host.voice.settings().revision, 0, 'the first device save leaves built-in host defaults alone');
    assert.deepEqual(settings.list(phone).overridden, ['voice']);
    settings.reset(phone, 'voice');
    const save = (request: IncomingMessage, associations: Record<string, string>) => {
      const store = settings.store(request, 'apps', true);
      const current = store.list();
      return store.save({ revision: current.revision, apps: current.apps, associations });
    };
    save(hostComputer, { '.a': 'text' });
    assert.equal(settings.store(phone, 'apps').list().revision, 1, 'devices inherit host settings');
    save(phone, { '.b': 'text' });
    assert.ok(existsSync(join(root, 'devices', '0123456789ab', 'app-settings.json')));
    assert.deepEqual(settings.list(phone), { device: true, overridden: ['apps'] });
    save(hostComputer, { '.c': 'text' });
    assert.deepEqual(Object.keys(settings.store(phone, 'apps').list().associations), ['.b'], 'the device keeps its own copy');
    assert.deepEqual(Object.keys(settings.store(tablet, 'apps').list().associations), ['.c'], 'other devices still follow the host');
    assert.deepEqual(Object.keys(settings.store(hostComputer, 'apps').list().associations), ['.c']);
    settings.reset(phone, 'apps');
    assert.deepEqual(Object.keys(settings.store(phone, 'apps').list().associations), ['.c'], 'reset follows the host again');
    assert.throws(() => settings.reset(hostComputer, 'apps'), /Choose a setting group/);
    assert.throws(() => settings.reset(phone, 'secrets'), /Choose a setting group/);
    assert.deepEqual(settings.list(from('../etc')), { device: false, overridden: [] }, 'malformed device IDs are ignored');
  } finally { settings.close(); host.voice.close(); rmSync(parent, { recursive: true, force: true }); }
});
