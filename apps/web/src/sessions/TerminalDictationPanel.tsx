import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { DictationSettings } from '../../../../packages/transcription/index.ts';
import { AudioRecording, recordingCapability, recordingMaxBytes } from './audio-recording.ts';
import type { RecordingState } from './audio-recording.ts';
import { dictationApi, whisperAudio } from './dictation-api.ts';
import { dictationDrafts } from './dictation-drafts.ts';
import type { DictationDraft } from './dictation-drafts.ts';
import { PromptDeliveryError } from './prompt-delivery.ts';
import { SettingsDialog } from '../settings/SettingsDialog.tsx';
import { VoiceSettings } from '../settings/VoiceSettings.tsx';
import { dictationCue, prepareSound, pulse, releaseCardAudio } from './terminal-feedback.ts';
import './terminal-dictation.css';

export function MicrophoneIcon() {
  return <svg aria-hidden="true" width="15" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/></svg>;
}
export function TerminalDictationPanel({ draftKey, enabled, visible, onInsert, onEnter, onBlurTerminal, showDictate, showEnter, initialFocus = false, chat, onBusy }: {
  draftKey: string; enabled: boolean; visible: boolean;
  onInsert: (text: string) => Promise<{ promptWarning?: string }>;
  onEnter: () => Promise<{ promptWarning?: string }>;
  onBlurTerminal: () => void; showDictate: boolean; showEnter: boolean; initialFocus?: boolean;
  chat?: { sendButton: React.RefObject<HTMLButtonElement | null>; canSend: boolean };
  onBusy?: (busy: boolean) => void;
}) {
  const mounted = useRef(false), pending = useRef(false);
  const operation = useRef(0);
  const button = useRef<HTMLButtonElement>(null);
  const live = useRef(false);
  const [listening, setListening] = useState(false);
  const [setupRequested, setSetupRequested] = useState(initialFocus);
  const focused = useRef(false);
  const owner = useRef(Symbol('recording'));
  const allowed = useRef(enabled && visible); allowed.current = enabled && visible;
  const insert = useRef(onInsert); insert.current = onInsert;
  const enter = useRef(onEnter); enter.current = onEnter;
  const retained = useRef(dictationDrafts.get(draftKey));
  const [draft, setDraft] = useState(retained.current);
  const [settings, setSettings] = useState<DictationSettings>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [progress, setProgress] = useState('');
  const [stage, setStage] = useState<'idle' | 'transcribing' | 'inserting' | 'sending'>('idle');
  const request = useRef<AbortController | undefined>(undefined);
  const [recording, setRecording] = useState<RecordingState>({ status: 'idle', elapsedMs: 0, level: 0, error: '' });
  const [capability] = useState(() => recordingCapability(window));
  const [capture] = useState<AudioRecording | undefined>(() => capability.environment ? new AudioRecording(capability.environment, state => {
    if (state.status === 'ready' && capture?.audio) retain(capture.audio);
    if (state.status === 'error' || state.status === 'ready') {
      live.current = false;
      if (mounted.current) setListening(false);
      dictationDrafts.release(draftKey, owner.current);
    }
    if (mounted.current) setRecording(state);
  }) : undefined);
  useEffect(() => {
    if (recording.status === 'recording') pulse(50);
    if (recording.status === 'stopping') pulse(35);
  }, [recording.status]);
  function retain(audio: Blob) {
    if (retained.current?.audio === audio) return retained.current;
    const value: DictationDraft = { audio, requestId: crypto.randomUUID() };
    dictationDrafts.save(draftKey, value); retained.current = value;
    if (mounted.current) setDraft(value);
    return value;
  }
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = dictationDrafts.subscribe(() => {
      retained.current = dictationDrafts.get(draftKey);
      if (mounted.current) setDraft(retained.current ? { ...retained.current } : undefined);
    });
    const controller = new AbortController();
    let settingsRequest = 0;
    const refreshSettings = () => {
      const version = ++settingsRequest;
      void dictationApi.settings(controller.signal).then(value => { if (mounted.current && version === settingsRequest) setSettings(value); })
        .catch(error => { if (!controller.signal.aborted && mounted.current && version === settingsRequest) setError(error instanceof Error ? error.message : 'Voice settings are unavailable.'); });
    };
    refreshSettings(); window.addEventListener('viffr:voice-settings', refreshSettings);
    const hide = () => { if (document.hidden) interrupt(); };
    // Asking for the microphone moves focus to the browser's own prompt.
    const blur = () => { if (live.current && capture?.state.status !== 'requesting') interrupt(); };
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', hide);
    return () => {
      mounted.current = false; live.current = false; operation.current++; window.removeEventListener('blur', blur); unsubscribe(); controller.abort(); request.current?.abort(); document.removeEventListener('visibilitychange', hide); window.removeEventListener('viffr:voice-settings', refreshSettings);
      if (capture) void stopCapture().finally(() => capture.dispose());
    };
  }, [capture]);
  useEffect(() => { if (!visible || !enabled) interrupt(); }, [visible, enabled, capture]);
  useEffect(() => {
    if (initialFocus && enabled && visible && !focused.current) {
      focused.current = true; button.current?.focus({ preventScroll: true });
    }
  }, [initialFocus, enabled, visible]);
  function interrupt() {
    live.current = false; setListening(false); operation.current++; request.current?.abort(); void stopCapture();
  }
  function finishListening() {
    live.current = false; setListening(false); void finish();
  }
  /** Drops the recording; nothing is transcribed or inserted. */
  function cancelListening() {
    live.current = false; setListening(false); operation.current++;
    capture?.discard(); dictationDrafts.release(draftKey, owner.current);
  }
  async function stopCapture() {
    const audio = await capture?.stop();
    if (audio) retain(audio);
    dictationDrafts.release(draftKey, owner.current);
    return audio;
  }
  function start() {
    if (live.current || pending.current || retained.current || !allowed.current) return false;
    setSetupRequested(true);
    if (!capture || !settings?.ready) return false;
    // Reset before reserving; idle notifications release a previous capture's slot.
    capture.discard();
    if (!dictationDrafts.reserve(draftKey, owner.current)) { setError('A recording is finishing, or other terminals have saved recordings. Finish or discard them before starting another.'); return false; }
    releaseCardAudio();
    setError(''); setNotice(''); onBlurTerminal(); live.current = true; setListening(true); capture.start(); return true;
  }
  async function finish() {
    if (pending.current || !allowed.current) return;
    prepareSound();
    const attempt = ++operation.current;
    const current = () => attempt === operation.current && mounted.current && allowed.current && !document.hidden;
    pending.current = true; setError(''); setNotice('');
    try {
      const wasStarting = capture?.state.status === 'requesting';
      const wasRecording = capture?.state.status === 'recording';
      const audio = await stopCapture();
      let value = retained.current;
      if (audio) value = retain(audio);
      if (!current()) return;
      if (wasStarting && !value) { return; }
      if (value) {
        if (value.uncertain) throw new Error('The transcript may already be in the terminal. Check it before copying or discarding this recording.');
        if (value.audio.size > recordingMaxBytes) throw new Error('This recording exceeds the upload limit. Discard it, then record a shorter prompt.');
        if (!value.text) {
          if (!settings?.ready) throw new Error('Configure Voice in Settings before transcribing. Your recording is retained.');
          if (wasRecording) dictationCue('recorded');
          if (mounted.current) setStage('transcribing');
          const controller = new AbortController(); request.current = controller;
          setProgress('');
          const provider = settings.providers.find(item => item.id === settings.activeProviderId);
          const audio = provider?.adapter === 'builtin-whisper' ? await whisperAudio(value.audio, controller.signal) : value.audio;
          const result = await dictationApi.transcribe(audio, value.requestId, controller.signal, job => {
            if (mounted.current) setProgress(`${job.providerName} · ${Math.floor(job.elapsedMs / 1000)}s`);
          });
          value.text = result.text; dictationDrafts.save(draftKey, value);
        }
        if (!current()) return;
        setStage('inserting');
        value.uncertain = true; dictationDrafts.save(draftKey, value);
        let result;
        try { result = await insert.current(value.text); }
        catch (error) {
          value.uncertain = error instanceof PromptDeliveryError && error.uncertain;
          dictationDrafts.save(draftKey, value); throw error;
        }
        if (mounted.current && attempt === operation.current) dictationCue('insert');
        dictationDrafts.remove(draftKey, value); retained.current = undefined;
        if (mounted.current) { setDraft(undefined); setNotice(result.promptWarning ?? ''); }
        capture?.discard();
      } else if (capture?.state.error) throw new Error(capture.state.error);
    } catch (error) {
      if (mounted.current) {
        setDraft(retained.current ? { ...retained.current } : undefined);
        setError(request.current?.signal.aborted ? 'Transcription cancelled. Your recording is retained.' : error instanceof Error ? error.message : 'Dictation could not finish. Your recording is retained.');
      }
    } finally { request.current = undefined; pending.current = false; if (mounted.current) setStage('idle'); }
  }
  async function sendEnter() {
    if (pending.current || live.current || retained.current || !allowed.current) return;
    pending.current = true; setStage('sending'); setError(''); onBlurTerminal();
    prepareSound();
    const attempt = operation.current;
    try {
      const result = await enter.current();
      if (mounted.current && attempt === operation.current) dictationCue('enter');
      if (mounted.current) setNotice(result.promptWarning ?? '');
    }
    catch (error) { if (mounted.current) setError(error instanceof Error ? error.message : 'Enter could not be sent.'); }
    finally { pending.current = false; if (mounted.current) setStage('idle'); }
  }
  function discard() {
    if (pending.current) return;
    dictationDrafts.remove(draftKey); retained.current = undefined; setDraft(undefined); capture?.discard(); setError(''); setNotice('');
  }
  const active = listening && ['requesting', 'recording'].includes(recording.status);
  const busy = stage !== 'idle' || recording.status === 'stopping';
  useEffect(() => { onBusy?.(listening || busy); }, [listening, busy, onBusy]);
  const duration = `${Math.floor(recording.elapsedMs / 60000)}:${String(Math.floor(recording.elapsedMs / 1000) % 60).padStart(2, '0')}`;
  const status = stage === 'transcribing' ? `Transcribing…${progress ? ` ${progress}` : ''}` : stage === 'inserting' ? 'Inserting transcript…' : stage === 'sending' ? (chat ? 'Sending…' : 'Sending Enter…')
    : recording.status === 'stopping' ? 'Finishing recording…' : notice;
  const problem = error || recording.error || (draft?.uncertain ? 'The transcript may already be in the terminal. Check it before copying or discarding this recording.' : '');
  const setup = setupRequested && !busy && !active && (!capture || !settings?.ready);
  return <>
    {/* A button in use stays until it finishes, so hiding it elsewhere can't strand a recording. */}
    <div className="terminal-voice-buttons">
      {(showDictate || listening || busy) && <button ref={button} type="button" className="terminal-dictate" aria-label="Dictate" aria-pressed={listening}
        title={listening ? 'Stop and insert' : 'Tap to dictate; tap again to insert'}
        disabled={busy || !!draft || !enabled || !visible}
        onPointerDown={event => event.preventDefault()}
        onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}
        onClick={() => { if (live.current) finishListening(); else start(); }}><MicrophoneIcon/><span>Dictate</span></button>}
      {(showEnter || chat) && <button type="button" ref={chat?.sendButton} className="terminal-enter" title={chat ? 'Send message' : 'Press Enter in the terminal'}
        disabled={busy || listening || !!draft || !enabled || !visible || (chat && !chat.canSend)}
        onPointerDown={event => event.preventDefault()} onClick={() => void sendEnter()}>{chat ? <>Send <span aria-hidden="true">↑</span></> : 'Enter ↵'}</button>}
    </div>
    {active && <section className="terminal-dictation is-recording" aria-label="Terminal dictation">
      {recording.status === 'requesting' ? <span className="dictation-notice" role="status">Initializing, please wait…</span>
        : <div className="dictation-recording-indicator" aria-label="Microphone recording">
          <span className="dictation-live-dot" aria-hidden="true"/><strong>Tap Dictate when done</strong><time>{duration}</time>
          <span className="dictation-level" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(recording.level * 100)} style={{ '--voice-level': recording.level } as CSSProperties}><i/></span>
        </div>}
      <button type="button" className="dictation-cancel" onPointerDown={event => event.preventDefault()} onClick={cancelListening}>Cancel</button>
    </section>}
    {!active && (busy || draft || problem || setup || notice) && <section className="terminal-dictation-feedback" aria-label="Dictation status">
      {busy && <div className="dictation-progress"><span className="dictation-notice" role="status">{status}</span>
        {stage === 'transcribing' && <button type="button" onClick={() => { operation.current++; request.current?.abort(); }}>Cancel</button>}</div>}
      {!busy && notice && <span className="dictation-notice" role="status">{notice}</span>}
      {setup && <div className="dictation-setup"><span>{capability.reason || (settings ? 'Set up voice transcription to begin.' : 'Loading voice settings…')}</span><button type="button" onClick={() => setSettingsOpen(true)}>Voice settings</button></div>}
      {!busy && (draft || problem) && <div className={`dictation-recovery${problem ? ' has-error' : ''}`}>
        <p className="dictation-error" role={problem ? 'alert' : 'status'}>{problem || 'Recording retained'}</p>
        {draft && (draft.uncertain ? <button type="button" className="dictation-retry" onClick={() => void navigator.clipboard.writeText(draft.text!).then(() => setNotice('Transcript copied'), () => setError('Could not copy the transcript. Check clipboard access.'))}>Copy text</button>
          : <button type="button" className="dictation-retry" disabled={!enabled || !visible} onClick={() => void finish()}>{draft.text ? 'Insert text' : error ? 'Retry' : 'Transcribe'}</button>)}
        <button type="button" className="dictation-dismiss" aria-label={draft ? 'Discard recording' : 'Dismiss error'} title={draft ? 'Discard recording' : 'Dismiss error'} onClick={discard}>×</button>
      </div>}
    </section>}
    {settingsOpen && <SettingsDialog title="Voice settings" workspaceName="Dictation on this Viffr host" onClose={() => setSettingsOpen(false)} sections={[
      { id: 'voice', title: 'Voice', content: <VoiceSettings onSaved={value => { setSettings(value); setError(''); }}/> },
    ]}/>}
  </>;
}
