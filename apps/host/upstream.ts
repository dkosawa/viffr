import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { IncomingMessage, RequestOptions } from 'node:http';
import type { RequestOptions as SecureOptions } from 'node:https';

/** Where a relay sends a request: a loopback port, or another host's private HTTPS address. */
export type Upstream = number | Required<Pick<SecureOptions, 'hostname' | 'port'>> & Pick<SecureOptions, 'servername' | 'ca'>;

/** Only loopback may use plain HTTP. Anything else always verifies the certificate for its name. */
export function upstreamRequest(target: Upstream, options: RequestOptions, callback?: (response: IncomingMessage) => void) {
  return typeof target === 'number' ? httpRequest({ ...options, hostname: '127.0.0.1', port: target }, callback)
    : httpsRequest({ ...options, ...target, rejectUnauthorized: true }, callback);
}
