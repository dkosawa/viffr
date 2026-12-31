import { useMemo } from 'react';
import type { FileAccess, FileDescriptor } from '../../../../packages/contracts/index.ts';
import { FilePanel } from '../FilePanel.tsx';
import type { EditorFileActions } from '../extensions/types.ts';
import type { UntitledDocument } from './untitled.ts';

/** A blank document that exists only as this browser's recovery draft until it is saved to a file. */
export function UntitledFilePanel({ workspaceId, document, mime, actions }: { workspaceId: string; document: UntitledDocument; mime: string; actions: EditorFileActions }) {
  const file = useMemo<FileDescriptor>(() => ({ id: `untitled:${document.id}`, path: document.name, name: document.name, kind: 'text', mime,
    revision: 'untitled', size: 0, writable: true }), [document.id, document.name, mime]);
  const access = useMemo<FileAccess>(() => ({
    persistence: 'memory',
    read: async () => ({ file, bytes: new Uint8Array() }),
    write: async () => { throw new Error('Choose where to save this file first.'); },
  }), [file]);
  return <FilePanel file={file} access={access} scope={workspaceId} actions={actions} handler={document.handlerId}/>;
}
