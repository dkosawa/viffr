// Per-device settings. A device follows the host's settings until it saves a
// change; then it gets its own copy, which only that device maintains from then on.
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { AppearanceStore } from './appearance.ts';
import { AppSettingsStore } from './app-settings.ts';
import { DictationService } from './dictation.ts';
import { ensurePrivateDirectory } from './platform/index.ts';

/** Settings a device may override, by the file each store keeps in its data root. */
export const deviceGroups = { appearance: 'appearance.json', apps: 'app-settings.json', voice: 'dictation.json' } as const;
export type DeviceGroup = keyof typeof deviceGroups;
interface Stores { appearance: AppearanceStore; apps: AppSettingsStore; voice: DictationService }

/** The account server sets this header for devices other than the host computer; it strips any value a browser sends. */
export function requestDevice(request: IncomingMessage) {
  const id = request.headers['x-viffr-device'];
  return typeof id === 'string' && /^[a-f0-9]{12}$/.test(id) ? id : undefined;
}

export class DeviceSettings {
  private devices = new Map<string, Stores>();
  private dataRoot: string;
  private host: Stores;
  constructor(dataRoot: string, host: Stores) { this.dataRoot = dataRoot; this.host = host; }
  private root(device: string) { return join(this.dataRoot, 'devices', device); }
  overridden(device: string | undefined, group: DeviceGroup) {
    return !!device && existsSync(join(this.root(device), deviceGroups[group]));
  }
  private stores(device: string) {
    let stores = this.devices.get(device);
    if (!stores) {
      const root = this.root(device);
      const appearance = new AppearanceStore(root);
      // Backdrop images are content-addressed; all devices share the host's image folder.
      (appearance as unknown as { images: string }).images = join(this.dataRoot, 'backdrops');
      stores = { appearance, apps: new AppSettingsStore(root), voice: new DictationService(root) };
      this.devices.set(device, stores);
    }
    return stores;
  }
  /** The store a request reads from, or writes to. A device's first write copies the host's settings. */
  store<G extends DeviceGroup>(request: IncomingMessage, group: G, write = false): Stores[G] {
    const device = requestDevice(request);
    if (!device) return this.host[group];
    if (write && !this.overridden(device, group)) {
      ensurePrivateDirectory(this.root(device));
      const source = join(this.dataRoot, deviceGroups[group]);
      if (existsSync(source)) copyFileSync(source, join(this.root(device), deviceGroups[group]));
    }
    // A host using built-in defaults may have no file to copy on the first write.
    return write || this.overridden(device, group) ? this.stores(device)[group] : this.host[group];
  }
  list(request: IncomingMessage) {
    const device = requestDevice(request);
    return { device: !!device, overridden: (Object.keys(deviceGroups) as DeviceGroup[]).filter(group => this.overridden(device, group)) };
  }
  /** Returns a device to the host's settings for one group. */
  reset(request: IncomingMessage, group: unknown) {
    const device = requestDevice(request);
    if (!device || !(group as string in deviceGroups)) throw new Error('Choose a setting group to reset on this device.');
    rmSync(join(this.root(device), deviceGroups[group as DeviceGroup]), { force: true });
    if (group === 'voice') { this.devices.get(device)?.voice.close(); this.devices.delete(device); }
    return this.list(request);
  }
  close() { for (const stores of this.devices.values()) stores.voice.close(); }
}
