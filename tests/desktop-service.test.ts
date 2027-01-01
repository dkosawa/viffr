import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { desktopPlan, archiveTool, validateDesktopRelease } from '../apps/host/platform/desktop.ts';
import { servicePaths } from '../apps/host/platform/service.ts';
import { connectLocal } from '../apps/desktop/src/probe.mjs';
import { microphoneRequest } from '../apps/desktop/src/policy.mjs';

test('only a refused connection may start a service, and it must pass a fresh identity probe', async () => {
  let starts = 0;
  const start = async () => { starts++; };
  await connectLocal(5173, start, async () => {});
  for (const code of ['ETIMEDOUT', 'ECONNRESET', 'INVALID_HEADERS']) {
    await assert.rejects(connectLocal(5173, start, async () => { throw Object.assign(new Error(code), { code }); }), { code });
  }
  assert.equal(starts, 0);
  let attempts = 0;
  await assert.rejects(connectLocal(5173, start, async () => {
    if (++attempts === 1) throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' });
    throw new Error('wrong service');
  }), /wrong service/);
  assert.equal(starts, 1);
  assert.equal(attempts, 2);
});

test('Desktop opens an identified dashboard even when the launcher has not exited', { timeout: 5000 }, async () => {
  let attempts = 0, starts = 0;
  let finish!: () => void;
  const launcher = new Promise<void>(resolve => { finish = resolve; });
  await connectLocal(5173, () => { starts++; return launcher; }, async () => {
    if (++attempts === 1) throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' });
  });
  assert.equal(starts, 1);
  assert.equal(attempts, 2);
  finish();
});

test('automatic setup is for clean default installations only and never replaces existing files', t => {
  const home = mkdtempSync(join(tmpdir(), 'viffr desktop '));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const paths = servicePaths(home, {});
  const put = (path: string, value: object) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
  };
  assert.equal(desktopPlan(5173, paths), 'setup');
  assert.throws(() => desktopPlan(5200, paths), /5173/);
  const registration = join(dirname(paths.launcher), 'installation.json');
  put(registration, { configFile: paths.config });
  assert.throws(() => desktopPlan(5173, paths), /incomplete/);
  const config = { version: 1, mode: 'release', webPort: 5200 };
  put(paths.config, config);
  assert.throws(() => desktopPlan(5173, paths), /5200/);
  assert.throws(() => desktopPlan(5200, paths), /incomplete/);
  for (const file of [paths.unit, paths.command, paths.launcher]) put(file, {});
  assert.equal(desktopPlan(5200, paths), 'start');
  assert.equal(readFileSync(paths.config, 'utf8'), JSON.stringify(config));
  put(paths.config, { ...config, interface: 'headless' });
  assert.throws(() => desktopPlan(5200, paths), /dashboard/);
  put(paths.config, { ...config, mode: 'development' });
  assert.throws(() => desktopPlan(5200, paths), /development/);
  put(paths.config, config);
  put(registration, { configFile: join(home, 'other.json') });
  assert.throws(() => desktopPlan(5200, paths), /incomplete/);
  put(join(home, 'viffr-release.json'), { distribution: 'service' });
  assert.throws(() => validateDesktopRelease(home, '0.1.0-alpha.2'), /full Viffr/);
});

test('archive extraction uses the system utility, including on Windows', () => {
  assert.equal(archiveTool('win32', { SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\System32\\tar.exe');
  assert.throws(() => archiveTool('win32', {}), /SystemRoot/);
  for (const id of ['darwin', 'linux'] as const) assert.equal(archiveTool(id, {}), '/usr/bin/tar');
});

test('microphone requests must be audio only from the selected dashboard main frame', () => {
  const details = { requestingUrl: 'http://localhost:5173/', isMainFrame: true, mediaTypes: ['audio'] };
  assert.ok(microphoneRequest(details, 5173));
  for (const change of [{ isMainFrame: false }, { requestingUrl: 'https://example.com' }, { mediaTypes: [] },
    { mediaTypes: ['video'] }, { mediaTypes: ['audio', 'video'] }, { mediaTypes: undefined }]) {
    assert.equal(microphoneRequest({ ...details, ...change }, 5173), false);
  }
  assert.equal(microphoneRequest(details, 5200), false);
});
