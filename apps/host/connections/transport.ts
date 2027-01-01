import { IncomingMessage } from 'node:http';
import { upstreamRequest } from '../upstream.ts';
import type { Upstream } from '../upstream.ts';
export interface RemoteReply { status: number; marker?: string; value: unknown }
export class RemoteUnavailableError extends Error {}
/** How to reach one remote host. Every transport ends at the same Viffr API. */
export interface RemoteEndpoint { upstream: Upstream; host: string; origin: string; tailnet?: boolean }
/** An SSH tunnel owned by Viffr, or a forward the user manages. */
export const loopbackEndpoint = (port: number, webPort: number): RemoteEndpoint =>
  ({ upstream: port, host: `localhost:${webPort}`, origin: `http://localhost:${webPort}` });
/** The remote's Tailscale Serve address. Its certificate proves the name; Serve tells the remote who is calling. */
export function tailnetEndpoint(address: string): RemoteEndpoint {
  const url = new URL('https://' + address);
  return { upstream: { hostname: url.hostname, port: Number(url.port || 443) }, host: url.host, origin: url.origin, tailnet: true };
}
/** Only saved endpoints; never forward browser credentials or follow redirects. */
export function validateRemotePath(path: string) {
  if (!/^\/api\/(host(?:\?|$)|sessions(?:\?|$)|terminals(?:\/|$)|files\/|notes\/|viffs\/|workspace-apps\/|repos\/|workspace-state\/|workspaces\/|special-agents(?:\?|$)|terminal-types(?:\?|$)|mcp\/config(?:\?|$)|appearance(?:\/image)?(?:\?|$))/.test(path)
    || /[\r\n#\\]/.test(path) || new URL(path, 'http://remote').pathname !== path.split('?')[0]) throw new Error('Unsupported remote API route.');
}
export function remoteRequest(endpoint: RemoteEndpoint, path: string, method = 'GET', input?: unknown, hostId?: string, timeout = 15000, hostKey?: string): Promise<RemoteReply> {
  validateRemotePath(path);
  return send(endpoint, path, method, input, hostId, timeout, hostKey);
}
/** Ask a host that requires approved devices to accept this one. Kept off the route list a browser can reach. */
export function requestHostAccess(endpoint: RemoteEndpoint, hostKey: string, name: string) {
  return send(endpoint, '/api/auth/host', 'POST', { name }, undefined, 10000, hostKey);
}
export const hostKeyHeaders = (hostKey: string | undefined): Record<string, string> => hostKey ? { 'x-viffr-host-key': hostKey } : {};
function send(endpoint: RemoteEndpoint, path: string, method: string, input: unknown, hostId: string | undefined, timeout: number, hostKey: string | undefined): Promise<RemoteReply> {
  const upload = input instanceof IncomingMessage && method === 'POST' && path.startsWith('/api/files/attach?') ? input : undefined;
  const payload = input === undefined || upload ? undefined : JSON.stringify(input);
  return new Promise((resolve, reject) => {
    const fail = (error: NodeJS.ErrnoException) => {
      if (endpoint.tailnet && ['ENOTFOUND', 'EAI_AGAIN'].includes(error.code ?? '')) {
        reject(new RemoteUnavailableError(`Cannot find ${endpoint.host}. Check the address, and that Tailscale is connected on both computers.`)); return;
      }
      const transient = error instanceof RemoteUnavailableError || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH'].includes((error as NodeJS.ErrnoException).code ?? '');
      const Failure = transient ? RemoteUnavailableError : Error;
      reject(new Failure(`Cannot reach the remote Viffr service: ${error.message}`));
    };
    const req = upstreamRequest(endpoint.upstream, { path, method, headers: {
      // The private gateway accepts changes only from its own origin.
      host: endpoint.host, ...(endpoint.tailnet ? { origin: endpoint.origin } : {}), 'x-workspace-client': '1', 'content-type': upload ? 'application/octet-stream' : 'application/json',
      ...hostKeyHeaders(hostKey), ...(hostId ? { 'x-viffr-target-host': hostId } : {}), ...(payload ? { 'content-length': Buffer.byteLength(payload) } : {}),
    } }, res => {
      let size = 0; const chunks: Buffer[] = [];
      res.on('data', chunk => { size += chunk.length; if (size > 32 * 1024 * 1024) req.destroy(new Error('Remote response exceeded the size limit.')); else chunks.push(Buffer.from(chunk)); });
      res.on('error', fail);
      res.on('end', () => {
        try { resolve({ status: res.statusCode ?? 502, marker: typeof res.headers['x-viffr-host'] === 'string' ? res.headers['x-viffr-host'] : undefined, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch {
          // Viffr's private gateway answers in plain text before a request reaches the API.
          if (endpoint.tailnet && res.statusCode === 403) { reject(new Error('That computer refused this Tailscale connection. Check the address and Tailscale account under Settings → Remote access there. Computers signed in with a Tailscale tag need SSH instead.')); return; }
          reject((res.statusCode ?? 0) >= 500 ? new RemoteUnavailableError('The remote Viffr service is temporarily unavailable.') : new Error('The remote port did not return a Viffr API response. Check the remote service and its address or web port.'));
        }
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
