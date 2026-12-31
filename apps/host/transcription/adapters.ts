import type { HttpTranscriptionMapping, TranscriptionAdapterId, TranscriptionProfile, TranscriptionOption } from '../../../packages/transcription/index.ts';
import { DictationError } from './errors.ts';
import { runBundledWhisper } from '../platform/index.ts';
import { whisperPcm } from '../../../packages/transcription/index.ts';
import { setTimeout as delay } from 'node:timers/promises';

export interface TranscriptionRequest {
  profile: TranscriptionProfile; audio: Uint8Array<ArrayBuffer>; mime: string; extension: string;
  key?: string; signal: AbortSignal; fetch: typeof fetch;
}
/** Protocol-specific code lives here, independent of browser capture, jobs, settings, and terminal delivery. */
export interface TranscriptionAdapter {
  readonly concurrency: number;
  transcribe(request: TranscriptionRequest): Promise<string>;
}
function headers({ profile, key }: TranscriptionRequest): Record<string, string> {
  if (profile.auth.type === 'none') return {};
  if (!key) throw new DictationError('This provider requires an API key. Check Voice settings.', 503);
  if (profile.auth.type === 'header') return { [profile.auth.header!]: key };
  return { authorization: `${profile.auth.type === 'token' ? 'Token' : 'Bearer'} ${key}` };
}
export async function providerResponse(response: Response): Promise<string> {
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    const message = response.status === 401 || response.status === 403 ? 'The transcription service rejected the credentials. Check Voice settings.'
      : response.status === 429 ? 'The transcription service is busy or its usage limit was reached. Retry the retained recording later.'
      : response.status === 413 ? 'The service rejected the recording size. Save it and record a shorter prompt.'
      : response.status === 400 || response.status === 404 || response.status === 415 || response.status === 422 ? 'The service rejected the request. Check its endpoint, model, options, and audio format.'
      : 'The transcription service is unavailable. Your recording is retained for retry.';
    throw new DictationError(message, 502);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new DictationError('The transcription service returned no response.', 502);
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new DictationError('The transcription response exceeded 2 MB.', 502); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString('utf8');
}
/** RFC 6901 JSON pointer; never evaluates response paths as code. */
export function transcriptAt(value: unknown, pointer: string): string {
  let current = value;
  for (const escaped of pointer === '' ? [] : pointer.slice(1).split('/')) {
    const key = escaped.replaceAll('~1', '/').replaceAll('~0', '~');
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, key)) throw new DictationError('The service response did not contain the configured transcript field.', 502);
    current = (current as Record<string, unknown>)[key];
  }
  if (typeof current !== 'string') throw new DictationError('The service returned an invalid transcript. Check the response mapping.', 502);
  return current;
}
async function send(request: TranscriptionRequest, endpoint: string, body: BodyInit, extraHeaders: Record<string, string> = {}) {
  return providerResponse(await request.fetch(endpoint, { method: 'POST', body, headers: { ...extraHeaders, ...headers(request) },
    signal: request.signal, redirect: 'error' }));
}
function jsonTranscript(raw: string, pointer: string) {
  let value: unknown; try { value = JSON.parse(raw); } catch { throw new DictationError('The service returned invalid JSON. Check the adapter and response format.', 502); }
  return transcriptAt(value, pointer);
}
function formOptions(form: FormData, options: Record<string, TranscriptionOption>) {
  for (const [name, value] of Object.entries(options)) {
    if (Array.isArray(value)) for (const item of value) form.append(`${name}[]`, String(item));
    else form.set(name, String(value));
  }
}
function queryOptions(endpoint: URL, options: Record<string, TranscriptionOption>) {
  for (const [name, value] of Object.entries(options)) {
    endpoint.searchParams.delete(name);
    for (const item of Array.isArray(value) ? value : [value]) endpoint.searchParams.append(name, String(item));
  }
}
const multipart: TranscriptionAdapter = {
  concurrency: 2,
  async transcribe(request) {
    const { profile } = request, body = new FormData();
    formOptions(body, profile.options);
    body.set('file', new Blob([request.audio], { type: request.mime }), `dictation.${request.extension}`);
    if (profile.adapter !== 'whisper-cpp' && profile.model) body.set('model', profile.model);
    if (profile.adapter === 'openai-compatible' && /^gpt-transcribe(?:-|$)/.test(profile.model)) {
      // The current OpenAI model replaced the singular language field.
      const language = profile.language || (typeof profile.options.language === 'string' ? profile.options.language : '');
      body.delete('language');
      if (language) { body.delete('languages'); body.delete('languages[]'); body.append('languages[]', language); }
    } else if (profile.language) body.set('language', profile.language);
    body.set('response_format', 'json');
    return jsonTranscript(await send(request, profile.endpoint, body), '/text');
  },
};
const deepgram: TranscriptionAdapter = {
  concurrency: 2,
  async transcribe(request) {
    const { profile } = request, endpoint = new URL(profile.endpoint);
    queryOptions(endpoint, profile.options);
    if (profile.model) endpoint.searchParams.set('model', profile.model);
    if (profile.language) endpoint.searchParams.set('language', profile.language);
    return jsonTranscript(await send(request, endpoint.href, new Blob([request.audio]), { 'content-type': request.mime }), '/results/channels/0/alternatives/0/transcript');
  },
};
const assemblyai: TranscriptionAdapter = {
  concurrency: 2,
  async transcribe(request) {
    const base = new URL(request.profile.endpoint);
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    const uploaded = JSON.parse(await send(request, new URL('upload', base).href, new Blob([request.audio]), { 'content-type': 'application/octet-stream' }));
    if (typeof uploaded.upload_url !== 'string') throw new DictationError('The service did not return an audio upload URL.', 502);
    const body = { ...request.profile.options, audio_url: uploaded.upload_url,
      ...(request.profile.model ? { speech_models: [request.profile.model] } : {}),
      ...(request.profile.language ? { language_code: request.profile.language } : {}) };
    let result = JSON.parse(await send(request, new URL('transcript', base).href, JSON.stringify(body), { 'content-type': 'application/json' }));
    if (typeof result.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(result.id)) throw new DictationError('The service returned an invalid transcription job ID.', 502);
    // Derive polling URLs from the configured endpoint, never a provider-supplied URL.
    const endpoint = new URL(`transcript/${result.id}`, base).href;
    while (result.status === 'queued' || result.status === 'processing') {
      await delay(1000, undefined, { signal: request.signal });
      result = JSON.parse(await providerResponse(await request.fetch(endpoint, { headers: headers(request), redirect: 'error', signal: request.signal })));
    }
    if (result.status !== 'completed') throw new DictationError('The service could not transcribe this recording. Check its model and options, then retry.', 502);
    return transcriptAt(result, '/text');
  },
};
function customFields(request: TranscriptionRequest, mapping: HttpTranscriptionMapping) {
  const result: Record<string, TranscriptionOption> = { ...request.profile.options };
  if (mapping.modelField && request.profile.model) result[mapping.modelField] = request.profile.model;
  if (mapping.languageField && request.profile.language) result[mapping.languageField] = request.profile.language;
  if (mapping.mimeField) result[mapping.mimeField] = request.mime;
  return result;
}
const http: TranscriptionAdapter = {
  concurrency: 2,
  async transcribe(request) {
    const mapping = request.profile.http!, fields = customFields(request, mapping), endpoint = new URL(request.profile.endpoint);
    let body: BodyInit; const extraHeaders: Record<string, string> = {};
    if (mapping.encoding === 'multipart') {
      const form = new FormData(); formOptions(form, fields);
      form.set(mapping.fileField, new Blob([request.audio], { type: request.mime }), `dictation.${request.extension}`); body = form;
    } else if (mapping.encoding === 'json-base64') {
      body = JSON.stringify({ ...fields, [mapping.fileField]: Buffer.from(request.audio).toString('base64') }); extraHeaders['content-type'] = 'application/json';
    } else {
      queryOptions(endpoint, fields);
      body = new Blob([request.audio]); extraHeaders['content-type'] = request.mime;
    }
    const response = await send(request, endpoint.href, body, extraHeaders);
    return mapping.responseFormat === 'text' ? response : jsonTranscript(response, mapping.responsePath);
  },
};
export const transcriptionRegistry: Readonly<Record<TranscriptionAdapterId, TranscriptionAdapter>> = {
  'builtin-whisper': {
    concurrency: 1,
    async transcribe({ mime, audio, signal }) {
      if (mime !== whisperPcm || audio.byteLength % 2) throw new DictationError('Built-in Whisper requires 16 kHz mono PCM. Refresh Viffr and retry.');
      try { return await runBundledWhisper(audio, signal); }
      catch {
        signal.throwIfAborted();
        throw new DictationError('Built-in Whisper could not process this recording. Check the installation and available memory, then retry.', 503);
      }
    },
  },
  'openai-compatible': multipart, 'whisper-cpp': { ...multipart, concurrency: 1 }, deepgram, assemblyai, http,
};
