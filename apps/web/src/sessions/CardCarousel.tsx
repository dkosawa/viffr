import { memo, type ReactNode, type RefObject } from 'react';
import { DEFAULT_THEME_OPACITY } from '../../../../packages/workspaces/index.ts';
import type { WorkspaceRecord } from '../../../../packages/workspaces/index.ts';
import { useWorkspaceThemeImage } from '../workspaces/WorkspaceThemeDialog.tsx';
import type { OpenItem } from '../workspaces/open-items.ts';
import { TerminalIcon } from './TerminalIcon.tsx';
import { terminalTypeOf, useTerminalTypes } from './useTerminalTypes.ts';
import { useCardSwipe, type CardSnapshot } from './useCardSwipe.ts';
import { cardCue } from './terminal-feedback.ts';
import './terminal-carousel.css';

export interface CarouselCard {
  id: string; title: string; icon?: ReactNode; detail?: string;
  workspace?: Pick<WorkspaceRecord, 'id' | 'name' | 'theme'> & { online?: boolean };
  terminal?: OpenItem['terminal']; appId?: string;
  kind: 'workspace' | 'terminal' | 'app';
}

function TerminalFace({ card, output }: { card: CarouselCard; output?: string }) {
  const { terminal, title } = card;
  const { index } = useTerminalTypes(terminal?.workspaceId ?? card.workspace?.id ?? null);
  const type = terminal && terminalTypeOf(terminal, index.types);
  const agent = terminal?.specialAgent;
  const name = type?.name ?? 'Terminal';
  const icon = terminal ? <TerminalIcon profile={terminal.profile} icon={agent?.icon ?? type?.icon}
    label={agent?.name ?? name}/> : card.icon;
  const sparse = !output || output.split('\n').length < 5;
  return <div className="reel-console" data-profile={terminal?.profile}>
    <div className="reel-header">{icon}<div>
      <strong>{name}</strong><small>{title === name ? 'Terminal' : title}</small>
    </div></div>
    <pre aria-hidden="true">{output}</pre>
    {sparse && <div aria-hidden="true" className="reel-watermark">{icon}</div>}
  </div>;
}

function AppFace({ card, app }: { card: CarouselCard; app?: CardSnapshot['app'] }) {
  const viffr = card.appId === 'viffr-app';
  const type = viffr ? 'Viffr app' : card.detail ?? 'App';
  return <div className="reel-app" data-viffr={viffr}>
    <div className="reel-header">{viffr ? <img src="/brand/icon-v1.png" alt=""/> : card.icon}
      <strong>{type}</strong>
    </div>
    <div className="reel-app-body">
      {card.icon}
      <strong>{app?.name ?? card.title}</strong>
      {app?.description && <small>{app.description}</small>}
    </div>
  </div>;
}

const CardFace = memo(function CardFace({ card, count, snapshot }: { card: CarouselCard; count: string; snapshot?: CardSnapshot }) {
  const { workspace, kind, title, detail } = card;
  const image = useWorkspaceThemeImage(workspace?.id ?? '', workspace?.theme?.imageId, workspace?.online);
  const rows = snapshot?.resources ?? [];
  const theme = image?.src && <img className="reel-theme" src={image.src} alt="" draggable={false}
    style={{ opacity: (workspace?.theme?.opacity ?? DEFAULT_THEME_OPACITY) / 100 }}/>;
  return <>
    {kind === 'workspace' ? <>
      {theme}
      <div className="reel-workspace-heading">
        <small>Workspace · {count}</small><strong>{title}</strong><span>{detail}</span>
      </div>
      <div className="reel-resources">
        {rows.slice(0, 6).map((row, i) => <div key={i}>{row}</div>)}
        {rows.length > 6 && <small>+ {rows.length - 6} more</small>}
      </div>
    </> : <>
      {kind === 'terminal'
        ? <TerminalFace card={card} output={snapshot?.output}/>
        : <AppFace card={card} app={snapshot?.app}/>}
      <div className="reel-window-footer">
        {theme}<span>{workspace?.name}</span><span>{count}</span>
      </div>
    </>}
  </>;
});
const wrap = (index: number, count: number) => (index % count + count) % count;

export function TerminalDashboardButton({ onDashboard }: { onDashboard: () => void }) {
  return <button type="button" className="terminal-dashboard" onClick={onDashboard}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
      <path d="M3 10 12 3l9 7v11h-7v-7h-4v7H3z"/>
    </svg>
    Dashboard
  </button>;
}

export function CardCarousel({ root, cards: local, allCards, index: localIndex, select, onDashboard, trigger }: {
  root: RefObject<HTMLElement | null>; cards: CarouselCard[]; index: number; select: (id: string) => void;
  onDashboard?: () => void; trigger?: ReactNode; allCards?: CarouselCard[];
}) {
  // The full list only participates in explicit All open browsing. Single-step
  // swipes and keys always wrap within the active workspace.
  const allIndex = allCards ? allCards.indexOf(local[localIndex]!) : localIndex;
  const cycle = (offset: number) => {
    void cardCue('step');
    select(local[wrap(localIndex + offset, local.length)]!.id);
  };
  const { preview, dialog, dismiss, browse } = useCardSwipe(root, (allCards ?? local).map(card => card.id),
    allIndex, cycle, local.length > 1);
  const cards = preview?.all && allCards ? allCards : local;
  const index = preview?.all ? allIndex : localIndex;
  const workspaces = cards[0]?.kind === 'workspace';
  const noun = workspaces ? 'workspace' : cards.some(card => card.kind === 'app') ? 'window' : 'terminal';
  const offset = Math.round(preview?.position ?? 0);
  const current = wrap(index + offset, cards.length);
  function changeScope() {
    if (!allCards) return;
    const next = preview?.all ? local : allCards;
    const highlighted = next.indexOf(cards[current]!);
    browse(!preview?.all, highlighted < 0 ? 0 : highlighted - (preview?.all ? localIndex : allIndex));
  }
  const cardTitle = (card: CarouselCard) => preview?.snapshots.get(card.id)?.app?.name ?? card.title;
  return <>
    {trigger && (local.length === 1 ? trigger :
      <button type="button" className="reel-trigger" aria-haspopup="dialog" aria-label={`Browse ${noun}s`} onClick={() => browse()}>{trigger}</button>)}
    {allCards && <button type="button" className="reel-all" aria-haspopup="dialog" onClick={() => browse(true)}>
      All open <span>{allCards.length}</span>
    </button>}
    {local.length > 1 && [-1, 1].map(direction => <button key={direction} type="button" className="terminal-step"
      aria-label={`${direction < 0 ? 'Previous' : 'Next'} ${noun}`} onClick={() => cycle(direction)}>
      {direction < 0 ? 'Previous' : 'Next'}
    </button>)}
    <dialog className={workspaces ? 'terminal-reel workspace-reel' : 'terminal-reel'} ref={dialog} aria-label={`Browse ${noun}s`} onCancel={dismiss}>
      {preview && <>
        <button type="button" className="reel-back" onClick={() => { dismiss(); onDashboard?.(); }}>
          <span>{onDashboard || workspaces ? 'Dashboard' : 'Workspace'}</span>
        </button>
        <div className="reel-stage">
          {[-1, 0, 1].map(side => {
            const number = wrap(current + side, cards.length), card = cards[number]!;
            const x = side + (preview.reduced ? 0 : offset - preview.position);
            const distance = Math.abs(x);
            return <div key={side} className="reel-card" data-kind={card.kind} data-selected={!side}
              style={{ transform: `translate3d(${x * 94}%,${distance * 4}%,0) scale(${1 - distance * .14}) rotate(${x * 5}deg)`,
                opacity: 1 - distance * .48, zIndex: side ? 1 : 2 }}>
              <CardFace card={card} count={`${number + 1} / ${cards.length}`} snapshot={preview.snapshots.get(card.id)}/>
              <button className="reel-open" type="button" aria-label={`Open ${cardTitle(card)} · ${number + 1} of ${cards.length}`}
                onClick={() => { dismiss(); select(card.id); }}/>
            </div>;
          })}
        </div>
        <div className="reel-caption">
          <strong aria-live="polite" key={offset}>{cardTitle(cards[current]!)}</strong>
          {allCards && local.length > 1
            ? <button className="reel-scope" type="button" onClick={changeScope}>
                {preview.all ? `Only ${local[localIndex]!.workspace?.name ?? 'this workspace'} · ${local.length}` : `All open · ${allCards.length}`}
              </button>
            : <span>Swipe to browse · Tap a card to open</span>}
        </div>
      </>}
    </dialog>
  </>;
}
