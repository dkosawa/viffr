import { z } from 'zod';
import type { HostCall } from '../mcp/transport.ts';
import { HostRequestError } from '../mcp/transport.ts';
import { DEFAULT_ROUNDS, MAX_ARGUMENT, MAX_PARTICIPANTS, MAX_ROUNDS, MIN_PARTICIPANTS, YOURSELF } from './format.ts';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/);
const debateId = id.describe('From debate_start or debates_list.');
const summary = z.string().trim().min(1).max(500);
const participant = z.object({
  agent: z.string().min(1).max(96).describe(`"${YOURSELF}" for the session you are in, which argues its own turns with debate_reply, or an agent ID from debate_agents_list for a fresh, read-only run of that AI.`),
  stance: z.string().trim().max(500).optional().describe('A side to argue. Omit it to let the agent take the position it finds best supported.'),
  specialAgentId: id.optional().describe('Optional special agent from debate_agents_list whose role it takes.'),
  model: z.string().trim().max(100).optional().describe('Only when the user names a model. Defaults to the agent’s own setting.'),
}).strict();
const definition = <S extends z.ZodRawShape>(description: string, shape: S, readOnly = false) => ({ description, schema: z.object(shape).strict(), readOnly });

export const debateTools = {
  debate_agents_list: definition('List the AI agents set up in Viffr that can debate, with availability, plus special agents and round limits. When the user asks for a debate without saying who should take part, call this first and choose from the available agents.', {}, true),
  debate_start: definition(`Start a debate between AI agents (Claude Code, Codex, Antigravity, Grok) when the user asks to debate something or have another AI challenge it, such as “debate what you’re telling me with yourself and Codex”. Use this instead of running another AI’s CLI. Agents take turns for the chosen number of rounds, and each turn’s summary and argument, then the final result, are saved in a new viff named after the topic. Each turn uses that AI’s own account and quota. Tell the user who is debating and the plan. Follow the returned next action. Keep the user informed at round changes about major agreements, disagreements and remaining steps without revealing independent openings early.`, {
    operationId: id.describe('Caller-generated unique ID. Keep it on retries.'),
    workspaceId: id.optional().describe('Omit to use the workspace this session is running in.'),
    title: z.string().trim().min(1).max(60).describe('A few words naming the topic, such as "Postgres or SQLite". Names the viff.'),
    topic: z.string().trim().min(1).max(1000).describe('The exact question or claim to debate, understandable on its own.'),
    context: z.string().trim().max(40_000).default('').describe('Share facts, constraints and relevant file paths. Omit scores and conclusions for independent openings. Others cannot see your conversation. Leave out secrets.'),
    independentOpenings: z.boolean().optional().describe('Default true for two or more rounds. Collect opening arguments before sharing any. Set false for sequential rebuttals from the start.'),
    previousDebateId: debateId.optional().describe('Revisit a completed debate in this workspace. Share its saved verdict and turn summaries after independent openings, or immediately in sequential mode.'),
    participants: z.array(participant).min(MIN_PARTICIPANTS).max(MAX_PARTICIPANTS).describe(`Speaking order. If the user says “yourself” or doesn’t exclude you, include "${YOURSELF}". For a debate with only yourself, add your own agent ID too: it starts fresh.`),
    rounds: z.number().int().min(1).max(MAX_ROUNDS).default(DEFAULT_ROUNDS).describe('Back-and-forths: every participant speaks once per round. Use the user’s number when they give one.'),
  }),
  debate_wait: definition('Wait up to 25 seconds for a debate’s next turn, and learn what to do next. Returns arguments made since `seen`, and says when it’s your turn or time for the final result. Keep calling it while the status is running. Use progress for brief human updates as rounds change. Summarize the main issue in plain language.', {
    debateId, seen: z.number().int().min(0).default(0).describe('How many turns you have already read (turnsDone from the last response).'), waitMs: z.number().int().min(0).max(25_000).default(20_000),
  }, true),
  debate_reply: definition('Give your own argument on your turn. Follow yourTurn.task. Keep independent openings separate. In later rounds respond directly and concede what is right.', {
    debateId, turn: z.number().int().positive().describe('The turn number from yourTurn.'), summary: summary.describe('One sentence with your main point.'), argument: z.string().trim().min(1).max(MAX_ARGUMENT).describe('Your argument, in Markdown.'),
  }),
  debate_finish: definition('Record the final result once all turns are done, then tell the user the result and end with the exact returned viffLink on a separate line. Judge the arguments fairly, not in favor of your own side.', {
    debateId, summary: summary.describe('The result in one sentence.'), result: z.string().trim().min(1).max(40_000).describe('Markdown: verdict and confidence, points of agreement, open disputes, who changed their mind, and your recommendation.'),
  }),
  debate_stop: definition('Stop a debate early, only when the user asks. Turns already recorded stay in its viff.', { debateId }),
  debates_list: definition('List recent debates with their status and viff, for example to pick one up again.', { workspaceId: id.optional() }, true),
};

/** The names people know, from how each client identifies itself in the MCP handshake. */
export function clientLabel(name = 'AI client'): string {
  const known = ([[/claude/i, 'Claude Code'], [/codex/i, 'Codex'], [/antigravity|gemini/i, 'Antigravity'], [/grok/i, 'Grok CLI']] as const).find(([pattern]) => pattern.test(name));
  return known?.[1] ?? (name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || 'AI client');
}
export async function executeDebateTool(call: HostCall, name: string, args: unknown, session: { scope?: string; client?: string; cwd?: string }) {
  const { scope } = session, client = clientLabel(session.client), tool = name as keyof typeof debateTools;
  const post = (action: string, input: object) => call(`/api/debates/${action}`, { ...input, client, scope });
  const get = (action: string, query: Record<string, string>) => call(`/api/debates/${action}?${new URLSearchParams(query)}`);
  try {
    switch (tool) {
      case 'debate_agents_list': debateTools[tool].schema.parse(args); return await get('agents', {});
      case 'debate_start': {
        const input = debateTools[tool].schema.parse(args);
        if (scope && input.workspaceId && input.workspaceId !== scope) throw new Error('This MCP connection is scoped to a different workspace.');
        return await post('start', { ...input, workspaceId: input.workspaceId ?? scope, cwd: session.cwd });
      }
      case 'debate_wait': {
        const input = debateTools[tool].schema.parse(args);
        return await get('wait', { debateId: input.debateId, seen: String(input.seen), waitMs: String(input.waitMs), ...(scope ? { scope } : {}) });
      }
      case 'debate_reply': return await post('reply', debateTools[tool].schema.parse(args));
      case 'debate_finish': return await post('finish', debateTools[tool].schema.parse(args));
      case 'debate_stop': return await post('stop', debateTools[tool].schema.parse(args));
      case 'debates_list': {
        const input = debateTools[tool].schema.parse(args);
        if (scope && input.workspaceId && input.workspaceId !== scope) throw new Error('This MCP connection is scoped to a different workspace.');
        const workspaceId = scope ?? input.workspaceId;
        return await get('list', workspaceId ? { workspaceId } : {});
      }
    }
  } catch (error) {
    if (error instanceof HostRequestError && error.status === 404) throw new Error('The running Viffr service doesn’t have debates yet. Ask the user to restart Viffr.');
    throw error;
  }
}
