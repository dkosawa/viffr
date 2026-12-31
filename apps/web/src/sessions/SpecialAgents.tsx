import { useState } from 'react';
import { MAX_SPECIAL_AGENTS, MAX_STARTUP_INPUT, parseSpecialAgent } from '../../../../packages/sessions/index.ts';
import type { SpecialAgent, SpecialAgentList } from '../../../../packages/sessions/index.ts';
import { IconPicker } from './IconPicker.tsx';
import { TerminalIcon } from './TerminalIcon.tsx';
import { useSpecialAgents } from './useSpecialAgents.ts';
import './terminal-types.css';

const blank = (): SpecialAgent => ({ id: crypto.randomUUID(), name: '', description: '', icon: { kind: 'glyph', glyph: 'robot' }, prompt: '' });
const analyst = (): SpecialAgent => ({ ...blank(), name: 'Financial analyst', icon: { kind: 'text', text: '📊' },
  description: 'Research stocks, compare businesses, and assess valuation and risk.',
  prompt: 'Act as my financial research analyst. Ask which stocks or sectors I want to research, my time horizon, and the questions I want answered.\n\nUse current primary sources when available, including company filings and earnings reports. Cite sources and dates. Analyze the business, financial performance, valuation, competition, catalysts, and risks. Separate facts from assumptions, identify missing data, and present bull, base, and bear scenarios. Compare companies consistently. Do not invent prices or financial figures, and do not place trades.' });

/** Create, edit and remove reusable agents from Settings → Special agents. */
export function SpecialAgents({ workspaceId }: { workspaceId: string | null }) {
  const library = useSpecialAgents(workspaceId);
  const [editing, setEditing] = useState<{ agent: SpecialAgent; base: SpecialAgentList; isNew: boolean } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const start = (agent: SpecialAgent, isNew: boolean) => { setError(''); setEditing({ agent, base: library.index, isNew }); };
  const close = () => { setEditing(null); setError(''); };
  async function save(agents: SpecialAgent[], revision: number) {
    setBusy(true); setError('');
    try { await library.save(agents, revision); return true; }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); return false; }
    finally { setBusy(false); }
  }
  if (editing) return <SpecialAgentEditor key={editing.agent.id} initial={editing.agent} busy={busy} error={error} onCancel={close} onSave={async agent => {
    const agents = editing.isNew ? [...editing.base.agents, agent] : editing.base.agents.map(item => item.id === agent.id ? agent : item);
    if (await save(agents, editing.base.revision)) close();
  }}/>;
  return <section className="special-agents" aria-label="Special agents">
    <h3>Special agents</h3>
    <p className="storage-note">Save a name, icon, and instructions, then start the agent with any configured AI console. Shared by workspaces on this machine.</p>
    {!library.loaded && <p role="status">Loading special agents…</p>}
    <ul className="terminal-type-list">{library.index.agents.map(agent => <li key={agent.id}>
      <TerminalIcon icon={agent.icon} label={agent.name}/><span className="terminal-type-copy"><strong>{agent.name}</strong><small>{agent.description || 'Reusable startup prompt'}</small></span>
      <span className="terminal-type-actions"><button type="button" disabled={busy} onClick={() => start(agent, false)}>Edit</button>
        <button type="button" className="danger" disabled={busy} onClick={() => { if (window.confirm(`Remove ${agent.name}? Existing terminals keep running.`)) void save(library.index.agents.filter(item => item.id !== agent.id), library.index.revision); }}>Remove</button></span>
    </li>)}</ul>
    {(error || library.error) && <p className="form-error" role="alert">{error || library.error}</p>}
    {library.error && !library.unsupported && <button type="button" disabled={busy} onClick={() => void library.refresh()}>Retry loading agents</button>}
    <div className="special-agent-actions">
      <button type="button" disabled={busy || !library.loaded || !!library.error || library.index.agents.length >= MAX_SPECIAL_AGENTS} onClick={() => start(blank(), true)}>New special agent</button>
      {!library.index.agents.length && <button type="button" disabled={busy || !library.loaded || !!library.error} onClick={() => start(analyst(), true)}>Use financial analyst example</button>}
    </div>
  </section>;
}
function SpecialAgentEditor({ initial, busy, error, onSave, onCancel }: {
  initial: SpecialAgent; busy: boolean; error: string; onSave: (agent: SpecialAgent) => Promise<void>; onCancel: () => void;
}) {
  const [agent, setAgent] = useState(initial), [problem, setProblem] = useState('');
  const set = (change: Partial<SpecialAgent>) => { setAgent(current => ({ ...current, ...change })); setProblem(''); };
  return <fieldset className="special-agent-editor terminal-type-editor" disabled={busy} onKeyDown={event => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
  }}><legend>Special agent</legend>
    <label><span>Name</span><input autoFocus maxLength={80} value={agent.name} onChange={event => set({ name: event.target.value })} placeholder="Financial analyst"/></label>
    <IconPicker icon={agent.icon} profile="shell" name={agent.name} disabled={busy} onChange={icon => set({ icon })} onProblem={setProblem}/>
    <label><span>Description <small>Optional</small></span><input maxLength={500} value={agent.description} onChange={event => set({ description: event.target.value })} placeholder="What this agent helps you do"/></label>
    <label className="stacked"><span>Startup prompt</span><textarea rows={8} maxLength={MAX_STARTUP_INPUT} value={agent.prompt} onChange={event => set({ prompt: event.target.value })} placeholder="Define the agent’s role, tasks, preferred sources, and output format…"/></label>
    <p className="field-help">Sent as one prompt when you start this agent. You choose the AI terminal each time you launch it.</p>
    {(problem || error) && <p className="form-error" role="alert">{problem || error}</p>}
    <div className="dialog-buttons"><button type="button" onClick={onCancel}>Cancel edit</button><button type="button" className="primary" onClick={() => {
      try { void onSave(parseSpecialAgent(agent)); } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
    }}>{busy ? 'Saving…' : 'Save agent'}</button></div>
  </fieldset>;
}
