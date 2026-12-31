import { useId } from 'react';
import { TerminalIcon } from './TerminalIcon.tsx';
import type { useSpecialAgents } from './useSpecialAgents.ts';
import './terminal-types.css';

/** Launch-time selection and preview. Preset management belongs in Settings. */
export function SpecialAgentPicker({ library, selectedId, onSelect, disabled }: {
  library: Pick<ReturnType<typeof useSpecialAgents>, 'index' | 'loaded' | 'unsupported' | 'error' | 'refresh'>;
  selectedId: string; onSelect: (id: string) => void; disabled: boolean;
}) {
  const selectId = useId();
  const selected = library.index.agents.find(agent => agent.id === selectedId);
  return <section className="special-agents" aria-label="Special agents">
    <label htmlFor={selectId}>Special agent <span>Optional</span></label>
    <select id={selectId} value={selectedId} disabled={disabled || !library.loaded || library.unsupported} onChange={event => onSelect(event.target.value)}>
      <option value="">None — ordinary terminal</option>
      {library.index.agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
    </select>
    {!library.loaded && <p role="status">Loading special agents…</p>}
    {library.loaded && !library.error && !library.index.agents.length && <p className="storage-note">No special agents yet. Create one in Settings → Workspace tools → Terminals.</p>}
    {selectedId && !selected && library.loaded && <p className="form-error" role="alert">This agent is no longer available. Choose another agent.</p>}
    {selected && <>
      <div className="special-agent-preview"><TerminalIcon icon={selected.icon} label={selected.name}/><span><strong>{selected.name}</strong>{selected.description && <small>{selected.description}</small>}</span></div>
      <details className="special-agent-prompt"><summary>Startup prompt</summary><pre>{selected.prompt}</pre></details>
    </>}
    {library.error && <p className="form-error" role="alert">{library.error}</p>}
    {library.error && !library.unsupported && <button type="button" disabled={disabled} onClick={() => void library.refresh()}>Retry loading agents</button>}
  </section>;
}
