import type { IncomingMessage, ServerResponse } from 'node:http';
import { body } from '../transport.ts';
import { Connections, ConnectionError } from './manager.ts';
import { browserTransfer, relayTransfer } from '../files/transfer.ts';
export async function connectionRequest(request: IncomingMessage, response: ServerResponse, url: URL, connections: Connections) {
  const gateway = /^\/api\/connections\/([a-zA-Z0-9_-]+)\/host\/([a-zA-Z0-9_-]+)(\/api\/.*)$/.exec(url.pathname);
  if (gateway) {
    if (browserTransfer(request.method, request.url!)) {
      const target = connections.streamTarget(gateway[1]!, gateway[2]!, gateway[3]!);
      target.track(response);
      relayTransfer(request, response, target.port, gateway[3]!, { host: 'localhost:' + target.webPort,
        'x-workspace-client': '1', 'x-viffr-target-host': gateway[2]! });
      return;
    }
    if (!['GET', 'POST'].includes(request.method ?? '')) throw new ConnectionError('Unsupported remote method.', 405);
    const input = request.method !== 'POST' ? undefined : gateway[3] === '/api/files/attach'
      ? request : await body(request, 24 * 1024 * 1024);
    const result = await connections.forward(gateway[1]!, gateway[2]!, gateway[3]! + url.search, request.method!, input);
    response.writeHead(result.status).end(JSON.stringify(result.value)); return;
  }
  if (url.pathname === '/api/connections' && request.method === 'GET') { response.end(JSON.stringify(connections.index())); return; }
  if (request.method !== 'POST') throw new ConnectionError('Unsupported connection request.', 405);
  const input = await body(request);
  if (url.pathname === '/api/connections/add') { response.end(JSON.stringify(connections.add(input))); return; }
  if (url.pathname === '/api/connections/order') { response.end(JSON.stringify(connections.order(input))); return; }
  const action = /^\/api\/connections\/([a-zA-Z0-9_-]+)\/(connect|disconnect|remove|refresh|answer|workspaces)$/.exec(url.pathname);
  if (!action) throw new ConnectionError('Unknown connection action.', 404);
  if (action[2] === 'answer') { response.end(JSON.stringify(connections.answer(action[1]!, input))); return; }
  if (action[2] === 'workspaces') { response.end(JSON.stringify(connections.selectWorkspaces(action[1]!, input))); return; }
  if (action[2] === 'refresh') { await connections.refresh(action[1]!, true); response.end(JSON.stringify(connections.index())); return; }
  response.end(JSON.stringify(await connections.change(action[1]!, action[2] as 'connect' | 'disconnect' | 'remove')));
}
