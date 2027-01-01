import { randomBytes } from 'node:crypto';
import { basename } from 'node:path';
import { mediaType } from '../../../packages/files/index.ts';
import { upstreamRequest } from '../upstream.ts';
import type { Upstream } from '../upstream.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { WorkspaceDirectories } from '../workspace-directories.ts';
import { WorkspaceFiles } from './service.ts';

export const transferPath = /^\/api\/files\/transfer\/([a-f0-9]{64})\/(play|download)$/;
export function browserTransfer(method: string | undefined, path: string) {
  return (method === 'GET' || method === 'HEAD') && transferPath.test(path.replace(/^\/api\/connections\/[\w-]+\/host\/[\w-]+(?=\/api\/)/, ''));
}

/** Stream through both gateways with backpressure. Never reflect arbitrary remote content types or redirects. */
export function relayTransfer(request: IncomingMessage, response: ServerResponse, target: Upstream, path: string, headers: Record<string, string>) {
  const upstream = upstreamRequest(target, { method: request.method, path, headers: {
    ...headers, ...(request.headers.range ? { range: request.headers.range } : {}),
  } }, incoming => {
    const status = incoming.statusCode ?? 502;
    const type = incoming.headers['content-type'] ?? '';
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('cross-origin-resource-policy', 'same-origin');
    response.setHeader('referrer-policy', 'no-referrer');
    if (status !== 200 && status !== 206) {
      incoming.destroy();
      if (status === 416 && incoming.headers['content-range']) response.setHeader('content-range', incoming.headers['content-range']);
      response.writeHead(status >= 400 ? status : 502, { 'content-type': 'text/plain' }).end('File unavailable. Reopen it in Viffr.');
      return;
    }
    const play = path.endsWith('/play');
    if (play && !['video/mp4', 'audio/mp4', 'audio/mpeg', 'audio/wav'].includes(type)) {
      incoming.destroy(); response.writeHead(502).end(); return;
    }
    const disposition = incoming.headers['content-disposition'];
    response.setHeader('content-type', play ? type : 'application/octet-stream');
    response.setHeader('content-disposition', play ? 'inline' : disposition?.startsWith('attachment;') ? disposition : 'attachment');
    for (const key of ['content-length', 'content-range', 'accept-ranges']) {
      const value = incoming.headers[key];
      if (value) response.setHeader(key, value);
    }
    response.writeHead(status);
    incoming.on('error', () => response.destroy());
    incoming.pipe(response);
  });
  upstream.setTimeout(120000, () => upstream.destroy(new Error('File transfer timed out')));
  upstream.on('error', () => {
    if (!response.headersSent) response.writeHead(502).end();
    else response.destroy();
  });
  response.on('close', () => { if (!response.writableFinished) upstream.destroy(); });
  upstream.end();
}

export function byteRange(header: string | undefined, size: number) {
  if (header === undefined) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || !size || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start > end ? null : { start, end };
}

// Browser media elements and download anchors cannot send the workspace client header.
// Only an authenticated POST can mint a short-lived capability for one version of a file.
interface Grant { workspaceId: string; root: string; path: string; version: string; expires: number }
const lifetime = 60 * 60 * 1000;
export class FileTransfers {
  private grants = new Map<string, Grant>();
  async prepare(workspaceId: string, files: WorkspaceFiles, input: unknown) {
    const { handle, path, stat, version } = await files.openRegular(input, true);
    await handle.close();
    const now = Date.now();
    for (const [key, grant] of this.grants) if (grant.expires <= now) this.grants.delete(key);
    if (this.grants.size >= 512) this.grants.delete(this.grants.keys().next().value!);
    const token = randomBytes(32).toString('hex');
    this.grants.set(token, { workspaceId, root: files.root, path, version, expires: now + lifetime });
    return { token, name: basename(path), path, size: stat.size, media: mediaType(path) };
  }
  async serve(request: IncomingMessage, response: ServerResponse, dataRoot: string, directories: WorkspaceDirectories,
    deleted: (id: string) => boolean) {
    const [, token, action] = transferPath.exec(request.url!)!;
    const grant = this.grants.get(token!);
    const unavailable = () => { response.writeHead(410, { 'content-type': 'text/plain' }).end('File unavailable or link expired. Reopen the file in Viffr.'); };
    if (!grant || grant.expires <= Date.now() || deleted(grant.workspaceId) || directories.find(grant.workspaceId) !== grant.root) return unavailable();
    const type = mediaType(grant.path);
    if (action === 'play' && !type) return unavailable();
    const files = new WorkspaceFiles(dataRoot, grant.workspaceId, grant.root);
    const current = await files.openRegular(grant.path).catch(() => null);
    if (!current) return unavailable();
    const { handle, stat } = current;
    try {
      if (current.path !== grant.path || current.version !== grant.version) return unavailable();
      const range = byteRange(request.headers.range, stat.size);
      response.setHeader('accept-ranges', 'bytes');
      if (!range) { response.writeHead(416, { 'content-range': 'bytes */' + stat.size }).end(); return; }
      const { start, end } = range;
      grant.expires = Date.now() + lifetime;
      const name = basename(grant.path).replace(/[\u0000-\u001f\u007f"\\]/g, '_');
      const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
      response.setHeader('content-type', action === 'play' ? type! : 'application/octet-stream');
      response.setHeader('content-disposition', action === 'play' ? 'inline' :
        'attachment; filename="' + name.replace(/[^\x20-\x7e]/g, '_') + '"; filename*=UTF-8\'\'' + encoded);
      response.setHeader('content-length', end - start + 1);
      if (request.headers.range) response.setHeader('content-range', 'bytes ' + start + '-' + end + '/' + stat.size);
      response.writeHead(request.headers.range ? 206 : 200);
      if (request.method === 'HEAD' || !stat.size) { response.end(); return; }
      await pipeline(handle.createReadStream({ start, end }), response).catch(() => response.destroy());
    } finally { await handle.close(); }
  }
}
