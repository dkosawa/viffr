import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AppPlugin } from './types.ts';
import type { WorkspaceContext } from './services.ts';
import { frequentApps, LAUNCH_HISTORY_CHANGED, LAUNCH_HISTORY_KEY, readLaunchHistory } from './launch-history.ts';
import { forgetHistoryItem, isFileHistoryItem, ITEM_HISTORY_CHANGED, itemHistoryKey, readItemHistory } from './item-history.ts';
import { WindowItemIcon } from '../workspaces/taskbar.tsx';
import './launcher.css';

export function AppLauncher({ apps, context, servicesOf, unavailable, appForResource, label = 'Launch app', onDismiss }: {
  /** When opened from a phone card, the caller supplies the trigger and mounts only the sheet. */
  onDismiss?: () => void;
  apps: readonly AppPlugin[]; context: WorkspaceContext; label?: string;
  servicesOf: (app: AppPlugin) => unknown;
  unavailable: (app: AppPlugin) => string | undefined;
  appForResource: (resourceId: string) => AppPlugin | undefined;
}) {
  const [usage, setUsage] = useState(readLaunchHistory);
  const historyKey = itemHistoryKey(context.workspace.hostId, context.workspace.id);
  const [itemsSnapshot, setItemsSnapshot] = useState(() => ({ key: historyKey, ...readItemHistory(historyKey) }));
  const itemUsage = itemsSnapshot.key === historyKey ? itemsSnapshot : readItemHistory(historyKey);
  const [open, setOpen] = useState(!!onDismiss), [query, setQuery] = useState('');
  const [selected, setSelected] = useState<AppPlugin | null>(null), [error, setError] = useState('');
  const [busy, setBusy] = useState(false), pending = useRef(false);
  const button = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null), titleId = useId();
  const [anchor, setAnchor] = useState({ left: 12, bottom: 72 });
  useEffect(() => {
    const changed = () => setUsage(readLaunchHistory());
    const stored = (event: StorageEvent) => { if (event.key === LAUNCH_HISTORY_KEY || event.key === null) changed(); };
    window.addEventListener(LAUNCH_HISTORY_CHANGED, changed); window.addEventListener('storage', stored);
    return () => { window.removeEventListener(LAUNCH_HISTORY_CHANGED, changed); window.removeEventListener('storage', stored); };
  }, []);
  useEffect(() => {
    const changed = () => setItemsSnapshot({ key: historyKey, ...readItemHistory(historyKey) });
    const stored = (event: StorageEvent) => { if (event.key === historyKey || event.key === null) changed(); };
    changed(); window.addEventListener(ITEM_HISTORY_CHANGED, changed); window.addEventListener('storage', stored);
    return () => { window.removeEventListener(ITEM_HISTORY_CHANGED, changed); window.removeEventListener('storage', stored); };
  }, [historyKey]);
  useEffect(() => {
    if (!open) return;
    for (const app of apps) if (app.windows?.inLauncher) app.windows.refresh?.(servicesOf(app));
    const place = () => {
      const rect = button.current?.getBoundingClientRect();
      if (rect) setAnchor({ left: Math.max(12, Math.min(rect.left, window.innerWidth - 372)), bottom: Math.max(12, Math.min(window.innerHeight - 340, window.innerHeight - rect.top + 8)) });
    };
    place(); window.addEventListener('resize', place);
    const node = dialog.current; node?.showModal(); if (!onDismiss) search.current?.focus();
    return () => { node?.close(); window.removeEventListener('resize', place); };
  }, [open]);
  const ranked = frequentApps(apps, usage.history);
  const remembered = frequentApps(Object.keys(itemUsage.history).flatMap(id => {
    const app = appForResource(id);
    if (!app?.windows || !isFileHistoryItem(app, id) || !apps.some(candidate => candidate.id === app.id)) return [];
    const item = app.windows.describe(id, servicesOf(app));
    return [{ id, app, item, title: item.title }];
  }), itemUsage.history);
  const itemMatches = (entry: typeof remembered[number]) => `${entry.title} ${entry.item.detail} ${entry.app.title}`.toLowerCase().includes(query.trim().toLowerCase());
  // Workspace apps are discoverable before they have ever been opened. They are not global app registrations.
  const workspaceApps = apps.filter(app => app.windows?.inLauncher).flatMap(app => (app.windows?.resources?.(servicesOf(app)) ?? []).map(id => ({
    id, app, item: app.windows!.describe(id, servicesOf(app)), title: app.windows!.describe(id, servicesOf(app)).title,
  })));
  const matchingItems = remembered.filter(itemMatches);
  const shownItems = query.trim() ? matchingItems : matchingItems.slice(0, 6);
  const shownItemIds = new Set(shownItems.map(entry => entry.id));
  const matchingWorkspaceApps = workspaceApps.filter(entry => !shownItemIds.has(entry.id) && itemMatches(entry));
  const matches = (app: AppPlugin) => `${app.title} ${app.description}`.toLowerCase().includes(query.trim().toLowerCase());
  function hideMenu() { dialog.current?.close(); setOpen(false); button.current?.focus(); }
  function close() { hideMenu(); onDismiss?.(); }
  function launch(app: AppPlugin) {
    if (pending.current || unavailable(app)) return;
    setError('');
    if (app.LaunchDialog) { hideMenu(); setSelected(app); }
    else {
      try { app.launch?.(context, servicesOf(app)); close(); }
      catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    }
  }
  async function reopen(entry: typeof remembered[number]) {
    if (pending.current || unavailable(entry.app)) return;
    pending.current = true; setBusy(true); setError('');
    try {
      // Preserve a live editor's unsaved state and reuse its existing window.
      if (context.getWindows().some(window => window.resourceId === entry.id)) context.open(entry.id);
      else await entry.app.windows!.history!.reopen(entry.id, context, servicesOf(entry.app));
      close();
    } catch (error) { setError(`Could not open ${entry.title}. ${error instanceof Error ? error.message : String(error)}`); }
    finally { pending.current = false; setBusy(false); }
  }
  function itemEntry(entry: typeof remembered[number], workspaceApp = false) {
    const reason = unavailable(entry.app);
    return <div key={entry.id} className="app-launcher-history-row">
      <button type="button" className="app-launcher-entry" data-resource={entry.id} aria-disabled={busy || !!reason}
        title={[entry.title, entry.item.detail, entry.app.title, reason].filter(Boolean).join('\n')} onClick={() => void reopen(entry)}>
        <span className="app-launcher-icon"><WindowItemIcon item={entry.item} Icon={entry.app.Icon}/></span>
        <span><strong>{entry.title}</strong><small>{reason || `${entry.app.title} · ${entry.item.detail}`}</small></span>
      </button>
      {!workspaceApp && <button type="button" className="app-launcher-forget" disabled={busy} aria-label={`Remove ${entry.title} from launch history`} title="Remove shortcut"
        onClick={() => { forgetHistoryItem(historyKey, entry.id); setError(''); }}>×</button>}
    </div>;
  }
  function entry(app: AppPlugin) {
    const reason = unavailable(app);
    return <button type="button" key={app.id} className="app-launcher-entry" data-app={app.id} aria-disabled={busy || !!reason}
      title={reason || app.description} onClick={() => launch(app)}>
      <span className="app-launcher-icon"><app.Icon/></span><span><strong>{app.title}</strong><small>{reason || app.description}</small></span>
      <span aria-hidden="true">↗</span>
    </button>;
  }
  return <div className="app-launcher">
    {!onDismiss && <button ref={button} type="button" className="app-launcher-button" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setQuery(''); setError(''); setOpen(true); }}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7m-3.5-3.5v7"/></svg>
      <span>Launch app</span><span aria-hidden="true">＋</span>
    </button>}
    {error && !open && <p role="alert" className="form-error">{error}</p>}
    {open && createPortal(<dialog ref={dialog} className={`app-launcher-dialog${onDismiss ? " card-launch-sheet" : ""}`} aria-labelledby={titleId}
      style={onDismiss ? undefined : { left: anchor.left, bottom: anchor.bottom, maxHeight: `min(640px, calc(100dvh - ${anchor.bottom + 12}px))` }}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) { const r = event.currentTarget.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close(); } }}>
      <div className="app-launcher-heading"><div><h2 id={titleId}>{onDismiss ? context.workspace.name : 'Open or launch'}</h2><p>Return to your work, or start something new.</p></div><button type="button" aria-label="Close app launcher" onClick={close}>×</button></div>
      <input ref={search} className="app-launcher-search" type="search" aria-label="Find an item or app" placeholder="Find a file, item, or app…" value={query}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === 'ArrowDown') { event.preventDefault(); dialog.current?.querySelector<HTMLButtonElement>('.app-launcher-entry')?.focus(); }
          if (event.key === 'Enter') {
            event.preventDefault();
            const item = [...shownItems, ...matchingWorkspaceApps].find(entry => !unavailable(entry.app));
            if (item) void reopen(item);
            else { const app = ranked.find(app => matches(app) && !unavailable(app)); if (app) launch(app); }
          }
        }}/>
      <div className="app-launcher-list" onKeyDown={event => {
        const entries = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.app-launcher-entry')];
        const index = entries.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); entries[(index + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length]?.focus(); }
      }}>
        {!!shownItems.length && <><h3>{query.trim() ? 'Matching items' : 'Frequently opened'}</h3>{shownItems.map(entry => itemEntry(entry))}</>}
        {!!matchingWorkspaceApps.length && <><h3>Workspace apps</h3>{matchingWorkspaceApps.map(entry => itemEntry(entry, true))}</>}
        <h3>{query.trim() ? 'Matching apps' : 'All apps'}</h3>
        {ranked.filter(matches).map(entry)}
        {!matchingWorkspaceApps.length && !matchingItems.length && !ranked.some(matches) && <p className="app-launcher-message">No items or apps match “{query}”.</p>}
      </div>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="app-launcher-settings"><span>{usage.unsaved || itemUsage.unsaved ? 'Usage cannot be saved in this browser.' : 'History remembers items in this workspace.'}</span><button type="button" onClick={() => { close(); context.openSettings('apps'); }}>Manage apps</button></div>
    </dialog>, document.body)}
    {selected?.LaunchDialog && createPortal(<selected.LaunchDialog context={context} services={servicesOf(selected)} onClose={() => {
      setSelected(null); onDismiss?.();
      requestAnimationFrame(() => { if (!document.querySelector('dialog[open]')) button.current?.focus(); });
    }}/>, document.body)}
  </div>;
}
