import { useCallback, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { ContextMenuItem } from '../ui/ContextMenu.tsx';
import { sessionApi } from './api.ts';
import { KillConfirmation } from './KillTerminalButton.tsx';
import { TerminalApprovalActions } from './TerminalApprovalActions.tsx';
import { terminalWindowId } from './terminal-windows.ts';
import { cleanupReason, type Sessions } from './terminal-services.tsx';

export function TerminalRowActions({ resourceId, services, anchor, disabled, children, additionalItems = [] }: {
  resourceId: string; services?: Sessions; anchor?: RefObject<HTMLButtonElement | null>; disabled?: boolean; children: ReactNode;
  additionalItems?: ContextMenuItem[];
}) {
  const id = useId(), pending = useRef(false);
  const [confirming, setConfirming] = useState<string>();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const dismiss = useCallback((restore = true) => {
    setConfirming(undefined);
    if (restore) anchor?.current?.focus();
  }, [anchor]);
  const terminal = services?.terminals.find(item => terminalWindowId(item.id) === resourceId);
  if (!terminal || !services || !anchor) return children;
  const reason = disabled || services.error ? 'Reconnect to the host to exit this terminal.' : cleanupReason(services);
  const exit = async () => {
    if (pending.current || reason || confirming !== terminal.runtimeId) return;
    pending.current = true; setBusy(true); setError('');
    try {
      await sessionApi.kill(terminal);
      dismiss(false);
      await services.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not exit the terminal.'); }
    finally { pending.current = false; setBusy(false); }
  };
  return <>
    <TerminalApprovalActions terminal={terminal} services={services} disabled={disabled || busy}
      additionalItems={[...additionalItems, {
        label: 'Exit terminal…', danger: true, separator: terminal.profile !== 'shell' || additionalItems.length > 0,
        disabled: busy || !!reason, title: reason,
        run: () => { setError(''); setConfirming(terminal.runtimeId); } }]}>{children}</TerminalApprovalActions>
    {confirming === terminal.runtimeId && anchor.current && <KillConfirmation id={id} name={terminal.name} anchor={anchor.current}
      action="Exit" busy={busy} error={error || reason} disabled={!!reason} onDismiss={dismiss} onConfirm={() => void exit()}/>}
  </>;
}
