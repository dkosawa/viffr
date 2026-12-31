import test from 'node:test';
import assert from 'node:assert/strict';
import { newTranscriptionProfile } from '../packages/transcription/index.ts';
import { transcriptionRegistry, transcriptAt } from '../apps/host/transcription/adapters.ts';
import type { TranscriptionRequest } from '../apps/host/transcription/adapters.ts';
function request(preset: string, fetch: typeof globalThis.fetch): TranscriptionRequest {
  return { profile: newTranscriptionProfile(preset, 'test'), audio: new TextEncoder().encode('audio bytes'), mime: 'audio/mp4', extension: 'mp4',
    key: 'private-key', signal: new AbortController().signal, fetch };
}
test('Whisper requests JSON, omits model switching, and forwards language and options', async () => {
  const input = request('whisper', async (_url, init) => {
    assert.deepEqual(init!.headers, {}); const form = init!.body as FormData;
    assert.equal(form.get('response_format'), 'json'); assert.equal(form.get('model'), null);
    assert.equal(form.get('language'), 'en'); assert.equal(form.get('temperature'), '0');
    return Response.json({ text: 'Local result' });
  }); input.profile.language = 'en'; input.profile.options = { temperature: 0 };
  assert.equal(await transcriptionRegistry['whisper-cpp'].transcribe(input), 'Local result');
});
test('OpenAI models encode vocabulary lists and use the matching language parameter', async () => {
  for (const model of ['gpt-transcribe', 'gpt-transcribe-2026-07-28', 'whisper-1']) {
    const input = request('openai', async (_url, init) => {
      const form = init!.body as FormData;
      assert.deepEqual(form.getAll('keywords[]'), ['Viffr', 'Stock Scout']);
      if (model.startsWith('gpt-transcribe')) { assert.equal(form.get('language'), null); assert.deepEqual(form.getAll('languages[]'), ['en']); }
      else { assert.equal(form.get('language'), 'en'); assert.equal(form.get('languages[]'), null); }
      return Response.json({ text: 'Vocabulary result' });
    });
    input.profile.model = model; input.profile.language = 'en'; input.profile.options = { keywords: ['Viffr', 'Stock Scout'] };
    assert.equal(await transcriptionRegistry['openai-compatible'].transcribe(input), 'Vocabulary result');
  }
});
test('Deepgram sends raw audio with token authorization and maps its nested result', async () => {
  const input = request('deepgram', async (url, init) => {
    const endpoint = new URL(String(url)); assert.equal(endpoint.searchParams.get('model'), 'nova-3'); assert.equal(endpoint.searchParams.get('smart_format'), 'true'); assert.deepEqual(endpoint.searchParams.getAll('keyterm'), ['Viffr', 'Stock Scout']);
    assert.deepEqual(init!.headers, { authorization: 'Token private-key', 'content-type': 'audio/mp4' });
    assert.equal(await (init!.body as Blob).text(), 'audio bytes');
    return Response.json({ results: { channels: [{ alternatives: [{ transcript: 'Deepgram result' }] }] } });
  }); input.profile.options.keyterm = ['Viffr', 'Stock Scout']; assert.equal(await transcriptionRegistry.deepgram.transcribe(input), 'Deepgram result');
});
test('custom HTTP supports multipart, binary and JSON-base64 with configurable auth and response mapping', async () => {
  for (const encoding of ['multipart', 'binary', 'json-base64'] as const) {
    const input = request('custom', async (url, init) => {
      assert.equal((init!.headers as Record<string, string>)['x-vendor-key'], 'private-key');
      if (encoding === 'multipart') {
        const form = init!.body as FormData; assert.equal((form.get('recording') as File).name, 'dictation.mp4'); assert.equal(form.get('model_id'), 'custom-model');
      } else if (encoding === 'binary') {
        assert.equal(new URL(String(url)).searchParams.get('model_id'), 'custom-model'); assert.equal(await (init!.body as Blob).text(), 'audio bytes');
      } else {
        const body = JSON.parse(String(init!.body)); assert.equal(Buffer.from(body.recording, 'base64').toString(), 'audio bytes'); assert.equal(body.model_id, 'custom-model'); assert.deepEqual(body.hints, ['Viffr', 'stocks']);
      }
      return Response.json({ output: [{ transcript: 'Mapped text' }] });
    });
    input.profile.options.hints = ['Viffr', 'stocks'];
    input.profile.model = 'custom-model'; input.profile.auth = { type: 'header', header: 'x-vendor-key' };
    input.profile.http = { ...input.profile.http!, encoding, fileField: 'recording', modelField: 'model_id', responsePath: '/output/0/transcript' };
    assert.equal(await transcriptionRegistry.http.transcribe(input), 'Mapped text');
  }
  const input = request('custom', async () => new Response('Plain text result')); input.profile.http!.responseFormat = 'text';
  assert.equal(await transcriptionRegistry.http.transcribe(input), 'Plain text result');
});
test('AssemblyAI uploads, submits and polls without following provider-supplied polling URLs', async () => {
  const paths: string[] = [];
  const input = request('assemblyai', async (url, init) => {
    paths.push(String(url)); assert.equal((init!.headers as Record<string, string>).authorization, 'private-key');
    if (paths.length === 1) return Response.json({ upload_url: 'https://cdn.assemblyai.com/audio' });
    if (paths.length === 2) {
      const body = JSON.parse(String(init!.body)); assert.deepEqual(body.speech_models, [input.profile.model]);
      assert.equal(body.audio_url, 'https://cdn.assemblyai.com/audio');
      return Response.json({ id: 'job-123', status: 'processing', url: 'https://untrusted.example' });
    }
    return Response.json({ id: 'job-123', status: 'completed', text: 'Asynchronous result' });
  });
  assert.equal(await transcriptionRegistry.assemblyai.transcribe(input), 'Asynchronous result');
  assert.deepEqual(paths, ['https://api.assemblyai.com/v2/upload', 'https://api.assemblyai.com/v2/transcript', 'https://api.assemblyai.com/v2/transcript/job-123']);
});
test('invalid response mappings, provider failures and redirects never become a transcript or reveal response bodies', async () => {
  assert.equal(transcriptAt({ 'a/b': { '~text': 'Decoded' } }, '/a~1b/~0text'), 'Decoded');
  assert.throws(() => transcriptAt({}, '/constructor'), /configured/);
  for (const response of [Response.json({ output: 1 }), new Response('not json'), new Response('provider-secret', { status: 401 }), new Response(null, { status: 302, headers: { location: 'https://elsewhere.example' } })]) {
    await assert.rejects(transcriptionRegistry.http.transcribe(request('custom', async (_url, init) => {
      assert.equal(init!.redirect, 'error'); return response;
    })), error => error instanceof Error && !error.message.includes('provider-secret'));
  }
});
