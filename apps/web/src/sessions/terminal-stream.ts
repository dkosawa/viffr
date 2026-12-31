import { account } from '../account.ts';
import type { TerminalUpdate } from '../../../../packages/sessions/index.ts';
import type { TerminalCommand } from './terminal-transport.ts';
type Result = { promptChecked?: boolean; promptWarning?: string };

/** A failed input acknowledgement is never retried: it may already have reached the PTY. */
export class TerminalStream {
  private socket?: WebSocket;
  private rejectStart?: (error: Error) => void;
  private pending = new Map<string, { resolve: (value: Result) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private queuedBytes = 0;
  private updates = Promise.resolve();
  connected = false;
  private url: string;
  private update: (value: TerminalUpdate) => Promise<void>;
  private failed: (error: Error) => void;
  constructor(url: string, update: (value: TerminalUpdate) => Promise<void>, failed: (error: Error) => void) {
    this.url = url; this.update = update; this.failed = failed;
  }
  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = this.socket = new WebSocket(this.url, account ? ['viffr-terminal-v1', account.tag] : 'viffr-terminal-v1');
      this.rejectStart = reject;
      const fail = (error: Error) => this.fail(error);
      const heartbeat = () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => fail(new Error('Terminal connection timed out')), 10000);
      };
      this.timer = setTimeout(() => fail(new Error('Terminal streaming is unavailable')), 1500);
      ws.onmessage = event => {
        if (this.stopped) return;
        try {
          if (typeof event.data !== 'string') throw new Error('Invalid terminal message');
          const message = JSON.parse(event.data); heartbeat();
          if (message.type === 'output') {
            if (!message.update || message.update.version !== 1) throw new Error('Invalid terminal stream');
            if (!this.connected) { this.connected = true; this.rejectStart = undefined; resolve(); }
            ws.send(JSON.stringify({ type: 'seen' }));
            const size = event.data.length;
            if ((this.queuedBytes += size) > 32 * 1024 * 1024) throw new Error('Terminal display cannot keep up with output');
            this.updates = this.updates.then(async () => {
              if (!this.stopped) await this.update(message.update);
            }).catch(error => fail(error instanceof Error ? error : new Error('Terminal display failed')))
              .finally(() => { this.queuedBytes -= size; });
          } else if (message.type === 'ack' || message.type === 'rejected') {
            const pending = this.pending.get(message.id);
            if (!pending) throw new Error('Unexpected terminal acknowledgement');
            clearTimeout(pending.timer); this.pending.delete(message.id);
            if (message.type === 'rejected') pending.reject(new Error(message.error));
            else pending.resolve(message.result ?? {});
          } else throw new Error(message.error ?? 'Invalid terminal stream');
        } catch (error) { fail(error instanceof Error ? error : new Error('Invalid terminal message')); }
      };
      ws.onerror = () => fail(new Error('Terminal connection failed'));
      ws.onclose = () => fail(new Error('Terminal connection closed'));
    });
  }
  refresh() {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) return;
    try { this.socket.send(JSON.stringify({ type: 'refresh' })); }
    catch { this.fail(new Error('Terminal refresh failed')); }
  }
  private fail(error: Error) {
    if (this.stopped) return;
    const wasConnected = this.connected;
    this.close(error);
    if (wasConnected) this.failed(error);
  }
  command(command: TerminalCommand): Promise<Result> {
    if (!this.connected || this.stopped || this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Terminal connection closed'));
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        const error = new Error('Terminal input acknowledgement timed out');
        this.fail(error);
      }, 10000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket!.send(JSON.stringify({ id, ...command })); }
      catch (error) { this.fail(error instanceof Error ? error : new Error('Terminal input failed')); }
    });
  }
  close(error = new Error('Terminal view closed')) {
    if (this.stopped) return;
    this.stopped = true; this.connected = false; clearTimeout(this.timer);
    this.rejectStart?.(error); this.rejectStart = undefined;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear(); this.socket?.close();
  }
}
