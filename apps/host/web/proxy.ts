import type { Duplex } from 'node:stream';
import { forwardUpgrade, rejectUpgrade } from './upgrade.ts';
import { browserTransfer, relayTransfer } from '../files/transfer.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
export interface WebOptions { dataDirectory: string; hostPort: number; webPort: number }
export function trustedBrowserRequest(request: Pick<IncomingMessage, 'headers'>, port: number) {
  const host = request.headers.host;
  return [`localhost:${port}`, `127.0.0.1:${port}`].includes(host ?? '') &&
    (!request.headers.origin || request.headers.origin === `http://${host}`);
}
export function proxyApi(request: IncomingMessage, response: ServerResponse, options: WebOptions) {
  response.setHeader('cache-control', 'no-store');
  response.setHeader('content-type', 'application/json');
  const transfer = browserTransfer(request.method, request.url ?? '');
  if (!trustedBrowserRequest(request, options.webPort) || (transfer
    ? ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'] ?? '')
    : request.headers['x-workspace-client'] !== '1')) {
    response.writeHead(403).end(JSON.stringify({ error: 'Untrusted workspace request' })); return;
  }
  let token: string;
  try { token = readFileSync(join(options.dataDirectory, 'host.token'), 'utf8').trim(); }
  catch { response.writeHead(503).end(JSON.stringify({ error: 'The workspace host is offline.' })); return; }
  if (transfer) {
    relayTransfer(request, response, options.hostPort, request.url!, { authorization: 'Bearer ' + token,
      ...(typeof request.headers['x-viffr-target-host'] === 'string' ? { 'x-viffr-target-host': request.headers['x-viffr-target-host'] } : {}) });
    return;
  }
  const upstream = httpRequest({ hostname: '127.0.0.1', port: options.hostPort, path: request.url,
    method: request.method, headers: { authorization: `Bearer ${token}`,
      'content-type': request.headers['content-type'] === 'application/octet-stream' ? 'application/octet-stream' : 'application/json',
      ...(request.headers['x-viffr-access'] === 'tailscale' ? { 'x-viffr-access': 'tailscale' } : {}),
      ...(typeof request.headers['x-viffr-device'] === 'string' ? { 'x-viffr-device': request.headers['x-viffr-device'] } : {}),
      ...(typeof request.headers['x-viffr-target-host'] === 'string' ? { 'x-viffr-target-host': request.headers['x-viffr-target-host'] } : {}) } }, incoming => {
    // Preserve the host's readiness marker for the desktop connection probe.
    if (incoming.headers['x-viffr-host'] === '1') response.setHeader('x-viffr-host', '1');
    response.writeHead(incoming.statusCode ?? 502); incoming.pipe(response);
    incoming.on('error', () => response.destroy());
  });
  upstream.setTimeout(120000, () => upstream.destroy(new Error('Host timed out')));
  upstream.on('error', () => {
    if (response.headersSent) { response.destroy(); return; }
    response.writeHead(503).end(JSON.stringify({ error: 'The workspace host is unavailable. Retry after it restarts.' }));
  });
  request.on('aborted', () => upstream.destroy());
  response.on('close', () => { if (!response.writableFinished) upstream.destroy(); });
  request.pipe(upstream);
}

/** Browser WebSockets cannot set x-workspace-client: require a strict Origin and subprotocol instead. */
export function proxyTerminalUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, options: WebOptions) {
  if (!trustedBrowserRequest(request, options.webPort) || !request.headers.origin
    || request.headers['sec-websocket-protocol'] !== 'viffr-terminal-v1'
    || request.headers.upgrade?.toLowerCase() !== 'websocket') { rejectUpgrade(socket); return; }
  let token: string;
  try { token = readFileSync(join(options.dataDirectory, 'host.token'), 'utf8').trim(); }
  catch { rejectUpgrade(socket, 503); return; }
  forwardUpgrade(request, socket, head, options.hostPort, {
    host: `127.0.0.1:${options.hostPort}`, upgrade: 'websocket', connection: 'Upgrade',
    'sec-websocket-key': request.headers['sec-websocket-key'], 'sec-websocket-version': request.headers['sec-websocket-version'],
    'sec-websocket-protocol': 'viffr-terminal-v1', authorization: `Bearer ${token}`,
    ...(typeof request.headers['x-viffr-target-host'] === 'string' ? { 'x-viffr-target-host': request.headers['x-viffr-target-host'] } : {}),
  });
}
