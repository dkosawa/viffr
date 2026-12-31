import { localStorage } from '../account.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Terminal } from '@xterm/xterm';
import { builtInTerminals, type TerminalRecord } from '../../../../packages/sessions/index.ts';
import { backfill, preserveReply, remember, sameExchange } from './chat-history.ts';
import { chatInput, chatScreen, earlierTurns, terminalViewKey, type ChatTurn } from './terminal-chat.ts';
import { privateFileLink } from '../files/file-link.ts';
import { debatePickerLabel, sessionLinks, sessionViff } from './terminal-files.ts';
import { TerminalIcon } from './TerminalIcon.tsx';
import { appendDictation, deleteSentence, editDraft, emptyChatDraft, undoSentence } from './chat-draft.ts';
import './terminal-chat.css';

interface SentPrompt { text: string; previous?: string; at: number }
const reading: ChatTurn = { state: 'working' };

function prefersChat(key: string) {
  try { return localStorage.getItem(key) !== 'terminal'; }
  catch { return true; }
}

// Only the view preference goes to disk. Keep a bounded transcript in this
// page so reopening a card can recover turns no longer in the CLI viewport.
const transcripts = new Map<string, ChatTurn[]>();

export function useTerminalChat(record: TerminalRecord, terminal: Terminal | undefined, visible: boolean, busy: boolean, available: boolean) {
  const runtime = JSON.stringify([record.workspaceId, record.id, record.runtimeId]);
  const [history, setHistory] = useState<ChatTurn[]>(() => transcripts.get(runtime) ?? []);
  const [reviewing, setReviewing] = useState(false);
  const canReturn = reviewing && !busy;
  const key = terminalViewKey(record.workspaceId, record.id);
  const [preference, setPreference] = useState(() => ({ key, chat: prefersChat(key) }));
  const open = available && !reviewing && record.profile !== 'shell' && (preference.key === key ? preference.chat : prefersChat(key));
  function setOpen(chat: boolean) {
    setReviewing(false);
    setPreference({ key, chat });
    try { localStorage.setItem(key, chat ? 'chat' : 'terminal'); }
    catch { /* The switch still works if this browser blocks storage. */ }
  }
  const [draft, setDraft] = useState(emptyChatDraft);
  const [sent, setSent] = useState<SentPrompt>();
  const [turn, setTurn] = useState<ChatTurn>(reading);
  const sendButton = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const lastComplete = useRef<ChatTurn | undefined>(undefined);
  useEffect(() => {
    setHistory(transcripts.get(runtime) ?? []);
    setReviewing(false); setDraft(emptyChatDraft); setSent(undefined); setTurn(reading);
    lastComplete.current = transcripts.get(runtime)?.at(-1); setAway(false);
  }, [runtime]);
  const save = useCallback((change: (log: ChatTurn[]) => ChatTurn[]) => {
    const log = transcripts.get(runtime) ?? [];
    const next = change(log);
    if (log === next) return;
    transcripts.delete(runtime);
    transcripts.set(runtime, next);
    if (transcripts.size > 20) transcripts.delete(transcripts.keys().next().value!);
    setHistory(next);
  }, [runtime]);
  const submitted = useCallback((text: string) => {
    // A manual Enter after a paused Chat send can finish the same draft.
    // Answering a menu or submitting different text must preserve it.
    setDraft(current => current.text.trim() === text ? emptyChatDraft : current);
    const pending: ChatTurn = { state: 'working', prompt: text };
    save(log => remember(log, pending, true));
    setTurn(pending);
    setSent({ text, previous: lastComplete.current?.reply, at: Date.now() });
  }, [save]);
  const hostWorking = record.activity?.state === 'working';
  useEffect(() => {
    if (!terminal || !visible || record.profile === 'shell') return;
    let sample: number | undefined, settle: number | undefined, check: number | undefined;
    let previous = '', seeded = false;
    const read = (): ChatTurn => {
      const next = chatScreen(terminal.buffer.active, record.profile);
      if (next.state === 'review') return { ...next, prompt: sent?.text };
      const unchanged = sent && (!next.reply || next.reply === sent.previous && next.prompt !== sent.text);
      if (hostWorking || next.state === 'working' || (unchanged && Date.now() - sent.at < 12000)) {
        return { state: 'working', prompt: sent?.text || next.prompt, composer: chatInput(next) };
      }
      if (unchanged) return { state: chatInput(next) ?? 'unknown', prompt: sent.text };
      const last = lastComplete.current;
      const prior = last?.reply === next.reply ? last?.prompt : undefined;
      if (sent) return { ...next, prompt: sent.text };
      return preserveReply(last, { ...next, prompt: next.prompt || prior });
    };
    const update = () => {
      const next = read();
      if (!seeded && (next.prompt || next.reply || chatInput(next))) {
        seeded = true;
        const older = earlierTurns(terminal.buffer.active, record.profile);
        if (older.length) save(log => backfill(log, older));
      }
      const signature = JSON.stringify(next);
      if (signature === previous) return;
      previous = signature;
      clearTimeout(settle);
      if (next.state === 'review' || next.state === 'working') {
        setTurn(next);
        return;
      }
      setTurn(current => current.state === next.state && current.reply === next.reply
        ? current : { state: 'working', prompt: next.prompt, composer: chatInput(next) });
      settle = window.setTimeout(() => {
        if (JSON.stringify(read()) !== signature) { update(); return; }
        if (next.reply) {
          lastComplete.current = next;
          save(log => remember(log, next));
          if (sent) setSent(undefined);
        }
        setTurn(next);
      }, 1300);
    };
    update();
    if (sent) check = window.setTimeout(update, Math.max(0, sent.at + 12050 - Date.now()));
    const subscription = terminal.onWriteParsed(() => {
      sample ??= window.setTimeout(() => { sample = undefined; update(); }, 220);
    });
    return () => { subscription.dispose(); clearTimeout(sample); clearTimeout(settle); clearTimeout(check); };
  }, [visible, terminal, record.profile, sent, hostWorking, save]);
  // A review is temporary. Wait for an actual screen transition, never a
  // particular key (navigation, multiple questions and remote answers vary).
  useEffect(() => {
    if (!terminal || !visible || !canReturn) return;
    let resumed = false;
    const timer = window.setInterval(() => {
      const next = chatScreen(terminal.buffer.active, record.profile);
      const done = next.state === 'ready' || (next.state === 'working' && next.composer === 'ready');
      if (done && resumed) { terminal.blur(); setReviewing(false); }
      resumed = done;
    }, 250);
    return () => clearInterval(timer);
  }, [terminal, visible, canReturn, record.profile]);
  const last = history.at(-1);
  const prior = sameExchange(last, turn) || (last?.prompt && last.prompt === turn.prompt && !last.reply)
    ? history.slice(0, -1) : history;
  useLayoutEffect(() => {
    if (!open) setAway(false);
    else if (scroll.current && !away) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [open, visible, turn.reply, turn.prompt, turn.state, history.length]);
  useLayoutEffect(() => {
    const region = scroll.current;
    if (!open || !region || away) return;
    const observer = new ResizeObserver(() => { region.scrollTop = region.scrollHeight; });
    observer.observe(region);
    return () => observer.disconnect();
  }, [open, away]);
  return { open, setOpen, scroll, setAway,
    latest: away && open ? () => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; } : undefined,
    draft: draft.text, turn, sendButton, history: prior, submitted,
    review() { setReviewing(true); },
    edit(text: string) { setDraft(current => editDraft(current, text)); },
    dictate(text: string) { setDraft(current => appendDictation(current, text)); },
    canUndo: draft.removed.length > 0,
    deleteSentence() { setDraft(deleteSentence); },
    undoSentence() { setDraft(undoSentence); },
    sent(text: string) {
      submitted(text);
      setDraft(emptyChatDraft);
    },
  };
}

export function TerminalMode({ switchable, status, chat, disabled, onChange, latest, approval }: {
  switchable: boolean; approval?: ReactNode;
  latest?: () => void; status: string; chat: boolean; disabled: boolean; onChange: (chat: boolean) => void;
}) {
  return <div className="terminal-mode">
    <span className="terminal-connection" role="img" aria-label={status} title={status}><i data-connected={status === 'Connected'}/><strong>{status}</strong></span>
    {latest && <button type="button" className="chat-latest" aria-label="Latest" onClick={latest}><span>Latest</span> ↓</button>}
    {approval}
    {switchable && <div role="group" aria-label="Terminal view">
      <button type="button" disabled={disabled} aria-pressed={!chat} onClick={() => onChange(false)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m3 5 5 5-5 5m7 0h7"/></svg>Terminal</button>
      <button type="button" disabled={disabled} aria-pressed={chat} onClick={() => onChange(true)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 14V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H8l-5 3v-3z"/></svg>Chat</button>
    </div>}
  </div>;
}

function linkedReply(reply: string, workspaceId: string, open: (path: string) => void) {
  if (!reply.toLowerCase().includes('.viff') && !reply.includes(debatePickerLabel)) return reply;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const link of sessionLinks(reply)) {
    const path = link.path === debatePickerLabel ? debatePickerLabel : sessionViff(link.path);
    if (!path) continue;
    parts.push(reply.slice(cursor, link.start), /^Debate - [^/]+\.viff$/i.test(path) ?
      <a key={link.start} className="debate-link" href={privateFileLink(workspaceId, path)} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault(); open(path);
      }}>{path}</a> :
      <button key={link.start} className="debate-link" onClick={() => open(path)}>{path}</button>);
    cursor = link.end;
  }
  return [...parts, reply.slice(cursor)];
}

export function TerminalChat({ chat, record, openViff }: {
  openViff: (path: string) => void;
  chat: ReturnType<typeof useTerminalChat>; record: TerminalRecord;
}) {
  return <div ref={chat.scroll} className="terminal-chat" role="region" aria-label="Conversation history"
    tabIndex={0} onScroll={({ currentTarget: region }) => {
      chat.setAway(region.scrollHeight - region.scrollTop - region.clientHeight >= 48);
    }}>
    {chat.history.map((item, i) => <ChatMessage openViff={openViff} key={i} turn={item} record={record}/>)}
    {(!chat.history.length || chat.turn.state !== 'ready' || chat.turn.prompt || chat.turn.reply) &&
      <ChatMessage openViff={openViff} turn={chat.turn} record={record} onReview={chat.review}/>}
  </div>;
}

function ChatMessage({ turn, record, onReview, openViff }: {
  openViff: (path: string) => void;
  turn: ChatTurn; record: TerminalRecord; onReview?: () => void;
}) {
  const [copied, setCopied] = useState('');
  useEffect(() => setCopied(''), [turn.reply]);
  const name = record.specialAgent?.name || builtInTerminals[record.profile].name;
  const review = turn.state === 'review' || turn.state === 'input' || turn.state === 'unknown';
  const waiting = turn.state === 'ready' && !!turn.prompt && !turn.reply;
  return <div className={onReview ? 'chat-turn chat-current' : 'chat-turn'}>
      {turn.prompt && <div className="chat-question" dir="auto">{turn.prompt}</div>}
      {(onReview || turn.reply) && <>
      <div className="chat-speaker"><TerminalIcon profile={record.profile} icon={record.specialAgent?.icon}/>
        <strong>{name}</strong>
        {turn.reply && <button type="button" aria-label="Copy reply" onClick={async () => {
          try { await navigator.clipboard.writeText(turn.reply!); setCopied('Copied'); }
          catch { setCopied('Select text to copy'); }
        }}>{copied || 'Copy'}</button>}
      </div>
      <div aria-live={onReview ? 'polite' : undefined} aria-atomic="true">
        {turn.state === 'working' || waiting ? <div role="status" className="chat-busy" aria-label={waiting ? 'Waiting for reply' : undefined}>
          <span aria-hidden="true"><i/><i/><i/><i/><i/></span>{!waiting && 'Working…'}</div>
          : turn.reply ? <div className="chat-reply" dir="auto">{turn.clipped && '… '}{linkedReply(turn.reply, record.workspaceId, openViff)}</div>
          : !review && <p className="chat-hint">Ask a question below. The latest reply will appear here when {name} finishes.</p>}
        {onReview && review && <div className="chat-review">
          {turn.state === 'review' ? 'A question or approval needs your attention.'
            : turn.state === 'input' ? 'There’s already text in the terminal prompt.'
            : 'Waiting for a recognizable prompt. Check Terminal for details.'}
          <button type="button" onClick={onReview}>Review in Terminal →</button>
        </div>}
      </div>
      </>}
  </div>;
}
