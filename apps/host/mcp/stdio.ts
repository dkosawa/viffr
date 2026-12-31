import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { dataRoot } from '../storage.ts';
import { createViffrMcpServer } from './server.ts';
import { hostTransport } from './transport.ts';
import { parseMcpAccess } from './policy.ts';

const server = createViffrMcpServer(hostTransport(dataRoot, Number(process.env.WORKSPACE_HOST_PORT ?? 4317)),
  process.env.WORKSPACE_MCP_WORKSPACE_ID || undefined, parseMcpAccess(process.env.WORKSPACE_MCP_ACCESS), process.cwd());
await server.connect(new StdioServerTransport());
