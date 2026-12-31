import { useEffect, useState } from 'react';
import { workspaceFetch } from '../connections/request.ts';
import { allowsTool, mcpToolGroups } from '../../../../packages/mcp/index.ts';
import type { McpAccess } from '../../../../packages/mcp/index.ts';
import './mcp-settings.css';

export function McpSettings({ workspaceId }: { workspaceId: string | null }) {
  const [access, setAccess] = useState<McpAccess>('full'), [scoped, setScoped] = useState(false);
  const [config, setConfig] = useState(''), [error, setError] = useState(''), [copied, setCopied] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setConfig(''); setError(''); setCopied(false);
    const query = new URLSearchParams({ access, ...(scoped && workspaceId ? { workspaceId } : {}) });
    void workspaceFetch(workspaceId ?? undefined, `/api/mcp/config?${query}`, { headers: { 'x-workspace-client': '1' }, signal: controller.signal })
      .then(async response => { const value = await response.json(); if (!response.ok) throw new Error(value.error ?? 'Restart the updated host to load Viffr MCP configuration.'); return value; })
      .then(value => { if (!controller.signal.aborted) setConfig(JSON.stringify(value, null, 2)); })
      .catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error)); });
    return () => controller.abort();
  }, [workspaceId, access, scoped]);
  const groups = mcpToolGroups.map(group => ({ ...group, tools: group.tools.filter(tool => allowsTool(access, tool.name, tool.readOnly, scoped && !!workspaceId)) }))
    .filter(group => group.tools.length);
  return <section className="mcp-settings"><h3>Viffr MCP</h3>
    <p>Full access can create workspaces, start terminals, set auto-approval, send input, arrange windows and edit notes and viffs. Limiting access to one workspace disables workspace creation.</p>
    <label>Access<select value={access} onChange={event => setAccess(event.target.value as McpAccess)}>
      <option value="full">Full access</option><option value="read-only">Read only</option><option value="notes">Notes only</option><option value="viffs">Viffs only</option>
    </select></label>
    {workspaceId && <label><input type="checkbox" checked={scoped} onChange={event => setScoped(event.target.checked)}/>Limit to this workspace</label>}
    <p>{scoped && workspaceId ? 'This configuration is restricted to this workspace.' : 'This configuration covers all workspaces on this machine. Connected remote hosts can be selected explicitly by the tools.'}</p>
    <p>Add this configuration to a client running on the same machine as the host, then reconnect the client. Keep Viffr running. Replace older terminal or notes MCP entries with this one.</p>
    <textarea aria-label="Viffr MCP configuration" readOnly rows={12} value={config || 'Loading configuration…'}/>
    <button type="button" disabled={!config} onClick={() => { void navigator.clipboard.writeText(config).then(() => setCopied(true)).catch(() => setError('Select the configuration and copy it manually.')); }}>{copied ? 'Copied' : 'Copy Viffr MCP configuration'}</button>
    {error && <p role="alert">{error}</p>}
    <h4>Available tools ({groups.reduce((total, group) => total + group.tools.length, 0)})</h4>
    <p>What an AI can do with the access chosen above. Tools marked “Changes” can change or start something; the rest only look.</p>
    {groups.map(group => <details key={group.title} className="mcp-tools"><summary>{group.title} <small>{group.tools.length}</small></summary>
      <ul>{group.tools.map(tool => <li key={tool.name}><div><code>{tool.name}</code>{!tool.readOnly && <span>Changes</span>}</div><p>{tool.summary}</p></li>)}</ul>
    </details>)}
  </section>;
}
