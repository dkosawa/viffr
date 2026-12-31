/** Portable app descriptors contain addresses, never credentials or host commands. */
export interface HostedViffrApp {
  type: "viffr-app";
  version: 1;
  name: string;
  description: string;
  url: string;
  mcp?: { url: string; transport: "streamable-http"; authentication: "oauth" };
}
export interface LocalViffrApp {
  type: 'viffr-app'; version: 2; id: string; name: string; description: string;
  /** Self-contained HTML and optional pure computation bundle, relative to the workspace root. */
  entry: string; compute?: string; stateSchema?: Record<string, unknown>; instructions?: string;
}
export type ViffrApp = HostedViffrApp | LocalViffrApp;
export function localAppId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value)) throw new Error('Invalid workspace app ID.');
  return value;
}
export function localAppPath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1024 || !value.split('/').every(part => /^[a-zA-Z0-9][a-zA-Z0-9._ -]*$/.test(part) && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('App paths must be portable paths inside the workspace, using / between folders.');
  return value;
}
export const appExtension = ".vapp";
export const maxAppBytes = 16_384;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function address(value: unknown, label: string) {
  if (typeof value !== "string" || value.length > 2048) throw new Error(`${label} must be an HTTPS address.`);
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`${label} must be an absolute HTTPS address.`); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error(`${label} must use HTTPS without credentials, query parameters or fragments.`);
  return url.href;
}
export function parseViffrApp(text: string): ViffrApp {
  if (new TextEncoder().encode(text).length > maxAppBytes) throw new Error("App file exceeds 16 KB.");
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("This app file is not valid JSON. Open it with Text editor to repair it."); }
  if (!record(value) || value.type !== "viffr-app" || ![1,2].includes(value.version as number)) throw new Error("Expected a Viffr App version 1 or 2 file.");
  if (value.version === 2) {
    if (Object.keys(value).some(key => !['type','version','id','name','description','entry','compute','stateSchema','instructions'].includes(key))) throw new Error('Unknown local app setting.');
    if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80) throw new Error('App name must contain 1–80 characters.');
    if (value.description !== undefined && (typeof value.description !== 'string' || value.description.length > 240)) throw new Error('Invalid app description.');
    if (value.instructions !== undefined && (typeof value.instructions !== 'string' || value.instructions.length > 4000)) throw new Error('Invalid app instructions.');
    if (value.stateSchema !== undefined && !record(value.stateSchema)) throw new Error('State schema must be a JSON Schema object.');
    return { type: 'viffr-app', version: 2, id: localAppId(value.id), name: value.name.trim(), description: (value.description as string) ?? '', entry: localAppPath(value.entry),
      ...(value.compute === undefined ? {} : { compute: localAppPath(value.compute) }), ...(value.instructions === undefined ? {} : { instructions: value.instructions }),
      ...(value.stateSchema === undefined ? {} : { stateSchema: value.stateSchema }) };
  }
  if (Object.keys(value).some(key => !["type", "version", "name", "description", "url", "mcp"].includes(key))) throw new Error("Unknown app setting. Credentials and executable commands are not supported.");
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 80) throw new Error("App name must contain 1–80 characters.");
  if (value.description !== undefined && (typeof value.description !== "string" || value.description.length > 240)) throw new Error("App description must be at most 240 characters.");
  const app: HostedViffrApp = { type: "viffr-app", version: 1, name: value.name.trim(), description: (value.description as string | undefined) ?? "", url: address(value.url, "App URL") };
  if (value.mcp !== undefined) {
    const mcp = value.mcp;
    if (!record(mcp) || mcp.transport !== "streamable-http" || mcp.authentication !== "oauth" || Object.keys(mcp).some(k => !["url", "transport", "authentication"].includes(k))) throw new Error("MCP connections must use Streamable HTTP and OAuth, with no stored credentials.");
    app.mcp = { url: address(mcp.url, "MCP URL"), transport: "streamable-http", authentication: "oauth" };
  }
  return app;
}
/** Prevent same-origin content from escaping the iframe's sandbox. */
export function canEmbedApp(app: HostedViffrApp, hostOrigin: string) {
  return new URL(app.url).origin !== new URL(hostOrigin).origin;
}

export const MAX_APP_STATE = 1024 * 1024;
export function validateAppState(value: unknown): Record<string, unknown> {
  function check(item: unknown, depth = 0) {
    if (depth > 64) throw new Error('App state is too deeply nested.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean' || typeof item === 'number' && Number.isFinite(item)) return;
    if (Array.isArray(item)) { for (const child of item) check(child, depth + 1); return; }
    if (!record(item)) throw new Error('App state must contain only JSON values.');
    for (const [key, child] of Object.entries(item)) {
      if (['__proto__','constructor','prototype'].includes(key)) throw new Error('Reserved app state key.');
      check(child, depth + 1);
    }
  }
  if (!record(value)) throw new Error('App state must be a JSON object.');
  check(value);
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_APP_STATE) throw new Error('App state exceeds 1 MiB.');
  return value;
}
/** JSON Merge Patch: objects merge, arrays replace, null removes a property. */
export function mergeAppState(state: unknown, patch: unknown): Record<string, unknown> {
  const base = validateAppState(state), changes = validateAppState(patch);
  function merge(previous: Record<string, unknown>, updates: Record<string, unknown>) {
    const next = { ...previous };
    for (const [key, value] of Object.entries(updates)) {
      if (value === null) delete next[key];
      else if (record(value)) next[key] = merge(record(next[key]) ? next[key] : {}, value);
      else next[key] = value;
    }
    return next;
  }
  return validateAppState(merge(base, changes));
}
