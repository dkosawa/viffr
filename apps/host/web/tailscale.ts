import { createServer, request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';

export interface TailscaleAccess { origin: string; login: string; port: number }
export function validateTailscaleAccess(value: unknown, occupiedPorts: number[] = []): TailscaleAccess {
  const access = value as TailscaleAccess;
  if (!access || typeof access.origin !== 'string' || typeof access.login !== 'string') throw new Error('Provide a Tailscale HTTPS origin and login.');
  const url = new URL(access.origin);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.ts.net') || url.username || url.password
    || url.origin !== access.origin) throw new Error('Use the exact https://machine.tailnet.ts.net origin, without a path or trailing slash.');
  if (!access.login || access.login.length > 254 || /[^\x21-\x7e]/.test(access.login)) throw new Error('Use the exact ASCII Tailscale login name.');
  if (!Number.isInteger(access.port) || access.port < 1024 || access.port > 65535 || occupiedPorts.includes(access.port)) throw new Error('The private gateway needs a separate port between 1024 and 65535.');
  return access;
}

/** Trust Serve only on a dedicated loopback listener, never on a LAN listener.
 * Serve replaces identity headers; Funnel and tagged nodes have no user identity.
 * Local processes already have access to Viffr's existing loopback gateway.
 */
export function trustedTailscaleRequest(request: Pick<IncomingMessage, 'headers' | 'method' | 'url'>,
  remoteAddress: string | undefined, access: TailscaleAccess, upgrade = false, accountLogin = false) {
  const { headers } = request;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress ?? '')
    && headers.host === new URL(access.origin).host
    && headers['x-forwarded-proto'] === 'https'
    && (accountLogin ? typeof headers['tailscale-user-login'] === 'string' && /^[^,\s]{1,254}$/.test(headers['tailscale-user-login'])
      : headers['tailscale-user-login'] === access.login)
    && headers['tailscale-funnel-request'] === undefined
    && !!request.url?.startsWith('/') && !request.url.startsWith('//')
    && (headers.origin === access.origin || (!upgrade && headers.origin === undefined && ['GET', 'HEAD'].includes(request.method ?? '')))
    && (!request.url.startsWith('/api/') || headers['sec-fetch-site'] !== 'cross-site');
}

function localHeaders(headers: IncomingHttpHeaders, webPort: number) {
  const result: IncomingHttpHeaders = { ...headers, host: `127.0.0.1:${webPort}` };
  // Translate only after validating the external identity, Host and Origin.
  if (result.origin !== undefined) result.origin = `http://127.0.0.1:${webPort}`;
  for (const key of Object.keys(result)) if (key.startsWith('tailscale-') || key.startsWith('x-forwarded-')
    || ['forwarded', 'authorization', 'proxy-authorization'].includes(key)) delete result[key];
  // Always overwrite client input; service settings cannot be changed remotely.
  result['x-viffr-access'] = 'tailscale';
  return result;
}

/** Private HTTPS terminates in Tailscale Serve. This listener never binds a public interface. */
export async function startTailscaleGateway(access: TailscaleAccess, webPort: number, accountLogin = false) {
  validateTailscaleAccess(access, [webPort]);
  const sockets = new Set<Socket>();
  const server = createServer((request, response) => {
    if (!trustedTailscaleRequest(request, request.socket.remoteAddress, access, false, accountLogin)) {
      response.writeHead(403, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('This Viffr address requires the configured Tailscale account and origin.'); return;
    }
    const upstream = httpRequest({ hostname: '127.0.0.1', port: webPort, path: request.url,
      method: request.method, headers: localHeaders(request.headers, webPort) }, incoming => {
      response.writeHead(incoming.statusCode ?? 502, incoming.headers); incoming.pipe(response);
      incoming.on('error', () => response.destroy());
    });
    upstream.setTimeout(120000, () => upstream.destroy(new Error('Web service timed out')));
    upstream.on('error', () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('The Viffr web service is unavailable.');
    });
    request.on('aborted', () => upstream.destroy());
    response.on('close', () => { if (!response.writableFinished) upstream.destroy(); });
    request.pipe(upstream);
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  // Forward terminal streams and development HMR; reject cross-origin handshakes.
  server.on('upgrade', (request, socket, head) => {
    if (!trustedTailscaleRequest(request, request.socket.remoteAddress, access, true, accountLogin)
      || request.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return;
    }
    const upstream = httpRequest({ hostname: '127.0.0.1', port: webPort, path: request.url,
      headers: localHeaders(request.headers, webPort) });
    upstream.setTimeout(10000, () => upstream.destroy());
    upstream.on('upgrade', (response, peer, upstreamHead) => {
      peer.setTimeout(0);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${response.rawHeaders.reduce((text, item, index, all) => index % 2 ? text : text + item + ': ' + all[index + 1] + '\r\n', '')}\r\n`);
      if (upstreamHead.length) socket.write(upstreamHead);
      if (head.length) peer.write(head);
      peer.on('error', () => socket.destroy()); socket.on('error', () => peer.destroy());
      socket.on('close', () => peer.destroy()); peer.on('close', () => socket.destroy());
      peer.pipe(socket); socket.pipe(peer);
    });
    upstream.on('response', response => { response.resume(); socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy()); socket.on('close', () => upstream.destroy());
    upstream.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject); server.listen(access.port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  const close = () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    // Only gateway client connections are closed, never terminal runtimes.
    for (const socket of sockets) socket.destroy();
  });
  return Object.assign(close, { update(next: TailscaleAccess) {
    validateTailscaleAccess(next, [webPort]);
    if (next.port !== access.port) throw new Error('Changing gateway port requires a new listener.');
    access = { ...next };
    for (const socket of sockets) socket.destroy();
  } });
}
