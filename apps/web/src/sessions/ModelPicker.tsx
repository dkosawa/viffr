import { useEffect, useRef, useState } from 'react';
import type { Terminal } from '@xterm/xterm';
import { builtInTerminals, type TerminalRecord } from '../../../../packages/sessions/index.ts';
import { useStableCallback } from '../ui/useStableCallback.ts';
import { chatScreen } from './terminal-chat.ts';
import { modelCommand, modelPickerOpen, modelPrompt, sessionOnlyChoice, typedModelCommand } from './model-picker.ts';
import './model-picker.css';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Opens the CLI's own model list and supplies the keys a phone keyboard lacks.
 * Models, effort levels and what gets saved all stay the CLI's decision. */
export function useModelPicker({ record, terminal, available, control, confirmPrompt, picking, setPicking, send, onOpen, notify }: {
  record: TerminalRecord; terminal: Terminal | undefined; available: boolean;
  control: boolean; confirmPrompt: () => Promise<boolean>;
  picking: boolean; setPicking: (picking: boolean) => void;
  /** Queues keys without recording them as a prompt. False if input is unavailable. */
  send: (data: string) => boolean;
  onOpen: () => void; notify: (message: string) => void;
}) {
  const name = builtInTerminals[record.profile].name;
  const attempt = useRef(0);
  const [queued, setQueued] = useState<QueueState>();
  const [entered, setEntered] = useState(0);
  const [sessionOnly, setSessionOnly] = useState(false);
  function stop() { attempt.current++; setQueued(undefined); setEntered(0); setSessionOnly(false); setPicking(false); }
  useEffect(() => stop, [terminal, record.runtimeId]);

  const prompt = useStableCallback(() => terminal && available
    ? modelPrompt(terminal.buffer.active, terminal.rows, record.profile, record.activity?.state)
    : undefined);
  const canSend = useStableCallback(() => available && !document.hidden && record.activity?.state !== 'working'
    && record.activity?.state !== 'attention');

  async function open() {
    if (!terminal || !available || picking || queued) return;
    const current = ++attempt.current;
    notify('');
    let state = prompt();
    // A manual tap can land during a repaint.
    for (let i = 0; i < 10 && state === 'unknown'; i++) {
      await pause(150);
      if (attempt.current !== current) return;
      state = prompt();
    }
    if (!state) return;
    if (state === 'working') { setQueued('working'); return; }
    if (state === 'ready' || state === 'listed') { void start(state); return; }
    notify(state === 'input' ? 'Clear the terminal prompt first.'
      : state === 'review' ? 'Answer the current question first.' : 'Waiting for a recognizable terminal prompt. Try again.');
  }

  const start = useStableCallback(async (state: 'ready' | 'listed') => {
    if (!terminal || !available || picking) return;
    const current = ++attempt.current;
    const live = () => attempt.current === current;
    setQueued(undefined);
    if (state === 'listed') { setPicking(true); setEntered(Date.now()); onOpen(); return; }
    setPicking(true); onOpen();
    if (!send(modelCommand)) { stop(); notify('Terminal input is unavailable.'); return; }
    // Press Enter only on a composer that visibly holds the command. The pause
    // also keeps CLIs from treating the text and Enter as one paste.
    let seen = 0;
    for (let i = 0; i < 40 && seen < 3; i++) {
      await pause(100);
      if (!live()) return;
      seen = typedModelCommand(terminal.buffer.active) === undefined ? 0 : seen + 1;
    }
    if (seen < 3 || !canSend() || !send('\r')) { stop(); notify('Enter not sent. Check the prompt.'); return; }
    setEntered(Date.now());
  });

  const pending = !!queued;
  useEffect(() => {
    if (!pending || !terminal) return;
    if (!control) { stop(); notify('Model request cancelled because input control changed.'); return; }
    if (!available) return;
    // Queue the request in this view only. No command or Escape goes into the
    // user's work. Let Chat capture the completed reply before changing views.
    const current = attempt.current;
    let active = true, checking = false, ready = 0;
    const live = () => active && current === attempt.current;
    const foreground = () => !document.hidden && !terminal.element?.closest('.terminal-card[data-front=false]');
    const timer = setInterval(async () => {
      if (!live() || checking) return;
      if (!foreground()) { ready = 0; return; }
      const state = prompt();
      if (!state) return;
      if (state === 'listed') { void start(state); return; }
      if (state !== 'ready') { ready = 0; setQueued(state); return; }
      if (++ready < 8) return;
      ready = 0;
      checking = true;
      setQueued('checking');
      try {
        const confirmed = await confirmPrompt();
        if (!live()) return;
        if (confirmed && foreground() && prompt() === 'ready') void start('ready');
        else setQueued('unknown');
      } catch {
        if (live()) { stop(); notify('Could not check the terminal. Tap Model to try again.'); }
      } finally { checking = false; }
    }, 250);
    return () => { active = false; clearInterval(timer); };
  }, [pending, control, available, terminal, record.runtimeId]);

  async function cancel() {
    if (!terminal || !send('\x1b') || record.profile !== 'grok') return;
    const current = attempt.current;
    // Grok closes its menu but leaves the command in the composer.
    for (let i = 0; i < 15; i++) {
      await pause(100);
      if (attempt.current !== current) return;
      if (modelPickerOpen(terminal.buffer.active, terminal.rows, record.profile)) continue;
      const length = typedModelCommand(terminal.buffer.active);
      if (length !== undefined) { send('\x7f'.repeat(length)); return; }
    }
  }

  useEffect(() => {
    if (!picking || !entered || !terminal || !available) return;
    let opened = false, ready = 0;
    const timer = setInterval(() => {
      const buffer = terminal.buffer.active;
      const listed = modelPickerOpen(buffer, terminal.rows, record.profile);
      opened ||= listed;
      // A repaint can empty the screen briefly. Never move the keys under a finger for it.
      if (listed) setSessionOnly(sessionOnlyChoice(buffer, terminal.rows, record.profile));
      ready = !listed && chatScreen(buffer, record.profile).state === 'ready' ? ready + 1 : 0;
      // The composer can show briefly before the list. An unfamiliar screen
      // keeps its keys: a newer CLI may have renamed the picker.
      if (ready < 2 || !opened && Date.now() - entered < 8000) return;
      stop();
      if (!opened) notify(`${name} didn’t show a model list.`);
    }, 250);
    return () => clearInterval(timer);
  }, [picking, entered, terminal, available, record.profile]);

  return { open, cancel, stop, queued, press: send, waiting: !entered, sessionOnly };
}

const queueMessages = {
  working: 'The model list will open when this task finishes.',
  review: 'Waiting for you to answer the current question.',
  input: 'Waiting for an empty terminal prompt.',
  unknown: 'Waiting for the terminal to be ready.',
  checking: 'Checking the terminal prompt…',
};
type QueueState = keyof typeof queueMessages;

export function ModelQueue({ state, cancel }: { state: QueueState; cancel: () => void }) {
  return <div className="model-queue">
    <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M10 5v5l3 2"/></svg>
    <div role="status"><strong>Model picker queued</strong> {queueMessages[state]}</div>
    <button type="button" aria-label="Cancel queued model picker" onClick={cancel}>Cancel</button>
  </div>;
}

export function ModelButton({ disabled, pressed, onClick }: { disabled: boolean; pressed: boolean; onClick: () => void }) {
  return <button type="button" className="terminal-model" aria-label="Switch model" title="Switch this session’s model"
    aria-pressed={pressed} disabled={disabled} onPointerDown={event => event.preventDefault()} onClick={onClick}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6h8v8H6zM8 3v3m4-3v3m-4 8v3m4-3v3M3 8h3m-3 4h3m8-4h3m-3 4h3"/></svg>
    <span>Model</span></button>;
}

export function ModelKeys({ picker, disabled }: { picker: ReturnType<typeof useModelPicker>; disabled: boolean }) {
  const off = disabled || picker.waiting;
  const key = (label: string | undefined, text: string, data: string, className = 'model-arrow') =>
    <button type="button" aria-label={label} className={className} disabled={off}
      onPointerDown={event => event.preventDefault()} onClick={() => picker.press(data)}>{text}</button>;
  return <div className="model-keys" role="group" aria-label="Choose a model">
    {key('Up', '↑', '\x1b[A')}{key('Down', '↓', '\x1b[B')}{key('Left', '←', '\x1b[D')}{key('Right', '→', '\x1b[C')}
    <button type="button" className="model-cancel" disabled={off} onPointerDown={event => event.preventDefault()}
      onClick={() => void picker.cancel()}>Cancel</button>
    {picker.sessionOnly && key(undefined, 'This session', 's', 'model-session')}
    {key(undefined, picker.sessionOnly ? 'Save as default' : 'Select', '\r', 'model-select')}
  </div>;
}
