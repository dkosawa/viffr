import type { DictationSettings, DictationSettingsInput, TranscriptionJob } from '../../../../packages/transcription/index.ts';
import { whisperMaxBytes, whisperPcm, whisperRate } from '../../../../packages/transcription/index.ts';

// Let the recording browser decode its own codec (including iPhone MP4).
// OfflineAudioContext resamples without playing the recording or opening a mic.
export async function whisperAudio(audio: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  let decoded: AudioBuffer;
  try {
    decoded = await new OfflineAudioContext(1, 1, whisperRate).decodeAudioData(await audio.arrayBuffer());
  } catch {
    throw new Error('This browser could not decode its recording for built-in Whisper. Retry or choose another Voice provider.');
  }
  signal.throwIfAborted();
  if (decoded.sampleRate !== whisperRate || decoded.length * 2 > whisperMaxBytes) throw new Error('Record up to ten minutes for built-in Whisper.');
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
  const pcm = new DataView(new ArrayBuffer(decoded.length * 2));
  for (let i = 0; i < decoded.length; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i]!;
    pcm.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(sample * 32768 / channels.length))), true);
  }
  return new Blob([pcm.buffer], { type: whisperPcm });
}
async function request<T>(path: string, input?: unknown, signal?: AbortSignal, method = input === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch(`/api/dictation/${path}`, { method, keepalive: method === 'DELETE',
    headers: { 'x-workspace-client': '1', 'content-type': 'application/json' },
    body: input === undefined ? undefined : JSON.stringify(input), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) });
  const result = await response.json().catch(() => { throw new Error('The voice service returned an unreadable response. Check the connection and Viffr host.'); });
  if (!response.ok) throw new Error(result.error ?? 'Voice service is unavailable. Update and restart the Viffr host.');
  return result as T;
}
async function encodedAudio(audio: Blob, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    const cancel = () => { reader.abort(); reject(new Error('Transcription cancelled.')); };
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener('abort', cancel, { once: true });
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Could not read the recording. Save it before recording again.'));
    reader.onloadend = () => signal.removeEventListener('abort', cancel);
    try { reader.readAsDataURL(audio); }
    catch { signal.removeEventListener('abort', cancel); reject(new Error('Could not read the recording. Save it before recording again.')); }
  });
}
function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(new Error('Transcription cancelled.')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, 650);
    if (signal.aborted) cancel(); else signal.addEventListener('abort', cancel, { once: true });
  });
}
export const dictationApi = {
  settings: async (signal?: AbortSignal) => {
    const result = await request<DictationSettings>('settings', undefined, signal);
    if (result.version !== 2 || !Array.isArray(result.providers)) throw new Error('Voice settings require the updated Viffr host. Restart Viffr, then reopen this panel.');
    return result;
  },
  save: async (input: DictationSettingsInput) => {
    const result = await request<DictationSettings>('settings', input);
    window.dispatchEvent(new Event('viffr:voice-settings')); return result;
  },
  transcribe: async (audio: Blob, requestId: string, signal: AbortSignal, progress?: (job: TranscriptionJob) => void) => {
    const data = await encodedAudio(audio, signal);
    let submitted = false;
    const cancel = () => { if (submitted) void request(`jobs/${requestId}`, undefined, undefined, 'DELETE').catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      signal.throwIfAborted(); submitted = true;
      // Stable recording identity also recovers a lost submission response without another provider upload.
      let job = await request<TranscriptionJob>('jobs', { requestId, audio: data, mime: audio.type }, signal);
      const deadline = Date.now() + 620000;
      while (job.status === 'transcribing') {
        progress?.(job); await pause(signal);
        if (Date.now() >= deadline) throw new Error('Transcription took too long. Your recording is retained for retry.');
        job = await request<TranscriptionJob>(`jobs/${requestId}`, undefined, signal);
      }
      signal.throwIfAborted();
      if (job.status !== 'complete' || typeof job.text !== 'string') throw new Error(job.error ?? 'Transcription did not complete. Your recording is retained.');
      return { text: job.text };
    } finally { signal.removeEventListener('abort', cancel); }
  },
};
