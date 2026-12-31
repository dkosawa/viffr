// Keep recording boundaries so an unpunctuated take can be removed without
// also losing the typed introduction or previous take. Nothing is persisted.
export interface ChatDraft {
  text: string;
  starts: number[];
  removed: string[];
}

export const emptyChatDraft: ChatDraft = { text: '', starts: [], removed: [] };

export function editDraft(draft: ChatDraft, text: string): ChatDraft {
  let shared = 0;
  while (shared < text.length && text[shared] === draft.text[shared]) shared++;
  return { text, starts: draft.starts.filter(index => index <= shared), removed: [] };
}

export function appendDictation(draft: ChatDraft, transcript: string): ChatDraft {
  if (!transcript.trim()) return draft;
  const prefix = draft.text.trimEnd();
  const starts = draft.starts.filter(index => index < prefix.length);
  if (prefix) starts.push(prefix.length + 1);
  return { text: prefix ? prefix + ' ' + transcript.trim() : transcript.trim(), starts, removed: [] };
}

const sentences = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'sentence' }) : undefined;

function lastSentenceStart(text: string) {
  let start = 0;
  if (sentences) {
    for (const part of sentences.segment(text)) {
      if (!part.segment.trim()) continue;
      // Some browsers split titles such as "Dr. Smith" before the name.
      if (!/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr)\.[ \t]+$/i.test(text.slice(0, part.index))) start = part.index;
    }
  } else {
    for (const match of text.matchAll(/(?:[.!?…]+["'”’)]*\s+|[。！？]+\s*|\n+)(?=\S)/gu)) {
      start = match.index + match[0].length;
    }
  }
  return start;
}

export function deleteSentence(draft: ChatDraft): ChatDraft {
  const text = draft.text.trimEnd();
  if (!text) return draft;
  const start = draft.starts.findLast(index => index < text.length) ?? 0;
  const keep = text.slice(0, start + lastSentenceStart(text.slice(start))).trimEnd();
  return { ...draft, text: keep, removed: [...draft.removed, draft.text.slice(keep.length)] };
}

export function undoSentence(draft: ChatDraft): ChatDraft {
  const last = draft.removed.at(-1);
  return last ? { ...draft, text: draft.text + last, removed: draft.removed.slice(0, -1) } : draft;
}
