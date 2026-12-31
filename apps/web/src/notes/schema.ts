import { Plugin } from '@tiptap/pm/state';
import { validateNoteDoc } from '../../../../packages/notes/index.ts';
import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
const Reference = Mark.create({ name: 'noteReference', inclusive: false, addAttributes() { return { id: { default: null, parseHTML: element => element.getAttribute('data-note-id'), renderHTML: attrs => ({ 'data-note-id': attrs.id, title: attrs.id }) } }; }, parseHTML() { return [{ tag: 'mark[data-note-id]' }]; }, renderHTML({ HTMLAttributes }) { return ['mark', mergeAttributes(HTMLAttributes, { class: 'note-reference' }), 0]; } });
/** The editor adapter for the versioned, framework-independent Notes document. */
export const NoteImageExtension = Image.extend({
    addAttributes() { return { ...this.parent?.(), width: { default: 320 } }; },
}).configure({ allowBase64: false });
export function noteSchemaExtensions(image = NoteImageExtension) {
    return [StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false }, trailingNode: false }),
        TextStyle, Color, FontFamily, FontSize, Highlight.configure({ multicolor: true }),
        TextAlign.configure({ types: ['heading', 'paragraph'] }), Table.configure({ resizable: true }),
        TableRow, TableHeader, TableCell, Reference, image];
}

/** Reject unsupported pasted content and size-limit violations before changing the draft. */
export function noteValidationPlugin(onInvalid: (message: string) => void) {
    return new Plugin({ filterTransaction(transaction) {
        if (!transaction.docChanged) return true;
        try {
            validateNoteDoc(transaction.doc.toJSON());
            return true;
        } catch (error) {
            queueMicrotask(() => onInvalid(error instanceof Error ? error.message : String(error)));
            return false;
        }
    } });
}
export function noteValidationExtension(onInvalid: (message: string) => void) {
    return Extension.create({ name: 'noteValidation', addProseMirrorPlugins() { return [noteValidationPlugin(onInvalid)]; } });
}
