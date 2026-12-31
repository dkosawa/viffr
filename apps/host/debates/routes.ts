import type { IncomingMessage } from 'node:http';
import { body } from '../transport.ts';
import type { DebateService } from './service.ts';

/** `find` names the workspace whose folder holds a path, so a session needn't look up its own workspace. */
export async function debateRequest(request: IncomingMessage, url: URL, debates: DebateService, find: (path: string) => string | undefined) {
  const action = url.pathname.slice('/api/debates/'.length), query = (name: string) => url.searchParams.get(name) || undefined;
  if (request.method === 'GET') {
    if (action === 'agents') return debates.agents();
    if (action === 'list') return debates.list(query('workspaceId'));
    if (action === 'wait') return debates.wait(query('debateId'), query('scope'), Math.max(0, Number(query('seen')) || 0), Number(query('waitMs')));
  }
  if (request.method !== 'POST') throw new Error('Unsupported debate request.');
  const input = await body(request, 512 * 1024);
  switch (action) {
    case 'start': {
      const workspaceId = input.workspaceId ?? (typeof input.cwd === 'string' ? find(input.cwd) : undefined);
      if (!workspaceId) throw new Error('This session isn’t running in a workspace folder. Pass workspaceId from workspaces_list.');
      return debates.start({ ...input, workspaceId });
    }
    case 'reply': return debates.reply(input);
    case 'finish': return debates.finish(input);
    case 'stop': return debates.stop(input);
    default: throw new Error('Unknown debate action.');
  }
}
