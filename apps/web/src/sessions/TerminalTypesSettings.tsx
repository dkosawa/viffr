import { useState } from 'react';
import { builtInTerminals, TERMINAL_PROFILES, isAiTerminalType, MAX_STARTUP_INPUT, defaultTerminalGraphs, formatArguments, parseArguments, parseTerminalType, terminalGraphs } from '../../../../packages/sessions/index.ts';
import type { TerminalProfile, TerminalType, TerminalTypeView } from '../../../../packages/sessions/index.ts';
import { TerminalIcon } from './TerminalIcon.tsx';
import { useTerminalTypes } from './useTerminalTypes.ts';
import './terminal-types.css';
import { IconPicker } from './IconPicker.tsx';

const profiles = TERMINAL_PROFILES.map(id => ({
  id, title: id === 'shell' ? 'None (plain terminal)' : `${builtInTerminals[id].name} screen`,
}));
function newId(name: string, taken: readonly TerminalType[]) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'terminal';
  let id = base, suffix = 2;
  while (taken.some(type => type.id === id)) id = `${base}-${suffix++}`;
  return id;
}
const blank = (): TerminalType => ({ id: '', name: '', command: '', args: [], profile: 'shell', icon: { kind: 'glyph', glyph: 'shell' }, startupInput: '', submitStartupInput: true, graphs: defaultTerminalGraphs() });
const graphOptions = [['cpu', 'CPU'], ['memory', 'Memory'], ['tokens', 'AI tokens']] as const;
const graphSummary = (type: TerminalType) => { const shown = graphOptions.filter(([key]) => terminalGraphs(type)[key]).map(([, title]) => title); return shown.length ? shown.join(', ') : 'no graphs'; };

/** Terminal types belong to a host and are shared by every workspace on it. `null` edits this computer's host. */
export function TerminalTypesSettings({ workspaceId }: { workspaceId: string | null }) {
  const types = useTerminalTypes(workspaceId);
  const [editing, setEditing] = useState<{ type: TerminalType; isNew: boolean } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const list = types.index.types;
  async function save(change: Parameters<typeof types.save>[0]) {
    setBusy(true); setError('');
    try { await types.save(change); return true; }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); return false; }
    finally { setBusy(false); }
  }
  const strip = ({ available: _a, reason: _r, resolvedCommand: _c, ...type }: TerminalTypeView): TerminalType => type;
  const replace = (next: TerminalType[]) => save({ types: next });
  if (editing) return <TerminalTypeEditor initial={editing.type} isNew={editing.isNew} busy={busy} error={error} onCancel={() => { setEditing(null); setError(''); }}
    onSave={async type => {
      const others = list.map(strip);
      const next = editing.isNew ? [...others, { ...type, id: newId(type.name, others) }] : others.map(item => item.id === type.id ? type : item);
      if (await replace(next)) setEditing(null);
    }}/>;
  return <div className="terminal-types">
    <h3>Terminal types</h3>
    <p>Choices in <strong>Add terminal</strong>. They belong to {workspaceId ? 'this workspace’s machine' : 'this computer'} and are shared by all of its workspaces. Each one starts a program in the workspace folder, with no shell in between.</p>
    {types.unsupported && <p role="status">This host can’t change terminal types yet. Restart it after updating Viffr; until then it offers Shell, Codex and Claude Code.</p>}
    {!types.loaded && <p>Loading terminal types…</p>}
    <ul className="terminal-type-list">{list.map((type, index) => <li key={type.id}>
      <TerminalIcon profile={type.profile} icon={type.icon} label={type.name}/>
      <span className="terminal-type-copy"><strong>{type.name}</strong>
        <small title={type.reason}>{type.command ? [type.command, formatArguments(type.args)].filter(Boolean).join(' ') : `Default shell${type.resolvedCommand ? ` (${type.resolvedCommand.split(/[\\/]/).at(-1)})` : ''}${type.args.length ? ` ${formatArguments(type.args)}` : ''}`}
          {!type.available && ' · not found on this host'}{type.startupInput && ' · startup prompt'}{` · ${graphSummary(type)}`}</small></span>
      <span className="terminal-type-actions">
        <button type="button" aria-label={`Move ${type.name} up`} title="Move up" disabled={busy || types.unsupported || index === 0} onClick={() => { const next = list.map(strip); [next[index - 1], next[index]] = [next[index]!, next[index - 1]!]; void replace(next); }}>↑</button>
        <button type="button" aria-label={`Move ${type.name} down`} title="Move down" disabled={busy || types.unsupported || index === list.length - 1} onClick={() => { const next = list.map(strip); [next[index], next[index + 1]] = [next[index + 1]!, next[index]!]; void replace(next); }}>↓</button>
        <button type="button" disabled={busy || types.unsupported} onClick={() => setEditing({ type: strip(type), isNew: false })}>Edit</button>
        <button type="button" className="danger" disabled={busy || types.unsupported || list.length === 1} title={list.length === 1 ? 'Keep at least one type' : undefined}
          onClick={() => { if (window.confirm(`Remove the ${type.name} terminal type? Running terminals keep running.`)) void replace(list.filter(item => item.id !== type.id).map(strip)); }}>Remove</button>
      </span>
    </li>)}</ul>
    {error && <p className="form-error" role="alert">{error}</p>}
    {types.error && <p className="form-error" role="alert">{types.error}</p>}
    <div className="dialog-buttons terminal-type-buttons">
      <button type="button" disabled={busy || types.unsupported || !types.loaded} onClick={() => { if (window.confirm('Replace every terminal type with the host’s built-in defaults? Running terminals keep running.')) void save({ reset: true }); }}>Restore defaults</button>
      <button type="button" className="primary" disabled={busy || types.unsupported || !types.loaded} onClick={() => setEditing({ type: blank(), isNew: true })}>Add terminal type</button>
    </div>
  </div>;
}

function TerminalTypeEditor({ initial, isNew, busy, error, onSave, onCancel }: {
  initial: TerminalType; isNew: boolean; busy: boolean; error: string; onSave: (type: TerminalType) => Promise<void>; onCancel: () => void;
}) {
  const [type, setType] = useState<TerminalType>(() => ({ ...initial, graphs: terminalGraphs(initial) })), [argsLine, setArgsLine] = useState(formatArguments(initial.args)), [problem, setProblem] = useState('');
  const set = (change: Partial<TerminalType>) => { setType(current => ({ ...current, ...change })); setProblem(''); };
  return <form className="terminal-type-editor" onSubmit={event => {
    event.preventDefault();
    try { const parsed = parseTerminalType({ ...type, id: type.id || 'new', args: parseArguments(argsLine) }); void onSave({ ...parsed, id: type.id }); }
    catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  }}>
    <h3>{isNew ? 'Add terminal type' : `Edit ${initial.name}`}</h3>
    <label><span>Name</span><input required maxLength={80} value={type.name} disabled={busy} onChange={event => set({ name: event.target.value })} placeholder="Zsh, Aider, Python…"/></label>
    <IconPicker icon={type.icon} profile={type.profile} name={type.name} disabled={busy} onChange={icon => set({ icon })} onProblem={setProblem}/>
    <label><span>Command</span><input value={type.command} disabled={busy} onChange={event => set({ command: event.target.value })} placeholder="Empty: the host’s default shell" spellCheck={false}/></label>
    <p className="field-help">Enter a program on the host’s PATH or in ~/.local/bin (such as <code>codex</code>, <code>claude</code>, <code>agy</code> or <code>grok</code>), or an absolute path. Viffr runs it directly.</p>
    <label><span>Arguments</span><input value={argsLine} disabled={busy} onChange={event => { setArgsLine(event.target.value); setProblem(''); }} placeholder="-l   or   --model gpt-5" spellCheck={false}/></label>
    <p className="field-help">Separated by spaces; quote an argument that contains spaces. No variables or wildcards are expanded.</p>
    <label><span>Activity detection</span><select value={type.profile} disabled={busy} onChange={event => set({ profile: event.target.value as TerminalProfile })}>
      {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.title}</option>)}</select></label>
    <p className="field-help">Which AI console to read for <em>Working</em>, <em>Needs input</em> and last prompts. Choose None for shells and other programs.</p>
    <label className="checkbox"><input type="checkbox" checked={isAiTerminalType(type)} disabled={busy || !type.command.trim()} onChange={event => set({ aiConsole: event.target.checked })}/><span>AI console — allow special agents</span></label>
    <p className="field-help">Enable for custom AI tools that accept pasted prompts. Activity detection can remain None.</p>
    <fieldset className="graph-choice" disabled={busy}><legend>Dashboard graphs</legend>
      {graphOptions.map(([key, title]) => <label key={key} className="checkbox"><input type="checkbox" checked={type.graphs![key]} onChange={event => set({ graphs: { ...type.graphs!, [key]: event.target.checked } })}/><span>{title}</span></label>)}
    </fieldset>
    <p className="field-help">Shown under each of this type’s terminals on dashboard cards. CPU and memory need a Linux host. AI token counts appear only when the provider reports them reliably; no current CLI does.</p>
    <label className="stacked"><span>Startup prompt <small>Optional</small></span>
      <textarea rows={4} maxLength={MAX_STARTUP_INPUT} value={type.startupInput} disabled={busy} onChange={event => set({ startupInput: event.target.value })}
        placeholder="Typed into the terminal once the program is ready, e.g. “Read AGENTS.md and summarize the open tasks.”"/></label>
    <label className="checkbox"><input type="checkbox" checked={type.submitStartupInput} disabled={busy} onChange={event => set({ submitStartupInput: event.target.checked })}/><span>Press Enter after typing it</span></label>
    <p className="field-help">Each line break is typed as Enter. The host waits until the program has drawn its screen and gone quiet (at most 20 seconds), so a new window shows <em>Viewing</em> until the prompt is sent.</p>
    {(problem || error) && <p className="form-error" role="alert">{problem || error}</p>}
    <div className="dialog-buttons"><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Add type' : 'Save type'}</button></div>
  </form>;
}
