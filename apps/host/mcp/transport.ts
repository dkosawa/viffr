import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type HostCall = <T = unknown>(path: string, input?: unknown) => Promise<T>;
export class HostRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
/** Same private loopback API and authorization as Notes. Never accepts an arbitrary URL. */
export function hostTransport(root: string, port: number): HostCall {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid host port.');
  return async <T>(path: string, input?: unknown): Promise<T> => {
    if (!path.startsWith('/api/')) throw new Error('Invalid host API path.');
    const token = readFileSync(join(root, 'host.token'), 'utf8').trim();
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: input === undefined ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: input === undefined ? undefined : JSON.stringify(input), signal: AbortSignal.timeout(30000),
      });
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}${input === undefined ? '' : ' Delivery is uncertain; do not blindly resend terminal input.'}`);
    }
    const value = await response.json();
    if (!response.ok) throw new HostRequestError(value.error ?? 'Host request failed.', response.status);
    return value as T;
  };
}
