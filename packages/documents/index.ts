import type { FileAccess, FileDescriptor, FileSnapshot } from "../contracts/index.ts";

export interface Draft { version: 1; text: string; baseText: string; revision: string; bom: boolean }
export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
/** A journal never replaces a draft changed by another tab or an unknown format. */
export class DraftJournal {
  private storage: DraftStorage;
  private key: string;
  private previous: string | null | undefined;
  constructor(storage: DraftStorage, scope: string, id: string) {
    this.storage = storage; this.key = `workspace-framework.draft.v1:${JSON.stringify([scope, id])}`;
  }
  load(): Draft | null {
    const raw = this.storage.getItem(this.key);
    if (raw === null) { this.previous = raw; return null; }
    const draft = JSON.parse(raw) as Draft;
    if (!draft || draft.version !== 1 || typeof draft.text !== "string" || typeof draft.baseText !== "string"
      || typeof draft.revision !== "string" || !draft.revision || typeof draft.bom !== "boolean") throw new Error("The saved draft could not be read; it has been preserved.");
    this.previous = raw;
    return draft;
  }
  save(draft: Draft | null): void {
    if (this.previous === undefined) throw new Error("Draft recovery is unavailable. Keep this view open until your changes are saved to disk.");
    if (this.storage.getItem(this.key) !== this.previous) throw new Error("The recovery draft changed in another tab. Save your work to disk before leaving this view.");
    const raw = draft ? JSON.stringify(draft) : null;
    if (raw === this.previous) return;
    if (raw === null) this.storage.removeItem(this.key); else this.storage.setItem(this.key, raw);
    this.previous = raw;
  }
}

interface DiskVersion { text: string; bom: boolean; file: FileDescriptor }
export interface DocumentState {
  text: string; baseText: string; revision: string | null; bom: boolean;
  file: FileDescriptor; ready: boolean; dirty: boolean; saving: boolean;
  conflict: DiskVersion | null; error: string; recoveryError: string; status: string;
}
function decode(snapshot: FileSnapshot): DiskVersion {
  if (snapshot.file.kind !== "text") throw new Error("The file is no longer UTF-8 text. Open it with the hex viewer.");
  const bytes = snapshot.bytes;
  return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, file: snapshot.file };
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Document lifecycle independent of React and Monaco. FileAccess owns disk conflict checks. */
export class DocumentSession {
  private access: FileAccess;
  private journal: DraftJournal;
  private state: DocumentState;
  private listeners = new Set<() => void>();
  private readVersion = 0;
  private reading = false;
  private writeError = "";
  constructor(file: FileDescriptor, access: FileAccess, journal: DraftJournal) {
    this.access = access; this.journal = journal;
    this.state = { file, text: "", baseText: "", revision: null, bom: false, ready: false,
      dirty: false, saving: false, conflict: null, error: "", recoveryError: "", status: "Opening…" };
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(patch: Partial<DocumentState>) {
    this.state = { ...this.state, ...patch };
    this.state.dirty = this.state.text !== this.state.baseText;
    for (const listener of this.listeners) listener();
  }
  async load(signal?: AbortSignal) {
    const ticket = ++this.readVersion;
    let draft: Draft | null = null;
    try { draft = this.journal.load(); }
    catch (error) { this.update({ recoveryError: message(error) }); }
    // Recover even when the host is offline or the file has been removed.
    if (draft) this.update({ ...draft, ready: true, status: "Recovered unsaved draft" });
    try {
      const disk = decode(await this.access.read(this.state.file.id, signal));
      if (signal?.aborted || ticket !== this.readVersion) return;
      if (!draft || this.state.text === disk.text) this.accept(disk);
      else this.update({ file: disk.file, conflict: disk.file.revision !== draft.revision ? disk : null });
    } catch (error) { if (!signal?.aborted && ticket === this.readVersion) this.update({ error: message(error), status: "Could not read file" }); }
  }
  private accept(disk: DiskVersion) {
    this.writeError = "";
    this.update({ text: disk.text, baseText: disk.text, bom: disk.bom, revision: disk.file.revision,
      file: disk.file, ready: true, conflict: null, error: "", status: "Up to date" });
  }
  edit = (text: string) => { if (this.state.ready) this.update({ text }); };
  /** Drops unsaved edits and their recovery draft, e.g. after the text was saved under another name. */
  discardEdits = () => { if (this.state.ready && !this.state.saving) { this.update({ text: this.state.baseText, conflict: null }); this.flush(); } };
  flush = (): boolean => {
    if (!this.state.ready) return true;
    try {
      this.journal.save(this.state.dirty ? { version: 1, text: this.state.text, baseText: this.state.baseText,
        revision: this.state.revision!, bom: this.state.bom } : null);
      if (this.state.recoveryError) this.update({ recoveryError: "" });
      return true;
    } catch (error) { this.update({ recoveryError: `Draft recovery: ${message(error)}` }); return false; }
  };
  async refresh(signal?: AbortSignal) {
    if (!this.state.ready || this.state.saving || this.reading) return;
    this.reading = true;
    const ticket = ++this.readVersion;
    try {
      const disk = decode(await this.access.read(this.state.file.id, signal));
      if (signal?.aborted || ticket !== this.readVersion) return;
      if (disk.file.revision === this.state.revision) this.update({ file: disk.file, conflict: null, error: this.writeError });
      else if (!this.state.dirty || this.state.text === disk.text) { this.accept(disk); this.flush(); }
      else this.update({ conflict: disk, file: disk.file, error: "" });
    } catch (error) { if (!signal?.aborted && ticket === this.readVersion) this.update({ error: message(error) }); }
    finally { this.reading = false; }
  }
  /** Explicit user choice after comparing; a subsequent save still checks this revision. */
  resolveConflict(keepEdits: boolean) {
    const disk = this.state.conflict;
    if (!disk || this.state.saving) return;
    this.writeError = "";
    if (keepEdits) this.update({ baseText: disk.text, revision: disk.file.revision, bom: disk.bom,
      file: disk.file, conflict: null, error: "", status: "Your edits kept · Save to replace the disk version" });
    else this.accept(disk);
    this.flush();
  }
  save = async () => {
    const before = this.state;
    if (!before.ready || !before.dirty || before.saving || before.conflict || !before.file.writable) return;
    this.writeError = "";
    ++this.readVersion; // An older poll must not restore pre-save contents.
    this.update({ saving: true, error: "" });
    this.flush();
    try {
      const bytes = new TextEncoder().encode((before.bom ? "\ufeff" : "") + before.text);
      const file = await this.access.write(before.file.id, bytes, before.revision!);
      // Edits made while the save was in flight remain dirty.
      this.update({ file, baseText: before.text, revision: file.revision,
        status: this.access.persistence === "memory" ? "Saved to demo memory" : "Saved to disk" });
      this.flush();
    } catch (error) { this.writeError = message(error); this.update({ error: this.writeError }); }
    finally { this.update({ saving: false }); }
    if (this.state.error) {
      const error = this.state.error;
      await this.refresh();
      if (!this.state.conflict) this.update({ error });
    }
  };
}
