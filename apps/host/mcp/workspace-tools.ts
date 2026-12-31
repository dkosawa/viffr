import { z } from 'zod';
import { DEFAULT_THEME_OPACITY, MAX_THEME_IMAGE } from '../../../packages/workspaces/index.ts';
import { targetHost, targetSchema } from './target.ts';
import type { HostCall } from './transport.ts';

export const workspaceThemeTool = {
  name: 'workspace_theme_set',
  description: `Set or remove the subtle background image across a workspace dashboard card. Use a base64 PNG/JPEG/WebP/GIF data URL (under 2 MB), or src=null to remove. Get the current theme.revision from workspaces_list (0 when absent); stale writes fail. Opacity is 4–28 percent, default ${DEFAULT_THEME_OPACITY}. Images are stored on the selected host.`,
  schema: z.object({
    target: targetSchema,
    workspaceId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/),
    revision: z.number().int().nonnegative(),
    src: z.string().max(MAX_THEME_IMAGE).nullable(),
    opacity: z.number().int().min(4).max(28).default(DEFAULT_THEME_OPACITY),
  }).strict(),
};
export async function setWorkspaceTheme(call: HostCall, input: unknown, scope?: string) {
  const { target, workspaceId, ...value } = workspaceThemeTool.schema.parse(input);
  if (scope && scope !== workspaceId) throw new Error('This MCP connection is scoped to a different workspace.');
  return targetHost(call, target, scope)(`/api/workspace-state/theme?workspaceId=${workspaceId}`, value);
}
