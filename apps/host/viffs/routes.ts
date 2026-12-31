import type { IncomingMessage } from 'node:http';
import { body } from '../transport.ts';
import { ViffService } from './service.ts';
import type { WorkspaceDirectories } from '../workspace-directories.ts';

export async function viffRequest(request: IncomingMessage, url: URL, workspaceId: string, directories: WorkspaceDirectories) {
  const service = new ViffService(directories.find(workspaceId));
  const action = url.pathname.slice('/api/viffs/'.length), query = (name: string) => url.searchParams.get(name);
  if (request.method === 'GET') {
    if (action === 'list') return { viffs: await service.list() };
    if (action === 'read') return service.read(query('path'));
    if (action === 'entry') return service.entry(query('path'), query('entry'));
    if (action === 'file') return service.readData(query('path'), query('entry'), query('file'));
  }
  if (request.method !== 'POST') throw new Error('Unsupported viff request.');
  // Base64 grows data by a third: 8 MiB of new entry files, or one 2 MiB file.
  const input = await body(request, action === 'entry-create' ? 12 * 1024 * 1024 : 3 * 1024 * 1024);
  switch (action) {
    case 'create': return service.create(input.name, input.folder);
    case 'entry-create': return service.createEntry(input.path, input);
    case 'describe': return service.describe(input.path, input.entry, input.description, input.revision);
    case 'file-write': return service.writeData(input.path, input.entry, input.file, input.content, input.encoding, input.revision);
    case 'file-delete': return service.deleteData(input.path, input.entry, input.file, input.revision);
    default: throw new Error('Unknown viff action.');
  }
}
