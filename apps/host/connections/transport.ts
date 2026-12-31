import { IncomingMessage, request } from 'node:http';
export interface RemoteReply { status: number; marker?: string; value: unknown }
export class RemoteUnavailableError extends Error {}
/** Only loopback tunnel endpoints; never forward browser credentials or follow redirects. */
export function validateRemotePath(path: string) {
  if (!/^\/api\/(host(?:\?|$)|sessions(?:\?|$)|terminals(?:\/|$)|files\/|notes\/|viffs\/|workspace-apps\/|repos\/|workspace-state\/|workspaces\/|special-agents(?:\?|$)|terminal-types(?:\?|$)|mcp\/config(?:\?|$)|appearance(?:\/image)?(?:\?|$))/.test(path)
    || /[\r\n#\\]/.test(path) || new URL(path, 'http://remote').pathname !== path.split('?')[0]) throw new Error('Unsupported remote API route.');
}
export function remoteRequest(port: number, webPort: number, path: string, method = 'GET', input?: unknown, hostId?: string, timeout = 15000): Promise<RemoteReply> {
  validateRemotePath(path);
  const upload = input instanceof IncomingMessage && method === 'POST' && path.startsWith('/api/files/attach?') ? input : undefined;
  const payload = input === undefined || upload ? undefined : JSON.stringify(input);
  return new Promise((resolve, reject) => {
    const fail = (error: NodeJS.ErrnoException) => {
      const transient = error instanceof RemoteUnavailableError || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH'].includes((error as NodeJS.ErrnoException).code ?? '');
      const Failure = transient ? RemoteUnavailableError : Error;
      reject(new Failure(`Cannot reach the remote Viffr service: ${error.message}`));
    };
    const req = request({ hostname: '127.0.0.1', port, path, method, headers: {
      host: `localhost:${webPort}`, 'x-workspace-client': '1', 'content-type': upload ? 'application/octet-stream' : 'application/json',
      ...(hostId ? { 'x-viffr-target-host': hostId } : {}), ...(payload ? { 'content-length': Buffer.byteLength(payload) } : {}),
    } }, res => {
      let size = 0; const chunks: Buffer[] = [];
      res.on('data', chunk => { size += chunk.length; if (size > 32 * 1024 * 1024) req.destroy(new Error('Remote response exceeded the size limit.')); else chunks.push(Buffer.from(chunk)); });
      res.on('error', fail);
      res.on('end', () => {
        try { resolve({ status: res.statusCode ?? 502, marker: typeof res.headers['x-viffr-host'] === 'string' ? res.headers['x-viffr-host'] : undefined, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch { reject((res.statusCode ?? 0) >= 500 ? new RemoteUnavailableError('The remote Viffr service is temporarily unavailable.') : new Error('The remote port did not return a Viffr API response. Check the remote service and web port.')); }
      });
    });
    const deadline = setTimeout(() => req.destroy(new RemoteUnavailableError('The remote machine did not respond in time.')), upload ? 120000 : timeout);
    req.on('close', () => clearTimeout(deadline));
    req.on('error', fail);
    if (upload) {
      upload.once('aborted', () => req.destroy(new Error('Attachment upload cancelled.')));
      upload.pipe(req);
    } else req.end(payload);
  });
}
