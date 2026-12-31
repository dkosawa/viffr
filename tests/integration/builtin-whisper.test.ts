import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DictationService } from '../../apps/host/dictation.ts';
import { whisperAssets } from '../../apps/host/platform/index.ts';
import { whisperPcm } from '../../packages/transcription/index.ts';

test('fresh host transcribes English locally without settings, audio files or external requests', {
  timeout: 90000, skip: !whisperAssets() ? 'No native engine for this host' : process.env.VIFFR_SKIP_WHISPER === '1' && 'Whisper installation explicitly skipped',
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-whisper-'));
  const service = new DictationService(root, async () => assert.fail('Unexpected HTTP transcription'));
  t.after(() => { service.close(); rmSync(root, { recursive: true, force: true }); });
  const settings = service.settings();
  assert.equal(settings.ready, true, settings.whisperUnavailable);
  assert.equal(settings.activeProviderId, 'builtin-whisper');
  // Synthetic eSpeak NG en-us speech, 16 kHz mono PCM16 with a 44-byte WAV header.
  const audio = readFileSync(new URL('../fixtures/whisper-speech.wav', import.meta.url)).subarray(44).toString('base64');
  const input = { requestId: 'native-whisper-test', mime: whisperPcm, audio };
  const result = await service.transcribe(input);
  assert.match(result.text, /science museum/i);
  assert.deepEqual(await service.transcribe(input), result);
  assert.deepEqual(readdirSync(root), []);
});
