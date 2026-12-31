import test from 'node:test';
import assert from 'node:assert/strict';
import { localWhisperUnit, localTranscriptionCapability, localTranscriptionUnitPath } from '../apps/host/platform/index.ts';
import { resolve, join } from 'node:path';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { installWhisperModel, whisperAssets } from '../apps/host/platform/index.ts';
test('built-in Whisper selects the correct native package on Intel/AMD and ARM hosts', () => {
  for (const os of ['linux', 'win32', 'darwin'] as const) for (const cpu of ['x64', 'arm64']) {
    const assets = whisperAssets('root', os, cpu)!;
    assert.equal(assets.engine, join('root', 'node_modules', '@fugood', 'node-whisper-' + os + '-' + cpu, 'index.node'));
    assert.equal(assets.model, join('root', 'bin', 'whisper', 'ggml-base.en-q5_1.bin'));
  }
  assert.equal(whisperAssets('root', 'linux', 'ia32'), undefined);
  assert.equal(whisperAssets('root', 'freebsd', 'arm64'), undefined);
});
test('incomplete or failed model downloads never become usable installations', async t => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-whisper-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const status of [200, 503]) {
    await assert.rejects(installWhisperModel(join(root, 'model.bin'), undefined, async () => new Response('bad model', {status})),
      status === 200 ? /checksum/ : /download failed/);
    assert.deepEqual(readdirSync(root), []);
  }
});
const config = { server: '/fixture/bin/whisper-server', ffmpeg: '/fixture/bin/ffmpeg', model: '/fixture/model.bin', vadModel: '/fixture/vad.bin', port: 8178, threads: 2, memoryMaxMiB: 1536 };
test('local service installation has explicit platform capabilities while HTTP providers remain portable', () => {
  assert.equal(localTranscriptionCapability('linux').available, true);
  for (const platform of ['darwin', 'win32'] as const) { assert.equal(localTranscriptionCapability(platform).available, false); assert.throws(() => localWhisperUnit(config, platform), /separately/); }
});
test('repeated immediate Whisper failures cannot exhaust the automatic restart budget', () => {
  const unit = localWhisperUnit(config, 'linux');
  assert.match(unit, /^Restart=on-failure$/m);
  const seconds = Number(unit.match(/^RestartSec=(\d+)$/m)?.[1]);
  const interval = Number(unit.match(/^StartLimitIntervalSec=(\d+)$/m)?.[1]);
  const burst = Number(unit.match(/^StartLimitBurst=(\d+)$/m)?.[1]);
  assert.ok(interval > 0 && burst > 0 && seconds * burst > interval);
});
test('local Whisper service is isolated, private, resource-bounded, and independent of terminal keepers', () => {
  const unit = localWhisperUnit(config, 'linux');
  assert.match(unit, /"--host" "127\.0\.0\.1"/); assert.match(unit, /UMask=0077/); assert.match(unit, /RuntimeDirectoryMode=0700/);
  assert.match(unit, /MemoryMax=1536M/); assert.match(unit, /OOMScoreAdjust=500/); assert.match(unit, /KillMode=control-group/);
  assert.match(unit, /"--vad"/); assert.ok(!unit.includes('viffr.service'));
  assert.equal(localTranscriptionUnitPath(resolve('home'), {}), join(resolve('home'), '.config', 'systemd', 'user', 'viffr-transcription.service'));
  assert.throws(() => localWhisperUnit({ ...config, port: 80 }, 'linux'));
  assert.throws(() => localWhisperUnit({ ...config, model: 'relative.bin' }, 'linux'));
  assert.throws(() => localWhisperUnit({ ...config, server: '/bad\npath' }, 'linux'));
  assert.match(localWhisperUnit({ ...config, model: '/model % $ " name.bin' }, 'linux'), /model %% \$\$ \\\" name.bin/);
});
