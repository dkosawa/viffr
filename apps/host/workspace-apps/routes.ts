import type { IncomingMessage } from 'node:http';
import { body } from '../transport.ts';
import type { WorkspaceDirectories } from '../workspace-directories.ts';
import { WorkspaceAppService } from './service.ts';
export async function workspaceAppRequest(request: IncomingMessage, url: URL, workspaceId: string, dataRoot: string, directories: WorkspaceDirectories) {
  const service = new WorkspaceAppService(dataRoot, workspaceId, directories.find(workspaceId));
  const action = url.pathname.slice('/api/workspace-apps/'.length), id = url.searchParams.get('appId');
  if (request.method === 'GET') {
    if (action === 'list') return { apps: await service.list() };
    if (action === 'read') return service.read(id);
    if (action === 'bundle') return service.bundle(id);
  }
  if (request.method !== 'POST') throw new Error('Unsupported workspace app request.');
  const input = await body(request, 2 * 1024 * 1024);
  const writer = typeof input.author === 'string' && input.author.trim() ? input.author : 'Human';
  if (action === 'update' || action === 'preview') return service.change(id, input, writer, action === 'preview');
  if (action === 'analysis') return service.analysis(id, input, writer);
  throw new Error('Unknown workspace app action.');
}
