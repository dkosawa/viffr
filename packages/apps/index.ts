/**
 * App settings, kept by this computer's host for every workspace on the dashboard: whether each app is on,
 * how the sidebar lists its items, and which app opens each file extension.
 */
export interface AppPreference {
  /** Absent: the app's built-in default (on). */
  enabled?: boolean;
  /** True: the app's items share one heading in the sidebar. False: each is its own row. Absent: the app's default. */
  grouped?: boolean;
  /** Terminal only: buttons turned on or off for AI sessions and plain terminals. Absent: the button's default. */
  buttons?: ButtonChoices;
  /** Terminal only: button IDs in the order they were moved to, for each view. Absent: the built-in order. */
  order?: ButtonOrder;
  /** From older versions, which grouped apps in AppHubs. Kept for them, but no longer used. */
  hub?: string | null;
}
export interface ButtonChoices { ai?: Record<string, boolean>; shell?: Record<string, boolean> }
export interface ButtonOrder { terminal?: string[]; chat?: string[]; shell?: string[] }
export interface AppSettings {
  version: 1; revision: number;
  apps: Record<string, AppPreference>;
  /** Lower-case extension with its dot (`.md`, `.tar.gz`) → app ID. */
  associations: Record<string, string>;
}
export const MAX_APPS = 256;
export const MAX_ASSOCIATIONS = 512;
export const defaultAppSettings = (): AppSettings => ({ version: 1, revision: 0, apps: {}, associations: {} });

/** App IDs are stored in settings; never rename one without a migration. */
export function appId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value)) throw new Error('Invalid app ID.');
  return value;
}
/** Accepts `md`, `.MD` or `*.md`; returns `.md`. Extensions are compared without case on every platform. */
export function fileExtension(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().toLowerCase().replace(/^\*?\.?/, '.') : '';
  if (!/^(\.[a-z0-9_+-]{1,24}){1,3}$/.test(text)) throw new Error(`“${String(value)}” isn’t a file extension, such as .md or .tar.gz.`);
  return text;
}
function record(value: unknown, limit: number): [string, unknown][] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid app settings.');
  const entries = Object.entries(value);
  if (entries.length > limit) throw new Error('Too many app settings.');
  return entries;
}
/** Button IDs this version doesn't know are kept, like app IDs. */
function buttonChoices(value: unknown): ButtonChoices {
  const next: ButtonChoices = {};
  for (const [kind, choices] of record(value, 2)) {
    if (kind !== 'ai' && kind !== 'shell') throw new Error('Invalid app settings.');
    next[kind] = Object.fromEntries(record(choices, 64).map(([id, on]) => {
      if (typeof on !== 'boolean') throw new Error('Invalid app settings.');
      return [appId(id), on];
    }));
  }
  return next;
}
function buttonOrder(value: unknown): ButtonOrder {
  const next: ButtonOrder = {};
  for (const [view, ids] of record(value, 3)) {
    if (view !== 'terminal' && view !== 'chat' && view !== 'shell' || !Array.isArray(ids) || ids.length > 64) throw new Error('Invalid app settings.');
    next[view] = [...new Set(ids.map(appId))];
  }
  return next;
}
/** Hosts keep app IDs they don't know, so a client with newer apps never loses another client's choices. */
export function parseAppSettings(value: unknown): AppSettings {
  const saved = value as AppSettings;
  if (saved?.version !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 0) throw new Error('Invalid app settings.');
  const apps: Record<string, AppPreference> = {};
  for (const [id, preference] of record(saved.apps, MAX_APPS)) {
    const input = preference as AppPreference;
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => key !== 'enabled' && key !== 'grouped' && key !== 'hub' && key !== 'buttons' && key !== 'order')
      || [input.enabled, input.grouped].some(choice => choice !== undefined && typeof choice !== 'boolean')) throw new Error('Invalid app settings.');
    apps[appId(id)] = { ...(input.enabled === undefined ? {} : { enabled: input.enabled }), ...(input.grouped === undefined ? {} : { grouped: input.grouped }),
      ...(input.buttons === undefined ? {} : { buttons: buttonChoices(input.buttons) }), ...(input.order === undefined ? {} : { order: buttonOrder(input.order) }),
      ...(input.hub === undefined ? {} : { hub: input.hub === null ? null : appId(input.hub) }) };
  }
  const associations: Record<string, string> = {};
  for (const [extension, app] of record(saved.associations, MAX_ASSOCIATIONS)) {
    const key = fileExtension(extension);
    if (key !== extension) throw new Error('Invalid app settings.');
    associations[key] = appId(app);
  }
  return { version: 1, revision: saved.revision, apps, associations };
}
/** The associated app for a file name: the longest matching extension wins, so `.tar.gz` beats `.gz`. */
export function associatedApp(name: string, associations: Readonly<Record<string, string>>): string | undefined {
  const lower = name.toLowerCase();
  let best: string | undefined, length = 0;
  for (const [extension, app] of Object.entries(associations)) {
    if (extension.length > length && lower.endsWith(extension) && lower.length > extension.length) { best = app; length = extension.length; }
  }
  return best;
}
