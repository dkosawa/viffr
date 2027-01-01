// Identify a ready Viffr web service on IPv4 loopback before the window navigates to it.
// Only bounded HTTP headers are read: no bodies, redirects, credentials, DNS, proxies or TLS.
import { connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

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
      settled = true; clearTimeout(deadline); socket.destroy();
      if (error) reject(error); else resolve();
    };
    const examine = () => { try { verifyHeaders(received); finish(); } catch (error) { finish(error); } };
    // Leave time for Windows to report a refused connection. A timeout must
    // never be mistaken for permission to provision a new service.
    let deadline = setTimeout(() => finish(new Error(`Cannot reach Viffr on port ${port}. Connection timed out. Check the port and retry.`)), 5000);
    socket.once('error', error => finish(Object.assign(new Error('Cannot reach Viffr. Start the installed service or your SSH tunnel, then retry.'), { code: error.code })));
    socket.once('connect', () => {
      clearTimeout(deadline);
      // Bound the complete response header, even if data keeps trickling in.
      deadline = setTimeout(() => finish(new Error('The Viffr web service did not answer in time.')), 3000);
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

// A timeout, unrelated HTTP server or broken handshake must never trigger installation.
export async function connectLocal(port, start, probe = check, upgrade) {
  let running = true;
  try { await probe(port); }
  catch (error) {
    if (!start || error.code !== 'ECONNREFUSED') throw error;
    running = false;
  }
  // Never race an upgrade against the old dashboard, which stays reachable
  // while the new release is being extracted.
  if (await upgrade?.(port, running)) return probe(port);
  if (running) return;
  // A launcher can still be waiting for subprocess handles to close after
  // the dashboard is usable. Never navigate until the identity check passes.
  const started = start(port).then(() => true);
  while (!await Promise.race([started, delay(1000, false)])) {
    try { await probe(port); return; }
    catch { /* The launcher is still working. Check again after it finishes. */ }
  }
  const deadline = Date.now() + 30000;
  for (;;) {
    try { await probe(port); return; }
    catch (error) {
      if (error.code !== 'ECONNREFUSED') throw error;
      if (Date.now() >= deadline) throw new Error('Viffr is still starting. Retry or check the service logs.');
      await delay(250);
    }
  }
}
