import { executeSpecialAgentTool, specialAgentTools } from './special-agent-tools.ts';
import { workspaceAppMcpTools, executeWorkspaceAppTool } from '../workspace-apps/mcp-tools.ts';
import { workspaceThemeTool, setWorkspaceTheme } from './workspace-tools.ts';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation';
import { TerminalMcpTools, terminalTools } from './terminal-tools.ts';
import { executeNoteTool, noteMcpTools } from '../notes/mcp-tools.ts';
import { debateTools, executeDebateTool } from '../debates/mcp-tools.ts';
import { executeViffTool, viffMcpTools } from '../viffs/mcp-tools.ts';
import { targetHost, targetSchema } from './target.ts';
import { allowsTool, parseMcpAccess } from './policy.ts';
import type { McpAccess } from './policy.ts';
import type { HostCall } from './transport.ts';

/** Clients that load tools on demand (Codex, Claude Code) show only this until they search, and Codex cuts it at about 230 characters: keep debates first. */
function serverInstructions(tools: string[]): string {
  const parts = [
    tools.includes('debate_start') && 'To debate or get a second opinion from Claude, Codex, Antigravity or Grok, use debate_agents_list and debate_start; don’t run their CLIs yourself.',
    `Viffr ${tools.includes('terminals_list') ? 'also manages the user’s workspaces, terminals, notes and viffs' : 'keeps the user’s workspaces, notes and viffs'} (viffs are saved records of work).`,
  ];
  return parts.filter(Boolean).join(' ');
}

export function createViffrMcpServer(call: HostCall, scope?: string, access: McpAccess = 'full', cwd?: string) {
  access = parseMcpAccess(access);
  const tools = new TerminalMcpTools(call, scope);
  const definitions = [{ name: workspaceThemeTool.name, description: workspaceThemeTool.description,
    inputSchema: { ...z.toJSONSchema(workspaceThemeTool.schema, { io: 'input' }), type: 'object' as const },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, ...Object.entries({ ...terminalTools, ...specialAgentTools, ...debateTools }).map(([name, tool]) => ({
    name, description: tool.description, inputSchema: { ...z.toJSONSchema(tool.schema, { io: 'input' }), type: 'object' as const },
    annotations: { readOnlyHint: tool.readOnly, destructiveHint: ['terminal_write', 'terminal_stop', 'terminal_kill', 'terminal_auto_approval_set'].includes(name), openWorldHint: true },
  })), ...[...noteMcpTools, ...viffMcpTools, ...workspaceAppMcpTools].map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema, properties: {
    ...tool.inputSchema.properties, target: z.toJSONSchema(targetSchema.unwrap(), { io: 'input' }),
  } } }))].filter(tool => allowsTool(access, tool.name, tool.annotations.readOnlyHint, !!scope));
  const validator = new AjvJsonSchemaValidator();
  const hostTools = new Set([...noteMcpTools, ...viffMcpTools, ...workspaceAppMcpTools].map(tool => tool.name));
  const noteValidators = new Map(definitions.filter(tool => hostTools.has(tool.name))
    .map(tool => [tool.name, validator.getValidator(tool.inputSchema as JsonSchemaType)]));
  const server = new Server({ name: 'viffr', version: '1.0.0' }, {
    capabilities: { tools: {} }, instructions: serverInstructions(definitions.map(tool => tool.name)),
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: definitions }));
  server.setRequestHandler(CallToolRequestSchema, async request => {
    try {
      const name = request.params.name, args = request.params.arguments ?? {};
      if (!definitions.some(tool => tool.name === name)) throw new Error('Unknown tool or unavailable with this MCP access preset.');
      let result: unknown;
      if (name === workspaceThemeTool.name) result = await setWorkspaceTheme(call, args, scope);
      else if (Object.hasOwn(specialAgentTools, name)) result = await executeSpecialAgentTool(call, name, args, scope);
      else if (Object.hasOwn(debateTools, name)) result = await executeDebateTool(call, name, args, { scope, client: server.getClientVersion()?.name, cwd });
      else if (hostTools.has(name)) {
        const validation = noteValidators.get(name)!(args);
        if (!validation.valid) throw new Error(`Invalid arguments: ${validation.errorMessage}`);
        const { target, ...input } = args;
        const host = targetHost(call, targetSchema.parse(target), scope), notes = name.startsWith('notes_'), app = name.startsWith('workspace_app');
        const api = (workspaceId: string, action: string, body?: unknown, query: Record<string, string> = {}) =>
          host(`/api/${app ? 'workspace-apps' : notes ? 'notes' : 'viffs'}/${action}?${new URLSearchParams({ workspaceId, ...query })}`, body);
        // The client's own name from the MCP handshake attributes its viff entries.
        result = app ? await executeWorkspaceAppTool(name, input, api, scope, server.getClientVersion()?.name) : notes ? await executeNoteTool(name, input, api, scope) : await executeViffTool(name, input, api, scope, server.getClientVersion()?.name);
      } else result = await tools.execute(name, args);
      return { ...(result && typeof result === 'object' && 'complete' in result && result.complete === false ? { isError: true } : {}),
        content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) { return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }; }
  });
  return server;
}
