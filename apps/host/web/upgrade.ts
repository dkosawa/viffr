import { upstreamRequest } from '../upstream.ts';
import type { Upstream } from '../upstream.ts';
import type { IncomingMessage, IncomingHttpHeaders } from 'node:http';
import type { Duplex } from 'node:stream';

export function rejectUpgrade(socket: Duplex, status = 403) {
  socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
/** Tunnel only after the caller has authenticated and selected a trusted destination. */
export function forwardUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, target: Upstream, headers: IncomingHttpHeaders, path = request.url) {
  const upstream = upstreamRequest(target, { path, headers });
  upstream.setTimeout(10000, () => upstream.destroy());
  upstream.on('upgrade', (response, peer, upstreamHead) => {
    peer.setTimeout(0); peer.setNoDelay(true);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${response.rawHeaders.reduce((text, item, index, all) => index % 2 ? text : text + item + ': ' + all[index + 1] + '\r\n', '')}\r\n`);
    if (upstreamHead.length) socket.write(upstreamHead);
    if (head.length) peer.write(head);
    peer.on('error', () => socket.destroy()); socket.on('error', () => peer.destroy());
    socket.on('close', () => peer.destroy()); peer.on('close', () => socket.destroy());
    peer.pipe(socket); socket.pipe(peer);
  });
  upstream.on('response', response => { response.resume(); rejectUpgrade(socket, response.statusCode ?? 502); });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy()); socket.on('close', () => upstream.destroy());
  upstream.end();
}
