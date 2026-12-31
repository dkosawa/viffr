import { useRef } from 'react';
import { sidebarItemId } from '../../../../packages/workspace-tools/index.ts';
import type { AppPlugin, AppStatus } from '../apps/types.ts';
import type { WorkspaceContext } from '../apps/services.ts';
import type { DescribedItem } from './open-items.ts';
import { presenceAction, presenceClass, presenceLabel, StatusLine, useTaskbar, WindowItemIcon } from './taskbar.tsx';
import { SidebarMoveHandle } from './SidebarLayout.tsx';

/** A flat app: each resource is an independent row in the saved sidebar order. */
export function standaloneSidebarItems(app: AppPlugin, context: WorkspaceContext, services: unknown, ready: boolean, openResources: readonly string[]) {
  const entries = appSidebarEntries(app, services, openResources);
  return [
    ...entries.map(({ resourceId, item, status }) => ({ id: sidebarItemId(resourceId), content:
      <StandaloneItem app={app} resourceId={resourceId} item={item} status={status} services={services} ready={ready && context.ready}/> })),
  ];
}
export function appSidebarEntries(app: AppPlugin, services: unknown, openResources: readonly string[]) {
  const resources = [...new Set([...openResources, ...app.windows?.resources?.(services) ?? []])];
  const entries = resources.map(resourceId => ({ resourceId, item: app.windows!.describe(resourceId, services), status: app.windows?.status?.(resourceId, services) }))
    .sort((a, b) => a.item.title.localeCompare(b.item.title) || a.resourceId.localeCompare(b.resourceId));
  return entries;
}
export function StandaloneItem({ app, resourceId, item, status, services, ready, grouped = false }: {
  app: AppPlugin; resourceId: string; item: DescribedItem; status?: AppStatus; services?: unknown; ready: boolean; grouped?: boolean;
}) {
  const taskbar = useTaskbar(), presence = taskbar.presence(resourceId);
  const anchor = useRef<HTMLButtonElement>(null);
  const Actions = app.windows?.ResourceActions;
  const row = <div data-sidebar-section={grouped ? undefined : sidebarItemId(resourceId)} className={`${grouped ? 'app-group-item' : 'standalone-sidebar-item'} resource-app-${app.id}${presenceClass(presence)}`}>
    {!grouped && <SidebarMoveHandle id={sidebarItemId(resourceId)} title={item.title}/>}
    <button ref={anchor} type="button" aria-haspopup={Actions ? "menu" : undefined} className={`taskbar-window${presenceClass(presence)}`} disabled={!ready} onClick={() => taskbar.activate(resourceId)}
      title={[`${presenceAction(presence)} ${item.title}`, item.detail, status?.text, presenceLabel(presence), Actions ? 'Right-click for actions' : ''].filter(Boolean).join('\n')}
      aria-label={[`${presenceAction(presence)} ${item.title}`, presenceLabel(presence), status?.text].filter(Boolean).join(' · ')}>
      <span className="taskbar-window-icon"><WindowItemIcon item={item} Icon={app.Icon}/></span>
      <span className="taskbar-window-copy"><span className="taskbar-window-title">{item.title}</span><StatusLine status={status}/></span>
    </button>
  </div>;
  return Actions ? <Actions resourceId={resourceId} services={services} anchor={anchor} disabled={!ready}>{row}</Actions> : row;
}
