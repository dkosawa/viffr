import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { dataRoot } from '../host/storage.ts';
import { proxyApi, proxyTerminalUpgrade } from '../host/web/proxy.ts';
const webPort = Number(process.env.WORKSPACE_WEB_PORT ?? 5173);
const hostPort = Number(process.env.WORKSPACE_HOST_PORT ?? 4317);
for (const port of [webPort, hostPort]) if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid Viffr port.');
export default defineConfig({
  server: { host: '127.0.0.1', port: webPort, strictPort: true, headers: { 'x-frame-options': 'DENY' } },
  plugins: [{
    name: 'viffr-license',
    apply: 'build',
    generateBundle() {
      for (const name of ['LICENSE', 'NOTICE']) {
        this.emitFile({ type: 'asset', fileName: `licenses/Viffr-${name}.txt`,
          source: readFileSync(new URL(`../../${name}`, import.meta.url)) });
      }
    },
  }, { name: 'local-workspace-host', configureServer(server) {
    server.httpServer?.on('upgrade', (request, socket, head) => {
      if (request.url?.startsWith('/api/')) proxyTerminalUpgrade(request, socket, head, { dataDirectory: dataRoot, webPort, hostPort });
    });
    server.middlewares.use((request, response, next) => {
      if (!request.url?.startsWith('/api/')) { next(); return; }
      proxyApi(request, response, { dataDirectory: dataRoot, webPort: server.config.server.port, hostPort });
    });
  } }],
});
