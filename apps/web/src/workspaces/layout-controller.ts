import type { SavedLayout, WindowState } from '../../../../packages/window-state/index.ts';

export interface LayoutTransport {
  load(): Promise<SavedLayout>;
  save(windows: WindowState[], revision: number, operationId: string): Promise<SavedLayout>;
}
interface Snapshot { windows: WindowState[]; ready: boolean; pending: boolean; error: string | null; conflict: boolean }
interface Write { windows: WindowState[]; revision: number; operationId: string }
/** Lives beyond a mounted desktop: navigating away cannot abandon queued layout saves. */
export class LayoutController {
  private state: Snapshot = { windows: [], ready: false, pending: false, error: null, conflict: false };
  private revision = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private write: Write | null = null;
  private running: Promise<void> | null = null;
  private loading: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private readonly transport: LayoutTransport;
  private readonly newId: () => string;
  constructor(transport: LayoutTransport, newId: () => string) { this.transport = transport; this.newId = newId; }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<Snapshot>) { this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  load = async () => {
    if (this.state.pending || this.running) return;
    if (this.loading) return this.loading;
    // Keep a previously loaded desktop visible while checking for changes on the host.
    const previous = this.state.windows;
    this.publish({ error: null });
    this.loading = this.transport.load().then(saved => {
      // An edit (even one already saved) made during the refresh wins over its older response.
      if (this.state.windows !== previous) return;
      const unchanged = this.state.ready && this.revision === saved.revision;
      this.revision = saved.revision; this.publish({ windows: unchanged ? previous : saved.windows, ready: true, error: null, conflict: false });
    }).catch(error => { this.publish({ error: String(error instanceof Error ? error.message : error) }); }).finally(() => { this.loading = null; });
    return this.loading;
  };
  update = (update: WindowState[] | ((previous: WindowState[]) => WindowState[])) => {
    if (!this.state.ready) return;
    const windows = typeof update === 'function' ? update(this.state.windows) : update;
    if (windows === this.state.windows) return;
    this.publish({ windows, pending: true });
    // Coalesce drag/resize events instead of rewriting disk state for every pointer pixel.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (!this.state.error) void this.flush(); }, 150);
  };
  flush = async (): Promise<void> => {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    if (!this.state.pending || !this.state.ready || this.state.conflict) return;
    this.publish({ error: null });
    this.running = (async () => {
      while (this.state.pending) {
        // Keep the same request after a lost response. The host recognizes an already committed write.
        this.write ??= { windows: this.state.windows, revision: this.revision, operationId: this.newId() };
        const write = this.write;
        try {
          const saved = await this.transport.save(write.windows, write.revision, write.operationId);
          this.revision = saved.revision; this.write = null;
          if (this.state.windows === write.windows) this.publish({ pending: false });
        } catch (error) {
          // A rejected request was not accepted; after fixing an invalid layout, retry the current arrangement.
          if (error && typeof error === 'object' && 'status' in error && error.status === 400) this.write = null;
          this.publish({ error: `${error instanceof Error ? error.message : String(error)} Your unsaved arrangement is kept in this tab.`,
            conflict: !!error && typeof error === 'object' && 'status' in error && error.status === 409 });
          break;
        }
      }
    })().finally(() => { this.running = null; });
    return this.running;
  };
  /** Explicit UI action after the editor's unsaved-work guard. Never silently discard a conflicting arrangement. */
  reload = async () => {
    clearTimeout(this.timer);
    if (this.running) await this.running;
    this.publish({ ready: false });
    // Fetch before discarding local state; an offline host must not erase the user's arrangement.
    try {
      const saved = await this.transport.load();
      this.write = null; this.revision = saved.revision;
      this.publish({ windows: saved.windows, ready: true, pending: false, conflict: false, error: null });
    } catch (error) { this.publish({ ready: true, error: String(error instanceof Error ? error.message : error) }); }
  };
}
