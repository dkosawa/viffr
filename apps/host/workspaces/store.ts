import { existsSync, rmSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ensureDirectory, readJson, writeJson } from '../storage.ts';
import { resourceId } from '../../../packages/sessions/index.ts';
import { parseLayout, parseWorkspaces } from '../../../packages/workspace-state/index.ts';
import type { BrowserImport, ImportResult, WorkspaceIndex } from '../../../packages/workspace-state/index.ts';
import type { SavedLayout } from '../../../packages/window-state/index.ts';
import { DEFAULT_THEME_OPACITY, parseWorkspaceTheme, parseThemeImage } from '../../../packages/workspaces/index.ts';
import type { WorkspaceRecord } from '../../../packages/workspaces/index.ts';
import { defaultWorkspaceToolSettings, parseWorkspaceToolSettings, parseWorkspaceToolStates, changeSidebar, emptySidebarLayout } from '../../../packages/workspace-tools/index.ts';
import type { WorkspaceToolSettings, SidebarChange } from '../../../packages/workspace-tools/index.ts';

interface LayoutEntry { workspaceId: string; layout: SavedLayout; operationId?: string }
interface ToolEntry { workspaceId: string; settings: WorkspaceToolSettings }
// `tools` is optional so older hosts keep reading and rewriting this file unchanged.
interface State extends WorkspaceIndex { layouts: LayoutEntry[]; imports: string[]; deleted: string[]; tools?: ToolEntry[]; defaultTools?: WorkspaceToolSettings }
export class WorkspaceStateError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
/** All methods run inside the host mutation queue. One atomic file commits imports with their layouts. */
export class WorkspaceStateStore {
  private readonly path: string;
  private readonly images: string;
  constructor(privateRoot: string) { ensureDirectory(privateRoot); this.path = join(privateRoot, 'workspace-state.json'); this.images = join(privateRoot, 'workspace-themes'); }
  private load(): State {
    let saved: State | null;
    try {
      saved = readJson<State>(this.path);
      if (saved === null && existsSync(this.path)) throw new Error('Invalid null state');
      if (saved) {
        if (saved.version !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 0
          || !Array.isArray(saved.layouts) || !Array.isArray(saved.imports) || !Array.isArray(saved.deleted)) throw new Error('Invalid format');
        resourceId(saved.hostId);
        saved.workspaces = parseWorkspaces(saved.workspaces);
        const ids = new Set(saved.workspaces.map(item => resourceId(item.id)));
        for (const id of [...saved.imports, ...saved.deleted]) resourceId(id);
        const layouts = new Set<string>();
        for (const entry of saved.layouts) {
          if (!ids.has(entry.workspaceId) || layouts.has(entry.workspaceId)) throw new Error('Invalid layout ownership');
          layouts.add(entry.workspaceId); entry.layout = parseLayout(entry.layout);
          if (entry.operationId !== undefined) resourceId(entry.operationId);
        }
        if (layouts.size !== ids.size || saved.deleted.some(id => ids.has(id))) throw new Error('Invalid workspace state');
        if (saved.defaultTools !== undefined) saved.defaultTools = parseWorkspaceToolSettings(saved.defaultTools);
        if (saved.tools !== undefined) {
          if (!Array.isArray(saved.tools)) throw new Error('Invalid tool settings');
          const owners = new Set<string>();
          // An older host may have deleted a workspace without removing its tool settings.
          saved.tools = saved.tools.filter(entry => ids.has(resourceId(entry?.workspaceId)));
          for (const entry of saved.tools) {
            if (owners.has(entry.workspaceId)) throw new Error('Invalid tool settings ownership');
            owners.add(entry.workspaceId); entry.settings = parseWorkspaceToolSettings(entry.settings);
          }
        }
        return saved;
      }
    } catch { throw new WorkspaceStateError('Host workspace state could not be read. Existing data has been preserved. Restore workspace-state.json from a backup before retrying.'); }
    const initial: State = { version: 1, hostId: randomUUID(), revision: 0, workspaces: [], layouts: [], imports: [], deleted: [] };
    this.write(initial); return initial;
  }
  private write(state: State) { writeJson(this.path, state); }
  private index(state: State): WorkspaceIndex { return { version: 1, hostId: state.hostId, revision: state.revision, workspaces: state.workspaces }; }
  list() { return this.index(this.load()); }
  /** The runtime deletion journal remains authoritative, including after a crash between file commits. */
  reconcileDeleted(ids: string[]) {
    const state = this.load();
    const fresh = ids.filter(id => !state.deleted.includes(resourceId(id)));
    if (!fresh.length) return;
    const images = state.workspaces.filter(item => fresh.includes(item.id)).map(item => item.theme?.imageId);
    state.deleted.push(...fresh);
    state.workspaces = state.workspaces.filter(item => !state.deleted.includes(item.id));
    state.layouts = state.layouts.filter(item => !state.deleted.includes(item.workspaceId));
    if (state.tools) state.tools = state.tools.filter(item => !state.deleted.includes(item.workspaceId));
    state.revision++; this.write(state);
    for (const image of images) this.removeUnusedImage(state, image);
  }
  importBrowser(value: unknown, unavailable: readonly string[] = []): ImportResult {
    const input = value as BrowserImport;
    const importId = resourceId(input?.importId);
    const state = this.load();
    if (state.imports.includes(importId)) return { ...this.index(state), imported: 0, retained: 0, skipped: 0 };
    const workspaces = parseWorkspaces(input.workspaces);
    if (workspaces.length > 1000 || !Array.isArray(input.layouts) || input.layouts.length > workspaces.length) throw new Error('Invalid browser migration.');
    const ids = new Set(workspaces.map(item => resourceId(item.id)));
    const layouts = new Map<string, SavedLayout>();
    for (const entry of input.layouts) {
      if (!entry || !ids.has(entry.workspaceId) || layouts.has(entry.workspaceId)) throw new Error('Invalid browser layout ownership.');
      layouts.set(entry.workspaceId, parseLayout(entry.layout));
    }
    let imported = 0, retained = 0, skipped = 0;
    for (const workspace of workspaces) {
      if (state.deleted.includes(workspace.id) || unavailable.includes(workspace.id)) { skipped++; continue; }
      // Preserve authoritative host metadata and layout, even if another browser has an older copy.
      if (state.workspaces.some(item => item.id === workspace.id)) { retained++; continue; }
      state.workspaces.push(workspace);
      state.layouts.push({ workspaceId: workspace.id, layout: layouts.get(workspace.id) ?? { version: 1, revision: 0, windows: [] } });
      imported++;
    }
    state.imports.push(importId); state.revision++; this.write(state);
    return { ...this.index(state), imported, retained, skipped };
  }
  create(value: Record<string, unknown>): WorkspaceIndex & { created: WorkspaceRecord } {
    const state = this.load(), id = resourceId(value.id);
    const name = typeof value.name === 'string' ? value.name.trim() : '', description = typeof value.description === 'string' ? value.description.trim() : '';
    if (!name || name.length > 80 || typeof value.description !== 'string' || description.length > 500) throw new Error('Use a name of 1–80 characters and a description of at most 500 characters.');
    const existing = state.workspaces.find(item => item.id === id);
    if (existing) {
      if (existing.name !== name || existing.description !== description) throw new Error('Workspace creation ID was reused.');
      return { ...this.index(state), created: existing };
    }
    if (state.deleted.includes(id)) throw new Error('This workspace was deleted.');
    if (state.workspaces.some(item => item.name.toLowerCase() === name.toLowerCase())) throw new Error('A workspace with this name already exists.');
    const created: WorkspaceRecord = { id, name, description, hostId: state.hostId, rootPath: '', createdAt: new Date().toISOString(), template: 'empty' };
    state.workspaces.push(created); state.layouts.push({ workspaceId: id, layout: { version: 1, revision: 0, windows: [] } });
    state.revision++; this.write(state); return { ...this.index(state), created };
  }
  move(value: Record<string, unknown>) {
    const state = this.load();
    if (value.revision !== state.revision) throw new WorkspaceStateError('The workspace list changed on another connection. Refresh and try moving it again.', 409);
    const item = state.workspaces.find(item => item.id === resourceId(value.id)), targetId = resourceId(value.targetId);
    if (!item || !state.workspaces.some(item => item.id === targetId) || !['before', 'after'].includes(String(value.placement))) throw new Error('Invalid workspace position.');
    if (item.id !== targetId) {
      state.workspaces = state.workspaces.filter(candidate => candidate.id !== item.id);
      state.workspaces.splice(state.workspaces.findIndex(item => item.id === targetId) + (value.placement === 'after' ? 1 : 0), 0, item);
      state.revision++; this.write(state);
    }
    return this.index(state);
  }
  themeImage(workspaceId: string, imageId: string): { src: string } {
    const workspace = this.load().workspaces.find(item => item.id === resourceId(workspaceId));
    if (!workspace?.theme?.imageId || workspace.theme.imageId !== imageId) throw new WorkspaceStateError('Workspace theme image not found.', 404);
    const saved = readJson<{ src: string }>(join(this.images, `${workspace.theme.imageId}.json`));
    if (!saved) throw new WorkspaceStateError('Workspace theme image not found. Choose the image again.', 404);
    return { src: parseThemeImage(saved.src) };
  }
  saveTheme(workspaceId: string, value: Record<string, unknown>) {
    const state = this.load(), workspace = state.workspaces.find(item => item.id === resourceId(workspaceId));
    if (!workspace) throw new WorkspaceStateError('Workspace no longer exists on this host.', 404);
    if (value.revision !== (workspace.theme?.revision ?? 0)) throw new WorkspaceStateError('This card theme changed on another connection. Close and reopen the theme editor to load it before trying again.', 409);
    const src = value.src === null ? null : parseThemeImage(value.src);
    const theme = parseWorkspaceTheme({ revision: Number(value.revision) + 1, opacity: value.opacity ?? DEFAULT_THEME_OPACITY,
      ...(src === null ? {} : { imageId: createHash('sha256').update(src).digest('hex') }) });
    if (src !== null) {
      // Check the declared raster format against its bytes before persisting it.
      const bytes = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
      if (bytes.length > 2 * 1024 * 1024) throw new Error('Choose an image under 2 MB.');
      const valid = src.startsWith('data:image/png;') ? bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
        : src.startsWith('data:image/jpeg;') ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : src.startsWith('data:image/gif;') ? ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))
        : bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
      if (!valid) throw new Error('The image contents do not match its PNG, JPEG, WebP or GIF format.');
      ensureDirectory(this.images);
      writeJson(join(this.images, `${theme.imageId}.json`), { src });
    }
    const previous = workspace.theme?.imageId;
    workspace.theme = theme; state.revision++; this.write(state);
    this.removeUnusedImage(state, previous);
    return theme;
  }
  private removeUnusedImage(state: State, imageId: string | undefined) {
    if (!imageId || state.workspaces.some(item => item.theme?.imageId === imageId)) return;
    // Commit the catalog first. A cleanup failure must never undo a saved theme.
    try { rmSync(join(this.images, `${imageId}.json`), { force: true }); } catch { /* An unused asset is harmless. */ }
  }
  layout(workspaceId: string) {
    const entry = this.load().layouts.find(item => item.workspaceId === resourceId(workspaceId));
    if (!entry) throw new WorkspaceStateError('Workspace no longer exists on this host.', 404);
    return entry.layout;
  }
  saveLayout(workspaceId: string, value: Record<string, unknown>) {
    const state = this.load(), operationId = resourceId(value.operationId);
    const entry = state.layouts.find(item => item.workspaceId === resourceId(workspaceId));
    if (!entry) throw new WorkspaceStateError('Workspace no longer exists on this host.', 404);
    if (!Number.isSafeInteger(value.revision) || Number(value.revision) < 0) throw new Error('Invalid layout revision.');
    const layout = parseLayout({ version: 1, revision: Number(value.revision) + 1, windows: value.windows });
    if (entry.operationId === operationId) {
      if (JSON.stringify(entry.layout) === JSON.stringify(layout)) return entry.layout;
      throw new Error('Layout save operation ID was reused with different content.');
    }
    if (value.revision !== entry.layout.revision) throw new WorkspaceStateError('This layout changed on another connection. Your arrangement is still visible but has not been saved. Load the host layout to continue.', 409);
    entry.layout = layout; entry.operationId = operationId; this.write(state); return layout;
  }
  tools(workspaceId: string): WorkspaceToolSettings {
    const state = this.load(), id = resourceId(workspaceId);
    if (!state.workspaces.some(item => item.id === id)) throw new WorkspaceStateError('Workspace no longer exists on this host.', 404);
    return state.tools?.find(item => item.workspaceId === id)?.settings ?? defaultWorkspaceToolSettings();
  }
  /** Dashboard-wide defaults; a workspace's own entries override them. */
  defaultTools(): WorkspaceToolSettings { return this.load().defaultTools ?? defaultWorkspaceToolSettings(); }
  saveDefaultTools(value: Record<string, unknown>): WorkspaceToolSettings {
    const state = this.load();
    if (value.revision !== (state.defaultTools?.revision ?? 0)) throw new WorkspaceStateError('Default workspace tools changed on another connection. The latest settings are shown; try again.', 409);
    state.defaultTools = { version: 1, revision: Number(value.revision) + 1, tools: parseWorkspaceToolStates(value.tools) };
    this.write(state); return state.defaultTools;
  }
  saveTools(workspaceId: string, value: Record<string, unknown>): WorkspaceToolSettings {
    const state = this.load(), id = resourceId(workspaceId);
    if (!state.workspaces.some(item => item.id === id)) throw new WorkspaceStateError('Workspace no longer exists on this host.', 404);
    const entry = state.tools?.find(item => item.workspaceId === id);
    if (value.revision !== (entry?.settings.revision ?? 0)) throw new WorkspaceStateError('Workspace tools changed on another connection. The latest settings are shown; try again.', 409);
    const settings: WorkspaceToolSettings = { ...entry?.settings, version: 1, revision: Number(value.revision) + 1, tools: parseWorkspaceToolStates(value.tools) };
    if (entry) entry.settings = settings;
    else (state.tools ??= []).push({ workspaceId: id, settings });
    this.write(state); return settings;
  }
  saveSidebar(workspaceId: string, value: Record<string, unknown>): WorkspaceToolSettings {
    const state = this.load(), id = resourceId(workspaceId);
    if (!state.workspaces.some(item => item.id === id)) throw new WorkspaceStateError('Workspace no longer exists on this host.', 404);
    const entry = state.tools?.find(item => item.workspaceId === id);
    const previous = entry?.settings ?? defaultWorkspaceToolSettings();
    if (value.revision !== previous.revision) throw new WorkspaceStateError('Workspace sidebar or AppHub settings changed on another connection. The latest settings are shown; try again.', 409);
    if (!value.change || typeof value.change !== 'object') throw new Error('Invalid sidebar change.');
    const sidebar = changeSidebar(previous.sidebar ?? emptySidebarLayout(), value.change as SidebarChange);
    const settings = { ...previous, revision: previous.revision + 1, sidebar };
    if (entry) entry.settings = settings;
    else (state.tools ??= []).push({ workspaceId: id, settings });
    this.write(state); return settings;
  }
}
