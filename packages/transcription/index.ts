/** Provider-neutral voice settings. Adapters implement protocols; profiles hold user configuration. */
export type TranscriptionAdapterId = 'builtin-whisper' | 'openai-compatible' | 'whisper-cpp' | 'deepgram' | 'assemblyai' | 'http';
export type TranscriptionAuth = { type: 'none' | 'bearer' | 'token' | 'header'; header?: string };
export type TranscriptionScalar = string | number | boolean;
export type TranscriptionOption = TranscriptionScalar | TranscriptionScalar[];
export interface HttpTranscriptionMapping {
  encoding: 'multipart' | 'binary' | 'json-base64';
  fileField: string; modelField: string; languageField: string; mimeField: string;
  responseFormat: 'json' | 'text'; responsePath: string;
}
export interface TranscriptionProfile {
  id: string; name: string; adapter: TranscriptionAdapterId;
  endpoint: string; model: string; language: string; auth: TranscriptionAuth;
  timeoutSeconds: number; allowInsecureHttp: boolean;
  options: Record<string, TranscriptionOption>;
  http?: HttpTranscriptionMapping;
}
export interface DictationConfiguration { enabled: boolean; activeProviderId: string | null; providers: TranscriptionProfile[] }
export interface TranscriptionProfileView extends TranscriptionProfile { hasApiKey: boolean; credentialSource: 'stored' | 'environment' | 'none' }
export interface DictationSettings extends Omit<DictationConfiguration, 'providers'> {
  version: 2; revision: number; providers: TranscriptionProfileView[]; ready: boolean;
  whisperUnavailable?: string;
}
export interface DictationSettingsInput extends Omit<DictationConfiguration, 'providers'> {
  revision: number; providers: (TranscriptionProfile & { apiKey?: string })[];
}
export interface TranscriptionJob {
  id: string; status: 'transcribing' | 'complete' | 'failed' | 'cancelled';
  providerId: string; providerName: string; createdAt: string; elapsedMs: number;
  text?: string; error?: string; errorStatus?: number;
}
export const dictationMaxBytes = 12 * 1024 * 1024;
// Raw mono signed little-endian PCM is only valid for the built-in engine.
export const whisperPcm = 'audio/x-viffr-pcm16';
export const whisperRate = 16000;
export const whisperMaxBytes = whisperRate * 2 * 601; // ten minutes plus codec padding
export const defaultDictationConfiguration: DictationConfiguration = { enabled: false, activeProviderId: null, providers: [] };
export const defaultHttpMapping: HttpTranscriptionMapping = {
  encoding: 'multipart', fileField: 'file', modelField: 'model', languageField: 'language', mimeField: '', responseFormat: 'json', responsePath: '/text',
};
export const transcriptionAdapters: { id: TranscriptionAdapterId; name: string; description: string }[] = [
  { id: 'builtin-whisper', name: 'Built-in Whisper', description: 'English speech recognition on this Viffr computer. No account or API key required.' },
  { id: 'openai-compatible', name: 'OpenAI-compatible', description: 'Multipart audio with a JSON transcript. Works with compatible cloud and local servers.' },
  { id: 'whisper-cpp', name: 'Whisper.cpp', description: 'A Whisper.cpp server with audio conversion enabled.' },
  { id: 'deepgram', name: 'Deepgram', description: 'Pre-recorded audio through the Deepgram Listen API.' },
  { id: 'assemblyai', name: 'AssemblyAI', description: 'Upload, submit, and poll a transcription job through the AssemblyAI v2 API.' },
  { id: 'http', name: 'Custom HTTP', description: 'Configure multipart, binary, or base64 JSON requests and the transcript response field.' },
];
export const transcriptionPresets = [
  { id: 'builtin', name: 'Built-in Whisper', adapter: 'builtin-whisper', endpoint: '', model: 'base.en-q5_1', auth: 'none' },
  { id: 'whisper', name: 'Local Whisper', adapter: 'whisper-cpp', endpoint: 'http://127.0.0.1:8178/inference', model: 'small.en-q5_1', auth: 'none' },
  { id: 'openai', name: 'OpenAI', adapter: 'openai-compatible', endpoint: 'https://api.openai.com/v1/audio/transcriptions', model: 'gpt-transcribe', auth: 'bearer' },
  { id: 'compatible', name: 'OpenAI-compatible service', adapter: 'openai-compatible', endpoint: 'http://127.0.0.1:8080/v1/audio/transcriptions', model: 'whisper-1', auth: 'none' },
  { id: 'deepgram', name: 'Deepgram', adapter: 'deepgram', endpoint: 'https://api.deepgram.com/v1/listen', model: 'nova-3', auth: 'token' },
  { id: 'assemblyai', name: 'AssemblyAI', adapter: 'assemblyai', endpoint: 'https://api.assemblyai.com/v2/', model: 'assemblyai-stt-3-7', auth: 'header' },
  { id: 'custom', name: 'Custom HTTP service', adapter: 'http', endpoint: 'https://example.com/transcribe', model: '', auth: 'bearer' },
] as const;
export function newTranscriptionProfile(presetId: string, id: string): TranscriptionProfile {
  const preset = transcriptionPresets.find(item => item.id === presetId);
  if (!preset) throw new Error('Choose a transcription preset.');
  if (preset.adapter === 'builtin-whisper') return { id, name: preset.name, adapter: preset.adapter, endpoint: '', model: preset.model,
    language: 'en', auth: { type: 'none' }, timeoutSeconds: 600, allowInsecureHttp: false, options: {} };
  return { id, name: preset.name, adapter: preset.adapter, endpoint: preset.endpoint, model: preset.model, language: '',
    auth: { type: preset.auth, ...(preset.auth === 'header' ? { header: 'authorization' } : {}) }, timeoutSeconds: ['whisper-cpp', 'assemblyai'].includes(preset.adapter) ? 300 : 120, allowInsecureHttp: false,
    options: preset.adapter === 'deepgram' ? { smart_format: true } : {}, ...(preset.adapter === 'http' ? { http: { ...defaultHttpMapping } } : {}) };
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid transcription settings.');
  return value as Record<string, unknown>;
}
function string(value: unknown, name: string, limit: number, empty = false): string {
  if (typeof value !== 'string' || value.length > limit || (!empty && !value.trim()) || /[\x00-\x1f\x7f]/.test(value)) throw new Error(`Enter a valid ${name}.`);
  return value.trim();
}
export function isLoopbackEndpoint(endpoint: string) {
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(endpoint).hostname); } catch { return false; }
}
export function transcriptionEndpoint(value: unknown, allowInsecureHttp: boolean): string {
  const endpoint = string(value, 'transcription endpoint', 2048);
  let url: URL; try { url = new URL(endpoint); } catch { throw new Error('Enter a valid transcription endpoint URL.'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('Use an HTTP(S) endpoint without embedded credentials or a fragment.');
  for (const name of url.searchParams.keys()) if (/^(api[-_]?key|key|token|access_token|authorization|secret)$/i.test(name)) throw new Error('Put credentials in the API key field, not the endpoint URL.');
  if (url.protocol === 'http:' && !isLoopbackEndpoint(endpoint) && !allowInsecureHttp) throw new Error('Use HTTPS, or explicitly allow HTTP for this trusted network service.');
  return url.href;
}
const unsafeFields = new Set(['__proto__', 'constructor', 'prototype']);
function field(value: unknown, name: string, empty = true) {
  const result = string(value, name, 128, empty);
  if (result && (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(result) || unsafeFields.has(result))) throw new Error(`Enter a valid ${name}.`);
  return result;
}
export function parseTranscriptionProfile(input: unknown): TranscriptionProfile {
  const value = object(input), id = string(value.id, 'provider ID', 64);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid provider ID.');
  if (!transcriptionAdapters.some(item => item.id === value.adapter)) throw new Error('This transcription adapter is unavailable.');
  const auth = object(value.auth);
  if (value.adapter === 'builtin-whisper') {
    if (auth.type !== 'none' || value.endpoint || value.apiKey || Object.keys(object(value.options)).length)
      throw new Error('Built-in Whisper does not use credentials, an endpoint or custom options.');
    return { ...newTranscriptionProfile('builtin', id), name: string(value.name, 'provider name', 80) };
  }
  if (!['none', 'bearer', 'token', 'header'].includes(String(auth.type))) throw new Error('Choose an authentication method.');
  const header = auth.type === 'header' ? field(auth.header, 'credential header', false).toLowerCase() : undefined;
  if (header && (['host', 'cookie', 'content-type', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'proxy-authorization'].includes(header) || header.startsWith('sec-'))) throw new Error('That credential header is reserved.');
  if (typeof value.allowInsecureHttp !== 'boolean') throw new Error('Choose whether insecure HTTP is allowed.');
  if (!Number.isInteger(value.timeoutSeconds) || Number(value.timeoutSeconds) < 10 || Number(value.timeoutSeconds) > 600) throw new Error('Use a transcription timeout between 10 and 600 seconds.');
  const options = object(value.options);
  if (Object.keys(options).length > 32) throw new Error('Use at most 32 provider options.');
  const parsedOptions: Record<string, TranscriptionOption> = {};
  for (const [name, option] of Object.entries(options)) {
    field(name, 'option name', false);
    if (/^(api[-_]?key|key|token|access_token|authorization|secret)$/i.test(name)) throw new Error('Put credentials in the API key field, not provider options.');
    if (Array.isArray(option) && option.length > 32) throw new Error('Use at most 32 values in each provider option list.');
    for (const item of Array.isArray(option) ? option : [option]) {
      if (typeof item === 'string') string(item, 'option value', 2048, true);
      else if (typeof item !== 'boolean' && !(typeof item === 'number' && Number.isFinite(item))) throw new Error('Provider options must be text, numbers, booleans, or flat lists of these values.');
    }
    parsedOptions[name] = option as TranscriptionOption;
  }
  if (new TextEncoder().encode(JSON.stringify(parsedOptions)).byteLength > 65536) throw new Error('Provider options exceed the 64 KB limit.');
  let http: HttpTranscriptionMapping | undefined;
  if (value.adapter === 'http') {
    const mapping = object(value.http);
    if (!['multipart', 'binary', 'json-base64'].includes(String(mapping.encoding)) || !['json', 'text'].includes(String(mapping.responseFormat))) throw new Error('Choose a request encoding and response format.');
    const responsePath = string(mapping.responsePath, 'transcript JSON pointer', 512, true);
    if (responsePath && (!responsePath.startsWith('/') || /~(?![01])/.test(responsePath) || responsePath.split('/').some(part => unsafeFields.has(part)))) throw new Error('Use a JSON pointer such as /text or /results/0/transcript.');
    http = { encoding: mapping.encoding as HttpTranscriptionMapping['encoding'], responseFormat: mapping.responseFormat as 'json' | 'text', responsePath,
      fileField: field(mapping.fileField, 'audio field', mapping.encoding === 'binary'), modelField: field(mapping.modelField, 'model field'),
      languageField: field(mapping.languageField, 'language field'), mimeField: field(mapping.mimeField, 'MIME field') };
    const names = [http.fileField, http.modelField, http.languageField, http.mimeField].filter(Boolean);
    if (new Set(names).size !== names.length) throw new Error('Request field names must be distinct.');
  }
  return { id, name: string(value.name, 'provider name', 80), adapter: value.adapter as TranscriptionAdapterId,
    endpoint: transcriptionEndpoint(value.endpoint, value.allowInsecureHttp), model: string(value.model, 'model name', 256, true),
    language: string(value.language, 'language code', 32, true), auth: { type: auth.type as TranscriptionAuth['type'], ...(header ? { header } : {}) },
    timeoutSeconds: Number(value.timeoutSeconds), allowInsecureHttp: value.allowInsecureHttp, options: parsedOptions, ...(http ? { http } : {}) };
}
export function parseDictationConfiguration(input: unknown): DictationConfiguration {
  const value = object(input);
  if (typeof value.enabled !== 'boolean' || !Array.isArray(value.providers) || value.providers.length > 16) throw new Error('Use at most 16 transcription providers and choose whether dictation is enabled.');
  const providers = value.providers.map(parseTranscriptionProfile);
  if (new Set(providers.map(item => item.id)).size !== providers.length) throw new Error('Provider IDs must be unique.');
  const activeProviderId = value.activeProviderId === null ? null : string(value.activeProviderId, 'active provider', 64);
  if (activeProviderId && !providers.some(item => item.id === activeProviderId)) throw new Error('Choose an existing active transcription provider.');
  if (value.enabled && !activeProviderId) throw new Error('Choose an active provider before enabling dictation.');
  return { enabled: value.enabled, activeProviderId, providers };
}
