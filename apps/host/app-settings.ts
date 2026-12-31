import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson } from "./storage.ts";
import { defaultAppSettings, parseAppSettings } from "../../packages/apps/index.ts";
import type { AppSettings } from "../../packages/apps/index.ts";
import { WorkspaceStateError } from "./workspaces/store.ts";

/** Which apps are on, how the sidebar lists them, and file associations, in app-settings.json. Call `save` inside the host mutation queue. */
export class AppSettingsStore {
  private readonly path: string;
  constructor(dataRoot: string) { this.path = join(dataRoot, "app-settings.json"); }
  list(): AppSettings {
    let saved: unknown;
    try { saved = readJson(this.path); } catch { saved = undefined; }
    if (saved === null && !existsSync(this.path)) return defaultAppSettings();
    // A file that exists but can't be parsed is reported, never replaced with defaults.
    try { return parseAppSettings(saved); }
    catch { throw new Error("App settings could not be read. Existing data has been preserved; restore app-settings.json from a backup."); }
  }
  save(value: Record<string, unknown>): AppSettings {
    const current = this.list();
    if (value.revision !== current.revision) throw new WorkspaceStateError("App settings changed on another connection. The latest settings are shown; try again.", 409);
    const next = parseAppSettings({ version: 1, revision: current.revision + 1, apps: value.apps, associations: value.associations });
    writeJson(this.path, next);
    return next;
  }
}
