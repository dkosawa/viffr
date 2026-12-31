import { realpathSync, statSync, createReadStream } from 'node:fs';
import { resolve, relative, isAbsolute, extname, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { proxyApi, trustedBrowserRequest } from './proxy.ts';
import type { WebOptions } from './proxy.ts';
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };
export function assetPath(root: string, requestPath: string) {
  const pathname = decodeURIComponent(requestPath.split('?')[0]!);
  if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').some(part => part === '..' || part === '.')) throw new Error('Invalid asset path');
  const base = realpathSync(root);
  const file = realpathSync(resolve(base, pathname === '/' ? 'index.html' : pathname.slice(1)));
  const rel = relative(base, file);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !statSync(file).isFile()) throw new Error('Invalid asset path');
  return file;
}
export function serveWeb(request: IncomingMessage, response: ServerResponse, root: string, options: WebOptions) {
  // Another site must not be able to frame the workspace and trick clicks into a terminal.
  response.setHeader('x-frame-options', 'DENY');
  if (request.url?.startsWith('/api/')) { proxyApi(request, response, options); return; }
  if (!trustedBrowserRequest(request, options.webPort)) { response.writeHead(403).end(); return; }
  if (!['GET', 'HEAD'].includes(request.method ?? '')) { response.writeHead(405, { allow: 'GET, HEAD' }).end(); return; }
  try {
    const file = assetPath(root, request.url ?? '/');
    response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'content-length': statSync(file).size,
      'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' });
    if (request.method === 'HEAD') response.end();
    else { const stream = createReadStream(file); stream.on('error', () => response.destroy()); response.on('close', () => stream.destroy()); stream.pipe(response); }
  } catch { response.writeHead(404).end('Not found'); }
}
/** The service-only distribution exposes the same loopback gateway without UI assets. */
export function serveHeadless(request: IncomingMessage, response: ServerResponse, options: WebOptions) {
  if (request.url?.startsWith('/api/')) { proxyApi(request, response, options); return; }
  response.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    .end(JSON.stringify({ error: 'This is a Viffr service-only installation. Add this machine from a Viffr desktop dashboard.' }));
}
