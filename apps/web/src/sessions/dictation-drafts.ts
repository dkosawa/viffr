export interface DictationDraft { audio: Blob; requestId: string; text?: string; uncertain?: boolean }
// Keep failed/interrupted recordings across closing or minimizing a terminal in this tab.
// Never persist raw audio to disk. Explicit discard or acknowledged insertion releases it.
const drafts = new Map<string, DictationDraft>();
const reserved = new Map<string, symbol>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
export const dictationDrafts = {
  get: (key: string) => drafts.get(key),
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  reserve: (key: string, owner: symbol) => {
    if (drafts.has(key) || reserved.has(key) || drafts.size + reserved.size >= 8) return false;
    reserved.set(key, owner); return true;
  },
  release: (key: string, owner: symbol) => { if (reserved.get(key) === owner) reserved.delete(key); },
  save: (key: string, draft: DictationDraft) => {
    if (!drafts.has(key) && !reserved.has(key) && drafts.size + reserved.size >= 8) throw new Error('Finish or discard a saved recording in another terminal before starting a new one.');
    reserved.delete(key); drafts.set(key, draft); notify();
  },
  remove: (key: string, expected?: DictationDraft) => { if (!expected || drafts.get(key) === expected) { drafts.delete(key); notify(); } },
};
