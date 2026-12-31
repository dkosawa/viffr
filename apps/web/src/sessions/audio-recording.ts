/** Browser microphone capture only. Recognition runs separately; pauses never stop a recording. */
export type RecordingStatus = 'idle' | 'requesting' | 'recording' | 'stopping' | 'ready' | 'error';
export interface RecordingState { status: RecordingStatus; elapsedMs: number; level: number; error: string }
export const recordingMaxBytes = 12 * 1024 * 1024;
export const recordingMaxMs = 10 * 60_000;
export interface RecordingEnvironment {
  getUserMedia(): Promise<MediaStream>;
  createRecorder(stream: MediaStream, options: MediaRecorderOptions): MediaRecorder;
  supports(mime: string): boolean;
  createAudioContext?: () => AudioContext;
  now(): number;
}
export function recordingCapability(environment: Window & typeof globalThis): { environment?: RecordingEnvironment; reason?: string } {
  if (!environment.isSecureContext) return { reason: 'Microphone access requires HTTPS or localhost.' };
  if (!environment.navigator.mediaDevices?.getUserMedia || !environment.MediaRecorder) return { reason: 'Audio recording is unavailable in this browser. You can still type in the terminal.' };
  return { environment: {
    getUserMedia: () => environment.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false }),
    createRecorder: (stream, options) => new environment.MediaRecorder(stream, options),
    supports: mime => environment.MediaRecorder.isTypeSupported(mime),
    createAudioContext: environment.AudioContext ? () => new environment.AudioContext() : undefined,
    now: () => performance.now(),
  } };
}
function recordingError(error: unknown) {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone access was denied. Allow microphone access in your browser settings.';
  if (name === 'NotFoundError') return 'No microphone was found. Connect a microphone and try again.';
  if (name === 'NotReadableError') return 'The microphone is busy or unavailable. Close other recording apps and try again.';
  return 'Could not record audio. Check your microphone and try again.';
}

/** Keeps the completed audio until explicitly discarded, including after a transcription failure. */
export class AudioRecording {
  state: RecordingState = { status: 'idle', elapsedMs: 0, level: 0, error: '' };
  audio: Blob | undefined;
  private generation = 0;
  private recorder: MediaRecorder | undefined;
  private stream: MediaStream | undefined;
  private context: AudioContext | undefined;
  private source: MediaStreamAudioSourceNode | undefined;
  private analyser: AnalyserNode | undefined;
  private chunks: Blob[] = [];
  private size = 0;
  private startedAt = 0;
  private interval: ReturnType<typeof setInterval> | undefined;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private stopPromise: Promise<Blob | undefined> | undefined;
  private resolveStop: ((audio: Blob | undefined) => void) | undefined;
  private interruption = '';
  private readonly environment: RecordingEnvironment;
  private readonly publish: (state: RecordingState) => void;
  constructor(environment: RecordingEnvironment, publish: (state: RecordingState) => void) { this.environment = environment; this.publish = publish; }
  private set(change: Partial<RecordingState>) { this.state = { ...this.state, ...change }; this.publish(this.state); }
  private releaseMicrophone() {
    clearInterval(this.interval); this.interval = undefined;
    if (this.stream) for (const track of this.stream.getTracks()) { track.onended = null; track.stop(); }
    this.stream = undefined;
    this.source?.disconnect(); this.source = undefined; this.analyser = undefined;
    const context = this.context; this.context = undefined;
    if (context) void context.close().catch(() => {});
  }
  private detachRecorder() {
    const recorder = this.recorder; this.recorder = undefined;
    if (recorder) recorder.onstart = recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
    return recorder;
  }
  private settle() { this.resolveStop?.(this.audio); this.resolveStop = undefined; this.stopPromise = undefined; }
  start() {
    if (['requesting', 'recording', 'stopping'].includes(this.state.status)) return;
    this.discard(); const generation = this.generation;
    this.interruption = ''; this.set({ status: 'requesting', elapsedMs: 0, level: 0, error: '' });
    // Resume in the click gesture. Meter failure must never prevent recording.
    try { this.context = this.environment.createAudioContext?.(); void this.context?.resume().catch(() => {}); } catch { this.context = undefined; }
    this.watchdog = setTimeout(() => {
      if (generation !== this.generation) return;
      this.generation++; this.watchdog = undefined;
      const recorder = this.detachRecorder();
      try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch { /* Release tracks below. */ }
      this.releaseMicrophone(); this.set({ status: 'error', error: 'Microphone access did not complete. Check browser permissions and try again.' });
    }, 20_000);
    void Promise.resolve().then(() => this.environment.getUserMedia()).then(stream => {
      if (generation !== this.generation) { for (const track of stream.getTracks()) track.stop(); return; }
      this.stream = stream;
      const tracks = stream.getAudioTracks();
      if (!tracks.length || tracks.every(track => track.readyState === 'ended')) throw new Error('No live audio track');
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(mime => this.environment.supports(mime));
      const recorder = this.recorder = this.environment.createRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
      for (const track of tracks) track.onended = () => {
        if (generation !== this.generation || this.state.status !== 'recording') return;
        this.interruption = 'The microphone was interrupted. The captured audio is available below.'; void this.stop();
      };
      recorder.onstart = () => {
        if (generation !== this.generation || this.state.status !== 'requesting') return;
        clearTimeout(this.watchdog); this.watchdog = undefined; this.startedAt = this.environment.now();
        try {
          if (this.context) {
            this.source = this.context.createMediaStreamSource(stream); this.analyser = this.context.createAnalyser();
            this.analyser.fftSize = 256; this.source.connect(this.analyser);
          }
        } catch { this.analyser = undefined; }
        this.set({ status: 'recording' });
        const samples = new Uint8Array(256);
        this.interval = setInterval(() => {
          if (generation !== this.generation || this.state.status !== 'recording') return;
          const elapsedMs = Math.max(0, this.environment.now() - this.startedAt);
          let level = 0;
          if (this.analyser) {
            this.analyser.getByteTimeDomainData(samples);
            level = Math.min(1, Math.sqrt(samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / samples.length) * 5);
          }
          this.set({ elapsedMs, level });
          if (elapsedMs >= recordingMaxMs) { this.interruption = 'Recording reached ten minutes. Transcribe this recording before starting another.'; void this.stop(); }
        }, 100);
      };
      recorder.ondataavailable = event => {
        if (generation !== this.generation || !event.data.size) return;
        this.chunks.push(event.data); this.size += event.data.size;
        if (this.size > recordingMaxBytes && this.state.status === 'recording') {
          this.interruption = 'Recording exceeded the upload limit. Discard the recording, then make a shorter one.'; void this.stop();
        }
      };
      recorder.onerror = () => {
        if (generation !== this.generation) return;
        this.interruption = 'Recording was interrupted. Any captured audio is available below.'; void this.stop();
      };
      recorder.onstop = () => {
        if (generation !== this.generation) return;
        this.complete(recorder.mimeType);
      };
      recorder.start(250);
    }).catch(error => {
      if (generation !== this.generation) return;
      clearTimeout(this.watchdog); this.watchdog = undefined;
      this.generation++; this.detachRecorder(); this.releaseMicrophone();
      this.set({ status: 'error', error: recordingError(error) }); this.settle();
    });
  }
  private complete(mime: string) {
    this.generation++;
    clearTimeout(this.watchdog); this.watchdog = undefined;
    this.detachRecorder(); this.releaseMicrophone();
    this.audio = this.chunks.length ? new Blob(this.chunks, { type: mime || this.chunks[0]!.type }) : undefined;
    this.chunks = [];
    this.set({ status: this.audio?.size ? 'ready' : 'error', level: 0,
      error: this.interruption || (this.audio?.size ? '' : 'No audio was captured. Check your microphone and try again.') });
    this.settle();
  }
  stop(): Promise<Blob | undefined> {
    if (this.state.status === 'requesting') { this.discard(); return Promise.resolve(undefined); }
    if (this.stopPromise) return this.stopPromise;
    if (!this.recorder) return Promise.resolve(this.audio);
    const recorder = this.recorder, generation = this.generation;
    const promise = this.stopPromise = new Promise<Blob | undefined>(resolve => { this.resolveStop = resolve; });
    this.set({ status: 'stopping', level: 0 });
    clearInterval(this.interval); this.interval = undefined;
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => {
      if (generation !== this.generation) return;
      this.interruption = 'The recorder did not finish normally. Any captured audio is available below.';
      this.complete(recorder.mimeType);
    }, 5000);
    try { if (recorder.state !== 'inactive') recorder.stop(); }
    catch { this.complete(recorder.mimeType); }
    // Do not leave the microphone on while waiting for the final dataavailable/stop events.
    this.releaseMicrophone();
    return promise;
  }
  discard() {
    this.generation++; clearTimeout(this.watchdog); this.watchdog = undefined;
    const recorder = this.detachRecorder();
    try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch { /* Release tracks below even if the recorder failed. */ }
    this.releaseMicrophone(); this.audio = undefined; this.chunks = []; this.size = 0;
    this.settle(); this.set({ status: 'idle', elapsedMs: 0, level: 0, error: '' });
  }
  dispose() { this.discard(); }
}
