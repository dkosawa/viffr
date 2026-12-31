import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioRecording, recordingMaxMs } from '../apps/web/src/sessions/audio-recording.ts';
import type { RecordingEnvironment } from '../apps/web/src/sessions/audio-recording.ts';
import { dictationDrafts } from '../apps/web/src/sessions/dictation-drafts.ts';

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture() {
  let now = 0, holdPermission = false, grant: ((stream: MediaStream) => void) | undefined;
  const tracks: { readyState: string; stopped: number; onended: (() => void) | null; stop(): void }[] = [];
  const recorders: FakeRecorder[] = [];
  class FakeRecorder {
    state = 'inactive'; mimeType = 'audio/mp4';
    onstart: (() => void) | null = null; onstop: (() => void) | null = null; onerror: (() => void) | null = null;
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    start() { this.state = 'recording'; this.onstart?.(); }
    stop() { this.state = 'inactive'; }
    data(text: string) { this.ondataavailable?.({ data: new Blob([text], { type: this.mimeType }) }); }
    finish(text = 'final audio') { this.data(text); this.onstop?.(); }
  }
  const environment: RecordingEnvironment = {
    now: () => now,
    supports: mime => mime === 'audio/mp4',
    getUserMedia: () => {
      const track = { readyState: 'live', stopped: 0, onended: null as (() => void) | null, stop() { this.stopped++; this.readyState = 'ended'; } };
      tracks.push(track);
      const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
      return holdPermission ? new Promise(resolve => { grant = () => resolve(stream); }) : Promise.resolve(stream);
    },
    createRecorder: (_stream, options) => { assert.equal(options.mimeType, 'audio/mp4'); const recorder = new FakeRecorder(); recorders.push(recorder); return recorder as unknown as MediaRecorder; },
  };
  const capture = new AudioRecording(environment, () => {});
  return { capture, environment, tracks, recorders, time: (value: number) => { now = value; },
    holdPermission: () => { holdPermission = true; }, grant: () => grant?.(undefined as unknown as MediaStream) };
}
test('fresh recordings survive pauses, include the final audio chunk, and release every microphone', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = fixture(); t.after(() => f.capture.dispose());
  for (let run = 0; run < 5; run++) {
    f.capture.start(); f.capture.start(); await flush();
    assert.equal(f.recorders.length, run + 1);
    assert.equal(f.capture.state.status, 'recording');
    f.time(run * 60000 + 30000); t.mock.timers.tick(100);
    assert.equal(f.capture.state.status, 'recording', 'silence is not an end condition');
    f.recorders[run]!.data('first ');
    const stopped = f.capture.stop(); assert.equal(stopped, f.capture.stop());
    assert.equal(f.tracks[run]!.stopped, 1); assert.equal(f.capture.state.status, 'stopping');
    f.recorders[run]!.finish('last');
    assert.equal(await (await stopped)!.text(), 'first last');
    assert.equal(f.capture.state.status, 'ready'); assert.equal(f.capture.audio?.type, 'audio/mp4');
  }
});
test('permission cancellation and timeout fence late streams and permit a fresh attempt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  for (const cancel of [true, false]) {
    const f = fixture(); t.after(() => f.capture.dispose()); f.holdPermission();
    f.capture.start(); await flush();
    if (cancel) await f.capture.stop(); else t.mock.timers.tick(20000);
    f.grant(); await flush(); assert.equal(f.tracks[0]!.stopped, 1); assert.equal(f.recorders.length, 0);
    assert.equal(f.capture.state.status, cancel ? 'idle' : 'error');
    f.capture.start(); await flush(); f.grant(); await flush();
    assert.equal(f.capture.state.status, 'recording');
  }
});
test('interruption retains audio without resuming or transcribing; stale recorder callbacks cannot overwrite it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = fixture(); t.after(() => f.capture.dispose()); f.capture.start(); await flush();
  const late = f.recorders[0]!.ondataavailable!;
  f.tracks[0]!.onended!(); f.recorders[0]!.finish('retained');
  assert.equal(f.capture.state.status, 'ready'); assert.match(f.capture.state.error, /interrupted/);
  const blob = f.capture.audio; f.capture.start(); await flush();
  late({ data: new Blob(['stale']) });
  const stopped = f.capture.stop(); f.recorders[1]!.finish('fresh');
  assert.equal(await (await stopped)!.text(), 'fresh'); assert.equal(await blob!.text(), 'retained');
});
test('duration limit and failed stop keep captured bytes; empty recordings fail explicitly', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = fixture(); t.after(() => f.capture.dispose()); f.capture.start(); await flush();
  f.recorders[0]!.data('recoverable'); f.time(recordingMaxMs); t.mock.timers.tick(100);
  assert.equal(f.capture.state.status, 'stopping'); t.mock.timers.tick(5000);
  assert.equal(f.capture.state.status, 'ready'); assert.equal(await f.capture.audio!.text(), 'recoverable');
  f.capture.start(); await flush(); const stopped = f.capture.stop(); f.recorders[1]!.onstop!();
  assert.equal(await stopped, undefined); assert.equal(f.capture.state.status, 'error'); assert.match(f.capture.state.error, /No audio/);
});
test('microphone denial and meter failure do not leave a live microphone or prevent later recording', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = fixture(); t.after(() => f.capture.dispose()); const get = f.environment.getUserMedia;
  f.environment.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  f.capture.start(); await flush(); assert.equal(f.capture.state.status, 'error'); assert.match(f.capture.state.error, /denied/);
  f.environment.getUserMedia = get; f.environment.createAudioContext = () => { throw new Error('no meter'); };
  f.capture.start(); await flush(); assert.equal(f.capture.state.status, 'recording'); f.capture.dispose(); assert.equal(f.tracks[0]!.stopped, 1);
});
test('draft reservations bound simultaneous capture and retain recordings across view lifetimes', () => {
  const owner = Symbol('test'), other = Symbol('new view');
  const keys = Array.from({ length: 8 }, (_, i) => `test-${i}`);
  try {
    for (const key of keys) assert.equal(dictationDrafts.reserve(key, owner), true);
    assert.equal(dictationDrafts.reserve('ninth', other), false);
    assert.equal(dictationDrafts.reserve(keys[0]!, other), false);
    const draft = { audio: new Blob(['audio']), requestId: 'test-recording' };
    dictationDrafts.save(keys[0]!, draft); assert.equal(dictationDrafts.get(keys[0]!), draft);
    dictationDrafts.release(keys[1]!, other); assert.equal(dictationDrafts.reserve('ninth', other), false);
    dictationDrafts.remove(keys[0]!, { ...draft }); assert.equal(dictationDrafts.get(keys[0]!), draft);
    dictationDrafts.remove(keys[0]!, draft); assert.equal(dictationDrafts.reserve('ninth', other), true);
  } finally { for (const key of keys) { dictationDrafts.release(key, owner); dictationDrafts.remove(key); } dictationDrafts.release('ninth', other); }
});
