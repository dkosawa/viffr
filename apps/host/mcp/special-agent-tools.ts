import { z } from 'zod';
import { MAX_ICON_IMAGE, MAX_STARTUP_INPUT, TERMINAL_GLYPHS, parseSpecialAgent } from '../../../packages/sessions/index.ts';
import type { SpecialAgentList } from '../../../packages/sessions/index.ts';
import type { HostCall } from './transport.ts';
import { targetHost, targetSchema } from './target.ts';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/);
const icon = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('glyph'), glyph: z.enum(TERMINAL_GLYPHS) }).strict(),
  z.object({ kind: z.literal('text'), text: z.string().min(1).max(12).describe('Up to three characters, including emoji.') }).strict(),
  z.object({ kind: z.literal('image'), src: z.string().max(MAX_ICON_IMAGE).regex(/^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/) }).strict(),
]);
const fields = {
  target: targetSchema,
  revision: z.number().int().nonnegative().describe('Library revision from special_agents_list. Stale revisions fail; reread before retrying.'),
  agentId: id.describe('Stable agent ID. For creation, generate a unique ID and retain it on retries.'),
  name: z.string().trim().min(1).max(80).regex(/^[^\x00-\x1f]+$/),
  description: z.string().max(500).regex(/^[^\x00-\x1f]*$/),
  icon,
  prompt: z.string().min(1).max(MAX_STARTUP_INPUT).describe('Complete startup instructions. Multiline text is sent as one pasted prompt.'),
};
const definition = <S extends z.ZodRawShape>(description: string, shape: S, readOnly = false) => ({ description, schema: z.object(shape).strict(), readOnly });
export const specialAgentTools = {
  special_agents_list: definition('List this host’s reusable special agents, including names, icons, prompts and the library revision. Optional target selects an already connected remote host.', { target: targetSchema }, true),
  special_agent_create: definition('Create a named special agent with an icon, description and startup prompt. Read special_agents_list first; preserve agentId on retries and inspect the library after an uncertain response. Saves in the host data directory, never starts a terminal. Requires full access without workspace scope.', fields),
  special_agent_update: definition('Replace one existing special agent’s name, icon, description and prompt using the library revision. Read special_agents_list first. Preserves other presets and running terminals. Requires full access without workspace scope.', fields),
};
export async function executeSpecialAgentTool(call: HostCall, tool: string, input: Record<string, unknown>, scope?: string) {
  if (tool === 'special_agents_list') {
    const args = specialAgentTools.special_agents_list.schema.parse(input);
    return targetHost(call, args.target, scope)<SpecialAgentList>('/api/special-agents');
  }
  if (tool !== 'special_agent_create' && tool !== 'special_agent_update') throw new Error('Unknown special-agent tool.');
  // Presets belong to the entire host; a workspace-only connection must not mutate them.
  if (scope) throw new Error('Special-agent changes require a full, unscoped MCP connection because the library is shared by all workspaces.');
  const args = specialAgentTools[tool].schema.parse(input);
  const agent = parseSpecialAgent({ id: args.agentId, name: args.name, description: args.description, icon: args.icon, prompt: args.prompt });
  const host = targetHost(call, args.target, scope);
  const current = await host<SpecialAgentList>('/api/special-agents');
  if (current.revision !== args.revision) throw new Error('Special agents changed. Read special_agents_list and review the current agent before retrying.');
  const exists = current.agents.some(item => item.id === agent.id);
  if (tool === 'special_agent_create' && exists) throw new Error('This agent ID already exists. Inspect special_agents_list; use special_agent_update for intentional changes.');
  if (tool === 'special_agent_update' && !exists) throw new Error('Special agent no longer exists. Read special_agents_list; use special_agent_create to add a new one.');
  const agents = tool === 'special_agent_create' ? [...current.agents, agent] : current.agents.map(item => item.id === agent.id ? agent : item);
  // The host mutation queue checks this revision again, protecting concurrent writers after our read.
  const saved = await host<SpecialAgentList>('/api/special-agents', { revision: current.revision, agents });
  return { version: saved.version, revision: saved.revision, agent: saved.agents.find(item => item.id === agent.id) };
}
