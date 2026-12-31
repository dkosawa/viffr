import { useCallback, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { ContextMenuItem } from '../ui/ContextMenu.tsx';
import { sessionApi } from './api.ts';
import { KillConfirmation } from './KillTerminalButton.tsx';
import { LastPromptDialog } from './LastPromptDialog.tsx';
import { RenameTerminalDialog } from './RenameTerminalDialog.tsx';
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
  const [dialog, setDialog] = useState<'prompt' | 'rename'>();
  const closeDialog = () => { setDialog(undefined); anchor?.current?.focus(); };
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
  const offline = disabled || !!services.error;
  const items: ContextMenuItem[] = [...additionalItems,
    { label: 'View last prompt', disabled: offline, title: offline ? 'The host is unavailable' : undefined, run: () => setDialog('prompt') },
    { label: 'Rename…', disabled: offline, title: offline ? 'The host is unavailable' : undefined, run: () => setDialog('rename') }];
  return <>
    <TerminalApprovalActions terminal={terminal} services={services} disabled={disabled || busy}
      additionalItems={[...items, {
        label: 'Exit terminal…', danger: true, separator: true,
        disabled: busy || !!reason, title: reason,
        run: () => { setError(''); setConfirming(terminal.runtimeId); } }]}>{children}</TerminalApprovalActions>
    {dialog === 'prompt' && <LastPromptDialog terminal={terminal} onClose={closeDialog}/>}
    {dialog === 'rename' && <RenameTerminalDialog terminal={terminal} onClose={closeDialog} onChanged={() => void services.refresh()}/>}
    {confirming === terminal.runtimeId && anchor.current && <KillConfirmation id={id} name={terminal.name} anchor={anchor.current}
      action="Exit" busy={busy} error={error || reason} disabled={!!reason} onDismiss={dismiss} onConfirm={() => void exit()}/>}
  </>;
}
