export type TerminalCommand = { action: 'write' | 'resize'; payload: Record<string, unknown> };
const maxWrite = 16384;
const maxPending = 1024 * 1024;

/** A hidden or collapsed view measures as NaN or zero; never send that size to the host. */
export function terminalSize(size: { cols: number; rows: number } | undefined) {
  if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows) || size.cols < 1 || size.rows < 1) return undefined;
  return { cols: Math.max(2, Math.min(400, size.cols)), rows: Math.max(2, Math.min(200, size.rows)) };
}

/** One ordered request in flight, but queued typing travels together instead of one RTT per key. */
export class TerminalInputQueue {
  private commands: (TerminalCommand & { queuedAt: number })[] = [];
  private bytes = 0;
  private writing = false;
  get pendingWrite() { return this.writing || this.bytes > 0; }
  private running?: Promise<void>;
  private stopped = false;
  private send: (command: TerminalCommand) => Promise<void>;
  private failed: (error: unknown) => void;
  private started?: (waitMs: number) => void;
  constructor(send: (command: TerminalCommand) => Promise<void>, failed: (error: unknown) => void, started?: (waitMs: number) => void) {
    this.send = send; this.failed = failed; this.started = started;
  }
  enqueue(action: TerminalCommand['action'], payload: Record<string, unknown>) {
    if (this.stopped) return;
    if (action === 'write') {
      const data = payload.data as string;
      if (this.bytes + data.length > maxPending) {
        this.stop(); this.failed(new Error('Terminal input exceeded the pending input limit')); return;
      }
      for (let offset = 0; offset < data.length;) {
        let end = Math.min(offset + maxWrite, data.length);
        // Keep UTF-16 pairs intact when a large paste crosses the wire-size limit.
        if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1]!)) end--;
        const part = data.slice(offset, end); offset = end;
        const previous = this.commands.at(-1);
        if (previous?.action === 'write' && !previous.payload.capturePrompt && !payload.capturePrompt
          && String(previous.payload.data).length + part.length <= maxWrite) previous.payload.data = String(previous.payload.data) + part;
        else this.commands.push({ action, payload: { ...payload, data: part }, queuedAt: performance.now() });
        this.bytes += part.length;
      }
    } else {
      const previous = this.commands.at(-1);
      if (previous?.action === 'resize') previous.payload = { ...payload };
      else this.commands.push({ action, payload: { ...payload }, queuedAt: performance.now() });
    }
    this.start();
  }
  private start() {
    if (!this.running && !this.stopped && this.commands.length) {
      // Start immediately; batching only touches input already waiting for a response.
      this.running = this.drain().finally(() => { this.running = undefined; this.start(); });
    }
  }
  private async drain() {
    while (!this.stopped && this.commands.length) {
      const command = this.commands.shift()!;
      this.writing = command.action === 'write';
      if (command.action === 'write') this.bytes -= String(command.payload.data).length;
      try {
        this.started?.(performance.now() - command.queuedAt);
        await this.send({ action: command.action, payload: command.payload });
      }
      catch (error) { this.failed(error); this.stop(); }
      finally { this.writing = false; }
    }
  }
  clear() { this.commands = []; this.bytes = 0; }
  stop() { this.stopped = true; this.clear(); }
  async idle() { await this.running; }
}

/** Input can wake output immediately without overlapping reads or losing a wake during a read. */
export class TerminalOutputPoller {
  private timer?: ReturnType<typeof setTimeout>;
  private reading = false;
  private requested = false;
  private stopped = false;
  private read: () => Promise<number>;
  constructor(read: () => Promise<number>) { this.read = read; }
  wake() {
    if (this.stopped) return;
    if (this.reading) { this.requested = true; return; }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.poll(); }, 0);
  }
  private async poll() {
    if (this.stopped) return;
    this.reading = true; this.requested = false;
    let delay = 150;
    try { delay = await this.read(); }
    finally {
      this.reading = false;
      if (!this.stopped) this.timer = setTimeout(() => { void this.poll(); }, this.requested ? 0 : delay);
    }
  }
  stop() { this.stopped = true; clearTimeout(this.timer); }
}

/**
 * Coalesces output for terminals the user is not typing in. Some Linux WebViews spend ~20 ms of
 * main-thread time presenting each WebGL frame, so background terminals draw a few frames a second.
 */
export class TerminalOutputPacer {
  private pending = '';
  private timer?: ReturnType<typeof setTimeout>;
  private last = -Infinity;
  private write: (data: string) => void;
  private intervalMs: number;
  constructor(write: (data: string) => void, intervalMs = 125) { this.write = write; this.intervalMs = intervalMs; }
  push(data: string) {
    this.pending += data;
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), Math.max(0, this.last + this.intervalMs - performance.now()));
  }
  /** Writes buffered output now, e.g. before a resize or before foreground output. */
  flush() {
    clearTimeout(this.timer); this.timer = undefined;
    if (!this.pending) return;
    const data = this.pending; this.pending = ''; this.last = performance.now();
    this.write(data);
  }
  /** A snapshot replaces the screen, so buffered output is obsolete. */
  discard() { clearTimeout(this.timer); this.timer = undefined; this.pending = ''; }
}
