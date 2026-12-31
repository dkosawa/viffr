import { useEffect, useState } from 'react';
import { MAX_BACKDROP_IMAGE, defaultBackdrop } from '../../../../packages/appearance/index.ts';
import type { Backdrop as BackdropSettings, BackdropScene } from '../../../../packages/appearance/index.ts';
import { Backdrop } from './Backdrop.tsx';
import { hostWorkspaceId, useAppearance } from './useAppearance.ts';
import './appearance.css';

const scenes: { id: Exclude<BackdropScene, 'image'>; title: string }[] = [
  { id: 'aurora', title: 'Aurora' }, { id: 'horizon', title: 'Horizon' }, { id: 'starfield', title: 'Starfield' }, { id: 'circuit', title: 'Circuit' }, { id: 'hexgrid', title: 'Hex grid' }, { id: 'dots', title: 'Dots' }, { id: 'plain', title: 'Plain' },
];

/** Backdrop settings for the dashboard (`workspaceId` null, this computer's host) or one workspace (stored on its host). */
export function AppearanceSettings({ workspaceId }: { workspaceId: string | null }) {
  const own = useAppearance(workspaceId), dashboard = useAppearance(null);
  const key = workspaceId === null ? null : hostWorkspaceId(workspaceId);
  const saved = key === null ? own.settings.dashboard : own.settings.workspaces[key] ?? null;
  const [draft, setDraft] = useState<BackdropSettings | null>(saved);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const savedJson = JSON.stringify(saved);
  // Follow saves made elsewhere until this tab has its own unsaved change.
  const [base, setBase] = useState(savedJson);
  useEffect(() => { if (savedJson !== base && JSON.stringify(draft) === base) { setDraft(saved); setBase(savedJson); } }, [savedJson]);
  const inherits = workspaceId !== null && draft === null;
  const shown = draft ?? dashboard.settings.dashboard;
  const changed = JSON.stringify(draft) !== savedJson;
  const update = (change: Partial<BackdropSettings>) => { setDraft({ ...shown, ...change } as BackdropSettings); setMessage(''); setError(''); };
  async function save() {
    setBusy(true); setError(''); setMessage('');
    try {
      await own.save(workspaceId === null ? { backdrop: draft! } : { workspaceId, backdrop: draft });
      setBase(JSON.stringify(draft)); setMessage('Backdrop saved.');
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  function upload(file: File) {
    const reader = new FileReader();
    reader.onerror = () => setError('The image could not be read.');
    reader.onload = async () => {
      const src = String(reader.result);
      if (src.length > MAX_BACKDROP_IMAGE) { setError('Choose an image under 2 MB.'); return; }
      setBusy(true); setError('');
      try { update({ scene: 'image', imageId: await own.upload(src) }); }
      catch (error) { setError(error instanceof Error ? error.message : String(error)); }
      finally { setBusy(false); }
    };
    reader.readAsDataURL(file);
  }
  const locked = busy || !own.loaded || own.unsupported;
  return <div className="appearance-settings">
    <h3>Backdrop</h3>
    <p>{workspaceId === null ? 'Shown behind the dashboard, and behind every workspace that doesn’t choose its own. Stored on this computer.' : 'Shown behind this workspace’s windows. Stored on the workspace’s machine.'}</p>
    {own.unsupported && <p role="status">This host can’t save backdrops yet. Restart it after updating Viffr.</p>}
    <div className="appearance-preview"><Backdrop backdrop={shown} workspaceId={inherits ? null : workspaceId}/><span>{inherits ? 'Dashboard backdrop' : 'Preview'}</span></div>
    {workspaceId !== null && <label className="appearance-row"><input type="checkbox" checked={inherits} disabled={locked}
      onChange={event => { setDraft(event.target.checked ? null : { ...dashboard.settings.dashboard, ...(dashboard.settings.dashboard.scene === 'image' ? { ...defaultBackdrop() } : {}) }); setMessage(''); }}/>
      <span>Use the dashboard’s backdrop</span></label>}
    <fieldset className="appearance-scenes" disabled={locked || inherits}><legend>Scene</legend>
      {scenes.map(scene => <button type="button" key={scene.id} aria-pressed={shown.scene === scene.id} onClick={() => { const { imageId: _, ...rest } = shown; setDraft({ ...rest, scene: scene.id }); setMessage(''); }}>
        <span className="appearance-thumb"><Backdrop backdrop={{ ...shown, scene: scene.id, imageId: undefined, motion: false }} workspaceId={null}/></span><span>{scene.title}</span>
      </button>)}
      <label className={`appearance-upload${shown.scene === 'image' ? ' is-chosen' : ''}`}><input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) upload(file); }}/>
        <span className="appearance-thumb appearance-thumb-upload">＋</span><span>{shown.scene === 'image' ? 'Your image' : 'Upload image'}</span></label>
    </fieldset>
    <fieldset className="appearance-controls" disabled={locked || inherits}>
      <label className="appearance-row"><span>Accent</span><input type="range" min={0} max={359} value={shown.hue} onChange={event => update({ hue: Number(event.target.value) })}
        style={{ background: 'linear-gradient(90deg,hsl(0 80% 60%),hsl(60 80% 60%),hsl(120 80% 60%),hsl(180 80% 60%),hsl(240 80% 60%),hsl(300 80% 60%),hsl(359 80% 60%))' }}/></label>
      <label className="appearance-row"><span>Dim</span><input type="range" min={0} max={90} step={5} value={shown.dim} onChange={event => update({ dim: Number(event.target.value) })}/><output>{shown.dim}%</output></label>
      <label className="appearance-row"><input type="checkbox" checked={shown.motion} onChange={event => update({ motion: event.target.checked })}/><span>Motion</span></label>
    </fieldset>
    <p className="field-help">Images up to 2 MB. Motion is a slow drift that stops when your system asks for reduced motion.</p>
    {(error || own.error) && <p className="form-error" role="alert">{error || own.error}</p>}
    {message && <p role="status">{message}</p>}
    <div className="dialog-buttons">
      <button type="button" disabled={locked || inherits && saved === null} onClick={() => { setDraft(workspaceId === null ? defaultBackdrop() : null); setMessage(''); }}>{workspaceId === null ? 'Default' : 'Reset'}</button>
      <button type="button" disabled={busy || !changed} onClick={() => { setDraft(saved); setError(''); }}>Revert</button>
      <button type="button" className="primary" disabled={locked || !changed} onClick={() => void save()}>{busy ? 'Saving…' : 'Save backdrop'}</button>
    </div>
  </div>;
}
