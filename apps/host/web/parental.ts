// Approval devices: typed text waits for an admin; control keys pass so the
// device can still move through menus, interrupt or scroll. Applied here, in the
// account server, between the device's browser and the Viffr host.
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { Request } from './accounts.ts';

const pasteStart = '\x1b[200~', pasteEnd = '\x1b[201~';
const notice = { promptChecked: true, promptWarning: 'Sent for approval.' };

/** Splits terminal input into keys that may pass now and complete lines that need approval. */
export class LineGate {
  private line = '';
  private pasting = false;
  feed(data: string) {
    let pass = '';
    const lines: string[] = [];
    for (let i = 0; i < data.length;) {
      if (data.startsWith(pasteStart, i)) { this.pasting = true; i += pasteStart.length; continue; }
      if (data.startsWith(pasteEnd, i)) { this.pasting = false; i += pasteEnd.length; continue; }
      const char = data[i]!;
      if (this.pasting) { this.line += char; i++; continue; }
      if (char === '\r' || char === '\n') {
        // Enter on an empty line answers a menu or confirms a selection.
        if (this.line) { lines.push(this.line); this.line = ''; } else pass += char;
        i++; continue;
      }
      if (char === '\x7f' || char === '\b') {
        if (this.line) this.line = Array.from(this.line).slice(0, -1).join(''); else pass += char;
        i++; continue;
      }
      if (char === '\x1b') {
        // Pass a whole escape sequence (arrows, function keys, Alt+key).
        const match = /^\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|.)?/s.exec(data.slice(i))![0];
        pass += match; i += match.length; continue;
      }
      if (char === '\t' || char >= ' ') { this.line += char; i++; continue; }
      pass += char; i++; // Ctrl+C and other control keys.
    }
    return { pass, lines };
  }
  /** Text typed so far that has not been submitted. */
  take() { const line = this.line; this.line = ''; return line; }
}

/** The Viffr host's loopback API. The token is read per call so a rotated token is picked up. */
export interface Host { port: number; token: () => string }

function call<T>(host: Host, path: string, input?: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port: host.port, path, method: input ? 'POST' : 'GET', signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + host.token(), 'content-type': 'application/json' } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', part => { text += part; });
      res.on('end', () => {
        try {
          const value = JSON.parse(text);
          if (res.statusCode === 200) resolve(value); else reject(new Error(value.error ?? 'The terminal is unavailable.'));
        } catch { reject(new Error('The terminal is unavailable.')); }
      });
    });
    req.on('error', () => reject(new Error('The Viffr host is unavailable.')));
    req.end(input ? JSON.stringify(input) : undefined);
  });
}

/** Types approved text into the member's terminal and submits it, as the Viffr MCP terminal_write tool does. */
export async function deliver(host: Host, request: Request) {
  const query = '?workspaceId=' + encodeURIComponent(request.workspaceId);
  const path = '/api/terminals/' + encodeURIComponent(request.terminalId);
  const list = await call<{ terminals: { id: string; runtimeId: string }[] }>(host, '/api/sessions' + query);
  const runtimeId = list.terminals.find(t => t.id === request.terminalId)?.runtimeId;
  if (!runtimeId) throw new Error('That terminal has closed or restarted.');
  const client = 'approval-' + randomUUID();
  const update = await call<{ control: boolean; handoff?: string; state: string }>(host, `${path}/read${query}&client=${client}&after=-1`);
  try {
    if (update.state !== 'running') throw new Error('That terminal has exited.');
    if (!update.control) {
      if (!update.handoff) throw new Error('The terminal is busy. Try again in a moment.');
      await call(host, `${path}/take-control${query}`, { runtimeId, client, handoff: update.handoff });
    }
    const text = request.text.includes('\n') ? pasteStart + request.text + pasteEnd : request.text;
    await call(host, `${path}/write${query}`, { runtimeId, client, commandId: randomUUID(), data: text });
    await new Promise(resolve => setTimeout(resolve, 150));
    await call(host, `${path}/write${query}`, { runtimeId, client, commandId: randomUUID(), data: '\r', capturePrompt: true });
  } finally {
    await call(host, `${path}/release${query}`, { runtimeId, client }).catch(() => {});
  }
}

export interface GatedStream {
  host: Host;
  /** Checked on every message so auto-approve takes effect without reconnecting. */
  gated: () => boolean;
  request: (input: Omit<Request, 'id' | 'device' | 'at'>) => boolean;
}
const server = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024, perMessageDeflate: false, handleProtocols: () => 'viffr-terminal-v1' });

/** Relays a terminal stream message by message, holding typed lines while the user is gated. */
export function gatedUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, target: GatedStream) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const terminalId = /^\/api\/terminals\/([a-zA-Z0-9_-]+)\/stream$/.exec(url.pathname)?.[1];
  const workspaceId = url.searchParams.get('workspaceId');
  if (!terminalId || !workspaceId) { socket.destroy(); return; }
  server.handleUpgrade(req, socket, head, client => {
    const upstream = new WebSocket(`ws://127.0.0.1:${target.host.port}${url.pathname}${url.search}`, 'viffr-terminal-v1',
      { headers: { authorization: 'Bearer ' + target.host.token() }, perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
    const gate = new LineGate();
    const ours = new Set<string>();
    const queued: string[] = [];
    const up = (text: string) => { if (upstream.readyState === WebSocket.OPEN) upstream.send(text); else queued.push(text); };
    const close = () => { client.terminate(); upstream.terminate(); };
    upstream.on('open', () => { for (const text of queued.splice(0)) upstream.send(text); });
    upstream.on('message', (data, binary) => {
      if (binary) { close(); return; }
      const text = data.toString();
      try {
        const message = JSON.parse(text);
        // Swallow acknowledgements for keys forwarded on the child's behalf; the child already has its own.
        if ((message.type === 'ack' || message.type === 'rejected') && ours.delete(message.id)) return;
      } catch { close(); return; }
      client.send(text);
    });
    client.on('message', (data, binary) => {
      if (binary) { close(); return; }
      const text = data.toString();
      let message: { id?: string; action?: string; payload?: Record<string, unknown> };
      try { message = JSON.parse(text); } catch { close(); return; }
      if (message.action !== 'write') { up(text); return; }
      if (typeof message.payload?.data !== 'string' || typeof message.id !== 'string') { close(); return; }
      if (!target.gated()) {
        const held = gate.take();
        up(JSON.stringify({ ...message, payload: { ...message.payload, data: held + message.payload.data } }));
        return;
      }
      const { pass, lines } = gate.feed(message.payload.data);
      if (pass) {
        const id = randomUUID();
        ours.add(id);
        up(JSON.stringify({ id, action: 'write', payload: { ...message.payload, data: pass, capturePrompt: false } }));
      }
      const accepted = lines.every(line => target.request({ terminalId, workspaceId, text: line }));
      client.send(JSON.stringify(accepted ? { type: 'ack', id: message.id, result: lines.length ? notice : {} }
        : { type: 'rejected', id: message.id, error: 'Too many requests are waiting for approval.' }));
    });
    client.on('close', () => upstream.terminate()); upstream.on('close', () => client.terminate());
    client.on('error', close); upstream.on('error', close);
  });
}
