import { createServer } from 'node:http';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { browserTransfer } from '../files/transfer.ts';
import { validateRemotePath } from '../connections/transport.ts';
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

/** A linked host reaches workspaces only: never devices, settings or this host's own machine connections. */
function hostMayUse(path: string) {
  try { validateRemotePath(path); return true; } catch { return false; }
}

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
      const browser = session && (transfer || req.headers['x-viffr-session'] === session.tag) ? session : undefined;
      const linked = browser ? undefined : accounts.linkedHost(req);
      const id = browser?.id ?? linked?.id;
      if (!id) {
        // The desktop launcher checks only this marker before opening the login page.
        // Another Viffr host reads hostApproval and then asks for access at /api/auth/host.
        if (req.method === 'GET' && req.url === '/api/host') {
          res.writeHead(200, { 'x-viffr-host': '1', 'content-type': 'application/json' }).end('{"loginRequired":true,"hostApproval":1}'); return;
        }
        res.writeHead(401, { 'x-viffr-expired': '1' }).end('{"error":"Log in to Viffr."}'); return;
      }
      if (linked && !hostMayUse(req.url)) { res.writeHead(403).end('{"error":"Another Viffr host cannot use this."}'); return; }
      accounts.touch(req, id);
      // Settings changed on the host computer are the host's; any other device keeps its own changes.
      if (browser?.remote) req.headers['x-viffr-device'] = browser.id;
      if (req.method !== 'GET' && accounts.gated(id) && gatedRoutes.some(route => route.test(req.url!.split('?')[0]!))) {
        res.writeHead(403).end('{"error":"This device needs approval for what it sends. Type in the terminal or Chat instead."}'); return;
      }
      proxyApi(req, res, options);
    } catch { if (!res.headersSent) res.writeHead(400); res.end('{"error":"Request failed."}'); }
  });
  server.on('upgrade', (req, socket, head) => {
    const session = accounts.session(req);
    const linked = session ? undefined : accounts.linkedHost(req);
    const protocol = req.headers['sec-websocket-protocol']?.split(',').map(value => value.trim()).join(',');
    if (session && protocol === 'viffr-terminal-v1,' + session.tag) {
      session.sockets.add(socket);
      socket.once('close', () => session.sockets.delete(socket));
    } else if (linked && protocol === 'viffr-terminal-v1' && hostMayUse(req.url ?? '')) accounts.trackHost(linked.id, socket);
    else { rejectUpgrade(socket); return; }
    req.headers['sec-websocket-protocol'] = 'viffr-terminal-v1';
    const device = session ? accounts.device(session.id)! : linked!;
    // Approval devices always go through the gate, so auto-approve can turn on and off mid-stream.
    if (device.approval && !device.admin) {
      const id = device.id;
      gatedUpgrade(req, socket, head, { host, gated: () => accounts.gated(id), request: input => accounts.request(id, input) });
    } else proxyTerminalUpgrade(req, socket, head, options);
  });
  return { server, close: () => accounts.close() };
}
