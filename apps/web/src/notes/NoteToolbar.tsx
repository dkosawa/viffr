import type { Editor } from '@tiptap/react';
import { fonts, fontSizes } from '../../../../packages/notes/index.ts';
export function NoteToolbar({ editor, disabled, onImage, onReference, onClipboard }: {
    editor: Editor;
    disabled: boolean;
    onImage: () => void;
    onReference: () => void;
    onClipboard: (kind: 'cut' | 'copy' | 'paste') => void;
}) {
    const button = (label: string, run: () => void, active = false, off = false) => <button type="button" key={label} title={label} aria-label={label} aria-pressed={active} disabled={disabled || off} onMouseDown={e => e.preventDefault()} onClick={run}>{label}</button>;
    return <div className="note-toolbar" role="toolbar" aria-label="Note formatting">
  <div className="note-tool-group"><select aria-label="Paragraph style" disabled={disabled} value={editor.isActive('heading') ? String(editor.getAttributes('heading').level) : 'paragraph'} onChange={e => { const value = e.target.value; if (value === 'paragraph')
        editor.chain().focus().setParagraph().run();
    else
        editor.chain().focus().setHeading({ level: Number(value) as 1 | 2 | 3 }).run(); }}><option value="paragraph">Paragraph</option><option value="1">Heading 1</option><option value="2">Heading 2</option><option value="3">Heading 3</option></select>
  <select aria-label="Font family" disabled={disabled} value={editor.getAttributes('textStyle').fontFamily ?? fonts[0]} onChange={e => editor.chain().focus().setFontFamily(e.target.value).run()}>{fonts.map(font => <option key={font} value={font}>{font === 'Inter, sans-serif' ? 'Default' : font}</option>)}</select>
  <select aria-label="Font size" disabled={disabled} value={editor.getAttributes('textStyle').fontSize ?? '16px'} onChange={e => editor.chain().focus().setFontSize(e.target.value).run()}>{fontSizes.map(size => <option key={size} value={`${size}px`}>{size}</option>)}</select></div>
  <div className="note-tool-group note-marks">{button('Bold', () => editor.chain().focus().toggleBold().run(), editor.isActive('bold'))}{button('Italic', () => editor.chain().focus().toggleItalic().run(), editor.isActive('italic'))}{button('Underline', () => editor.chain().focus().toggleUnderline().run(), editor.isActive('underline'))}{button('Strike', () => editor.chain().focus().toggleStrike().run(), editor.isActive('strike'))}
  <label className="note-color" title="Text color">A<input type="color" aria-label="Text color" disabled={disabled} defaultValue="#cfdbe8" onChange={e => editor.chain().focus().setColor(e.target.value).run()}/></label>
  <label className="note-color" title="Highlight color">▰<input type="color" aria-label="Highlight color" disabled={disabled} defaultValue="#80652a" onChange={e => editor.chain().focus().setHighlight({ color: e.target.value }).run()}/></label>{button('Clear styles', () => editor.chain().focus().unsetAllMarks().clearNodes().run())}</div>
  <div className="note-tool-group">{button('• List', () => editor.chain().focus().toggleBulletList().run(), editor.isActive('bulletList'))}{button('1. List', () => editor.chain().focus().toggleOrderedList().run(), editor.isActive('orderedList'))}{button('Quote', () => editor.chain().focus().toggleBlockquote().run(), editor.isActive('blockquote'))}{button('Code', () => editor.chain().focus().toggleCodeBlock().run(), editor.isActive('codeBlock'))}
  <select aria-label="Text alignment" disabled={disabled} value={editor.getAttributes('paragraph').textAlign ?? editor.getAttributes('heading').textAlign ?? 'left'} onChange={e => editor.chain().focus().setTextAlign(e.target.value).run()}>{['left', 'center', 'right', 'justify'].map(value => <option key={value} value={value}>{value}</option>)}</select></div>
  <div className="note-tool-group"><select aria-label="Table tools" disabled={disabled} value="" onChange={e => { const cmd = editor.chain().focus(); switch (e.target.value) {
        case 'insert':
            cmd.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
            break;
        case 'row':
            cmd.addRowAfter().run();
            break;
        case 'column':
            cmd.addColumnAfter().run();
            break;
        case 'removeRow':
            cmd.deleteRow().run();
            break;
        case 'removeColumn':
            cmd.deleteColumn().run();
            break;
        case 'header':
            cmd.toggleHeaderRow().run();
            break;
        case 'merge':
            cmd.mergeCells().run();
            break;
        case 'split':
            cmd.splitCell().run();
            break;
        case 'delete':
            cmd.deleteTable().run();
            break;
    } }}><option value="">Table…</option><option value="insert">Insert 3 × 3 table</option>{[['row', 'Add row'], ['column', 'Add column'], ['removeRow', 'Delete row'], ['removeColumn', 'Delete column'], ['header', 'Toggle header row'], ['merge', 'Merge cells'], ['split', 'Split cell'], ['delete', 'Delete table']].map(([value, label]) => <option key={value} value={value} disabled={!editor.isActive('table')}>{label}</option>)}</select>
  {button('Image', onImage)}{button('Create note ID', onReference, false, editor.state.selection.empty)}
  </div><div className="note-tool-group">{(['cut', 'copy', 'paste'] as const).map(kind => button(kind[0]!.toUpperCase() + kind.slice(1), () => onClipboard(kind)))}{button('Undo', () => editor.chain().focus().undo().run(), false, !editor.can().undo())}{button('Redo', () => editor.chain().focus().redo().run(), false, !editor.can().redo())}</div>
 </div>;
}
