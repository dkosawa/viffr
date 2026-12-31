import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { hostTransport } from '../../apps/host/mcp/transport.ts';
import { newTranscriptionProfile } from '../../packages/transcription/index.ts';
import type { DictationSettings } from '../../packages/transcription/index.ts';
import { bundledWhisperCapability } from '../../apps/host/platform/index.ts';

test('authenticated host transcribes via a local provider, redacts keys and preserves retry identity', { timeout: 30000 }, async t => {
  let calls = 0, fail = false, payload = '';
  const provider = createServer(async (request, response) => {
    calls++; const chunks = []; for await (const chunk of request) chunks.push(chunk);
    payload = Buffer.concat(chunks).toString();
    assert.equal(request.headers.authorization, 'Bearer fixture-key');
    response.writeHead(fail ? 503 : 200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(fail ? { error: 'provider-secret-should-not-leak' } : { text: 'Research the company over five years.' }));
  });
  await new Promise<void>((resolve, reject) => { provider.once('error', reject); provider.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise<void>(resolve => provider.close(() => resolve())));
  const providerPort = (provider.address() as { port: number }).port;
  const probe = createServer(); await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port; await new Promise<void>(resolve => probe.close(() => resolve()));
  const root = mkdtempSync(join(tmpdir(), 'viffr-dictation-host-'));
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const host = spawn(process.execPath, [join(source, 'apps/host/server.ts')], {
    env: { ...process.env, WORKSPACE_DATA_DIR: root, WORKSPACE_HOST_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; host.stdout.on('data', data => { logs += data; }); host.stderr.on('data', data => { logs += data; });
  t.after(async () => {
    if (host.exitCode === null && host.signalCode === null) {
      const exited = new Promise<void>(resolve => host.once('exit', () => resolve())); host.kill();
      await Promise.race([exited, delay(5000)]);
      if (host.exitCode === null && host.signalCode === null) { host.kill('SIGKILL'); await exited; }
    }
    rmSync(root, { recursive: true, force: true });
  });
  const call = hostTransport(root, port);
  let ready = false;
  for (let i = 0; i < 80; i++) { if (host.exitCode !== null) throw new Error(logs); try { await call('/api/host'); ready = true; break; } catch { await delay(100); } }
  assert.ok(ready, logs);
  const unauthenticated = await fetch(`http://127.0.0.1:${port}/api/dictation/settings`); assert.equal(unauthenticated.status, 401);
  const initial = await call<DictationSettings>('/api/dictation/settings');
  assert.equal(initial.ready, bundledWhisperCapability().available);
  const settings = { ...initial, enabled: true, activeProviderId: 'fixture', providers: [{ ...newTranscriptionProfile('compatible', 'fixture'), model: 'fixture', endpoint: `http://127.0.0.1:${providerPort}/v1/audio/transcriptions`, auth: { type: 'bearer' }, apiKey: 'fixture-key' }] };
  const saved = await call<DictationSettings>('/api/dictation/settings', settings);
  assert.equal(saved.ready, true); assert.equal(saved.providers[0]!.hasApiKey, true); assert.equal(JSON.stringify(saved).includes('fixture-key'), false);
  await assert.rejects(call('/api/dictation/settings', settings), /changed elsewhere/);
  const recording = { requestId: 'integration-recording', mime: 'audio/mp4', audio: Buffer.from('complete fixture recording').toString('base64') };
  assert.deepEqual(await call('/api/dictation/transcribe', recording), { text: 'Research the company over five years.' });
  assert.match(payload, /filename="dictation.mp4"/); assert.match(payload, /complete fixture recording/);
  await call('/api/dictation/transcribe', recording); assert.equal(calls, 1);
  fail = true; const retry = { ...recording, requestId: 'retry-recording' };
  await assert.rejects(call('/api/dictation/transcribe', retry), error => error instanceof Error && /unavailable/.test(error.message) && !error.message.includes('provider-secret'));
  fail = false; await call('/api/dictation/transcribe', retry); assert.equal(calls, 3);
  const job = await call<{id:string;status:string}>('/api/dictation/jobs', { ...recording, requestId: 'async-recording' });
  assert.equal(job.status, 'transcribing');
  let result;
  for (let i=0;i<50;i++) { result = await call<{status:string;text?:string}>(`/api/dictation/jobs/${job.id}`); if(result.status!=='transcribing') break; await delay(20); }
  assert.equal(result?.status, 'complete'); assert.equal(result?.text, 'Research the company over five years.');
  assert.equal(calls, 4);
});
