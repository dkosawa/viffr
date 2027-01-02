import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { connectLocal } from '../apps/desktop/src/probe.mjs';
import { applyDesktopStartup, newerRelease, upgradeService } from '../apps/host/platform/desktop.ts';
import { servicePaths } from '../apps/host/platform/service.ts';

test('Desktop compares only supported numeric releases and never downgrades', () => {
  const versions = ['0.1.0-alpha.2', '0.1.0-alpha.10', '0.1.0', '0.1.1-alpha.1', '0.2.0', '0.10.0', '1.0.0'];
  for (const [a, bundle] of versions.entries()) {
    for (const [b, installed] of versions.entries()) assert.equal(newerRelease(bundle, installed), a > b);
    for (const other of ['unknown', '0.1.0-preview.1', '0.1.0-alpha', '1.0.0+custom']) {
      assert.equal(newerRelease(bundle, other), false);
      assert.equal(newerRelease(other, bundle), false);
    }
  }
});

test('Desktop awaits upgrades for both running and stopped services before the final identity check', async () => {
  for (const running of [true, false]) {
    const events: string[] = [];
    await connectLocal(5173, async () => assert.fail('unexpected first-time setup'), async () => {
      events.push('probe');
      if (!running && events.length === 1) throw Object.assign(new Error(), { code: 'ECONNREFUSED' });
    }, async (port, online) => {
      assert.equal(port, 5173);
      assert.equal(online, running);
      events.push('upgrade');
      return true;
    });
    assert.deepEqual(events, ['probe', 'upgrade', 'probe']);
  }
  await assert.rejects(connectLocal(5173, async () => {}, async () => { throw new Error('invalid headers'); },
    async () => assert.fail('never upgrade on failed identification')), /invalid headers/);
});

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'viffr upgrade '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = servicePaths(root, {});
  const put = (path: string, value: object) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
  };
  const release = join(root, 'old');
  const directory = join(root, 'new');
  const config = { version: 1, mode: 'release', release, webPort: 5200, hostPort: 4400, dataDirectory: join(root, 'custom-data') };
  put(paths.config, config);
  put(join(dirname(paths.launcher), 'installation.json'), { version: 1, configFile: paths.config });
  for (const file of [paths.unit, paths.command, paths.launcher]) put(file, {});
  put(join(config.dataDirectory, 'workspace-state.json'), { hostId: 'machine' });
  const manifest = { version: 1, distribution: 'full', platform: process.platform, arch: process.arch, dataVersion: 1,
    runtimeProtocol: 1, releaseVersion: '0.1.0-alpha.3' };
  put(join(release, 'viffr-release.json'), manifest);
  const events: string[] = [];
  const ops = {
    paths,
    managedStatus: async (port: number, id?: string): Promise<string | undefined> => {
      assert.equal(port, config.webPort);
      assert.equal(id, 'machine');
      events.push('identify');
      return undefined; // Alpha 3 has no version in the status response.
    },
    extractService: async () => {
      events.push('extract');
      put(join(directory, 'viffr-release.json'), { ...manifest, releaseVersion: '0.1.0-alpha.4' });
      return { directory, node: join(directory, 'node') };
    },
    activate: async (_paths: typeof paths, target: string) => {
      events.push(target);
      put(paths.config, { ...config, release: target });
    },
  };
  const upgrade = () => upgradeService(root, '0.1.0-alpha.4', config.webPort, true, undefined, ops);
  return { paths, config, manifest, release, directory, put, events, ops, upgrade };
}

test('an existing running release upgrades once even when it predates service version reporting', async t => {
  const { upgrade, events, directory } = fixture(t);
  assert.equal(await upgrade(), true);
  assert.equal(await upgrade(), false);
  assert.deepEqual(events, ['identify', 'extract', 'identify', directory]);
});

test('only the matching registered full release can upgrade', async t => {
  const { upgrade, paths, config, manifest, put, ops, events } = fixture(t);
  for (const change of [{ mode: 'development' }, { webPort: 5173 }, { interface: 'headless' }, { browserAccounts: {} }]) {
    put(paths.config, { ...config, ...change });
    assert.equal(await upgrade(), false);
  }
  put(paths.config, config);
  for (const change of [{ distribution: 'service' }, { arch: 'unknown' }, { runtimeProtocol: 2 }, { releaseVersion: '0.1.0-alpha.5' }]) {
    put(join(config.release, 'viffr-release.json'), { ...manifest, ...change });
    assert.equal(await upgrade(), false);
  }
  put(join(config.release, 'viffr-release.json'), manifest);
  ops.managedStatus = async () => { throw new Error('wrong machine'); };
  assert.equal(await upgrade(), false);
  ops.managedStatus = async () => '0.1.0-alpha.8';
  assert.equal(await upgrade(), false);
  assert.deepEqual(events, []);
});

test('a concurrent installation during unpacking is never overridden', async t => {
  const { ops, upgrade, paths, directory, put, config } = fixture(t);
  const extract = ops.extractService;
  ops.extractService = async () => {
    put(paths.config, { ...config, mode: 'development' });
    return extract();
  };
  await assert.rejects(upgrade(), /installation changed/);
  assert.equal(existsSync(directory), false);
  assert.equal(JSON.parse(readFileSync(paths.config, 'utf8')).mode, 'development');
});

test('failed activation restores the previous release and keeps both keeper roots', async t => {
  const { ops, upgrade, paths, directory, release, events } = fixture(t);
  const activate = ops.activate;
  ops.activate = async (paths, target) => {
    await activate(paths, target);
    if (target === directory) throw new Error('not ready');
  };
  await assert.rejects(upgrade(), /running again.*not ready/);
  assert.deepEqual(events.slice(-2), [directory, release]);
  assert.equal(JSON.parse(readFileSync(paths.config, 'utf8')).release, release);
  assert.ok(existsSync(directory) && existsSync(release));
});

test('a stopped older service upgrades before the normal start path', async t => {
  const { ops, config, paths, put, events, directory } = fixture(t);
  const listeners = [createServer(), createServer()];
  const [webPort, hostPort] = await Promise.all(listeners.map(async server => {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    return (server.address() as { port: number }).port;
  }));
  await Promise.all(listeners.map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  put(paths.config, { ...config, webPort, hostPort });
  assert.equal(await upgradeService('', '0.1.0-alpha.4', webPort!, false, undefined, ops), true);
  assert.deepEqual(events, ['extract', directory]);
});

function startupFixture(t: TestContext) {
  const { paths, config, manifest, events, put } = fixture(t);
  const operations = {
    paths,
    managedStatus: async (port: number, hostId?: string) => {
      assert.equal(port, config.webPort);
      assert.equal(hostId, 'machine');
      events.push('identify');
      return manifest.releaseVersion;
    },
    configureStartup: async (_paths: typeof paths, mode: 'personal' | 'always-on' | 'status') => {
      events.push(mode);
      return mode === 'always-on' ? 'always-on' as const : 'personal' as const;
    },
    runLauncher: async (command: string, args: string[]) => {
      assert.equal(command, paths.command);
      assert.deepEqual(args, ['restart']);
      events.push('restart');
    },
    bootTaskRunning: async () => {
      events.push('task');
      return events.includes('restart');
    },
    waitForService: async (port: number, id: string | undefined, version: string) => {
      assert.deepEqual([port, id, version], [config.webPort, 'machine', manifest.releaseVersion]);
      events.push('ready');
    },
    recoverPersonal: async () => { events.push('recover'); },
  };
  const apply = (mode: 'personal' | 'always-on' = 'always-on') =>
    applyDesktopStartup(config.webPort, mode, undefined, operations);
  return { apply, operations, events, put, paths, config };
}

test('Desktop switches an idle boot task immediately and verifies both the dashboard and scheduler', async t => {
  const { apply, events } = startupFixture(t);
  await apply();
  assert.deepEqual(events, ['identify', 'always-on', 'identify', 'task', 'restart', 'ready', 'task']);
  events.length = 0;
  await apply('personal');
  assert.deepEqual(events, ['identify', 'personal', 'identify', 'restart', 'ready']);
});

test('Desktop leaves an active boot task alone and does not stop the host on cancellation', async t => {
  const { operations, apply, events } = startupFixture(t);
  operations.bootTaskRunning = async () => true;
  await apply();
  assert.deepEqual(events, ['identify', 'always-on', 'identify']);
  events.length = 0;
  operations.configureStartup = async () => { throw new Error('declined'); };
  await assert.rejects(apply(), /declined/);
  assert.deepEqual(events, ['identify']);
});

test('startup changes reject another dashboard or changed installation before restart', async t => {
  const { operations, apply, events, put, paths, config } = startupFixture(t);
  const identify = operations.managedStatus;
  operations.managedStatus = async () => 'some other release';
  await assert.rejects(apply(), /does not match/);
  assert.deepEqual(events, []);
  operations.managedStatus = identify;
  operations.configureStartup = async () => {
    put(paths.config, { ...config, hostPort: 6111 });
    return 'always-on';
  };
  await assert.rejects(apply(), /installation changed/);
  assert.deepEqual(events, ['identify', 'identify']);
});

test('failed activation attempts local recovery and never reports unverified Always On success', async t => {
  const { operations, apply, events } = startupFixture(t);
  operations.bootTaskRunning = async () => false;
  await assert.rejects(apply(), /dashboard is available.*did not keep/);
  assert.deepEqual(events.slice(-3), ['ready', 'recover', 'ready']);
  operations.runLauncher = async () => { throw new Error('could not launch'); };
  await assert.rejects(apply(), /dashboard is available.*could not launch/);
  assert.deepEqual(events.slice(-2), ['recover', 'ready']);
  operations.recoverPersonal = async () => { throw new Error('offline'); };
  await assert.rejects(apply(), /Could not reconnect.*offline/);
});
