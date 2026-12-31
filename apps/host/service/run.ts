import { accountServer } from '../web/account-server.ts';
import { proxyTerminalUpgrade } from '../web/proxy.ts';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serveWeb, serveHeadless } from '../web/static.ts';
import { selectedSource, serviceInterface, validateConfig, verifyTarget } from './config.ts';
import type { ServiceConfig } from './config.ts';
import { TailscaleSettingsController } from './tailscale-settings.ts';
import { servicePaths } from '../platform/service.ts';

/** Runs the API and web frontend in one managed process; keepers remain detached. */
export async function runService(input: ServiceConfig, configFile = servicePaths().config) {
  const config = validateConfig(input); verifyTarget(config);
  const source = selectedSource(config);
  const headless = serviceInterface(config) === 'headless';
  process.env.WORKSPACE_DATA_DIR = config.dataDirectory;
  process.env.WORKSPACE_HOST_PORT = String(config.hostPort);
  process.env.WORKSPACE_WEB_PORT = String(config.webPort);
  process.env.WORKSPACE_EXECUTION_MODE = config.mode;
  process.env.WORKSPACE_RUNTIME_SOURCES = JSON.stringify(config.runtimeSources);
  process.env.WORKSPACE_MANAGED_SERVICE = '1';
  process.env.WORKSPACE_SERVICE_CONFIG = configFile;
  process.chdir(source);
  const { hostPlatform } = await import('../platform/index.ts');
  const host = await import(pathToFileURL(join(source, 'apps/host/server.ts')).href) as {
    setManagedShutdown: (handler: () => void) => void; stopHost: () => Promise<void>; setTailscaleSettings: (controller: TailscaleSettingsController) => void;
  };
  let closeWeb: (() => Promise<void>) | undefined;
  const gateway = new TailscaleSettingsController(config, configFile);
  try {
    if (config.browserAccounts) {
      if (headless) throw new Error('Account logins require a full Viffr service.');
      const web = accountServer({ ...config, webRoot: config.browserAccounts.webRoot });
      await new Promise<void>((resolve, reject) => { web.server.once('error', reject); web.server.listen(config.webPort, '127.0.0.1', resolve); });
      closeWeb = () => new Promise<void>((resolve, reject) => {
        web.close();
        web.server.close(error => error ? reject(error) : resolve());
      });
    } else if (config.mode === 'development' && !headless) {
      const { createServer: createVite } = await import('vite');
      const web = await createVite({ root: join(source, 'apps/web'), configFile: join(source, 'apps/web/vite.config.ts'),
        server: { host: '127.0.0.1', port: config.webPort, strictPort: true } });
      try { await web.listen(); } catch (error) { await web.close(); throw error; }
      closeWeb = () => web.close();
    } else {
      const web = createServer((req, res) => headless ? serveHeadless(req, res, config) : serveWeb(req, res, join(source, 'apps/web/dist'), config));
      web.on('upgrade', (request, socket, head) => proxyTerminalUpgrade(request, socket, head, config));
      await new Promise<void>((resolve, reject) => { web.once('error', reject); web.listen(config.webPort, '127.0.0.1', resolve); });
      closeWeb = () => new Promise<void>((resolve, reject) => web.close(error => error ? reject(error) : resolve()));
    }
    await gateway.start();
    host.setTailscaleSettings(gateway);
  } catch (error) { await closeWeb?.(); await host.stopHost(); throw error; }
  console.log(`Viffr ${config.mode}${headless ? ' (service only)' : ''}: http://localhost:${config.webPort}\nSource: ${source}\nData: ${config.dataDirectory}`);
  if (config.tailscale && config.tailscale.enabled !== false) console.log(`Private gateway ready on 127.0.0.1:${config.tailscale.port}; configure Tailscale Serve for ${config.tailscale.origin}`);
  let closing = false;
  const shutdown = () => {
    if (closing) return; closing = true;
    void (async () => { await gateway.close(); await closeWeb?.(); await host.stopHost(); })().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
  };
  host.setManagedShutdown(shutdown);
  hostPlatform.onShutdown(shutdown);
}
