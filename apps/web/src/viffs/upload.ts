import { MAX_DATA_FILE, MAX_NEW_ENTRY_BYTES, MAX_NEW_ENTRY_FILES } from '../../../../packages/viffs/index.ts';

/** A data file as the host's viff API takes it. Binary-safe, so uploads keep their exact bytes. */
export interface NewDataFile { path: string; encoding: 'base64' | 'utf8'; content: string }
/** A file to add, wherever it comes from. Its content is only read when it's sent, so a big drop doesn't sit in memory. */
export interface DataSource { path: string; size: number; content: () => Promise<string> }
type Sized = Pick<DataSource, 'path' | 'size'>;

/** The path inside the entry: a picked folder keeps its structure. Browsers report these with `/` on every OS. */
export const uploadPath = (file: Pick<File, 'name'> & { webkitRelativePath?: string }) => file.webkitRelativePath || file.name;
export const fileSizeProblem = (file: Sized) => file.size > MAX_DATA_FILE ? `${file.path} is over 2 MiB. Add it with the file browser or a terminal instead.` : null;
/** Why these files can't go with a new entry, checked here so nothing is read or sent first. The host enforces the same limits. */
export function newEntryFilesProblem(files: readonly Sized[]): string | null {
  if (files.length > MAX_NEW_ENTRY_FILES) return `A new entry can start with at most ${MAX_NEW_ENTRY_FILES} files. Add the rest after creating it.`;
  for (const file of files) { const problem = fileSizeProblem(file); if (problem) return problem; }
  return files.reduce((total, file) => total + file.size, 0) > MAX_NEW_ENTRY_BYTES ? 'A new entry’s files can total at most 8 MiB. Add the rest after creating it.' : null;
}
export async function encodeBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer()), chunks: string[] = [];
  for (let start = 0; start < bytes.length; start += 0x8000) chunks.push(String.fromCharCode(...bytes.subarray(start, start + 0x8000)));
  return btoa(chunks.join(''));
}
export const localSource = (file: File, path = uploadPath(file)): DataSource => ({ path, size: file.size, content: () => encodeBase64(file) });
export const encodeSource = async (source: DataSource): Promise<NewDataFile> => ({ path: source.path, encoding: 'base64', content: await source.content() });
