import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { TailscaleConfiguration, TailscaleSettings } from '../../../packages/contracts/index.ts';
import { readConfig, writeConfig, validateConfig } from './config.ts';
import type { ServiceConfig } from './config.ts';
import { startTailscaleGateway, validateTailscaleAccess } from '../web/tailscale.ts';
import { body } from '../transport.ts';

type Gateway = Awaited<ReturnType<typeof startTailscaleGateway>>;
const revision = (config: ServiceConfig) => createHash('sha256').update(JSON.stringify(config)).digest('hex');
const defaults: TailscaleConfiguration = { enabled: false, origin: '', login: '', port: 5180 };
export const unavailableTailscaleSettings = (reason: string): TailscaleSettings => ({
  available: false, writable: false, reason, revision: '', configuration: { ...defaults }, active: false, localUrl: '',
});

/** Owns only the optional gateway. Saves never restart the host or its keepers. */
export class TailscaleSettingsController {
  private gateway?: Gateway;
  private queue = Promise.resolve();
  private closing = false;
  private config: ServiceConfig;
  private configFile: string | undefined;
  private startGateway: typeof startTailscaleGateway;
  private persist: typeof writeConfig;
  constructor(config: ServiceConfig, configFile: string | undefined,
    startGateway = startTailscaleGateway, persist = writeConfig) {
    this.config = structuredClone(config);
    this.configFile = configFile; this.startGateway = startGateway; this.persist = persist;
  }
  async start() {
    if (this.config.tailscale && this.config.tailscale.enabled !== false) {
      this.gateway = await this.startGateway(this.config.tailscale, this.config.webPort, !!this.config.browserAccounts);
    }
  }
  snapshot(): TailscaleSettings {
    let reason: string | undefined;
    try {
      if (!this.configFile) throw new Error('Start Viffr through the service CLI to configure remote access.');
      if (revision(readConfig(this.configFile)) !== revision(this.config)) throw new Error('Service configuration changed outside this window. Restart the service before editing remote access.');
    } catch (error) { reason = error instanceof Error ? error.message : String(error); }
    const configuration = this.config.tailscale ? { ...this.config.tailscale, enabled: this.config.tailscale.enabled !== false } : { ...defaults };
    return { accountLogin: !!this.config.browserAccounts, available: !reason, writable: !reason, reason, revision: revision(this.config), configuration,
      active: !!this.gateway, localUrl: `http://localhost:${this.config.webPort}` };
  }
  save(input: Record<string, unknown>) {
    const operation = this.queue.then(async () => {
      const current = this.snapshot();
      if (this.closing) throw new Error('The service is shutting down.');
      if (!current.writable) throw new Error(current.reason);
      if (input.revision !== current.revision) throw new Error('Remote access settings changed. Reload settings before saving.');
      if (typeof input.enabled !== 'boolean') throw new Error('Choose whether Tailscale access is enabled.');
      const next = structuredClone(this.config);
      if (input.enabled) {
        const access = validateTailscaleAccess({ origin: input.origin, login: input.login, port: input.port }, [next.hostPort, next.webPort]);
        next.tailscale = { origin: access.origin, login: access.login, port: access.port, enabled: true };
      } else if (next.tailscale) next.tailscale.enabled = false;
      validateConfig(next);
      // Bind a replacement before saving, so an occupied port preserves the working gateway.
      let replacement: Gateway | undefined;
      if (next.tailscale?.enabled && (!this.gateway || next.tailscale.port !== this.config.tailscale?.port)) {
        replacement = await this.startGateway(next.tailscale, next.webPort, !!next.browserAccounts);
      }
      try {
        // Another CLI may have changed the file while a listener was starting.
        if (revision(readConfig(this.configFile!)) !== current.revision) throw new Error('Service configuration changed. Restart the service before saving.');
        this.persist(this.configFile!, next);
      } catch (error) { await replacement?.(); throw error; }
      const previous = this.gateway;
      this.config = next;
      if (!next.tailscale?.enabled) { this.gateway = undefined; await previous?.(); }
      else if (replacement) { this.gateway = replacement; await previous?.(); }
      else this.gateway!.update(next.tailscale);
      return this.snapshot();
    });
    this.queue = operation.then(() => {}, () => {});
    return operation;
  }
  async close() { this.closing = true; await this.queue; await this.gateway?.(); this.gateway = undefined; }
}

export async function tailscaleSettingsRequest(request: IncomingMessage, controller?: TailscaleSettingsController) {
  const remote = request.headers['x-viffr-access'] === 'tailscale';
  if (request.method === 'GET') {
    const state = controller?.snapshot() ?? unavailableTailscaleSettings('Remote access settings require an updated managed Viffr service.');
    return remote ? { ...state, writable: false, reason: 'Configure remote access from the local Viffr dashboard on the host computer.' } : state;
  }
  if (request.method !== 'POST') throw new Error('Unsupported settings method.');
  if (remote) throw new Error('Configure remote access from the local Viffr dashboard on the host computer.');
  if (!controller) throw new Error('Remote access settings require an updated managed Viffr service.');
  return controller.save(await body(request));
}
