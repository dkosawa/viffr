import type { SessionList } from '../../../../packages/sessions/index.ts';

interface Snapshot extends SessionList { error: string | null; loading: boolean }

/** Drops what changes on every poll, so views re-render only when something they show changes.
 * Connected hosts from before 2027 also send resource measurements that nothing displays. */
function withoutClocks(state: Snapshot): Snapshot {
  return { ...state, terminals: state.terminals.map(record => {
    const { telemetry: _telemetry, activity, ...terminal } = record as typeof record & { telemetry?: unknown };
    return activity ? { ...terminal, activity: { state: activity.state, source: activity.source, observedAt: 0, ...(activity.request ? { request: activity.request } : {}) } } : terminal;
  }) };
}
/** Cards and terminal previews share one refresh, including when navigating between them. */
export class SessionStore {
  private state: Snapshot = { sessions: [], terminals: [], rootPath: '', error: null, loading: true };
  private stable: { source: Snapshot; state: Snapshot; key: string } | undefined;
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setInterval>;
  private controller?: AbortController;
  private pending?: Promise<void>;
  private load: (signal: AbortSignal) => Promise<SessionList>;
  private visible: () => boolean;
  constructor(load: (signal: AbortSignal) => Promise<SessionList>, visible: () => boolean) {
    this.load = load; this.visible = visible;
  }
  /** Keeps its identity until something other than a clock changes. */
  snapshot = () => {
    if (this.stable?.source === this.state) return this.stable.state;
    const state = withoutClocks(this.state), key = JSON.stringify(state);
    this.stable = { source: this.state, state: this.stable?.key === key ? this.stable.state : state, key };
    return this.stable.state;
  };
  get subscribed() { return this.listeners.size > 0; }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      void this.refresh();
      this.timer = setInterval(() => { if (this.visible()) void this.refresh(); }, 1000);
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) { clearInterval(this.timer); this.controller?.abort(); }
    };
  };
  refresh = (): Promise<void> => {
    if (this.pending) return this.pending;
    const controller = new AbortController(); this.controller = controller;
    this.pending = (async () => {
      try {
        const next = await this.load(controller.signal);
        if (!controller.signal.aborted) this.state = { ...next, error: null, loading: false };
      } catch (error) {
        if (!controller.signal.aborted) this.state = { ...this.state, error: error instanceof Error ? error.message : 'Host is unavailable', loading: false };
      } finally {
        if (!controller.signal.aborted) for (const listener of this.listeners) listener();
      }
    })().finally(() => {
      this.pending = undefined;
      // A view may resubscribe while its predecessor's aborted request is settling.
      if (controller.signal.aborted && this.subscribed) void this.refresh();
    });
    return this.pending;
  };
}
