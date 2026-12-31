import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { AppProps } from '../apps/types.ts';
import type { Sessions } from './terminal-services.tsx';
import { CreateTerminalDialog } from './CreateTerminalDialog.tsx';
import { SectionIcon } from '../workspaces/ResourceSection.tsx';
import { terminalWindowId } from './terminal-windows.ts';

export function TerminalLaunchDialog({ context, services: sessions, onClose }: AppProps<Sessions> & { onClose: () => void }) {
  return <CreateTerminalDialog workspaceId={context.workspace.id} workspaceName={context.workspace.name} onClose={onClose}
    onConfigure={() => context.openSettings('app:terminal')} onCreated={terminal => {
      if (context.openTerminal) context.openTerminal(terminal);
      else context.open(terminalWindowId(terminal.id));
      void sessions.refresh();
    }}/>;
}

/** A shortcut that shares the application launcher's creation flow. */
export function TerminalLauncher({ context, services: sessions, compact = false }: AppProps<Sessions> & { compact?: boolean }) {
  const [creating, setCreating] = useState(false);
  return <>
    <button type="button" className={compact ? undefined : 'standalone-app-launch'} aria-label={compact ? 'Add terminal' : 'New terminal'}
      title="New terminal" disabled={!context.ready} onClick={() => setCreating(true)}>
      {compact ? '＋' : <><SectionIcon kind="terminals"/><span>New terminal</span><span aria-hidden="true">＋</span></>}
    </button>
    {creating && createPortal(<TerminalLaunchDialog context={context} services={sessions} onClose={() => setCreating(false)}/>, document.body)}
  </>;
}
