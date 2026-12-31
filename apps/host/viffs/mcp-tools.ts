import { aiDataPath, relativeViffPath } from '../../../packages/viffs/index.ts';
import type { EntryRecord, ViffRecord } from '../../../packages/viffs/index.ts';
import { resourceId } from '../../../packages/sessions/index.ts';

const string = { type: 'string' };
const workspace = { workspaceId: { ...string, description: 'Workspace ID from workspaces_list.' } };
const viff = { ...workspace, viff: { ...string, description: 'The viff’s path relative to the workspace folder, as returned by viffs_list, e.g. "research/Findings.viff".' } };
const entry = { ...viff, entry: { ...string, description: 'The entry’s folder name, as returned by viff_read or viff_entry_create.' } };
const file = { ...entry, file: { ...string, description: 'Path of a data file inside the entry, using / between folders. entry.json and description.md are reserved.' } };
const content = {
  content: { ...string, description: 'File content: text, or base64 when encoding is base64. At most 2 MiB.' },
  encoding: { type: 'string', enum: ['utf8', 'base64'], description: 'utf8 (default) for text, base64 for binary data.' },
};
const revision = { revision: { ...string, description: 'Revision returned when the file was read; required to replace or delete an existing file.' } };
const schema = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object' as const, properties, required, additionalProperties: false });

export const viffMcpTools = [
  { name: 'viffs_list', description: 'List viffs in a workspace. A viff is a folder named <name>.viff holding entries added by people and AI; each result gives its path and entry count.', inputSchema: schema(workspace, ['workspaceId']), annotations: { readOnlyHint: true } },
  { name: 'viff_create', description: 'Create an empty viff (<name>.viff) in the workspace folder, or in an existing subfolder of it.', inputSchema: schema({ ...workspace, name: { ...string, description: 'Viff name, without .viff.' }, folder: { ...string, description: 'Optional subfolder relative to the workspace folder.' } }, ['workspaceId', 'name']), annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'viff_read', description: 'List a viff’s entries, newest first: folder name, short description, author (user or ai, with a name) and creation time.', inputSchema: schema(viff, ['workspaceId', 'viff']), annotations: { readOnlyHint: true } },
  { name: 'viff_entry_create', description: 'Add an entry to a viff, attributed to this AI client. Give a short description of about six words (it also names the entry folder), the entry’s main content in description as Markdown (shown as a formatted document with tables, code, math, task lists and callouts), and optional data files in any folder structure.', inputSchema: schema({ ...viff,
    summary: { ...string, description: 'About six words, at most 80 characters.' },
    description: { ...string, description: 'The entry’s main content as Markdown, up to 2 MiB. Prefer this for reports and findings.' },
    files: { type: 'array', maxItems: 200, description: 'Optional data files, at most 8 MiB in total. Add more later with viff_file_write.',
      items: schema({ path: { ...string, description: 'Relative path such as "analysis.md" or "logs/boot.txt". Text without an extension is saved as .md. A self-contained .html file is shown as a sandboxed page with no network access.' }, ...content }, ['path', 'content']) },
  }, ['workspaceId', 'viff', 'summary']), annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'viff_entry_read', description: 'Read an entry: its details, long description with its revision, and the tree of data files and folders.', inputSchema: schema(entry, ['workspaceId', 'viff', 'entry']), annotations: { readOnlyHint: true } },
  { name: 'viff_entry_describe', description: 'Set an entry’s long Markdown description. Pass the revision from viff_entry_read to replace an existing one; empty text removes it.', inputSchema: schema({ ...entry, description: string, ...revision }, ['workspaceId', 'viff', 'entry', 'description']), annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: 'viff_file_read', description: 'Read a data file in an entry (up to 2 MiB). Text comes back as utf8, other data as base64, with a revision for later writes.', inputSchema: schema(file, ['workspaceId', 'viff', 'entry', 'file']), annotations: { readOnlyHint: true } },
  { name: 'viff_file_write', description: 'Write a data file in an entry, creating folders as needed. Prefer .md for documents; a new text file without an extension is saved as .md, and the result gives its path. Without a revision the file must not exist yet; with one, it replaces the file read at that revision.', inputSchema: schema({ ...file, ...content, ...revision }, ['workspaceId', 'viff', 'entry', 'file', 'content']), annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: 'viff_file_delete', description: 'Delete a data file in an entry, at the revision it was read.', inputSchema: schema({ ...file, ...revision }, ['workspaceId', 'viff', 'entry', 'file', 'revision']), annotations: { readOnlyHint: false, destructiveHint: true } },
];
export type ViffApiCall = (workspace: string, action: string, input?: unknown, query?: Record<string, string>) => Promise<unknown>;

/** Viffs are addressed relative to the workspace folder, so AI clients can't reach viffs elsewhere on the host. */
export async function executeViffTool(name: string, args: Record<string, unknown>, call: ViffApiCall, scope?: string, client = 'AI client') {
  const definition = viffMcpTools.find(tool => tool.name === name);
  if (!definition) throw new Error('Unknown viff tool.');
  for (const required of definition.inputSchema.required) if (!(required in args)) throw new Error(`Missing argument: ${required}`);
  const workspaceId = resourceId(args.workspaceId);
  if (scope && workspaceId !== scope) throw new Error('This MCP connection is scoped to a different workspace.');
  const path = args.viff === undefined ? '' : relativeViffPath(args.viff).join('/');
  const at = { path, entry: String(args.entry ?? '') };
  switch (name) {
    case 'viffs_list': {
      const { viffs } = await call(workspaceId, 'list') as { viffs: { relativePath: string | null; name: string; entries: number }[] };
      return { viffs: viffs.map(item => ({ viff: item.relativePath, name: item.name, entries: item.entries })) };
    }
    case 'viff_create': {
      const created = await call(workspaceId, 'create', { name: args.name, folder: args.folder ?? '' }) as { relativePath: string };
      return { viff: created.relativePath };
    }
    case 'viff_read': {
      const record = await call(workspaceId, 'read', undefined, { path }) as ViffRecord;
      return { viff: record.relativePath, entries: record.entries.map(item => ({ entry: item.name, ...(item.meta ?? {}), hasDescription: item.hasDescription, ...(item.problem ? { problem: item.problem } : {}) })) };
    }
    case 'viff_entry_create': return entryView(await call(workspaceId, 'entry-create', { path, summary: args.summary, description: args.description, files: Array.isArray(args.files) ? args.files.map(item => ({ ...item, path: aiDataPath(item?.path, item?.encoding ?? 'utf8') })) : args.files, author: { kind: 'ai', name: client } }) as EntryRecord);
    case 'viff_entry_read': return entryView(await call(workspaceId, 'entry', undefined, at) as EntryRecord);
    case 'viff_entry_describe': return call(workspaceId, 'describe', { ...at, description: args.description, revision: args.revision });
    case 'viff_file_read': return call(workspaceId, 'file', undefined, { ...at, file: String(args.file) });
    case 'viff_file_write': return call(workspaceId, 'file-write', { ...at, file: aiDataPath(args.file, args.encoding ?? 'utf8', args.revision), content: args.content, encoding: args.encoding ?? 'utf8', revision: args.revision });
    case 'viff_file_delete': return call(workspaceId, 'file-delete', { ...at, file: args.file, revision: args.revision });
  }
}
function entryView(record: EntryRecord) {
  return { entry: record.name, ...(record.meta ?? {}), ...(record.problem ? { problem: record.problem } : {}), description: record.description,
    data: record.data.map(item => ({ path: item.relative, kind: item.kind, size: item.size, modifiedAt: item.modifiedAt })), truncated: record.truncated };
}
