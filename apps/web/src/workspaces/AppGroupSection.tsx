import type { AppPlugin } from '../apps/types.ts';
import type { WorkspaceContext } from '../apps/services.ts';
import { ResourceSection } from './ResourceSection.tsx';
import { appSidebarEntries, StandaloneItem } from './StandaloneAppItems.tsx';

/** A grouped app's items under one heading, which can be collapsed, resized and moved as a unit. */
export function AppGroupSection({ app, context, services, ready, openResources }: {
  app: AppPlugin; context: WorkspaceContext; services: unknown; ready: boolean; openResources: readonly string[];
}) {
  return <ResourceSection kind={app.id} icon={<app.Icon/>} title={app.title} hostId={context.workspace.hostId} workspaceId={context.workspace.id} listed={() => true}>
    {appSidebarEntries(app, services, openResources).map(entry => <StandaloneItem key={entry.resourceId} {...entry} app={app} services={services} ready={context.ready && ready} grouped/>)}
  </ResourceSection>;
}
