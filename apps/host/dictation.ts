import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { defaultDictationConfiguration, dictationMaxBytes, newTranscriptionProfile, parseDictationConfiguration, whisperMaxBytes, whisperPcm } from '../../packages/transcription/index.ts';
import type { DictationConfiguration, DictationSettings, TranscriptionJob, TranscriptionProfile } from '../../packages/transcription/index.ts';
import { bundledWhisperCapability, createPrivateFile, ensurePrivateDirectory, validatePrivateFile } from './platform/index.ts';
import { transcriptionRegistry } from './transcription/adapters.ts';
import { DictationError } from './transcription/errors.ts';
export { DictationError } from './transcription/errors.ts';
interface SavedProfile extends TranscriptionProfile { apiKey?: string }
interface SavedSettings extends Omit<DictationConfiguration, 'providers'> { version: 2; revision: number; providers: SavedProfile[] }
interface Job {
  view: TranscriptionJob; fingerprint: string; controller: AbortController;
  promise: Promise<{ text: string }>; finishedAt?: number; timer: ReturnType<typeof setTimeout>;
}
const audioTypes: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/flac': 'flac' };
const credentialIdentity = (profile: TranscriptionProfile) => JSON.stringify([profile.adapter, profile.endpoint, profile.auth]);
function secret(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(value)) throw new DictationError('Enter a valid API key.');
  return value;
}
function migrate(value: Record<string, unknown>): Record<string, unknown> {
  if (value.version !== 1) return value;
  if (value.provider !== 'openai' && value.provider !== 'local') throw new Error('Unsupported old provider');
  const profile = newTranscriptionProfile(value.provider === 'openai' ? 'openai' : 'compatible', 'migrated');
  profile.endpoint = value.provider === 'openai' ? profile.endpoint : String(value.endpoint);
  profile.model = String(value.model);
  if (value.apiKey) profile.auth = { type: 'bearer' };
  return { version: 2, revision: value.revision, enabled: value.enabled, activeProviderId: profile.id, providers: [{ ...profile, apiKey: value.apiKey }] };
}
/** Owns private settings and bounded transcription jobs. Audio is released when the provider request ends. */
export class DictationService {
  private readonly root: string; private readonly path: string; private readonly request: typeof fetch; private readonly environment: NodeJS.ProcessEnv;
  private jobs = new Map<string, Job>();
  private closing = false;
  private pending = new Map<string, number>();
  private readonly whisper: ReturnType<typeof bundledWhisperCapability>;
  constructor(root: string, request = fetch, environment = process.env, whisper = bundledWhisperCapability()) {
    this.whisper = whisper;
    this.root = root; this.path = join(root, 'dictation.json'); this.request = request; this.environment = environment;
  }
  private load(): SavedSettings {
    if (!existsSync(this.path)) {
      if (!this.whisper.available) return { ...defaultDictationConfiguration, providers: [], version: 2, revision: 0 };
      const local = newTranscriptionProfile('builtin', 'builtin-whisper');
      return { enabled: true, activeProviderId: local.id, providers: [local], version: 2, revision: 0 };
    }
    try {
      validatePrivateFile(this.path); const value = migrate(JSON.parse(readFileSync(this.path, 'utf8')));
      if (value.version !== 2 || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1) throw new Error('Invalid settings');
      const config = parseDictationConfiguration(value), raw = value.providers as Record<string, unknown>[];
      return { ...config, version: 2, revision: Number(value.revision), providers: config.providers.map((profile, i) => ({ ...profile, apiKey: secret(raw[i]!.apiKey) })) };
    } catch { throw new DictationError('Voice settings could not be read. Existing data has been preserved.', 500); }
  }
  private key(profile: SavedProfile) {
    return profile.apiKey || (profile.adapter === 'openai-compatible' && profile.endpoint === 'https://api.openai.com/v1/audio/transcriptions' && profile.auth.type === 'bearer'
      ? this.environment.VIFFR_TRANSCRIPTION_API_KEY || this.environment.OPENAI_API_KEY : undefined);
  }
  settings(): DictationSettings {
    const saved = this.load(), active = saved.providers.find(item => item.id === saved.activeProviderId);
    return { ...saved, ...(this.whisper.available ? {} : { whisperUnavailable: this.whisper.reason }),
      ready: saved.enabled && !!active && (active.adapter !== 'builtin-whisper' || this.whisper.available) && (active.auth.type === 'none' || !!this.key(active)),
      providers: saved.providers.map(profile => {
        const { apiKey: _secret, ...configuration } = profile;
        return { ...configuration, hasApiKey: !!this.key(profile), credentialSource: profile.apiKey ? 'stored' : this.key(profile) ? 'environment' : 'none' };
      }) };
  }
  save(input: Record<string, unknown>): DictationSettings {
    const current = this.load();
    if (input.revision !== current.revision) throw new DictationError('Voice settings changed elsewhere. Reload before saving.', 409);
    const configuration = parseDictationConfiguration(input), raw = input.providers as Record<string, unknown>[];
    const providers = configuration.providers.map((profile, i) => {
      const previous = current.providers.find(item => item.id === profile.id);
      const supplied = raw[i]!.apiKey;
      const apiKey = supplied !== undefined ? secret(supplied) : previous && credentialIdentity(previous) === credentialIdentity(profile) ? previous.apiKey : undefined;
      return { ...profile, apiKey };
    });
    const next: SavedSettings = { ...configuration, providers, version: 2, revision: current.revision + 1 };
    const active = providers.find(item => item.id === next.activeProviderId);
    if (next.enabled && active?.adapter === 'builtin-whisper' && !this.whisper.available) throw new DictationError(this.whisper.reason ?? 'Built-in Whisper is unavailable.');
    if (next.enabled && active && active.auth.type !== 'none' && !this.key(active)) throw new DictationError('Add an API key for the active provider before enabling dictation.');
    ensurePrivateDirectory(this.root); const temporary = join(this.root, `dictation-${randomUUID()}.tmp`);
    try { createPrivateFile(temporary, JSON.stringify(next)); renameSync(temporary, this.path); }
    finally { if (existsSync(temporary)) unlinkSync(temporary); }
    // Running jobs retain their selected profile, and completed results survive settings edits.
    return this.settings();
  }
  private prune(reserve = false) {
    const now = Date.now();
    for (const [id, job] of this.jobs) if (job.finishedAt !== undefined && now - job.finishedAt > 10 * 60_000) this.jobs.delete(id);
    while (reserve && this.jobs.size >= 64) {
      const oldest = [...this.jobs].find(([, job]) => job.finishedAt !== undefined);
      if (!oldest) break; this.jobs.delete(oldest[0]);
    }
  }
  start(input: Record<string, unknown>): TranscriptionJob {
    if (this.closing) throw new DictationError('The Viffr host is restarting. Retry the retained recording once it is available.', 503);
    this.prune();
    if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_-]{10,96}$/.test(input.requestId)) throw new DictationError('Invalid recording identity.');
    const mime = typeof input.mime === 'string' ? input.mime.split(';')[0]!.toLowerCase() : '';
    const extension = mime === whisperPcm ? 'pcm' : audioTypes[mime];
    const limit = mime === whisperPcm ? whisperMaxBytes : dictationMaxBytes;
    if (!extension) throw new DictationError('Unsupported recording format. Use WebM, MP4, Ogg, WAV, MP3, or FLAC.');
    if (typeof input.audio !== 'string' || !input.audio.length || input.audio.length % 4 !== 0 || input.audio.length > Math.ceil(limit / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.audio)) throw new DictationError('Recording data is invalid or exceeds the size limit.', 413);
    const audio = Buffer.from(input.audio, 'base64');
    if (!audio.length || audio.length > limit || audio.toString('base64') !== input.audio) throw new DictationError('Recording is empty, invalid, or too large.', 413);
    const fingerprint = createHash('sha256').update(mime).update(audio).digest('hex');
    const previous = this.jobs.get(input.requestId);
    if (previous && previous.fingerprint !== fingerprint) throw new DictationError('That recording ID was already used for different audio.', 409);
    if (previous && ['transcribing', 'complete'].includes(previous.view.status)) return this.job(input.requestId);
    const settings = this.load(), profile = settings.providers.find(item => item.id === settings.activeProviderId);
    if (!settings.enabled || !profile || profile.auth.type !== 'none' && !this.key(profile)) throw new DictationError('Configure an active provider in Voice settings before transcribing.', 503);
    const builtin = profile.adapter === 'builtin-whisper';
    if (builtin !== (mime === whisperPcm)) throw new DictationError('Voice provider or recording format changed. Refresh Viffr and check Voice settings.', 409);
    if (builtin && !this.whisper.available) throw new DictationError(this.whisper.reason ?? 'Built-in Whisper is unavailable.', 503);
    const slot = builtin ? ':whisper' : profile.id;
    const adapter = transcriptionRegistry[profile.adapter], count = this.pending.get(slot) ?? 0;
    if (count >= adapter.concurrency || [...this.pending.values()].reduce((a, b) => a + b, 0) >= 4) throw new DictationError('The transcription service is already processing a recording. Retry shortly; your audio is retained.', 429);
    this.prune(true);
    this.pending.set(slot, count + 1);
    const controller = new AbortController(), started = Date.now();
    const view: TranscriptionJob = { id: input.requestId, status: 'transcribing', providerId: profile.id, providerName: profile.name, createdAt: new Date(started).toISOString(), elapsedMs: 0 };
    const timer = setTimeout(() => controller.abort(new Error('timeout')), profile.timeoutSeconds * 1000); timer.unref?.();
    const job: Job = { view, fingerprint, controller, timer, promise: Promise.resolve({ text: '' }) };
    this.jobs.set(input.requestId, job);
    job.promise = Promise.resolve().then(async () => {
      try {
        const text = (await adapter.transcribe({ profile, audio: new Uint8Array(audio), mime, extension, key: this.key(profile), signal: controller.signal, fetch: this.request })).trim();
        controller.signal.throwIfAborted();
        if (!text) throw new DictationError('No speech was recognized. Retry the retained recording or record a clearer prompt.', 422);
        if (text.length > 7999) throw new DictationError('The transcript is too long for one terminal prompt. Save the recording and use a shorter prompt.', 422);
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) throw new DictationError('The transcript contained unsupported control characters.', 422);
        job.view = { ...view, status: 'complete', text }; return { text };
      } catch (error) {
        const cancelled = job.view.status === 'cancelled';
        const failure = error instanceof DictationError ? error : new DictationError(controller.signal.aborted ? 'Transcription timed out. Your recording is retained; retry or adjust the provider timeout.' : 'Transcription could not finish. Check the connection and Voice settings, then retry the retained recording.', 502);
        if (!cancelled) job.view = { ...view, status: 'failed', error: failure.message, errorStatus: failure.status };
        throw new DictationError(job.view.error ?? failure.message, cancelled ? 499 : failure.status);
      } finally {
        clearTimeout(timer); job.finishedAt = Date.now(); job.view.elapsedMs = job.finishedAt - started;
        const remaining = (this.pending.get(slot) ?? 1) - 1;
        if (remaining > 0) this.pending.set(slot, remaining); else this.pending.delete(slot);
      }
    });
    void job.promise.catch(() => {}); // Polling clients consume the status instead of the promise.
    return this.job(input.requestId);
  }
  job(id: string): TranscriptionJob {
    this.prune();
    const job = this.jobs.get(id); if (!job) throw new DictationError('This transcription result expired. Your browser recording can be retried.', 404);
    return { ...job.view, elapsedMs: job.finishedAt ? job.view.elapsedMs : Date.now() - Date.parse(job.view.createdAt) };
  }
  cancel(id: string): TranscriptionJob {
    const job = this.jobs.get(id); if (!job) throw new DictationError('This transcription result is no longer available.', 404);
    if (job.view.status === 'transcribing') { job.view = { ...job.view, status: 'cancelled', error: 'Transcription cancelled. Your recording is retained.' }; job.controller.abort(); }
    return this.job(id);
  }
  close() {
    this.closing = true;
    for (const [id, job] of this.jobs) if (job.view.status === 'transcribing') this.cancel(id);
  }
  /** Compatibility for trusted callers that still want a single response. Browsers use jobs. */
  async transcribe(input: Record<string, unknown>, signal?: AbortSignal): Promise<{ text: string }> {
    const view = this.start(input), job = this.jobs.get(view.id)!;
    const cancel = () => this.cancel(view.id);
    if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, { once: true });
    try { return await job.promise; } finally { signal?.removeEventListener('abort', cancel); }
  }
}
