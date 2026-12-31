import { useState } from 'react';
import { fileExtension } from '../../../../packages/apps/index.ts';
import type { AppPreference } from '../../../../packages/apps/index.ts';
import { fileHandlers } from '../extensions/index.ts';
import { apps } from './registry.ts';
import type { AppPlugin } from './types.ts';
import { useAppRules, useAppSettings } from './useAppSettings.ts';
import './apps.css';

/** What a file app opens without any association, from its handler's rules. */
function builtInFiles(app: AppPlugin) {
  const rules = fileHandlers.get(app.id)?.matches ?? [];
  const named = [...new Set(rules.flatMap(rule => rule.extension ? [rule.extension.toLowerCase()] : []))];
  const general = rules.some(rule => !rule.extension && !rule.mime && rule.kind === 'text') ? 'any text file' : rules.some(rule => !rule.extension && !rule.mime && !rule.kind) ? 'any file' : '';
  return [...named, general].filter(Boolean).join(', ');
}

/** Every app this version supports. Choosing one opens its own page of settings. */
export function AppsSettings({ workspaceId, initialApp }: { workspaceId: string | null; initialApp?: string }) {
  const [selected, setSelected] = useState(initialApp), rules = useAppRules(), state = useAppSettings();
  const app = apps.find(app => app.id === selected);
  if (app) return <AppSettingsPage key={app.id} app={app} workspaceId={workspaceId} onBack={() => setSelected(undefined)}/>;
  return <div className="apps-settings">
    <h3>Apps</h3>
    {state.error && <p className="form-error" role="alert">{state.error}</p>}
    <ul className="apps-settings-list">{apps.map(app => <li key={app.id}><button type="button" className={`apps-settings-app${rules.enabled(app.id) ? '' : ' is-off'}`} onClick={() => setSelected(app.id)}>
      <span className="apps-settings-icon"><app.Icon/></span>
      <span className="apps-settings-copy"><strong>{app.title}</strong><small>{app.description}</small></span>
      <span className="apps-settings-state">{!rules.enabled(app.id) ? 'Off' : rules.grouped(app.id) ? 'Grouped' : 'Flat'}</span><span aria-hidden="true">›</span>
    </button></li>)}</ul>
  </div>;
}

/** One app: on or off, how the sidebar lists it, the file types it opens, and its own options. Kept by this computer's host. */
function AppSettingsPage({ app, workspaceId, onBack }: { app: AppPlugin; workspaceId: string | null; onBack: () => void }) {
  const state = useAppSettings(), rules = useAppRules(), { settings } = state;
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [draft, setDraft] = useState('');
  async function run(change: Parameters<typeof state.save>[0]) {
    setBusy(true); setError('');
    try { await state.save(change); return true; } catch (error) { setError(error instanceof Error ? error.message : String(error)); return false; } finally { setBusy(false); }
  }
  function prefer(patch: AppPreference) {
    const next: AppPreference = { ...settings.apps[app.id], ...patch };
    // A choice equal to the built-in default is removed, so later changes to the default apply.
    if (next.enabled === true) delete next.enabled;
    if (next.grouped === (app.grouped ?? false)) delete next.grouped;
    const { [app.id]: _previous, ...others } = settings.apps;
    void run({ apps: Object.keys(next).length ? { ...others, [app.id]: next } : others });
  }
  async function associate() {
    let extension: string;
    try { extension = fileExtension(draft); } catch (error) { setError(error instanceof Error ? error.message : String(error)); return; }
    if (await run({ associations: { ...settings.associations, [extension]: app.id } })) setDraft('');
  }
  const disabled = !state.loaded || state.unsupported || state.saving || busy, grouped = rules.grouped(app.id);
  const extensions = Object.entries(settings.associations).filter(([, id]) => id === app.id).map(([extension]) => extension).sort();
  const builtIn = app.opensFiles ? builtInFiles(app) : '';
  return <div className="apps-settings">
    <button type="button" className="link-button apps-settings-back" onClick={onBack}>‹ All apps</button>
    <div className="apps-settings-heading"><span className="apps-settings-icon"><app.Icon/></span>
      <span className="apps-settings-copy"><h3>{app.title}</h3><small>{app.description}</small></span>
      <label className="apps-settings-toggle"><input type="checkbox" checked={rules.enabled(app.id)} disabled={disabled} onChange={event => prefer({ enabled: event.target.checked })}/><span>On</span></label>
    </div>
    {state.unsupported && <p role="status">This host can’t save app settings yet. Restart it after updating Viffr.</p>}
    {(error || state.error) && <p className="form-error" role="alert">{error || state.error}</p>}
    <fieldset className="apps-settings-choice" disabled={disabled}><legend>Sidebar and dashboard</legend>
      <label><input type="radio" name={`${app.id}-sidebar`} checked={!grouped} onChange={() => prefer({ grouped: false })}/><span><strong>Flat</strong><small>Each item is its own row.</small></span></label>
      <label><input type="radio" name={`${app.id}-sidebar`} checked={grouped} onChange={() => prefer({ grouped: true })}/><span><strong>Grouped</strong><small>Items share a “{app.title}” heading.</small></span></label>
    </fieldset>
    {app.opensFiles && <div className="apps-settings-files"><h4>File types</h4>
      <ul className="apps-settings-extensions" aria-label={`File extensions ${app.title} opens`}>{extensions.map(extension => <li key={extension}>{extension}
        <button type="button" aria-label={`Stop opening ${extension} files with ${app.title}`} title="Remove" disabled={disabled}
          onClick={() => { const { [extension]: _removed, ...rest } = settings.associations; void run({ associations: rest }); }}>×</button></li>)}
        <li className="apps-settings-add"><form onSubmit={event => { event.preventDefault(); void associate(); }}>
          <input aria-label={`Add a file extension for ${app.title}`} placeholder=".ext" maxLength={80} value={draft} disabled={disabled}
            onChange={event => setDraft(event.target.value)}/><button disabled={disabled || !draft.trim()}>Add</button></form></li>
      </ul>
      {builtIn && <small>Also opens {builtIn} unless another app is chosen for its extension.</small>}
    </div>}
    {app.Settings && <div className="apps-settings-extra"><app.Settings workspaceId={workspaceId}/></div>}
  </div>;
}
