import { WebSocket, WebSocketServer } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { TerminalUpdate } from '../../packages/sessions/index.ts';
import { isInputLeaseRejection, resourceId } from '../../packages/sessions/index.ts';

export interface TerminalStreamSource {
  read: (after: number) => Promise<TerminalUpdate>;
  command: (action: 'write' | 'resize', data: Record<string, unknown>) => Promise<unknown>;
  release: () => Promise<unknown>;
}
/** Existing keepers remain authoritative for leases, input ordering and screen cursors. */
export class TerminalStreams {
  private server = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024, perMessageDeflate: false });
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer, source: TerminalStreamSource) {
    this.server.handleUpgrade(request, socket, head, ws => this.connect(ws, source));
  }
  private connect(ws: WebSocket, source: TerminalStreamSource) {
    let after = -1, stopped = false, reading = false, wakeRequested = false, pending = 0;
    let timer: ReturnType<typeof setTimeout> | undefined, lastSent = 0, activeUntil = 0, previousState = '';
    let commands = Promise.resolve();
    let currentRead: Promise<TerminalUpdate> | undefined, exited = false, lastSeen = Date.now();
    const send = (value: unknown) => {
      if (stopped) return;
      // Do not let slow/disconnected readers retain unbounded terminal output.
      if (ws.bufferedAmount > 1024 * 1024) { ws.terminate(); return; }
      ws.send(JSON.stringify(value));
    };
    const wake = () => {
      activeUntil = Date.now() + 750;
      if (reading) { wakeRequested = true; return; }
      clearTimeout(timer); timer = setTimeout(() => void poll(), 0);
    };
    const poll = async () => {
      if (stopped || reading) return;
      if (Date.now() - lastSeen > 10000) { ws.terminate(); return; }
      reading = true; wakeRequested = false;
      try {
        const update = await (currentRead = source.read(after));
        exited = update.state === 'exited';
        if (stopped) return;
        const state = JSON.stringify([update.control, update.handoff, update.state, update.cols, update.rows, update.readError, update.storageError]);
        if (update.snapshot !== undefined || update.output || state !== previousState || Date.now() - lastSent >= 1000) {
          if (update.output) activeUntil = Date.now() + 750;
          send({ type: 'output', update }); lastSent = Date.now(); previousState = state;
        }
        after = update.sequence;
      } catch (error) {
        send({ type: 'error', error: error instanceof Error ? error.message : 'Terminal disconnected' }); stopped = true; ws.close();
      } finally {
        reading = false; currentRead = undefined;
        if (!stopped) timer = setTimeout(() => void poll(), wakeRequested ? 0 : exited ? 1500 : Date.now() < activeUntil ? 8 : 50);
      }
    };
    ws.on('message', (bytes, binary) => {
      try {
        if (binary) throw new Error('Invalid terminal command');
        const value = JSON.parse(bytes.toString());
        lastSeen = Date.now();
        if (value?.type === 'seen') return;
        if (value?.type === 'refresh') { lastSent = 0; wake(); return; }
        if (++pending > 64) throw new Error('Terminal command limit exceeded');
        if (!value || !['write', 'resize'].includes(value.action) || !value.payload || typeof value.payload !== 'object' || Array.isArray(value.payload)) throw new Error('Invalid terminal command');
        const id = resourceId(value.id), action = value.action as 'write' | 'resize';
        commands = commands.then(async () => {
          if (stopped) return;
          try {
            const result = await source.command(action, { ...value.payload, commandId: id });
            send({ type: 'ack', id, result }); wake();
          } catch (error) {
            if (error instanceof Error && isInputLeaseRejection(error)) {
              send({ type: 'rejected', id, error: error.message }); wake(); return;
            }
            send({ type: 'error', error: error instanceof Error ? error.message : 'Terminal input failed' }); ws.close(); stopped = true;
          } finally { pending--; }
        });
      } catch { stopped = true; clearTimeout(timer); ws.close(1008, 'Invalid terminal command'); }
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      stopped = true; clearTimeout(timer);
      // Release only after accepted commands finish; disconnect never kills the process.
      void Promise.allSettled([commands, currentRead]).then(() => source.release().catch(() => {}));
    });
    void poll();
  }
  close() { for (const client of this.server.clients) client.terminate(); this.server.close(); }
}
