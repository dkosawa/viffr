import type { IncomingMessage } from 'node:http';
import { body } from '../transport.ts';
import { resourceId } from '../../../packages/sessions/index.ts';
import { WorkspaceStateStore } from './store.ts';

export async function workspaceRequest(request: IncomingMessage, url: URL, store: WorkspaceStateStore, unavailable: readonly string[] = []) {
  const action = url.pathname.slice('/api/workspace-state/'.length);
  if (request.method === 'GET') {
    if (action === 'names') return store.list().workspaces.map(workspace => workspace.name);
    if (action === 'catalog') return store.list();
    if (action === 'theme-image') return store.themeImage(resourceId(url.searchParams.get('workspaceId')), String(url.searchParams.get('imageId')));
    if (action === 'layout') return store.layout(resourceId(url.searchParams.get('workspaceId')));
    if (action === 'default-tools') return store.defaultTools();
    if (action === 'tools') return store.tools(resourceId(url.searchParams.get('workspaceId')));
  }
  if (request.method !== 'POST') throw new Error('Unsupported workspace request method.');
  const input = await body(request, action === 'import' ? 16 * 1024 * 1024 : action === 'theme' ? 3 * 1024 * 1024 : 2 * 1024 * 1024);
  switch (action) {
    case 'import': return store.importBrowser(input, unavailable);
    case 'create':
      if (unavailable.includes(resourceId(input.id))) throw new Error('Workspace deletion is in progress or completed.');
      return store.create(input);
    case 'move': return store.move(input);
    case 'theme': {
      const id = resourceId(url.searchParams.get('workspaceId'));
      if (unavailable.includes(id)) throw new Error('Workspace deletion is in progress or completed.');
      return store.saveTheme(id, input);
    }
    case 'layout': {
      const id = resourceId(url.searchParams.get('workspaceId'));
      if (unavailable.includes(id)) throw new Error('Workspace deletion is in progress or completed.');
      return store.saveLayout(id, input);
    }
    case 'default-tools': return store.saveDefaultTools(input);
    case 'sidebar':
    case 'tools': {
      const id = resourceId(url.searchParams.get('workspaceId'));
      if (unavailable.includes(id)) throw new Error('Workspace deletion is in progress or completed.');
      return action === 'sidebar' ? store.saveSidebar(id, input) : store.saveTools(id, input);
    }
    default: throw new Error('Unknown workspace action.');
  }
}
