import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { TerminalRecord } from '../../../../packages/sessions/index.ts';
import { LongPress } from '../ui/long-press.ts';
import { TerminalRowActions } from './TerminalRowActions.tsx';
import type { Sessions } from './terminal-services.tsx';
import './terminal-dictation.css';

/** Wrap the dashboard's actual resource rows, grouped or flat. */
export function DashboardTerminalActions({ resourceId, terminal, services, offline, onOpen, children }: {
  resourceId: string; terminal: TerminalRecord; services: Sessions; offline: boolean;
  onOpen: (terminal: TerminalRecord, options?: { dictation?: boolean }) => void; children: (anchor: RefObject<HTMLButtonElement | null>) => ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null), anchor = useRef<HTMLButtonElement>(null);
  const canCompose = terminal.state === 'running' && !offline;
  const compose = useRef(() => {}), pointerType = useRef('');
  const [hold] = useState(() => new LongPress(() => compose.current()));
  compose.current = () => { if (canCompose) onOpen(terminal, { dictation: true }); };
  useEffect(() => {
    const cancel = () => hold.cancel();
    window.addEventListener('blur', cancel); document.addEventListener('scroll', cancel, true);
    return () => { hold.cancel(); window.removeEventListener('blur', cancel); document.removeEventListener('scroll', cancel, true); };
  }, [hold]);
  useEffect(() => { if (!canCompose) hold.cancel(); }, [canCompose, hold]);
  function isRow(target: EventTarget) {
    return target instanceof Element && !!target.closest('.card-resource-item') && !!element.current?.contains(target);
  }
  return <div ref={element} className={`dashboard-terminal-actions${canCompose ? ' voice-prompt-enabled' : ''}`}
    onPointerDownCapture={event => {
      if (!isRow(event.target)) return;
      pointerType.current = event.pointerType;
      if (!canCompose || !event.isPrimary || event.button !== 0) return;
      hold.start(event.pointerId, event.clientX, event.clientY);
      (event.target as Element).closest('.card-resource-item')!.setPointerCapture(event.pointerId);
    }} onPointerMove={event => hold.move(event.pointerId, event.clientX, event.clientY)}
    onPointerUp={event => hold.end(event.pointerId)} onPointerCancel={() => hold.cancel()} onLostPointerCapture={() => hold.cancel()}
    onClickCapture={event => {
      if (!isRow(event.target)) return;
      const held = hold.consumeClick();
      if (held && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); }
    }} onContextMenuCapture={event => {
      if (!isRow(event.target)) return;
      if (pointerType.current === 'touch' && hold.active) { event.preventDefault(); event.stopPropagation(); return; }
      hold.cancel();
    }}>
    <TerminalRowActions resourceId={resourceId} services={services} anchor={anchor} disabled={offline} additionalItems={[{
      label: 'Open with dictation…', disabled: !canCompose, run: () => compose.current(),
      title: canCompose ? 'Open the terminal and focus its Dictate button' : 'Requires a running terminal on a connected host',
    }]}>{children(anchor)}</TerminalRowActions>

  </div>;
}
