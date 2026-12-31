import { lazy } from 'react';
import { defineApp } from '../apps/types.ts';
import type { AppProps, AppStatus } from '../apps/types.ts';
import { SectionIcon } from '../workspaces/ResourceSection.tsx';
import { terminalServices, cleanupReason } from './terminal-services.tsx';
import type { Sessions } from './terminal-services.tsx';
import { activityLabels, activityState } from './ActivityIndicator.tsx';
import { describeTerminalWindow, ownsTerminalWindow, terminalWindowId } from './terminal-windows.ts';
import { useSessions } from './useSessions.ts';
import { WorkspaceActivity } from '../workspaces/WorkspaceActivity.tsx';
import type { DashboardWorkspace } from '../../../../packages/connections/index.ts';
import { TerminalLaunchDialog } from './TerminalLauncher.tsx';
import { TerminalButtonsSettings } from './TerminalButtonsSettings.tsx';
import { TerminalTypesSettings } from './TerminalTypesSettings.tsx';
import { TerminalRowActions } from './TerminalRowActions.tsx';
const TerminalPanel = lazy(() => import('./TerminalPanel.tsx'));

function Content({ context, services: sessions, resourceId }: AppProps<Sessions> & { resourceId: string }) {
  const terminal = sessions.terminals.find(item => terminalWindowId(item.id) === resourceId);
  if (!terminal) return <div className="saved-window-placeholder"><p>{sessions.loading ? 'Reconnecting to terminal…' : sessions.error ? 'Host unavailable. This window will reconnect when the host returns.' : 'This resource is currently unavailable.'}</p><small>Your window’s position is saved.</small></div>;
  return <TerminalPanel record={terminal} onOpenViff={context.open} debates={sessions.debates} onChanged={sessions.refresh} killUnavailableReason={cleanupReason(sessions)}
    onKilled={id => context.close(item => item === terminalWindowId(id))} />;
}
function status(resourceId: string, sessions: Sessions | undefined): AppStatus | undefined {
  const terminal = sessions?.terminals.find(item => terminalWindowId(item.id) === resourceId);
  if (!terminal) return undefined;
  const state = activityState(terminal, !!sessions?.error);
  const request = terminal.activity?.request;
  const text = request && state === 'attention' ? `${request.kind === 'approval' ? 'Approval requested' : 'Question'} · ${[request.detail, request.question].filter(Boolean).join(' · ')}` : activityLabels[state];
  return { text: [text, terminal.autoApproval?.mode === 'always' ? 'Auto-approve always' : '', terminal.autoApprovalError].filter(Boolean).join(' · '),
    timer: terminal.autoApproval?.mode === 'until' ? { until: terminal.autoApproval.until, label: 'Auto-approve' } : undefined,
    tone: terminal.autoApprovalError ? 'error' : state === 'working' ? 'working' : state === 'attention' ? 'attention' : state === 'unavailable' ? 'error' : undefined };
}

function DashboardStatus({ workspace }: { workspace: DashboardWorkspace }) {
  const { terminals, error, loading } = useSessions(workspace.id, { telemetry: false });
  return <WorkspaceActivity terminals={terminals} offline={!!error} loading={loading}/>;
}

export const terminalApp = defineApp<Sessions>({
  id: 'terminal', title: 'Terminal', Icon: () => <SectionIcon kind="terminals"/>, uses: terminalServices,
  description: 'A console or AI coding agent. Minimize to keep it running; close to terminate it.',
  LaunchDialog: TerminalLaunchDialog, DashboardStatus, Settings: ({ workspaceId }) => <><TerminalButtonsSettings/><TerminalTypesSettings workspaceId={workspaceId}/></>,
  windows: { owns: ownsTerminalWindow, describe: (resourceId, sessions) => describeTerminalWindow(resourceId, sessions?.terminals ?? []),
    history: {
      accepts: ownsTerminalWindow,
      reopen(resourceId, context, sessions) {
        if (sessions.loading || sessions.error) throw new Error('Terminals are not available yet. Try again after the host reconnects.');
        if (!sessions.terminals.some(terminal => terminalWindowId(terminal.id) === resourceId)) throw new Error('This terminal no longer exists. You can remove its shortcut.');
        context.open(resourceId);
      },
    },
    resources: sessions => sessions?.terminals.map(terminal => terminalWindowId(terminal.id)) ?? [], status, ResourceActions: TerminalRowActions, Content, handlesClose: true },
});
