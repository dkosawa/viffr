// Identify a ready Viffr web service on IPv4 loopback before the window navigates to it.
// Only bounded HTTP headers are read: no bodies, redirects, credentials, DNS, proxies or TLS.
import { connect } from 'node:net';

const headerLimit = 8192;

export function verifyHeaders(text) {
  const lines = text.slice(0, headerLimit).split('\n');
  if (!['HTTP/1.1 200 OK', 'HTTP/1.0 200 OK'].includes(lines[0]?.trimEnd())) throw new Error('The Viffr web service is not ready. Check its status and retry.');
  let identified = false;
  // Without a blank line inside the limit, the headers are incomplete or too large.
  for (const line of lines.slice(1, -1)) {
    if (line === '\r' || line === '') {
      if (identified) return;
      throw new Error('This port is not an updated Viffr service. Update/restart the host, or check the web port.');
    }
    const separator = line.indexOf(':');
    if (separator > 0 && line.slice(0, separator).toLowerCase() === 'x-viffr-host' && line.slice(separator + 1).trim() === '1') identified = true;
  }
  throw new Error('The service returned incomplete headers.');
}

export function check(port) {
  return new Promise((resolve, reject) => {
    let received = '', settled = false;
    const socket = connect({ host: '127.0.0.1', port });
    const finish = error => {
      if (settled) return;
      settled = true; socket.destroy();
      if (error) reject(error); else resolve();
    };
    const examine = () => { try { verifyHeaders(received); finish(); } catch (error) { finish(error); } };
    socket.setTimeout(2000, () => finish(new Error('Cannot reach Viffr. Start the installed service or your SSH tunnel, then retry.')));
    socket.once('error', () => finish(new Error('Cannot reach Viffr. Start the installed service or your SSH tunnel, then retry.')));
    socket.once('connect', () => {
      socket.setTimeout(3000, () => finish(new Error('The Viffr web service did not answer in time.')));
      socket.write(`GET /api/host HTTP/1.1\r\nHost: localhost:${port}\r\nx-workspace-client: 1\r\nConnection: close\r\n\r\n`);
    });
    socket.setEncoding('latin1');
    socket.on('data', chunk => {
      received = (received + chunk).slice(0, headerLimit);
      if (/\r?\n\r?\n/.test(received) || received.length >= headerLimit) examine();
    });
    socket.once('end', examine);
  });
}
