import { useEffect } from 'react';
import { defineServices } from '../apps/services.ts';
import type { WorkspaceContext } from '../apps/services.ts';
import { useSessions } from './useSessions.ts';
import { terminalWindowId } from './terminal-windows.ts';

/** The workspace's terminals, refreshed while the workspace is shown. */
export type Sessions = ReturnType<typeof useSessions>;
export const cleanupReason = (sessions: Pick<Sessions, 'terminalCleanup'>) => sessions.terminalCleanup?.available ? undefined
  : sessions.terminalCleanup?.reason ?? 'Waiting for host cleanup support; restart the host after updating.';

function useTerminals(context: WorkspaceContext): Sessions {
  const sessions = useSessions(context.workspace.id, { telemetry: false });
  const { ready, close } = context;
  useEffect(() => {
    const deleted = new Set((sessions.deletedTerminalIds ?? []).map(terminalWindowId));
    if (ready && deleted.size) close(resourceId => deleted.has(resourceId));
  }, [sessions.deletedTerminalIds, ready, close]);
  return sessions;
}
export const terminalServices = defineServices<Sessions>({
  id: 'terminals', useServices: useTerminals,
});
