import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { isAiTerminalType } from "../../../../packages/sessions/index.ts";
import { SpecialAgentPicker } from "./SpecialAgentPicker.tsx";
import { useSpecialAgents } from "./useSpecialAgents.ts";
import type { TerminalRecord, TerminalTypeView } from "../../../../packages/sessions/index.ts";
import { sessionApi } from "./api.ts";
import { TerminalIcon } from "./TerminalIcon.tsx";
import { useTerminalTypes } from "./useTerminalTypes.ts";

export function CreateTerminalDialog({ workspaceId, workspaceName, onCreated, onClose, onConfigure }: {
  workspaceId: string; workspaceName: string; onCreated: (terminal: TerminalRecord) => void; onClose: () => void;
  /** Opens the Terminal app’s settings, where types are added and edited. */
  onConfigure?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const types = useTerminalTypes(workspaceId);
  const agents = useSpecialAgents(workspaceId);
  const [agentId, setAgentId] = useState("");
  const agent = agents.index.agents.find(item => item.id === agentId);
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<{ fingerprint: string; id: string } | null>(null);
  useEffect(() => {
    const element = dialog.current; element?.showModal(); void types.refresh();
    return () => element?.close();
  }, [workspaceId]);
  const choices = types.index.types.filter(type => !agentId || isAiTerminalType(type));
  const available = choices.filter(type => type.available);
  const startable = (type: TerminalTypeView) => type.available || !!type.setup;
  const selected = choices.find(type => type.id === chosen && startable(type)) ?? available[0] ?? choices.find(startable);
  const installing = !!selected && !selected.available;
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy || !selected || (agentId && (!agent || agents.error || types.unsupported))) return;
    setBusy(true); setError(null);
    // Hosts that predate configurable types ignore `typeId` and launch the matching profile.
    const input = { workspaceId, workspaceName, name: name.trim() || (installing ? undefined : agent?.name) || selected.name, profile: selected.profile,
      ...(types.unsupported ? {} : { typeId: selected.id }), ...(installing ? { setup: true as const } : agent ? { specialAgentId: agent.id } : {}) };
    const fingerprint = JSON.stringify(input);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
    try { const terminal = await sessionApi.create({ ...input, requestId: request.current.id }); onCreated(terminal); onClose(); }
    catch (error) {
      setError(error instanceof Error ? error.message : "Could not create terminal");
      void types.refresh(); // The host may have just found that a program doesn't run.
    }
    finally { setBusy(false); }
  }
  return <dialog className="create-dialog" ref={dialog} aria-labelledby="terminal-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => void submit(event)}><div className="dialog-heading"><span className="workspace-glyph">›_</span><button type="button" className="quiet-button" disabled={busy} aria-label="Close terminal creation" onClick={onClose}>×</button></div>
      <h2 id="terminal-title">Add terminal</h2><p>Open a shell or an AI console in {workspaceName}.</p>
      <SpecialAgentPicker library={agents} disabled={busy} selectedId={agentId} onSelect={id => { setAgentId(id); setChosen(null); }}/>
      <label>Terminal type {onConfigure && <button type="button" className="link-button" disabled={busy} onClick={() => { onClose(); onConfigure(); }}>Manage types</button>}</label>
      <div className="profile-options">{choices.map(type => <button type="button" key={type.id} className={selected?.id === type.id ? "profile-option chosen" : "profile-option"} disabled={!startable(type) || busy}
        aria-pressed={selected?.id === type.id} title={type.reason ?? [type.resolvedCommand, ...type.args].filter(Boolean).join(" ")} onClick={() => setChosen(type.id)}>
        <span aria-hidden="true"><TerminalIcon profile={type.profile} icon={type.icon} label={type.name} /></span><span>{type.name}</span>{!type.available && <small>{type.setup ? "Set up" : "Unavailable"}</small>}
      </button>)}</div>
      {!types.loaded && <p className="storage-note">Loading terminal types…</p>}
      {installing && <p className="storage-note" role="status">{selected.reason?.includes("doesn’t run") ? selected.reason : `${selected.name} isn’t installed on this host yet.`} Viffr will open a terminal with an Install button and the steps to sign in.{agent && ` Once you’re signed in, start ${agent.name} again.`}</p>}
      {!installing && !agentId && selected?.startupInput && <p className="storage-note">Starts by typing its startup prompt{selected.submitStartupInput ? " and pressing Enter" : ""}. The new window watches until it has been sent.</p>}
      {agent && !installing && <p className="storage-note">Starts with {agent.name}’s prompt as one submission, replacing the terminal type’s startup prompt.</p>}
      {agentId && types.loaded && !selected && <p className="form-error" role="alert">No AI consoles are available on this host. Install an AI tool or enable AI console in Manage types.</p>}
      {agentId && types.unsupported && <p className="form-error" role="alert">Update this host to choose an AI terminal for a special agent.</p>}
      <label htmlFor="terminal-name">Terminal name <span>Optional</span></label><input id="terminal-name" autoFocus maxLength={80} placeholder={(installing ? undefined : agent?.name) ?? selected?.name ?? "Terminal"} value={name} disabled={busy} onChange={event => setName(event.target.value)} />
      <p className="storage-note">Runs on this host in the workspace’s directory. Closing the view leaves it running. AI tools use their existing sign-in and permissions.</p>
      {(error || types.error) && <p className="form-error" role="alert">{error || types.error}</p>}
      <div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !selected || !!(agentId && (!agent || agents.error || types.unsupported))}>{busy ? "Starting…" : installing ? `Set up ${selected.name}` : agentId ? "Start agent" : "Start terminal"}</button></div>
    </form>
  </dialog>;
}
