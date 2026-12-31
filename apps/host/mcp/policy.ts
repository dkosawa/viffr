import type { McpAccess } from '../../../packages/mcp/index.ts';
export { allowsTool } from '../../../packages/mcp/index.ts';
export type { McpAccess } from '../../../packages/mcp/index.ts';

export function parseMcpAccess(value: unknown = 'full'): McpAccess {
  if (value !== 'full' && value !== 'read-only' && value !== 'notes' && value !== 'viffs') throw new Error('MCP access must be full, read-only, notes, or viffs.');
  return value;
}
