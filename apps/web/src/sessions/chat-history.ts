import type { ChatTurn } from './terminal-chat.ts';

const normalize = (text?: string) => text?.trim().replace(/\s+/g, ' ') ?? '';

export function sameExchange(a: ChatTurn | undefined, b: ChatTurn) {
  return !!a && normalize(a.prompt) === normalize(b.prompt) && normalize(a.reply) === normalize(b.reply);
}

// A phone resize can hide the first lines of an answer. Match both the
// pinned question and the remaining answer before reusing a longer copy.
function covers(full: ChatTurn, tail: ChatTurn) {
  if (!tail.clipped || !tail.prompt || !tail.reply || !full.reply) return false;
  const prompt = normalize(tail.prompt);
  return (normalize(full.prompt) === prompt ||
    (prompt.endsWith('…') && normalize(full.prompt).startsWith(prompt.slice(0, -1)))) &&
    normalize(full.reply).endsWith(normalize(tail.reply));
}

export function preserveReply(last: ChatTurn | undefined, next: ChatTurn): ChatTurn {
  if (!last?.reply || (next.state !== 'ready' && next.state !== 'input')) return next;
  if (covers(last, next) || (!next.reply && next.prompt && normalize(last.prompt) === normalize(next.prompt))) {
    return { ...last, state: next.state };
  }
  return next;
}

// Keep the submitted wording when a narrow CLI echoes a wrapped copy of it.
// A second explicit submission counts even if it has identical wording.
export function remember(history: ChatTurn[], turn: ChatTurn, submitted = false) {
  const last = history.at(-1);
  const expanded = !submitted && last && covers(turn, last) && (!turn.clipped || !sameExchange(turn, last));
  if (!submitted && !expanded && sameExchange(last, turn)) return history;
  const awaiting = !submitted && last?.prompt && !last.reply && normalize(last.prompt) === normalize(turn.prompt);
  const next = expanded ? [...history.slice(0, -1), turn]
    : awaiting ? [...history.slice(0, -1), { ...turn, prompt: last.prompt }] : [...history, turn];
  let chars = 0;
  for (let i = next.length - 1; i >= 0; i--) {
    chars += (next[i]!.prompt?.length ?? 0) + (next[i]!.reply?.length ?? 0);
    if (next.length - i > 80 || (chars > 200000 && i < next.length - 1)) return next.slice(i + 1);
  }
  return next;
}

// A new snapshot may include exchanges already observed in either view.
export function backfill(history: ChatTurn[], older: ChatTurn[]) {
  let start = 0;
  for (let i = older.length - 1; i >= 0; i--) {
    if (history.some(turn => sameExchange(turn, older[i]!) || covers(turn, older[i]!))) { start = i + 1; break; }
  }
  return older.slice(start).reduce((log, turn) => remember(log, turn), history);
}
