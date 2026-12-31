/**
 * Viffs: folders named `<name>.viff` that hold entries. Each entry is a folder named after its short description,
 * holding `entry.json` (when and by whom it was created, and the description), an optional `description.md`, and
 * any other files and folders as its data. No manifest describes the data.
 *
 * Names are checked against the strictest common rules (Windows, macOS, Linux) so a viff copied between hosts keeps
 * working. Paths in this API use `/` or `\` as separators; hosts convert them with their native path functions.
 */
export const VIFF_EXTENSION = '.viff';
export const ENTRY_FILE = 'entry.json';
export const DESCRIPTION_FILE = 'description.md';
export const MAX_SUMMARY = 80;
export const MAX_ENTRY_NAME = 60;
export const MAX_AUTHOR = 100;
export const MAX_DATA_DEPTH = 16;
/** Files are read and written whole, up to this size each. */
export const MAX_DATA_FILE = 2 * 1024 * 1024;
/** What one new entry can bring with it; more can be added afterwards, a file at a time. */
export const MAX_NEW_ENTRY_FILES = 200;
export const MAX_NEW_ENTRY_BYTES = 8 * 1024 * 1024;

export type AuthorKind = 'user' | 'ai';
export interface ViffAuthor { kind: AuthorKind; name: string }
/** The contents of an entry's `entry.json`. */
export interface EntryMeta { version: 1; created: string; author: ViffAuthor; summary: string }
export interface ViffSummary { path: string; relativePath: string | null; name: string; entries: number }
/** An entry as listed in a viff. Folders without a readable `entry.json` are listed with a `problem`. */
export interface EntrySummary { name: string; path: string; meta: EntryMeta | null; hasDescription: boolean; problem?: string }
export interface DataItem { path: string; relative: string; kind: 'directory' | 'file' | 'link'; size: number; modifiedAt: string }
export interface EntryRecord extends EntrySummary { description: { text: string; revision: string } | null; data: DataItem[]; truncated: boolean }
export interface ViffRecord { path: string; relativePath: string | null; name: string; entries: EntrySummary[] }
export interface DataFile { relative: string; size: number; revision: string; encoding: 'utf8' | 'base64'; content: string }

export const isViffName = (name: string) => name.toLowerCase().endsWith(VIFF_EXTENSION) && name.length > VIFF_EXTENSION.length;
/** The viff's display name: its folder name without `.viff`. */
export const viffTitle = (name: string) => isViffName(name) ? name.slice(0, -VIFF_EXTENSION.length) : name;

const INVALID = /[<>:"/\\|?*\x00-\x1f\x7f]/g;
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
/** Case- and normalization-insensitive, as on default macOS and Windows volumes. */
export const nameKey = (name: string) => name.normalize('NFC').toLowerCase();

/** A folder name for a short description that is valid on every supported OS. Not unique on its own. */
export function portableName(text: string, limit = MAX_ENTRY_NAME): string {
  let name = text.normalize('NFC').replace(INVALID, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  name = [...name].slice(0, limit).join('').replace(/[. ]+$/, '');
  if (RESERVED.test(name)) name = `${name} entry`;
  return name || 'Entry';
}
/** `base`, or `base (2)`, `base (3)`… whichever no existing name uses, ignoring case. */
export function uniqueName(base: string, existing: Iterable<string>, limit = MAX_ENTRY_NAME): string {
  const taken = new Set([...existing].map(nameKey));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ` (${n})`;
    const name = `${[...base].slice(0, limit - suffix.length).join('').replace(/[. ]+$/, '')}${suffix}`;
    if (!taken.has(nameKey(name))) return name;
  }
}

export function validSummary(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!text || [...text].length > MAX_SUMMARY) throw new Error(`Give the entry a short description of 1–${MAX_SUMMARY} characters (about six words).`);
  return text;
}
export function validAuthor(value: unknown): ViffAuthor {
  const author = value as ViffAuthor;
  if (!author || (author.kind !== 'user' && author.kind !== 'ai') || typeof author.name !== 'string') throw new Error('Invalid entry author.');
  const name = author.name.replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!name || [...name].length > MAX_AUTHOR) throw new Error(`The author's name must be 1–${MAX_AUTHOR} characters.`);
  return { kind: author.kind, name };
}
export function parseEntryMeta(value: unknown): EntryMeta {
  const meta = value as EntryMeta;
  if (!meta || meta.version !== 1 || typeof meta.created !== 'string' || Number.isNaN(Date.parse(meta.created))) throw new Error('entry.json is not a version 1 entry.');
  return { version: 1, created: meta.created, author: validAuthor(meta.author), summary: validSummary(meta.summary) };
}

/** One portable path segment of entry data. */
export function validSegment(value: string): string {
  if (!value || value === '.' || value === '..' || new RegExp(INVALID.source).test(value) || /[. ]$/.test(value) || RESERVED.test(value)
    || new TextEncoder().encode(value).length > 255) throw new Error(`“${value}” isn’t a name that works on every OS. Avoid <>:"/\\|?*, trailing dots or spaces, and names like CON or NUL.`);
  return value;
}
/** A data path inside an entry, as segments. `entry.json` and `description.md` at the top are reserved. */
export function dataPath(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 1000) throw new Error('Give a relative file path inside the entry.');
  const segments = value.split(/[\\/]/).filter(segment => segment !== '');
  if (!segments.length || /^([a-zA-Z]:|[\\/])/.test(value)) throw new Error('Give a relative file path inside the entry.');
  if (segments.length > MAX_DATA_DEPTH) throw new Error(`Entry data can be nested at most ${MAX_DATA_DEPTH} folders deep.`);
  segments.forEach(validSegment);
  if (segments.length === 1 && [ENTRY_FILE, DESCRIPTION_FILE].map(nameKey).includes(nameKey(segments[0]!)))
    throw new Error(`${segments[0]} is reserved for the entry's details; give data another name.`);
  return segments;
}
/**
 * AI tools' documents are Markdown by default: a new text file named without an extension gets `.md`, so it's shown
 * as a formatted document. Binary data and replacements of an existing file keep the name they were given.
 */
export function aiDataPath(path: unknown, encoding: unknown = 'utf8', revision?: unknown): unknown {
  if (typeof path !== 'string' || encoding !== 'utf8' || revision !== undefined) return path;
  return /[^/\\]\.[^./\\]+$/.test(path) || /[/\\]$/.test(path) ? path : `${path}.md`;
}
/** A viff path relative to the workspace folder, as segments; the last must end in `.viff`. */
export function relativeViffPath(value: unknown): string[] {
  if (typeof value !== 'string' || /^([a-zA-Z]:|[\\/])/.test(value)) throw new Error('Give the viff’s path relative to the workspace folder, such as “research/Findings.viff”.');
  const segments = value.split(/[\\/]/).filter(segment => segment !== '');
  if (!segments.length || segments.length > 32) throw new Error('Give the viff’s path relative to the workspace folder.');
  segments.forEach(validSegment);
  if (!isViffName(segments.at(-1)!)) throw new Error('A viff’s folder name ends in .viff.');
  return segments;
}
