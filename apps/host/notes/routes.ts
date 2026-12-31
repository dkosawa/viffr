import type { IncomingMessage } from 'node:http';
import { body } from '../transport.ts';
import { NoteService } from './service.ts';
import type { WorkspaceDirectories } from '../workspace-directories.ts';
export async function noteRequest(request: IncomingMessage, url: URL, root: string, directories: WorkspaceDirectories) {
    const workspaceId = url.searchParams.get('workspaceId') ?? '';
    const service = new NoteService(root, workspaceId, directories.find(workspaceId));
    const action = url.pathname.slice('/api/notes/'.length);
    if (request.method === 'GET') {
        if (action === 'list')
            return await service.list();
        if (action === 'read')
            return await service.read(url.searchParams.get('id'));
        if (action === 'search')
            return await service.search(url.searchParams.get('query'));
        if (action === 'snippet')
            return await service.resolve(url.searchParams.get('id'));
        if (action === 'image')
            return await service.image(url.searchParams.get('id'), url.searchParams.get('asset'));
    }
    if (request.method !== 'POST')
        throw new Error('Unsupported note request.');
    const input = await body(request, action === 'upload' ? 12 * 1024 * 1024 : 2 * 1024 * 1024);
    switch (action) {
        case 'create': return service.create(input.title, input.text, input.id, input.parent);
        case 'open': return service.open(input.path);
        case 'update': return service.update(input.id, input.revision, input.title, input.doc);
        case 'append': return service.append(input.id, input.text, input.revision);
        case 'delete': return service.remove(input.id, input.revision);
        case 'reference': return service.reference(input.id, input.revision, input.text);
        case 'upload': return service.upload(input.id, input.name, input.data);
        default: throw new Error('Unknown note action.');
    }
}
