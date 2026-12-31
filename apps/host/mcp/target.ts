import { z } from 'zod';
import type { HostCall } from './transport.ts';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/);
export const targetSchema = z.object({ connectionId: id, hostId: id }).strict()
  .optional().describe('Omit for this host. For an already connected remote host, use both IDs from connections_list.');
export function targetHost(call: HostCall, target: z.infer<typeof targetSchema>, scope?: string): HostCall {
  if (scope && target) throw new Error('This MCP connection is scoped to a different workspace.');
  const prefix = target ? `/api/connections/${target.connectionId}/host/${target.hostId}` : '';
  return (path, input) => call(`${prefix}${path}`, input);
}
