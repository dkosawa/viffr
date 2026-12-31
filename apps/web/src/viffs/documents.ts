import type { DataFile, EntryRecord } from '../../../../packages/viffs/index.ts';

export type DocumentKind = 'markdown' | 'html';
export const documentKind = (name: string): DocumentKind | null => /\.(md|markdown)$/i.test(name) ? 'markdown' : /\.html?$/i.test(name) ? 'html' : null;
/** What the viewer shows for an entry: its description, a file, or nothing yet to write in. */
export type EntryTarget = { kind: 'description' } | { kind: 'file'; relative: string };
export const sameTarget = (a: EntryTarget | undefined, b: EntryTarget | undefined) => a?.kind === b?.kind && (a?.kind !== 'file' || b?.kind !== 'file' || a.relative === b.relative);
/** What opening an entry shows: its description, else its first document, else its first file. An empty entry opens ready to describe. */
export function initialTarget(entry: Pick<EntryRecord, 'description' | 'data'>): EntryTarget {
  if (entry.description) return { kind: 'description' };
  const files = entry.data.filter(item => item.kind === 'file'), topLevel = files.filter(item => !item.relative.includes('/'));
  const chosen = topLevel.find(item => documentKind(item.relative)) ?? files.find(item => documentKind(item.relative)) ?? files[0];
  return chosen ? { kind: 'file', relative: chosen.relative } : { kind: 'description' };
}
export const isImage = (name: string) => imageDataUrl({ relative: name, encoding: 'utf8', content: '' }) !== null;

/** A document's image reference as a path inside its entry; null for other sites, data: and anything outside the entry. */
export function entryImagePath(documentFile: string, source: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(source)) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(source.split(/[?#]/)[0]!); } catch { return null; }
  const parts = documentFile.split('/').slice(0, -1);
  for (const part of decoded.split(/[\\/]/)) {
    if (part === '..') { if (!parts.length) return null; parts.pop(); }
    else if (part && part !== '.') parts.push(part);
  }
  return parts.length ? parts.join('/') : null;
}
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml' };
/** An image file as a data URL. In an `<img>`, an SVG's scripts don't run. */
export function imageDataUrl(file: Pick<DataFile, 'relative' | 'encoding' | 'content'>): string | null {
  const type = IMAGE_TYPES[file.relative.split('.').at(-1)?.toLowerCase() ?? ''];
  if (!type) return null;
  return file.encoding === 'base64' ? `data:${type};base64,${file.content}` : `data:${type};charset=utf-8,${encodeURIComponent(file.content)}`;
}

/** A document's opening YAML front matter is metadata, not content. Requiring `key:` first keeps a real `---` rule. */
export const withoutFrontMatter = (text: string) => text.replace(/^\uFEFF?---[ \t]*\r?\n(?=[\w-]+:)[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');

export const HTML_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
const HTML_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";
/**
 * An HTML file as a sandboxed frame's document. This comes first so a page can't remove it: a later policy only adds
 * limits, and a page's own doctype, `<html>` and `<head>` merge into this document without changing its mode.
 */
export const sandboxedHtml = (html: string) => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${HTML_POLICY}"><base target="_blank">${html}`;
