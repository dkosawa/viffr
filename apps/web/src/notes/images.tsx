import { useEffect, useRef, useState } from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import { notesApi } from './api.ts';
import type { NoteImage } from '../../../../packages/notes/index.ts';
export function useNoteImage(workspace: string, note: string, asset: string) {
    const [image, setImage] = useState<NoteImage | null>(null), [error, setError] = useState('');
    useEffect(() => { const controller = new AbortController(); setImage(null); setError(''); if (!asset)
        return; void notesApi.image(workspace, note, asset, controller.signal).then(value => { if (!controller.signal.aborted)
        setImage(value); }).catch(e => { if (!controller.signal.aborted)
        setError(e.message); }); return () => controller.abort(); }, [workspace, note, asset]);
    return { image, error, url: image ? `data:${image.mime};base64,${image.data}` : undefined };
}
export function NoteImageView({ node, selected, updateAttributes, workspaceId, noteId, onPreview }: NodeViewProps & {
    workspaceId: string;
    noteId: string;
    onPreview: (asset: string) => void;
}) {
    const asset = String(node.attrs.src ?? '').startsWith('note-asset:') ? String(node.attrs.src).slice(11) : '';
    const { url, error } = useNoteImage(workspaceId, noteId, asset);
    return <NodeViewWrapper className={`note-image ${selected ? 'is-selected' : ''}`} as="figure" contentEditable={false}>
  <button className="note-image-open" title="View full-size image" onClick={() => onPreview(asset)} disabled={!url} style={{ width: Number(node.attrs.width) || 320 }}>{url ? <img src={url} alt={String(node.attrs.alt ?? 'Note attachment')}/> : <span>{error || (!asset ? 'Paste or upload an image file to embed it.' : 'Loading image…')}</span>}</button>
  {selected && <figcaption><span>Display width</span><select aria-label="Image display width" value={node.attrs.width ?? 320} onChange={e => updateAttributes({ width: Number(e.target.value) })}>{[160, 240, 320, 480, 640].map(n => <option key={n} value={n}>{n}px</option>)}</select><span>Click image for full size</span></figcaption>}
 </NodeViewWrapper>;
}
export function ImagePreview({ workspaceId, noteId, asset, onClose }: {
    workspaceId: string;
    noteId: string;
    asset: string;
    onClose: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null), { url, image, error } = useNoteImage(workspaceId, noteId, asset);
    const [actual, setActual] = useState(false);
    useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
    return <dialog ref={dialog} className="note-image-preview" aria-label="Full-size note image" onCancel={e => { e.preventDefault(); onClose(); }}><div className="note-image-preview-toolbar"><strong>{image?.name ?? 'Image'}</strong><button onClick={() => setActual(value => !value)}>{actual ? 'Fit to window' : 'Actual size'}</button>{url && <a href={url} download={image?.name || 'image'}>Download</a>}<button onClick={onClose} aria-label="Close image">×</button></div><div className={`note-image-preview-body ${actual ? 'actual-size' : ''}`}>{url ? <img src={url} alt={image?.name}/> : <p>{error || 'Loading image…'}</p>}</div></dialog>;
}
export async function imageBase64(file: File): Promise<string> {
    if (file.size > 8 * 1024 * 1024)
        throw new Error('Images are limited to 8 MiB each.');
    return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] ?? ''); reader.onerror = () => reject(new Error('Could not read image.')); reader.readAsDataURL(file); });
}
