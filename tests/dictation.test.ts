import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrivateFile, ensurePrivateDirectory } from '../apps/host/platform/index.ts';
import { DictationService } from '../apps/host/dictation.ts';
import { newTranscriptionProfile, parseDictationConfiguration, parseTranscriptionProfile, transcriptionAdapters } from '../packages/transcription/index.ts';
import { transcriptionRegistry } from '../apps/host/transcription/adapters.ts';
const local = newTranscriptionProfile('compatible', 'local');
const configuration = (providers: unknown[] = [local], activeProviderId = 'local', revision = 0) => ({ enabled: true, providers, activeProviderId, revision });
const audio = (requestId = 'recording-123') => ({ requestId, mime: 'audio/mp4', audio: Buffer.from('fixture audio').toString('base64') });
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function fixture(t: { after(fn: () => void): void }, request: typeof fetch = async () => Response.json({ text: 'Test prompt' }), environment = {}) {
  const parent = mkdtempSync(join(tmpdir(), 'viffr-dictation-')), root = join(parent, 'data');
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  // Windows requires private storage created by the native helper, as the host does at startup.
  ensurePrivateDirectory(root);
  return { root, service: new DictationService(root, request, environment, { available: true }) };
}
test('adapter catalog and implementation registry agree', () => {
  assert.deepEqual(Object.keys(transcriptionRegistry).sort(), transcriptionAdapters.map(item => item.id).sort());
});
test('profiles validate endpoint, authentication, mappings, limits and unsafe keys', () => {
  assert.throws(() => parseTranscriptionProfile({ ...local, endpoint: 'http://example.com/audio' }), /HTTPS/);
  assert.equal(parseTranscriptionProfile({ ...local, endpoint: 'http://192.168.1.20:8080/audio', allowInsecureHttp: true }).endpoint, 'http://192.168.1.20:8080/audio');
  for (const endpoint of ['file:///tmp/audio', 'https://user:pass@example.com/audio', 'https://example.com/audio?api_key=secret']) assert.throws(() => parseTranscriptionProfile({ ...local, endpoint }));
  for (const header of ['host', 'content-type', 'cookie', 'sec-fetch-site']) assert.throws(() => parseTranscriptionProfile({ ...local, auth: { type: 'header', header } }));
  assert.throws(() => parseTranscriptionProfile({ ...local, options: JSON.parse('{"__proto__":"unsafe"}') }));
  assert.throws(() => parseDictationConfiguration(configuration([local, local])), /unique/);
  assert.throws(() => parseDictationConfiguration(configuration([local], 'missing')), /existing/);
  assert.throws(() => parseTranscriptionProfile({ ...local, timeoutSeconds: 601 }), /timeout/);
  assert.deepEqual(parseTranscriptionProfile({ ...local, options: { keywords: ['Viffr', 'Stock Scout'] } }).options.keywords, ['Viffr', 'Stock Scout']);
  for (const option of [[['nested']], [{ nested: true }], Array(33).fill('x')]) assert.throws(() => parseTranscriptionProfile({ ...local, options: { invalid: option } }));
  assert.throws(() => parseTranscriptionProfile({ ...local, options: { tooLarge: Array(32).fill('漢'.repeat(2048)) } }), /64 KB/);
  const custom = newTranscriptionProfile('custom', 'custom');
  assert.throws(() => parseTranscriptionProfile({ ...custom, http: { ...custom.http, responsePath: '/__proto__/text' } }), /JSON pointer/);
  assert.throws(() => parseTranscriptionProfile({ ...custom, http: { ...custom.http, fileField: 'model' } }), /distinct/);
});
test('new hosts default to built-in Whisper while saved choices and unavailable installs stay explicit', t => {
  const { root, service } = fixture(t);
  const initial = service.settings();
  assert.ok(initial.ready && initial.enabled);
  assert.equal(initial.providers[0]?.adapter, 'builtin-whisper');
  assert.equal(initial.activeProviderId, initial.providers[0]?.id);
  assert.equal(initial.providers[0]?.endpoint, '');
  for (const patch of [{ apiKey: 'no' }, { endpoint: 'https://example.org' }, { auth: { type: 'bearer' } }]) {
    assert.throws(() => parseTranscriptionProfile({ ...initial.providers[0], ...patch }), /Built-in Whisper/);
  }
  const missing = new DictationService(root, fetch, {}, { available: false, reason: 'Missing engine' });
  assert.equal(missing.settings().ready, false);
  assert.equal(missing.settings().whisperUnavailable, 'Missing engine');
  assert.throws(() => missing.save({ ...initial }), /Missing engine/);
  service.save({ ...initial, enabled: false });
  assert.equal(new DictationService(root, fetch, {}, { available: true }).settings().enabled, false);
  service.save(configuration([local], 'local', 1));
  assert.equal(missing.settings().ready, true);
  assert.equal(missing.settings().activeProviderId, 'local');
  assert.throws(() => service.start({ ...audio(), mime: 'audio/x-viffr-pcm16' }), /provider or recording format changed/);
});
test('versioned settings redact credentials, isolate profile secrets, and clear them on destination changes', t => {
  const { root, service } = fixture(t);
  const cloud = newTranscriptionProfile('openai', 'cloud');
  assert.throws(() => service.save(configuration([cloud], 'cloud')), /API key/);
  const saved = service.save(configuration([{ ...cloud, apiKey: 'secret-for-test' }, local], 'cloud'));
  assert.equal(saved.ready, true); assert.equal(saved.providers[0]!.hasApiKey, true);
  assert.ok(!JSON.stringify(saved).includes('secret-for-test')); assert.equal('apiKey' in saved.providers[0]!, false);
  assert.equal(JSON.parse(readFileSync(join(root, 'dictation.json'), 'utf8')).providers[0].apiKey, 'secret-for-test');
  assert.throws(() => service.save(configuration()), /changed elsewhere/);
  const renamed = service.save(configuration([{ ...cloud, name: 'Renamed' }, local], 'local', 1));
  assert.equal(renamed.providers[0]!.hasApiKey, true, 'renaming and switching active provider preserve keys');
  const changed = service.save({ ...configuration([{ ...cloud, endpoint: 'https://other.example/transcribe' }, local], 'local', 2) });
  assert.equal(changed.providers[0]!.hasApiKey, false);
  assert.equal(changed.providers[1]!.hasApiKey, false);
});
test('version-1 cloud and local settings migrate in memory without destructive rewrites', t => {
  const { root, service } = fixture(t);
  const old = { version: 1, revision: 4, enabled: true, provider: 'local', endpoint: local.endpoint, model: 'legacy', apiKey: 'old-secret' };
  const path = join(root, 'dictation.json'); createPrivateFile(path, JSON.stringify(old));
  const migrated = service.settings(); assert.equal(migrated.version, 2); assert.equal(migrated.revision, 4); assert.equal(migrated.providers[0]!.auth.type, 'bearer');
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).version, 1);
  service.save({ ...migrated }); const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(stored.version, 2); assert.equal(stored.providers[0].apiKey, 'old-secret');
  writeFileSync(path, '{broken'); assert.throws(() => service.settings(), /preserved/); assert.equal(readFileSync(path, 'utf8'), '{broken');
});
test('environment credentials are restricted to the official OpenAI endpoint', t => {
  const { service } = fixture(t, undefined, { OPENAI_API_KEY: 'env-secret' });
  const cloud = newTranscriptionProfile('openai', 'cloud');
  const saved = service.save(configuration([cloud], 'cloud')); assert.equal(saved.providers[0]!.credentialSource, 'environment');
  assert.throws(() => service.save(configuration([{ ...cloud, endpoint: 'https://other.example/audio' }], 'cloud', 1)), /API key/);
});
test('jobs upload once, survive settings edits, and preserve a completed result after a lost response', async t => {
  let calls = 0, release!: (result: Response) => void;
  const cloud = newTranscriptionProfile('openai', 'cloud');
  const { service } = fixture(t, async (url, init) => {
    calls++; assert.equal(url, cloud.endpoint); assert.deepEqual(init?.headers, { authorization: 'Bearer test-key' }); assert.equal(init?.redirect, 'error');
    const form = init!.body as FormData, file = form.get('file') as File;
    assert.equal(form.get('model'), cloud.model); assert.equal(form.get('response_format'), 'json'); assert.equal(file.name, 'dictation.mp4'); assert.equal(await file.text(), 'fixture audio');
    return new Promise(resolve => { release = resolve; });
  });
  service.save(configuration([{ ...cloud, apiKey: 'test-key' }], 'cloud'));
  const first = service.start(audio()); assert.equal(first.status, 'transcribing'); service.start(audio());
  for (let i = 0; i < 10 && !release; i++) await new Promise(resolve => setImmediate(resolve));
  service.save(configuration([local], 'local', 1)); assert.equal(calls, 1);
  release(Response.json({ text: '  Research Apple  ' })); await flush();
  assert.equal(service.job(first.id).text, 'Research Apple'); assert.equal(service.job(first.id).providerId, 'cloud');
  assert.equal(service.start(audio()).text, 'Research Apple'); assert.equal(calls, 1);
  assert.throws(() => service.start({ ...audio(), audio: Buffer.from('different').toString('base64') }), /different audio/);
});
test('provider failures are redacted and explicit retries use the retained recording', async t => {
  let fail = true, calls = 0;
  const { service } = fixture(t, async () => { calls++; return fail ? new Response('leaked-provider-secret', { status: 401 }) : Response.json({ text: 'Recovered prompt' }); }); service.save(configuration());
  await assert.rejects(service.transcribe(audio()), error => error instanceof Error && /credentials/.test(error.message) && !error.message.includes('leaked'));
  assert.equal(service.job('recording-123').status, 'failed'); fail = false;
  assert.deepEqual(await service.transcribe(audio()), { text: 'Recovered prompt' }); assert.equal(calls, 2);
});
test('rejects unsafe payloads and empty, oversized, or control-character transcripts', async t => {
  let text = ''; const { service } = fixture(t, async () => Response.json({ text })); service.save(configuration());
  for (const input of [{ ...audio(), mime: 'text/html' }, { ...audio(), audio: 'not base64' }, { ...audio(), requestId: 'x' }]) await assert.rejects(service.transcribe(input));
  for (text of ['', '   ', 'hello\x1b[31m', 'a'.repeat(8000)]) await assert.rejects(service.transcribe(audio()));
  text = 'Line one\nline two'; assert.deepEqual(await service.transcribe(audio()), { text });
});
test('local concurrency, cancellation and timeouts release job capacity and reject late results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const releases: (() => void)[] = [];
  const { service } = fixture(t, async (_url, init) => new Promise((resolve, reject) => {
    init!.signal!.throwIfAborted(); init!.signal!.addEventListener('abort', () => reject(new Error('aborted secret')), { once: true });
    releases.push(() => resolve(Response.json({ text: 'Done' })));
  }));
  service.save(configuration([{ ...newTranscriptionProfile('whisper', 'local'), timeoutSeconds: 10 }]));
  service.start(audio('first-recording')); await flush();
  assert.throws(() => service.start(audio('second-recording')), /already processing/);
  assert.equal(service.cancel('first-recording').status, 'cancelled'); await flush(); releases[0]!(); await flush();
  assert.equal(service.job('first-recording').status, 'cancelled');
  service.start(audio('second-recording')); await flush(); t.mock.timers.tick(10000); await flush();
  assert.equal(service.job('second-recording').status, 'failed'); assert.match(service.job('second-recording').error!, /timed out/);
  const retry = service.transcribe(audio('first-recording')); await flush(); releases[2]!(); await retry;
});

test('the bounded result cache preserves duplicate submissions at capacity and expires old results', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
  let calls = 0;
  const { service } = fixture(t, async () => { calls++; return Response.json({ text: 'Cached' }); });
  service.save(configuration());
  for (let i = 0; i < 64; i++) await service.transcribe(audio(`recording-${String(i).padStart(3, '0')}`));
  assert.equal(service.start(audio('recording-000')).text, 'Cached'); assert.equal(calls, 64);
  await service.transcribe(audio('recording-064'));
  assert.throws(() => service.job('recording-000'), /expired/);
  assert.equal(service.job('recording-001').text, 'Cached');
  t.mock.timers.tick(600001);
  assert.throws(() => service.job('recording-064'), /expired/);
  await service.transcribe(audio('recording-new'));
});

test('host shutdown aborts provider work and refuses new jobs', async t => {
  const { service } = fixture(t, async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  service.save(configuration()); service.start(audio()); await flush();
  service.close(); await flush();
  assert.equal(service.job('recording-123').status, 'cancelled');
  assert.throws(() => service.start(audio('after-shutdown')), /restarting/);
});
