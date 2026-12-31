/** Unsaved new documents. The window's resource ID carries everything needed to reopen one; its text is the editor's recovery draft in this browser. */
export interface UntitledDocument { id: string; handlerId: string; name: string }
const pattern = /^untitled:([a-zA-Z0-9-]{1,64}):([a-z0-9-]{1,48}):(.+)$/;
export const untitledWindowId = (document: UntitledDocument) => `untitled:${document.id}:${document.handlerId}:${encodeURIComponent(document.name)}`;
export function parseUntitledWindowId(resourceId: string): UntitledDocument | null {
  const match = pattern.exec(resourceId);
  if (!match) return null;
  try { return { id: match[1]!, handlerId: match[2]!, name: decodeURIComponent(match[3]!) }; } catch { return null; }
}
/** `untitled.md` becomes `Untitled-1.md`, numbered after the untitled documents already open. */
export function nextUntitledName(openResourceIds: readonly string[], template: string): string {
  const dot = template.lastIndexOf("."), extension = dot > 0 ? template.slice(dot) : "";
  const used = new Set(openResourceIds.flatMap(id => { const match = /^Untitled-(\d+)/.exec(parseUntitledWindowId(id)?.name ?? ""); return match ? [Number(match[1])] : []; }));
  let number = 1;
  while (used.has(number)) number++;
  return `Untitled-${number}${extension}`;
}
