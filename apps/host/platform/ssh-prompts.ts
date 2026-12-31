import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SshChallenge } from '../../../packages/connections/index.ts';

/** One private broker per SSH child. Nothing in this channel is persisted or logged. */
export async function sshPrompts() {
  const token = randomBytes(32).toString('hex'), sockets = new Set<Socket>();
  let pending: { challenge: SshChallenge; socket: Socket } | undefined;
  let failure: string | undefined, closing: Promise<void> | undefined, requested = false;
  const server = createServer(socket => {
    if (sockets.size >= 8) { socket.destroy(); return; }
    sockets.add(socket);
    socket.on('error', () => {});
    socket.once('close', () => { sockets.delete(socket); if (pending?.socket === socket) pending = undefined; });
    socket.setTimeout(5000, () => socket.destroy());
    let bytes = Buffer.alloc(0), received = false;
    socket.on('data', chunk => {
      if (received) { socket.destroy(); return; }
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length > 16384) { socket.destroy(); return; }
      if (!bytes.includes(10)) return;
      received = true;
      try {
        const input = JSON.parse(bytes.toString('utf8'));
        const supplied = Buffer.from(typeof input.token === 'string' ? input.token : '');
        if (supplied.length !== token.length || !timingSafeEqual(supplied, Buffer.from(token))) throw new Error();
        if (pending || typeof input.message !== 'string' || !input.message || Buffer.byteLength(input.message) > 8192) throw new Error();
        const kind = input.hint === 'none' ? 'notice' : input.hint === 'confirm' || /Are you sure you want to continue connecting/.test(input.message) ? 'confirm' : 'secret';
        requested = true; pending = { socket, challenge: { id: randomUUID(), kind, message: input.message } };
        socket.setTimeout(180000);
        socket.removeAllListeners('timeout');
        socket.once('timeout', () => { failure = 'SSH sign-in timed out. Choose Reconnect to try again.'; socket.destroy(); });
      } catch { socket.destroy(); }
    });
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return {
    environment: { VIFFR_SSH_ASKPASS: '1', VIFFR_ASKPASS_PORT: String((server.address() as { port: number }).port), VIFFR_ASKPASS_TOKEN: token },
    challenge: () => pending?.challenge,
    requested: () => requested,
    error: () => failure,
    answer(id: string, answer: string) {
      if (!pending || pending.challenge.id !== id) throw new Error('This SSH prompt has expired. Wait for the current prompt or reconnect.');
      if (Buffer.byteLength(answer) > 1023 || /[\r\n\0]/.test(answer)) throw new Error('Invalid SSH response.');
      if (pending.challenge.kind === 'confirm' && !['yes', 'no'].includes(answer)) throw new Error('Choose whether to trust this SSH connection.');
      const { socket } = pending; pending = undefined;
      socket.end(JSON.stringify({ answer }) + '\n');
    },
    close() {
      closing ??= new Promise<void>(resolve => {
        pending = undefined;
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      });
      return closing;
    },
  };
}
