import type { SettingsSection } from './SettingsDialog.tsx';
import { SettingsDialog } from './SettingsDialog.tsx';
import { AppearanceSettings } from '../appearance/AppearanceSettings.tsx';
import { AppsSettings } from '../apps/AppsSettings.tsx';
import { SpecialAgents } from '../sessions/SpecialAgents.tsx';
import { McpSettings } from './McpSettings.tsx';
import { SoundSettings } from './SoundSettings.tsx';
import { VoiceSettings } from './VoiceSettings.tsx';

/** Sections shared by dashboard (`workspaceId` null) and workspace settings. `app` opens that app's page. */
export const commonSections = (workspaceId: string | null, app?: string): SettingsSection[] => [
  { id: 'apps', title: 'Apps', content: <AppsSettings workspaceId={workspaceId} initialApp={app}/> },
  { id: 'agents', title: 'Special agents', content: <SpecialAgents workspaceId={workspaceId}/> },
  { id: 'voice', title: 'Voice', content: <VoiceSettings/> },
  { id: 'sounds', title: 'Sounds & vibration', content: <SoundSettings/> },
  { id: 'mcp', title: 'MCP', content: <McpSettings workspaceId={workspaceId}/> },
];

/** `initialSection` is a section ID, or `app:<id>` for an app's page. */
export function WorkspaceSettingsDialog({ workspaceId, workspaceName, initialSection, onClose }: {
  workspaceId: string; workspaceName: string; initialSection?: string; onClose: () => void;
}) {
  const app = initialSection?.startsWith('app:') ? initialSection.slice(4) : undefined;
  return <SettingsDialog workspaceName={workspaceName} onClose={onClose} initialSection={app ? 'apps' : initialSection}
    sections={[{ id: 'appearance', title: 'Appearance', content: <AppearanceSettings workspaceId={workspaceId}/> }, ...commonSections(workspaceId, app)]}/>;
}
