import { useEffect, useState } from 'react';
import { defaultDictationConfiguration, defaultHttpMapping, isLoopbackEndpoint, newTranscriptionProfile, transcriptionAdapters, transcriptionPresets } from '../../../../packages/transcription/index.ts';
import type { DictationConfiguration, DictationSettings, HttpTranscriptionMapping, TranscriptionProfile } from '../../../../packages/transcription/index.ts';
import { dictationApi } from '../sessions/dictation-api.ts';
import './voice-settings.css';

/** Dictation: whether it's on, and the provider that turns speech into text. */
export function VoiceSettings({ onSaved }: { onSaved?: (settings: DictationSettings) => void }) {
  const [saved, setSaved] = useState<DictationSettings>();
  const [form, setForm] = useState<DictationConfiguration>(defaultDictationConfiguration);
  const [selected, setSelected] = useState<string | null>(null), [preset, setPreset] = useState('whisper');
  const [keys, setKeys] = useState<Record<string, string>>({}), [options, setOptions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState(''), [reload, setReload] = useState(0);
  function accept(value: DictationSettings) {
    setSaved(value); setForm(value); setSelected(current => value.providers.some(item => item.id === current) ? current : value.activeProviderId ?? value.providers[0]?.id ?? null);
    setKeys({}); setOptions(Object.fromEntries(value.providers.map(item => [item.id, JSON.stringify(item.options, null, 2)])));
  }
  useEffect(() => {
    const controller = new AbortController(); setError('');
    void dictationApi.settings(controller.signal).then(value => { if (!controller.signal.aborted) accept(value); })
      .catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load Voice settings.'); });
    return () => controller.abort();
  }, [reload]);
  const profile = form.providers.find(item => item.id === selected);
  const stored = saved?.providers.find(item => item.id === selected);
  function change(patch: Partial<TranscriptionProfile>) {
    setForm(current => ({ ...current, providers: current.providers.map(item => item.id === selected ? { ...item, ...patch } : item) })); setMessage('');
  }
  function mapping(patch: Partial<HttpTranscriptionMapping>) { if (profile) change({ http: { ...(profile.http ?? defaultHttpMapping), ...patch } }); }
  function add() {
    const profile = newTranscriptionProfile(preset, crypto.randomUUID());
    setForm(current => ({ ...current, activeProviderId: current.activeProviderId ?? profile.id, providers: [...current.providers, profile] }));
    setSelected(profile.id); setOptions(current => ({ ...current, [profile.id]: JSON.stringify(profile.options, null, 2) })); setMessage('');
  }
  return <form className="voice-settings" onChange={() => setMessage('')} onSubmit={async event => {
    event.preventDefault(); if (!saved || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const providers = form.providers.map(item => ({ ...item, options: JSON.parse(options[item.id] || '{}'), ...(Object.hasOwn(keys, item.id) ? { apiKey: keys[item.id]!.trim() } : {}) }));
      const value = await dictationApi.save({ ...form, providers, revision: saved.revision });
      accept(value); onSaved?.(value);
      setMessage('Voice settings saved.');
    } catch (error) { setError(error instanceof SyntaxError ? 'Provider options must be a JSON object.' : error instanceof Error ? error.message : 'Could not save Voice settings.'); }
    finally { setBusy(false); }
  }}>
    <h3>Voice dictation</h3>
    <p>Use built-in Whisper on this computer or choose another provider.</p>
    {saved?.whisperUnavailable && <p className="voice-provider-note">{saved.whisperUnavailable}</p>}
    {!saved && !error && <p role="status">Loading voice settings…</p>}
    {saved && <fieldset disabled={busy}>
      <label className="voice-enable"><input type="checkbox" checked={form.enabled} onChange={event => setForm(value => ({ ...value, enabled: event.target.checked }))}/>Enable voice dictation</label>
      <label>Active provider<select value={form.activeProviderId ?? ''} onChange={event => setForm(value => ({ ...value, activeProviderId: event.target.value || null }))}>
        <option value="">Choose a provider</option>{form.providers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <div className="voice-add"><label>Add provider<select value={preset} onChange={event => setPreset(event.target.value)}>{transcriptionPresets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <button type="button" disabled={form.providers.length >= 16} onClick={add}>Add provider</button></div>
      {form.providers.length > 0 && <label>Edit provider<select value={selected ?? ''} onChange={event => setSelected(event.target.value)}>{form.providers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      {profile && <div className="voice-provider" key={profile.id}>
        <label>Name<input required value={profile.name} onChange={event => change({ name: event.target.value })}/></label>
        {profile.adapter === 'builtin-whisper' ? <p className="voice-provider-note">
          Whisper Base English runs on the Viffr host when you dictate. Audio stays between this browser and the host. No API key or separate service is needed.
        </p> : <>
        <label>Protocol adapter<select value={profile.adapter} onChange={event => {
          const adapter = event.target.value as TranscriptionProfile['adapter'];
          change({ adapter, ...(adapter === 'http' ? { http: profile.http ?? { ...defaultHttpMapping } } : { http: undefined }) });
        }}>{transcriptionAdapters.filter(item => item.id !== 'builtin-whisper').map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <p className="voice-provider-note">{transcriptionAdapters.find(item => item.id === profile.adapter)?.description}</p>
        <label>Endpoint<input type="url" required value={profile.endpoint} onChange={event => change({ endpoint: event.target.value })}/></label>
        <p className="voice-provider-note">{isLoopbackEndpoint(profile.endpoint) ? 'Audio is sent to a service on this Viffr host.' : 'Audio is sent to this configured service. Its privacy policy and usage charges apply.'}</p>
        {profile.endpoint.startsWith('http:') && !isLoopbackEndpoint(profile.endpoint) && <label className="voice-enable"><input type="checkbox" checked={profile.allowInsecureHttp} onChange={event => change({ allowInsecureHttp: event.target.checked })}/>Allow unencrypted HTTP on this trusted network</label>}
        <label>{profile.adapter === 'whisper-cpp' ? 'Model label (loaded by the server)' : 'Model'}<input value={profile.model} onChange={event => change({ model: event.target.value })}/></label>
        <div className="voice-pair"><label>Language<input placeholder="Auto / service default" value={profile.language} onChange={event => change({ language: event.target.value })}/></label>
          <label>Timeout (seconds)<input type="number" min="10" max="600" required value={profile.timeoutSeconds} onChange={event => change({ timeoutSeconds: Number(event.target.value) })}/></label></div>
        <label>Authentication<select value={profile.auth.type} onChange={event => change({ auth: { type: event.target.value as TranscriptionProfile['auth']['type'], ...(event.target.value === 'header' ? { header: 'x-api-key' } : {}) } })}>
          <option value="none">None</option><option value="bearer">Bearer API key</option><option value="token">Token API key</option><option value="header">Custom credential header</option>
        </select></label>
        {profile.auth.type === 'header' && <label>Credential header<input required value={profile.auth.header ?? ''} onChange={event => change({ auth: { ...profile.auth, header: event.target.value } })}/></label>}
        {profile.auth.type !== 'none' && <>
          <label>API key<input type="password" autoComplete="off" spellCheck={false} value={keys[profile.id] ?? ''}
            placeholder={stored?.hasApiKey ? 'Configured · leave unchanged to keep' : 'Enter API key'} onChange={event => setKeys(value => ({ ...value, [profile.id]: event.target.value }))}/></label>
          {stored?.credentialSource === 'environment' && <p>Credentials are supplied by the host environment.</p>}
          {stored?.credentialSource === 'stored' && <button type="button" onClick={() => setKeys(value => ({ ...value, [profile.id]: '' }))}>Clear saved key</button>}
          {Object.hasOwn(keys, profile.id) && keys[profile.id] === '' && stored?.hasApiKey && <p>The saved key will be removed when you save.</p>}
          {stored?.hasApiKey && JSON.stringify([stored.adapter, stored.endpoint, stored.auth]) !== JSON.stringify([profile.adapter, profile.endpoint, profile.auth]) && <p>Changing the adapter, endpoint, or authentication clears the saved key. Enter a replacement if needed.</p>}
        </>}
        {profile.adapter === 'http' && profile.http && <details open><summary>HTTP request and response</summary>
          <label>Request encoding<select value={profile.http.encoding} onChange={event => mapping({ encoding: event.target.value as HttpTranscriptionMapping['encoding'] })}><option value="multipart">Multipart form</option><option value="binary">Raw audio body</option><option value="json-base64">JSON with base64 audio</option></select></label>
          {profile.http.encoding !== 'binary' && <label>Audio field<input required value={profile.http.fileField} onChange={event => mapping({ fileField: event.target.value })}/></label>}
          <div className="voice-pair"><label>Model field<input value={profile.http.modelField} onChange={event => mapping({ modelField: event.target.value })}/></label><label>Language field<input value={profile.http.languageField} onChange={event => mapping({ languageField: event.target.value })}/></label></div>
          <label>MIME type field (optional)<input value={profile.http.mimeField} onChange={event => mapping({ mimeField: event.target.value })}/></label>
          <label>Response format<select value={profile.http.responseFormat} onChange={event => mapping({ responseFormat: event.target.value as 'json' | 'text' })}><option value="json">JSON</option><option value="text">Plain text</option></select></label>
          {profile.http.responseFormat === 'json' && <label>Transcript JSON pointer<input placeholder="/text" value={profile.http.responsePath} onChange={event => mapping({ responsePath: event.target.value })}/></label>}
        </details>}
        <details><summary>Provider options</summary><p>JSON object of text, number, boolean, or flat-list options. Raw audio requests send these as query parameters; other requests send them as body fields.</p>
          <label>Options<textarea spellCheck={false} rows={5} value={options[profile.id] ?? '{}'} onChange={event => setOptions(value => ({ ...value, [profile.id]: event.target.value }))}/></label></details>
        </>}
      </div>}
      <div className="dialog-buttons voice-actions">
        {profile && <button type="button" className="voice-remove" onClick={() => {
          const remaining = form.providers.filter(item => item.id !== profile.id);
          setForm(value => ({ ...value, providers: remaining, enabled: value.activeProviderId === profile.id ? false : value.enabled, activeProviderId: value.activeProviderId === profile.id ? null : value.activeProviderId }));
          setSelected(remaining[0]?.id ?? null); setMessage('Provider removed from this draft. Save to apply.');
        }}>Remove provider</button>}
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save voice settings'}</button>
      </div>
    </fieldset>}
    {message && <p role="status">{message}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {error && <button type="button" disabled={busy} onClick={() => setReload(value => value + 1)}>{saved ? 'Reload settings' : 'Retry loading settings'}</button>}
  </form>;
}
