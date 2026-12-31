import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { resourceId } from '../../../packages/sessions/index.ts';
import { parseMcpAccess } from '../mcp/policy.ts';
import { installedMcpCommand, servicePaths } from '../platform/service.ts';
import { readConfig, selectedSource, validateConfig } from './config.ts';
import type { ServiceConfig } from './config.ts';

/** Resolve afresh for each connection. Never imports the host or starts any service/runtime. */
export function mcpLaunch(config: ServiceConfig, options: { access?: unknown; workspaceId?: unknown } = {}) {
  validateConfig(config);
  const entry = join(selectedSource(config), 'apps', 'host', 'mcp', 'stdio.ts');
  if (!existsSync(entry)) throw new Error('The selected Viffr installation has no MCP bridge. Update it or select an installation with MCP support.');
  const access = parseMcpAccess(options.access);
  const workspaceId = options.workspaceId === undefined ? '' : resourceId(options.workspaceId);
  return { entry, env: { WORKSPACE_DATA_DIR: config.dataDirectory, WORKSPACE_HOST_PORT: String(config.hostPort),
    WORKSPACE_MCP_ACCESS: access, WORKSPACE_MCP_WORKSPACE_ID: workspaceId } };
}

/** A foreground/custom host must never publish the command for a different managed instance. */
export function managedMcpCommand(root: string, port: string, configFile = process.env.WORKSPACE_SERVICE_CONFIG, paths = servicePaths()): string | undefined {
  if (!configFile) return undefined;
  try {
    const config = readConfig(configFile);
    if (realpathSync(config.dataDirectory) !== realpathSync(root) || String(config.hostPort) !== port) return undefined;
    return installedMcpCommand(configFile, paths);
  } catch { return undefined; }
}
