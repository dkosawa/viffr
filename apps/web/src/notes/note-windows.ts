import type { DescribedItem } from '../workspaces/open-items.ts';

export const noteWindowId = (noteId: string) => `note:${noteId}`;
export const noteWindowNoteId = (resourceId: string) => resourceId.startsWith('note:') ? resourceId.slice('note:'.length) : null;
/** The note's title, with its `.vnote` file as the detail once it has been found. */
export function describeNoteWindow(resourceId: string, notes: readonly { id: string; title: string; path?: string }[]): DescribedItem {
  const note = notes.find(item => noteWindowId(item.id) === resourceId);
  return { kind: 'note', title: note?.title ?? 'Note', detail: note?.path ?? 'Note' };
}
