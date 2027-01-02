import { useEffect, useState } from 'react';
import { sessionApi } from '../sessions/api.ts';

type HostInfo = Awaited<ReturnType<typeof sessionApi.versions>>;
type Desktop = { desktop: string; electron: string };

export function AboutSettings() {
  const [host, setHost] = useState<HostInfo>();
  const [error, setError] = useState('');
  const [copy, setCopy] = useState('');
  const client = (window as Window & { viffrVersions?: Desktop }).viffrVersions;
  useEffect(() => {
    const abort = new AbortController();
    sessionApi.versions(abort.signal).then(setHost, () => {
      if (!abort.signal.aborted) setError('Unable to read versions. Reopen About to try again.');
    });
    return () => abort.abort();
  }, []);
  const v = host?.versions;
  const service = v?.service ?? (v?.source ? `${v.source} (source build)` : 'Version unavailable');
  const rows = [
    ['Viffr Service', host ? service : error ? 'Unavailable' : 'Checking…'],
    ['Viffr Desktop', client?.desktop ?? (/Electron\//.test(navigator.userAgent) ? 'Version unavailable' : 'Using a browser')],
  ];
  if (v) {
    if (v.build) rows.push(['Service build', v.build]);
    if (v.launcher) rows.push(['Viffr launcher', v.launcher]);
    rows.push(['Service host', `${v.platform} · ${v.arch}`], ['Node.js', v.node],
      ['Terminal runtime', [v.runtime, v.runtimeVersion, v.runtimeBuild].filter(Boolean).join(' · ')]);
    if (v.model) rows.push(['Whisper', v.whisper ?? 'Version unavailable'], ['Speech model', v.model]);
  }
  if (client?.electron) rows.push(['Electron', client.electron]);
  const tools = (host?.profiles ?? []).filter(p => p.id !== 'shell' && p.available)
    .map(p => [p.title, p.version ?? 'Version unavailable']);
  async function copyVersions() {
    const text = [...rows, ...tools].map(pair => pair.join('  ')).join('\n');
    try { await navigator.clipboard.writeText(text); setCopy('Copied'); }
    catch { setCopy('Select the version text below to copy it manually.'); }
  }
  const list = (items: string[][]) => <dl className="version-list">{items.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
  return <section className="about-settings">
    <h3>About Viffr</h3>
    <p>Viffr Service provides this dashboard. Desktop opens it in a dedicated window.</p>
    {client && v?.platform === 'win32' && <p>To choose when this PC starts Viffr, press <kbd>Alt</kbd> in Desktop and select <b>Viffr → Windows startup</b>.</p>}
    {error && <p role="alert">{error}</p>}
    {client?.desktop && v?.service && client.desktop !== v.service &&
      <p className="version-difference">Desktop and the service are running different releases.</p>}
    {host && !v && <p>This service does not report its version.</p>}
    <button className="quiet-button" disabled={!host} onClick={copyVersions}>Copy versions</button>
    <span role="status">{copy}</span>
    {list(rows)}
    {tools.length > 0 && <><h3>AI tools</h3><p>Viffr checks versions when you launch these tools. Already running sessions can use earlier versions.</p>{list(tools)}</>}
  </section>;
}
