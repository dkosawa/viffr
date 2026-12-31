import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { serviceCommandScript } from '../../apps/host/platform/service.ts';
import { writeConfig } from '../../apps/host/service/config.ts';
import type { ServiceConfig } from '../../apps/host/service/config.ts';

test('installed standalone launcher follows mode/config changes, keeps stdio clean and exits with its client', {
  skip: process.platform === 'win32' ? 'POSIX shell wrapper fixture; windows-host.test.ts exercises the native Windows executable and MCP stdio.' : false,
  timeout: 30000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), "viffr mcp's "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const launcher = join(root, 'launcher.mjs'), command = join(root, 'viffr'), configFile = join(root, 'service.json');
  await build({ entryPoints: [join(source, 'scripts/viffr.ts')], outfile: launcher, bundle: true, platform: 'node', format: 'esm', packages: 'external' });
  writeFileSync(command, serviceCommandScript(process.execPath, launcher, configFile), { mode: 0o700 });
  // Tiny protocol fixtures distinguish selected installations without loading a host or launching a PTY.
  const serverModule = pathToFileURL(join(source, 'node_modules/@modelcontextprotocol/sdk/dist/esm/server/index.js')).href;
  const stdioModule = pathToFileURL(join(source, 'node_modules/@modelcontextprotocol/sdk/dist/esm/server/stdio.js')).href;
  const typesModule = pathToFileURL(join(source, 'node_modules/@modelcontextprotocol/sdk/dist/esm/types.js')).href;
  for (const name of ['checkout', 'release']) {
    const entry = join(root, name, 'apps/host/mcp/stdio.ts'); mkdirSync(dirname(entry), { recursive: true });
    writeFileSync(entry, `import { Server } from ${JSON.stringify(serverModule)};
import { StdioServerTransport } from ${JSON.stringify(stdioModule)};
import { ListToolsRequestSchema } from ${JSON.stringify(typesModule)};
const server = new Server({name:${JSON.stringify(name)},version:'1.0.0'},{capabilities:{tools:{}}});
server.setRequestHandler(ListToolsRequestSchema, async () => ({tools:[{name:'settings',inputSchema:{type:'object'},description:JSON.stringify({data:process.env.WORKSPACE_DATA_DIR,port:process.env.WORKSPACE_HOST_PORT,access:process.env.WORKSPACE_MCP_ACCESS,scope:process.env.WORKSPACE_MCP_WORKSPACE_ID})}]}));
await server.connect(new StdioServerTransport());\n`);
  }
  const config: ServiceConfig = { version: 1, mode: 'development', checkout: join(root, 'checkout'), release: join(root, 'release'),
    dataDirectory: join(root, 'data'), runtimeSources: [], hostPort: 4317, webPort: 5173 };
  writeConfig(configFile, config);
  async function connect(args: string[]) {
    const client = new Client({ name: 'launcher-test', version: '1.0.0' });
    const transport = new StdioClientTransport({ command, args, stderr: 'pipe', env: {
      WORKSPACE_DATA_DIR: '/incorrect', WORKSPACE_HOST_PORT: '1', WORKSPACE_MCP_ACCESS: 'full', WORKSPACE_MCP_WORKSPACE_ID: 'inherited',
    } });
    let stderr = ''; transport.stderr?.on('data', data => { stderr += String(data); });
    try {
      await client.connect(transport);
      assert.equal(client.getServerVersion()?.name, config.mode === 'development' ? 'checkout' : 'release');
      const settings = JSON.parse((await client.listTools()).tools[0]!.description!);
      assert.equal(settings.data, config.dataDirectory); assert.equal(settings.port, String(config.hostPort));
      assert.equal(settings.access, 'read-only'); assert.equal(settings.scope, 'chosen');
      assert.equal(stderr, '');
    } finally { await client.close(); await transport.close(); }
  }
  const args = ['mcp', '--access', 'read-only', '--workspace', 'chosen'];
  await connect(args);
  config.mode = 'release'; config.hostPort = 4321; config.dataDirectory = join(root, 'moved data'); writeConfig(configFile, config);
  await connect(args); // Same command and arguments; source, data and port come from the new selection.
  const exec = promisify(execFile);
  await assert.rejects(exec(command, ['mcp', '--access', 'bad']), error => {
    const result = error as Error & { stdout: string; stderr: string };
    assert.equal(result.stdout, ''); assert.match(result.stderr, /MCP access/); return true;
  });
  rmSync(join(config.release!, 'apps/host/mcp/stdio.ts'));
  await assert.rejects(exec(command, ['mcp']), error => {
    const result = error as Error & { stdout: string; stderr: string };
    assert.equal(result.stdout, ''); assert.match(result.stderr, /no MCP bridge/); return true;
  });
});
