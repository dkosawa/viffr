import { fileURLToPath } from 'node:url';
import { resourceId } from '../../../packages/sessions/index.ts';
import { parseMcpAccess } from './policy.ts';
import { managedMcpCommand } from '../service/mcp.ts';

export function viffrMcpConfiguration(root: string, options: { access?: unknown; workspaceId?: unknown } = {}, port = process.env.WORKSPACE_HOST_PORT ?? '4317', launcher = managedMcpCommand(root, port)) {
  const access = parseMcpAccess(options.access);
  const workspaceId = options.workspaceId === undefined ? undefined : resourceId(options.workspaceId);
  if (launcher) return { mcpServers: { viffr: {
    command: launcher, args: ['mcp', ...(access === 'full' ? [] : ['--access', access]), ...(workspaceId ? ['--workspace', workspaceId] : [])],
  } } };
  return { mcpServers: { viffr: {
    command: process.execPath, args: [fileURLToPath(new URL('./stdio.ts', import.meta.url))],
    env: { WORKSPACE_DATA_DIR: root, WORKSPACE_HOST_PORT: port,
      ...(access === 'full' ? {} : { WORKSPACE_MCP_ACCESS: access }),
      ...(workspaceId ? { WORKSPACE_MCP_WORKSPACE_ID: workspaceId } : {}) },
  } } };
}
