import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TerminalRecord } from '../../../../packages/sessions/index.ts';
import { useSessions } from './useSessions.ts';
import { PreviewWindow } from '../PreviewWindow.tsx';
import type { WorkspaceRecord } from '../../../../packages/workspaces/index.ts';
import { DashboardAppPreview } from '../workspaces/DashboardAppPreview.tsx';
import { WindowItemIcon } from '../workspaces/taskbar.tsx';
import { windowApp } from '../apps/registry.ts';
import { useAppRules } from '../apps/useAppSettings.ts';
import { TerminalRecordIcon } from './TerminalIcon.tsx';
import { CardCarousel, TerminalDashboardButton, type CarouselCard } from './CardCarousel.tsx';
import { usePhoneSize } from './useCardSwipe.ts';
import './terminal-previews.css';

const TerminalPanel = lazy(() => import('./TerminalPanel.tsx'));
interface TerminalCard { key: string; workspaceId: string; terminal: TerminalRecord; dictation?: boolean }
interface AppCard { key: string; workspaceId: string; workspace: WorkspaceRecord; resourceId: string }
type Card = TerminalCard | AppCard;
// Swipe order stays fixed when a window is raised. The last layer is in front.
interface Deck { cards: Card[]; layers: string[]; hidden: boolean }
const empty: Deck = { cards: [], layers: [], hidden: false };

function raise(deck: Deck, key: string): Deck {
  if (!deck.layers.includes(key) || (!deck.hidden && deck.layers.at(-1) === key)) return deck;
  return { ...deck, hidden: false, layers: [...deck.layers.filter(id => id !== key), key] };
}
function without(deck: Deck, remove: (card: Card) => boolean): Deck {
  const cards = deck.cards.filter(card => !remove(card));
  if (cards.length === deck.cards.length) return deck;
  const remaining = new Set(cards.map(card => card.key));
  return { ...deck, cards, layers: deck.layers.filter(key => remaining.has(key)) };
}

export function useDashboardTerminals() {
  const [deck, setDeck] = useState(empty);
  function openCard(card: Card) {
    setDeck(current => current.layers.includes(card.key) ? raise(current, card.key) :
      { cards: [...current.cards, card], layers: [...current.layers, card.key], hidden: false });
  }
  return {
    open(terminal: TerminalRecord, options?: { dictation?: boolean }) {
      const key = JSON.stringify([terminal.workspaceId, terminal.id, terminal.runtimeId]);
      openCard({ key, workspaceId: terminal.workspaceId, terminal, dictation: options?.dictation });
    },
    openApp(workspace: WorkspaceRecord, resourceId: string) {
      const key = JSON.stringify(['app', workspace.hostId, workspace.id, resourceId]);
      openCard({ key, workspaceId: workspace.id, workspace, resourceId });
    },
    clear: () => setDeck(empty),
    hide: () => setDeck(current => current.hidden || !current.cards.length ? current : { ...current, hidden: true }),
    removeWorkspace: (workspaceId: string) => setDeck(current => without(current, card => card.workspaceId === workspaceId)),
    deck,
    focus: (key: string) => setDeck(current => raise(current, key)),
    dismiss: (key: string) => setDeck(current => without(current, card => card.key === key)),
  };
}

export function TerminalPreviews({ previews, workspaces, covered }: {
  covered?: boolean; previews: ReturnType<typeof useDashboardTerminals>; workspaces: readonly WorkspaceRecord[];
}) {
  const { deck: { cards, layers, hidden }, focus, dismiss, hide } = previews;
  const phone = usePhoneSize(), rules = useAppRules();
  const active = layers.at(-1);
  const fullScreen = phone && !hidden && !!active;
  const index = cards.findIndex(card => card.key === active);
  const root = useRef<HTMLDivElement>(null);
  // iOS can resize and pan the visual viewport without resizing the layout viewport.
  useLayoutEffect(() => {
    const element = root.current, viewport = window.visualViewport;
    if (!element || !fullScreen || !viewport) return;
    const fit = () => {
      if (viewport.scale !== 1) return; // Leave pinch zoom to the browser.
      element.style.top = `${viewport.offsetTop}px`;
      element.style.height = `${viewport.height}px`;
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
      element.style.removeProperty('top');
      element.style.removeProperty('height');
    };
  }, [fullScreen]);
  useLayoutEffect(() => {
    // Dragging a title prevents native focus, so do not leave input in a covered shell.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && root.current?.contains(focused) && focused.closest('.terminal-card[data-front=false], .terminal-card[hidden]')) focused.blur();
    const tab = root.current?.querySelector<HTMLElement>('.terminal-tabs [aria-pressed=true]');
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, phone, hidden]);
  const current = cards[index];
  if (!current) return null;
  const workspace = (card: Card) => workspaces.find(item => item.id === card.workspaceId);
  const windows: CarouselCard[] = cards.map(card => {
    const base = { id: card.key, workspace: workspace(card) };
    if ('terminal' in card) return { ...base, kind: 'terminal' as const, title: card.terminal.name, terminal: card.terminal };
    const app = windowApp(card.resourceId, rules);
    const item = app?.windows?.describe(card.resourceId, undefined);
    return { ...base, kind: 'app' as const, title: item?.title ?? app?.title ?? 'App', appId: app?.id, detail: app?.title,
      icon: item && <WindowItemIcon item={item} Icon={app?.Icon}/> };
  });
  const mixed = windows.some(item => item.kind === 'app');
  // Filter the existing previews by workspace ID, preserving their launch order.
  // The deck itself stays mounted so switching scopes never restarts an app.
  const local = windows.filter((_, i) => cards[i]!.workspaceId === current.workspaceId);
  const localIndex = local.indexOf(windows[index]!);
  const acrossWorkspaces = local.length < windows.length;
  const position = <span className="terminal-position" aria-live="polite" aria-atomic="true">
    <strong>{workspace(current)?.name}</strong>
    <span>{localIndex + 1} of {local.length}{local.length > 1 && !acrossWorkspaces && (mixed ? ' · Tap to browse' : ' · Swipe and hold to browse')}</span>
  </span>;
  return <div ref={root} hidden={covered} className={`terminal-previews${phone ? ' phone' : ''}${hidden ? ' collapsed' : ''}`}>
    <button className="preview-focus-backdrop" type="button" aria-label="Return to dashboard"
      onClick={() => cards.length === 1 && 'terminal' in current ? dismiss(current.key) : hide()}/>
    <div className={`terminal-windows${local.length > 1 ? ' stacked' : ''}`}>
      {cards.map((card, i) => <div className="terminal-card" key={card.key} data-preview-id={card.key} data-front={card.key === active}
        style={{ zIndex: layers.indexOf(card.key) + 1 }} hidden={hidden || (phone && card.key !== active)}>
        {'terminal' in card
          ? <TerminalPreview card={card} onOpenViff={id => {
              const owner = workspace(card);
              if (owner) previews.openApp(owner, id);
            }} fixed={phone} cascade={i} onFocus={() => focus(card.key)} onClose={() => dismiss(card.key)}/>
          : <DashboardAppPreview workspace={card.workspace} resourceId={card.resourceId} fixed={phone}
              onFocus={() => focus(card.key)} onClose={() => dismiss(card.key)}/>}
      </div>)}
    </div>
    <nav className="terminal-switcher" aria-label={mixed ? 'Open windows' : 'Open terminals'}>
      {phone && !hidden ? <>
        <button type="button" className="terminal-add" aria-label={mixed ? 'Add a terminal or app' : 'Add terminal'} onClick={hide}><span aria-hidden="true">＋</span> Add</button>
        {cards.length > 1 && !covered
          ? <CardCarousel root={root} index={localIndex} select={focus} onDashboard={hide} cards={local}
              allCards={acrossWorkspaces ? windows : undefined} trigger={position}/>
          : position}
        <TerminalDashboardButton onDashboard={hide}/>
      </> : <>
        <button type="button" className="terminal-toggle" onClick={() => hidden ? focus(current.key) : hide()}>
          {hidden ? `Resume (${cards.length})` : 'Dashboard'}
        </button>
        <div className="terminal-tabs">
          {cards.map((card, i) => 'terminal' in card
            ? <TerminalTab key={card.key} card={card} workspace={workspace(card)?.name}
                selected={!hidden && card.key === active} onClick={() => focus(card.key)}/>
            : <button type="button" key={card.key} aria-pressed={!hidden && card.key === active} onClick={() => focus(card.key)}>
                {windows[i]!.icon}<span><small>{workspace(card)?.name}</small><strong>{windows[i]!.title}</strong></span>
              </button>)}
        </div>
      </>}
    </nav>
  </div>;
}

function usePreviewRecord(terminal: TerminalRecord) {
  const sessions = useSessions(terminal.workspaceId, { telemetry: false });
  const record = sessions.terminals.find(item => item.id === terminal.id && item.runtimeId === terminal.runtimeId) ?? terminal;
  return { ...sessions, record };
}

function TerminalTab({ card, workspace, selected, onClick }: {
  card: TerminalCard; workspace?: string; selected: boolean; onClick: () => void;
}) {
  const { record } = usePreviewRecord(card.terminal);
  return <button type="button" aria-pressed={selected} onClick={onClick} title={[workspace, record.name].filter(Boolean).join(' · ')}>
    <TerminalRecordIcon terminal={record}/><span><small>{workspace}</small><strong>{record.name}</strong></span>
  </button>;
}

function TerminalPreview({ card, fixed, cascade, onFocus, onClose, onOpenViff }: {
  onOpenViff: (id: string) => void;
  card: TerminalCard; fixed: boolean; cascade: number; onFocus: () => void; onClose: () => void;
}) {
  const { record, refresh, deletedTerminalIds, terminalCleanup, debates } = usePreviewRecord(card.terminal);
  useEffect(() => { if (deletedTerminalIds?.includes(record.id)) onClose(); }, [deletedTerminalIds, record.id, onClose]);
  return <PreviewWindow title={record.name} icon={<TerminalRecordIcon terminal={record}/>} onClose={onClose} onMinimize={onClose}
    contentCloses fixed={fixed} windowId={card.key} cascade={cascade} onFocus={onFocus}>
    <Suspense fallback={<p>Loading terminal…</p>}><TerminalPanel record={record} debates={debates} onOpenViff={onOpenViff} initialDictation={card.dictation} onChanged={refresh} onKilled={onClose}
      keepClaimOnHide={fixed}
      killUnavailableReason={terminalCleanup?.available ? undefined : terminalCleanup?.reason ?? 'Waiting for host cleanup support. Restart the host after updating.'} /></Suspense>
  </PreviewWindow>;
}
