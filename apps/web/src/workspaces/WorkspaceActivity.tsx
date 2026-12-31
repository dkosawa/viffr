import type { TerminalRecord } from "../../../../packages/sessions/index.ts";
import { activityState } from "../sessions/ActivityIndicator.tsx";

/** Aggregate activity stays visible even when every resource section is collapsed. */
export function WorkspaceActivity({ terminals, offline, loading }: { terminals: readonly TerminalRecord[]; offline: boolean; loading: boolean }) {
  const states = terminals.map(terminal => activityState(terminal));
  const working = states.filter(state => state === "working").length;
  const attention = states.filter(state => state === "attention").length;
  const approvals = terminals.filter(terminal => activityState(terminal) === 'attention' && terminal.activity?.request?.kind === 'approval').length;
  const output = states.filter(state => state === "output").length;
  const unavailable = states.filter(state => state === "unavailable" || state === "unknown").length;
  const state = offline ? "offline" : loading ? "loading" : attention ? "attention" : working ? "working" : output ? "output" : unavailable ? "unknown" : states.includes("starting") ? "loading" : "quiet";
  const moving = !offline && !loading && (working > 0 || output > 0);
  const description = offline ? "Host offline · activity unavailable" : loading ? "Checking activity…" : [
    working ? `${working} working (inferred from console)` : "",
    approvals ? `${approvals} awaiting approval` : "",
    attention > approvals ? `${attention - approvals} need an answer` : "",
    output ? `${output} producing output` : "",
    unavailable ? `${unavailable} with unknown activity` : "",
  ].filter(Boolean).join(" · ") || (states.includes("starting") ? "Terminal starting" : terminals.length ? "Quiet · no recent activity detected; silent work may still be running" : "No sessions running");
  const label = state === 'attention' && approvals === attention ? approvals > 1 ? `${approvals} approvals` : 'Approval needed'
    : state === "working" && working > 1 ? `${working} working` : state === "attention" && attention > 1 ? `${attention} need input`
    : { offline: "Offline", loading: "Connecting", attention: "Needs input", working: "Working", output: "Active", unknown: "Unknown", quiet: "Quiet" }[state];
  return <span className={`workspace-activity workspace-activity-${state}${moving ? " is-active" : ""}`} role="img" aria-label={description}>
    <span className="activity-jewel" aria-hidden="true" data-pulse={moving ? 2400 : state === "attention" ? 1600 : undefined}><span /></span>
    <span className="workspace-activity-label" aria-hidden="true">{label}</span>
    <span className="activity-tooltip" aria-hidden="true">{description}</span>
  </span>;
}
