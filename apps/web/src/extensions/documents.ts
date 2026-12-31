import { localStorage } from '../account.ts';
import { hostPathRelative } from '../../../../packages/files/index.ts';
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { FileAccess, FileDescriptor } from "../../../../packages/contracts/index.ts";
import { DocumentSession, DraftJournal } from "../../../../packages/documents/index.ts";

const storage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
  removeItem: (key: string) => localStorage.removeItem(key),
};
const active = new Set<DocumentSession>();
// Document IDs with unsaved edits, for status lines; a sorted JSON list so unchanged sets don't notify.
let unsaved = "[]";
const unsavedListeners = new Set<() => void>();
function updateUnsaved() {
  const next = JSON.stringify([...active].filter(doc => doc.getSnapshot().dirty || doc.getSnapshot().saving).map(doc => doc.getSnapshot().file.id).sort());
  if (next === unsaved) return;
  unsaved = next; for (const listener of unsavedListeners) listener();
}
const subscribeUnsaved = (listener: () => void) => { unsavedListeners.add(listener); return () => { unsavedListeners.delete(listener); }; };
/** IDs of open documents with unsaved edits (a host file's path, or `untitled:<id>`). The same array while unchanged. */
export function useUnsavedDocuments(): readonly string[] {
  const key = useSyncExternalStore(subscribeUnsaved, () => unsaved, () => "[]");
  return useMemo(() => JSON.parse(key) as string[], [key]);
}
export function flushDocumentDrafts() { for (const session of active) session.flush(); }
export function assertSavedBeforePathChange(path: string) {
  const affected = (id: string) => hostPathRelative(path, id) !== null;
  for (const session of active) {
    const state = session.getSnapshot();
    if (affected(state.file.path) && (state.dirty || state.saving)) throw new Error(`Save your edits to ${state.file.name} before moving, renaming, or deleting it.`);
  }
  const prefix = "workspace-framework.draft.v1:";
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const [, id] = JSON.parse(key.slice(prefix.length)) as string[];
    if (id && affected(id)) throw new Error(`Open and save the recovered draft for ${id} before moving, renaming, or deleting it.`);
  }
}
export function hasUnsavedDocuments() { return [...active].some(doc => doc.getSnapshot().dirty || doc.getSnapshot().saving); }
export function leaveDocumentViews(): boolean {
  const unsafe = [...active].filter(doc => !doc.flush() && doc.getSnapshot().dirty);
  return !unsafe.length || window.confirm("Some edits could not be backed up in this browser. Leave and discard those unsaved edits?");
}
/** Closing a document that has never been saved: asks before discarding its text, then removes its recovery draft. */
export function discardUnsavedDocument(id: string, name: string): boolean {
  const prefix = "workspace-framework.draft.v1:";
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
    .filter((key): key is string => !!key?.startsWith(prefix) && (JSON.parse(key.slice(prefix.length)) as string[])[1] === id);
  const sessions = [...active].filter(session => session.getSnapshot().file.id === id);
  const hasText = sessions.some(session => session.getSnapshot().text !== "") || (!sessions.length && keys.length > 0);
  if (hasText && !window.confirm(`Discard ${name}? It has never been saved.`)) return false;
  for (const session of sessions) session.discardEdits();
  for (const key of keys) localStorage.removeItem(key);
  return true;
}
export function hasRecoveryDraft(scope: string, path: string): boolean {
  try { return !!new DraftJournal(storage, scope, path).load(); } catch { return false; }
}
export function useFileDocument(file: FileDescriptor, access: FileAccess, scope: string) {
  const session = useMemo(() => file.kind === "text" ? new DocumentSession(file, access, new DraftJournal(storage, scope, file.id)) : undefined, [file.id, file.kind, access, scope]);
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    active.add(session); updateUnsaved();
    void session.load(controller.signal);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastText = session.getSnapshot().text;
    const unsubscribe = session.subscribe(() => {
      updateUnsaved();
      const text = session.getSnapshot().text;
      if (text === lastText) return;
      lastText = text; clearTimeout(timer); timer = setTimeout(session.flush, 400);
    });
    const refresh = () => { if (!document.hidden) void session.refresh(controller.signal); };
    const poll = setInterval(refresh, 5000);
    const flush = () => { session.flush(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("pagehide", flush);
    return () => {
      controller.abort(); clearTimeout(timer); clearInterval(poll); unsubscribe();
      session.flush(); active.delete(session); updateUnsaved();
      window.removeEventListener("focus", refresh); window.removeEventListener("pagehide", flush);
    };
  }, [session]);
  return session;
}
export function useDocumentState(session: DocumentSession) {
  return useSyncExternalStore(session.subscribe, session.getSnapshot);
}
