import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation';
import { parseViffrApp, localAppId, localAppPath, validateAppState, mergeAppState, maxAppBytes } from '../../../packages/viffr-apps/index.ts';
import type { LocalViffrApp } from '../../../packages/viffr-apps/index.ts';
import { resourceId } from '../../../packages/sessions/index.ts';
import { writeJson } from '../json-storage.ts';
import { computeApp } from './compute.ts';

export class WorkspaceAppError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export interface AppRecord {
  version: 1; revision: number; state: Record<string, unknown>; updatedAt: string | null; writer: string | null;
  analysis: { revision: number; definitionRevision: string; text: string; author: string; createdAt: string } | null;
}
const initial = (): AppRecord => ({ version: 1, revision: 0, state: {}, updatedAt: null, writer: null, analysis: null });
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

/** All calls are serialized by the host mutation queue, including reads used for CAS. */
export class WorkspaceAppService {
  constructor(privateRoot: string, workspaceId: string, workspaceRoot: string) {
    this.data = join(privateRoot, 'workspace-apps', resourceId(workspaceId));
    this.root = workspaceRoot ? resolve(workspaceRoot) : '';
  }
  private readonly data: string;
  private readonly root: string;
  private async file(path: string, limit: number) {
    const handle = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await handle.stat(); if (!stat.isFile() || stat.size > limit) throw new Error('App file is not a regular file within its size limit.');
      const bytes = await handle.readFile(); if (bytes.length > limit) throw new Error('App file grew beyond its size limit.');
      return bytes.toString('utf8');
    } finally { await handle.close(); }
  }
  private async asset(path: string, limit: number) {
    if (!this.root) throw new Error('Workspace folder has not been created.');
    const segments = localAppPath(path).split('/'); let target = this.root;
    // Reject symlinked ancestors, including the workspace itself.
    if (!(await fs.lstat(target)).isDirectory()) throw new Error('Workspace root is not a directory.');
    for (const segment of segments.slice(0,-1)) { target = join(target, segment); if (!(await fs.lstat(target)).isDirectory()) throw new Error('App assets cannot traverse links.'); }
    target = join(target, segments.at(-1)!);
    if (!(await fs.lstat(target)).isFile()) throw new Error('App assets must be regular files, not links.');
    return this.file(target, limit);
  }
  async list() {
    if (!this.root) return [];
    const names = (await fs.readdir(this.root, { withFileTypes: true })).filter(item => item.isFile() && /\.vapp$/i.test(item.name));
    if (names.length > 100) throw new Error('At most 100 workspace app descriptors are supported.');
    const apps: { path: string; app: LocalViffrApp }[] = [];
    const ids = new Set<string>();
    for (const item of names) {
      let app;
      try { app = parseViffrApp(await this.asset(item.name, maxAppBytes)); } catch { continue; }
      if (app.version !== 2) continue;
      if (ids.has(app.id)) throw new Error(`Duplicate workspace app ID: ${app.id}`);
      ids.add(app.id); apps.push({ path: join(this.root, item.name), app });
    }
    return apps;
  }
  private async definition(id: unknown) {
    id = localAppId(id);
    const found = (await this.list()).find(item => item.app.id === id);
    if (!found) throw new WorkspaceAppError('No local app with that ID in this workspace.', 404);
    const source = found.app.compute ? await this.asset(found.app.compute, 512 * 1024) : '';
    return { ...found, source, definitionRevision: hash(JSON.stringify(found.app) + source) };
  }
  private async stored(id: string): Promise<AppRecord> {
    // Storage lives outside the app bundle and is never returned as an asset.
    for (const folder of [join(this.data, '..'), this.data]) {
      try { if (!(await fs.lstat(folder)).isDirectory()) throw new Error('App storage cannot use links.'); }
      catch (error) { if (!missing(error)) throw error; await fs.mkdir(folder, { mode: 0o700 }); }
    }
    try {
      const path = join(this.data, `${localAppId(id)}.json`);
      if (!(await fs.lstat(path)).isFile()) throw new Error('App state must be a regular file.');
      const result = JSON.parse(await this.file(path, 2 * 1024 * 1024)) as AppRecord;
      if (result.version !== 1 || !Number.isSafeInteger(result.revision) || result.revision < 1) throw new Error('Invalid app state; stored data was preserved.');
      validateAppState(result.state); return result;
    } catch (error) { if (missing(error)) return initial(); throw error; }
  }
  private validate(app: LocalViffrApp, state: unknown) {
    const value = validateAppState(state);
    if (app.stateSchema) {
      const result = new AjvJsonSchemaValidator().getValidator(app.stateSchema as JsonSchemaType)(value);
      if (!result.valid) throw new Error(`App state does not match its schema: ${result.errorMessage}`);
    }
    return value;
  }
  private check(record: AppRecord, revision: unknown, definition: string, expectedDefinition: unknown) {
    if (!Number.isSafeInteger(revision) || (revision as number) < 0) throw new Error('expectedRevision must be a nonnegative integer.');
    if (revision !== record.revision || expectedDefinition !== undefined && expectedDefinition !== definition) throw new WorkspaceAppError('App state or calculation changed. Read the latest revision before applying changes.', 409);
  }
  async read(id: unknown) {
    const definition = await this.definition(id), record = await this.stored(definition.app.id);
    const state = this.validate(definition.app, record.state);
    const computed = definition.source ? await computeApp(definition.source, state) : null;
    if (record.analysis?.definitionRevision !== definition.definitionRevision) record.analysis = null;
    return { ...record, app: definition.app, definitionRevision: definition.definitionRevision, computed };
  }
  async bundle(id: unknown) {
    const definition = await this.definition(id);
    return { app: definition.app, html: await this.asset(definition.app.entry, 4 * 1024 * 1024), definitionRevision: definition.definitionRevision };
  }
  async change(id: unknown, input: Record<string, unknown>, writer: string, preview = false) {
    const definition = await this.definition(id), record = await this.stored(definition.app.id);
    this.check(record, input.expectedRevision, definition.definitionRevision, input.expectedDefinition);
    if (('state' in input) === ('patch' in input)) throw new Error('Provide exactly one of state or patch.');
    const state = this.validate(definition.app, 'state' in input ? input.state : mergeAppState(record.state, input.patch));
    const computed = definition.source ? await computeApp(definition.source, state) : null;
    if (preview) return { ...record, analysis: null, state, computed, app: definition.app, definitionRevision: definition.definitionRevision, preview: true };
    const next: AppRecord = { version: 1, revision: record.revision + 1, state, updatedAt: new Date().toISOString(), writer: writer.slice(0,120), analysis: null };
    writeJson(join(this.data, `${definition.app.id}.json`), next);
    return { ...next, computed, app: definition.app, definitionRevision: definition.definitionRevision };
  }
  async analysis(id: unknown, input: Record<string, unknown>, author: string) {
    const definition = await this.definition(id), record = await this.stored(definition.app.id);
    this.check(record, input.expectedRevision, definition.definitionRevision, input.expectedDefinition);
    if (!record.revision) throw new Error('Save app state before attaching an analysis.');
    if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 24000) throw new Error('Analysis must contain 1–24,000 characters.');
    record.analysis = { revision: record.revision, definitionRevision: definition.definitionRevision, text: input.text, author: author.slice(0,120), createdAt: new Date().toISOString() };
    writeJson(join(this.data, `${definition.app.id}.json`), record); return record.analysis;
  }
}
