import { createServer } from 'node:http';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { browserTransfer } from '../files/transfer.ts';
import { BrowserAccounts } from './accounts.ts';
import { deliver, gatedUpgrade } from './parental.ts';
import type { Host } from './parental.ts';
import { proxyApi, proxyTerminalUpgrade, trustedBrowserRequest } from './proxy.ts';
import type { WebOptions } from './proxy.ts';
import { serveWeb } from './static.ts';
import { rejectUpgrade } from './upgrade.ts';

export interface AccountOptions extends WebOptions { webRoot: string }

// Ways an approval device could hand an agent text without an admin seeing it first.
const gatedRoutes = [/^\/api\/terminals\/[^/]+\/write$/, /^\/api\/terminal-types$/, /^\/api\/special-agents$/, /^\/api\/debates\//, /^\/api\/connections(\/|$)/];

/** Requires an approved device for the browser UI. Every device uses the same Viffr host. */
export function accountServer(options: AccountOptions) {
  const index = readFileSync(join(options.webRoot, 'index.html'), 'utf8').replace('<head>', '<head><meta name="viffr-accounts" content="1">');
  const host: Host = { port: options.hostPort, token: () => readFileSync(join(options.dataDirectory, 'host.token'), 'utf8').trim() };
  const accounts = new BrowserAccounts(join(options.dataDirectory, 'browser-accounts.json'), { deliver: request => deliver(host, request) });
  const server = createServer(async (req, res) => {
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'no-store');
    if (!trustedBrowserRequest(req, options.webPort)) { res.writeHead(403).end(); return; }
    if (['/', '/index.html'].includes(req.url?.split('?')[0] ?? '') && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(index); return;
    }
    if (!req.url?.startsWith('/api/')) { serveWeb(req, res, options.webRoot, options); return; }
    delete req.headers['x-viffr-device'];
    const transfer = browserTransfer(req.method, req.url);
    if (!transfer && req.headers['x-workspace-client'] !== '1') { res.writeHead(403).end(); return; }
    try {
      if (req.url.startsWith('/api/auth/')) { await accounts.handle(req, res); return; }
      const session = accounts.session(req);
      if (!session || (!transfer && req.headers['x-viffr-session'] !== session.tag)) {
        // The desktop launcher checks only this marker before opening the login page.
        if (req.method === 'GET' && req.url === '/api/host') {
          res.writeHead(200, { 'x-viffr-host': '1', 'content-type': 'application/json' }).end('{"loginRequired":true}'); return;
        }
        res.writeHead(401, { 'x-viffr-expired': '1' }).end('{"error":"Log in to Viffr."}'); return;
      }
      accounts.touch(req, session.id);
      // Settings changed on the host computer are the host's; any other device keeps its own changes.
      delete req.headers['x-viffr-device'];
      if (session.remote) req.headers['x-viffr-device'] = session.id;
      if (req.method !== 'GET' && accounts.gated(session.id) && gatedRoutes.some(route => route.test(req.url!.split('?')[0]!))) {
        res.writeHead(403).end('{"error":"This device needs approval for what it sends. Type in the terminal or Chat instead."}'); return;
      }
      proxyApi(req, res, options);
    } catch { if (!res.headersSent) res.writeHead(400); res.end('{"error":"Request failed."}'); }
  });
  server.on('upgrade', (req, socket, head) => {
    const session = accounts.session(req);
    if (!session || req.headers['sec-websocket-protocol']?.split(',').map(value => value.trim()).join(',') !== 'viffr-terminal-v1,' + session.tag) {
      rejectUpgrade(socket); return;
    }
    req.headers['sec-websocket-protocol'] = 'viffr-terminal-v1';
    session.sockets.add(socket);
    socket.once('close', () => session.sockets.delete(socket));
    const device = accounts.device(session.id)!;
    // Approval devices always go through the gate, so auto-approve can turn on and off mid-stream.
    if (device.approval && !device.admin) {
      const id = session.id;
      gatedUpgrade(req, socket, head, { host, gated: () => accounts.gated(id), request: input => accounts.request(id, input) });
    } else proxyTerminalUpgrade(req, socket, head, options);
  });
  return { server, close: () => accounts.close() };
}
