import { EditorState } from '@tiptap/pm/state';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { noteSchemaExtensions, noteValidationPlugin } from '../apps/web/src/notes/schema.ts';
import { validateNoteDoc, noteText } from '../packages/notes/index.ts';

const schema = getSchema(noteSchemaExtensions());
test('editor schema and host contract preserve rich notes through a save/reload round trip', () => {
    const paragraph = { type: 'paragraph', content: [{ type: 'text', text: 'Cell' }] };
    const document = { type: 'doc', content: [
        { type: 'heading', attrs: { level: 2, textAlign: 'center' }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Styled', marks: [
            { type: 'bold' }, { type: 'italic' }, { type: 'underline' }, { type: 'strike' },
            { type: 'textStyle', attrs: { color: '#abcdef', fontFamily: 'Georgia', fontSize: '24px' } },
            { type: 'highlight', attrs: { color: '#ffee00' } },
            { type: 'noteReference', attrs: { id: 'note:workspace:note:snippet' } },
        ] }, { type: 'hardBreak' }, { type: 'text', text: 'Link', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph] }] },
        { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [paragraph] }] },
        { type: 'blockquote', content: [paragraph] },
        { type: 'codeBlock', content: [{ type: 'text', text: 'print("hello")' }] },
        { type: 'horizontalRule' },
        { type: 'image', attrs: { src: 'note-asset:asset-1', alt: 'Picture', width: 320 } },
        { type: 'table', content: [{ type: 'tableRow', content: [
            { type: 'tableHeader', attrs: { colwidth: [180] }, content: [paragraph] },
            { type: 'tableCell', content: [paragraph] },
        ] }] },
    ] };
    const original = schema.nodeFromJSON(document);
    original.check();
    const stored = validateNoteDoc(original.toJSON());
    const restored = schema.nodeFromJSON(stored);
    restored.check();
    assert.ok(original.eq(restored), 'Saving must not strip formatting or change editor defaults');
    assert.match(noteText(stored), /Styled\nLink/);
    assert.match(noteText(stored), /Picture/);
});

test('invalid editor changes are rejected while the previous document stays editable', async () => {
    const errors: string[] = [];
    let state = EditorState.create({ schema, plugins: [noteValidationPlugin(message => errors.push(message))] });
    state = state.apply(state.tr.insertText('Keep me'));
    const before = state.doc;
    state = state.apply(state.tr.insertText('x'.repeat(1024 * 1024)));
    assert.ok(state.doc.eq(before));
    await Promise.resolve();
    assert.match(errors[0]!, /limited/);
    state = state.apply(state.tr.insertText(' and continue'));
    assert.equal(state.doc.textContent, 'Keep me and continue');
});
