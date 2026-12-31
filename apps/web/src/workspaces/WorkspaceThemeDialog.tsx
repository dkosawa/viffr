import { useEffect, useRef, useState } from 'react';
import type { WorkspaceRecord } from '../../../../packages/workspaces/index.ts';
import { DEFAULT_THEME_OPACITY, MAX_THEME_IMAGE, parseThemeImage } from '../../../../packages/workspaces/index.ts';
import { workspaceApi } from './api.ts';

export type SaveWorkspaceTheme = (workspaceId: string, src: string | null, opacity: number, revision: number) => Promise<void>;

// The dashboard and its miniature cards share the same immutable image.
// Release it when the last view goes away, including on theme changes.
const themes = new Map<string, { request: Promise<{ src: string }>; views: number }>();
export function useWorkspaceThemeImage(workspaceId: string, imageId?: string, online = true) {
  const [image, setImage] = useState<{ key: string; src?: string; error?: string } | null>(null);
  const key = `${workspaceId}/${imageId ?? ''}`;
  useEffect(() => {
    if (!imageId || !online) return;
    let active = true;
    const shared = themes.get(key) ?? { request: workspaceApi.themeImage(workspaceId, imageId), views: 0 };
    shared.views++;
    themes.set(key, shared);
    shared.request.then(result => {
      if (active) setImage({ key, src: result.src });
    }, error => {
      if (themes.get(key) === shared) themes.delete(key);
      if (active) setImage({ key, error: error instanceof Error ? error.message : 'Could not load theme image.' });
    });
    return () => {
      active = false;
      if (!--shared.views && themes.get(key) === shared) themes.delete(key);
    };
  }, [workspaceId, imageId, key, online]);
  return image?.key === key ? image : null;
}

export function WorkspaceThemeDialog({ workspace, onSave, onClose }: {
  workspace: WorkspaceRecord; onSave: SaveWorkspaceTheme; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const savedImage = useWorkspaceThemeImage(workspace.id, workspace.theme?.imageId);
  // undefined uses the saved image; null explicitly removes it.
  const [draft, setDraft] = useState<string | null | undefined>(undefined);
  const [opacity, setOpacity] = useState(workspace.theme?.opacity ?? DEFAULT_THEME_OPACITY);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const src = draft === undefined ? savedImage?.src : draft;
  const loading = draft === undefined && !!workspace.theme?.imageId && !savedImage;
  const changed = draft !== undefined || opacity !== (workspace.theme?.opacity ?? DEFAULT_THEME_OPACITY);
  useEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  async function choose(file: File) {
    setError('');
    if (file.size > 2 * 1024 * 1024) { setError('Choose an image under 2 MB.'); return; }
    setBusy(true);
    try {
      const value = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('The image could not be read.'));
        reader.readAsDataURL(file);
      });
      if (value.length > MAX_THEME_IMAGE) throw new Error('Choose an image under 2 MB.');
      const validated = parseThemeImage(value);
      const image = new Image(); image.src = validated; await image.decode();
      setDraft(validated);
    } catch (error) { setError(error instanceof Error ? error.message : 'Choose a valid image.'); }
    finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setError('');
    try { await onSave(workspace.id, src ?? null, opacity, workspace.theme?.revision ?? 0); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not save card theme.'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="create-dialog workspace-theme-dialog" aria-labelledby="theme-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="dialog-heading"><span>Card appearance</span><button type="button" className="quiet-button" aria-label="Close card theme" disabled={busy} onClick={onClose}>×</button></div>
      <h2 id="theme-title">Theme for {workspace.name}</h2>
      <p>Add a little atmosphere with an image across the whole card.</p>
      <div className="workspace-theme-preview">
        {src && <img className="workspace-theme-image" src={src} alt="" style={{ opacity: opacity / 100 }}/>}
        <div className="theme-preview-heading"><strong>{workspace.name}</strong><span>{workspace.description || 'Your workspace'}</span></div>
        <div className="theme-preview-body"><span>Workspace contents</span><p>Files, notes and terminals stay easy to read.</p></div>
      </div>
      <label htmlFor="theme-image">Choose an image</label>
      <input id="theme-image" type="file" autoFocus accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void choose(file); }}/>
      <p className="storage-note">PNG, JPEG, WebP or GIF · up to 2 MB. Saved on this workspace’s machine.</p>
      <label htmlFor="theme-opacity">Image intensity <output>{opacity}%</output></label>
      <input id="theme-opacity" type="range" min={4} max={28} step={1} value={opacity} disabled={busy || !src} onChange={event => setOpacity(Number(event.target.value))}/>
      {loading && <p role="status">Loading image…</p>}
      {(error || draft === undefined && savedImage?.error) && <p className="form-error" role="alert">{error || savedImage?.error}</p>}
      <div className="dialog-buttons">
        <button type="button" disabled={busy || !workspace.theme?.imageId && !src} onClick={() => { setDraft(null); setError(''); }}>Remove image</button>
        <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="primary" type="submit" disabled={busy || loading || !changed || draft === undefined && !!savedImage?.error}>{busy ? 'Saving…' : 'Save theme'}</button>
      </div>
    </form>
  </dialog>;
}
