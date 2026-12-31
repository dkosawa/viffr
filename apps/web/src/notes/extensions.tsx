import { ReactNodeViewRenderer } from '@tiptap/react';
import { NoteImageView } from './images.tsx';
import { NoteImageExtension, noteSchemaExtensions } from './schema.ts';
export function noteExtensions(workspaceId: string, noteId: string, onPreview: (asset: string) => void) {
    return noteSchemaExtensions(NoteImageExtension.extend({
        addNodeView() {
            return ReactNodeViewRenderer(props => <NoteImageView {...props} workspaceId={workspaceId} noteId={noteId} onPreview={onPreview}/>);
        },
    }));
}
