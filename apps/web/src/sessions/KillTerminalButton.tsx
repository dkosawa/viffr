import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './terminal-controls.css';

export function KillConfirmation({ id, name, anchor, action = 'Kill', busy, disabled, error, onDismiss, onConfirm }: {
  id: string; name: string; anchor: HTMLElement;
  action?: 'Kill' | 'Exit'; busy?: boolean; disabled?: boolean; error?: string; onDismiss: (restore?: boolean) => void; onConfirm: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panel.current!;
    const position = () => {
      const button = anchor.getBoundingClientRect(), box = element.getBoundingClientRect();
      element.style.left = `${Math.max(8, Math.min(button.right - box.width, window.innerWidth - box.width - 8))}px`;
      const top = button.top - box.height - 8;
      element.style.top = `${Math.max(8, Math.min(top >= 8 ? top : button.bottom + 8, window.innerHeight - box.height - 8))}px`;
    };
    position(); element.querySelector<HTMLButtonElement>('button')?.focus();
    const observer = new ResizeObserver(position); observer.observe(element); observer.observe(anchor);
    window.addEventListener('resize', position); document.addEventListener('scroll', position, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); document.removeEventListener('scroll', position, true); };
  }, [anchor]);
  useEffect(() => {
    const outside = (event: Event) => { if (!panel.current?.contains(event.target as Node) && !anchor.contains(event.target as Node)) onDismiss(false); };
    const blur = () => onDismiss(false);
    document.addEventListener('pointerdown', outside, true); window.addEventListener('blur', blur);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('blur', blur); };
  }, [anchor, onDismiss]);
  return createPortal(<div ref={panel} id={id} className="terminal-kill-popover" role="dialog" aria-labelledby={`${id}-title`}
    aria-describedby={`${id}-description`} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); onDismiss(); }
      if (event.key === 'Tab') {
        const buttons = [...panel.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        if ((event.shiftKey && document.activeElement === buttons[0]) || (!event.shiftKey && document.activeElement === buttons.at(-1))) {
          event.preventDefault(); (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
        }
      }
    }}>
    <div className="terminal-kill-heading"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 3v9M7 5a9 9 0 1 0 10 0"/></svg><strong id={`${id}-title`}>{action} <span title={name}>{name}</span>?</strong></div>
    <p id={`${id}-description`}>Ends its processes and removes the terminal and saved output.</p>
    <small>Workspace files stay.</small>
    {error && <p role="alert">{error}</p>}
    <div className="terminal-kill-actions">
      <button type="button" onClick={() => onDismiss()}>{busy ? 'Dismiss' : 'Cancel'}</button>
      <button type="button" className="terminal-kill-confirm" disabled={busy || disabled} onClick={onConfirm}>{busy ? 'Exiting…' : `${action} terminal`}</button>
    </div>
  </div>, document.body);
}
