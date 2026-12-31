import type { TerminalRecord } from "../../../../packages/sessions/index.ts";

export const activityLabels = { working: "Working", attention: "Needs input", output: "Output", quiet: "Quiet", unknown: "Unknown", starting: "Starting", exited: "Exited", unavailable: "Offline" };
export function activityState(terminal: TerminalRecord, stale = false) {
  return stale ? "unknown" : terminal.state !== "running" ? terminal.state : terminal.activity?.state ?? "unknown";
}
export function ActivityIndicator({ terminal, stale = false }: { terminal: TerminalRecord; stale?: boolean }) {
  const state = activityState(terminal, stale);
  const descriptions = {
    working: "Work inferred from the AI console’s interrupt status. This is not a provider-confirmed turn event.",
    attention: "An approval prompt was detected in the AI console. Open it to review.",
    output: "Recent terminal output; this alone does not confirm AI work.",
    quiet: "No recognized working indicator or recent output. The process is open; silent work may still be in progress.",
    unknown: stale ? "Host connection lost; the last known session list is shown." : "Activity information is not available yet.",
    starting: "The terminal is starting.", exited: "The terminal process has ended.", unavailable: "The terminal runtime cannot be reached.",
  };
  return <span className={`activity-indicator activity-${state}`} title={descriptions[state]}><span className="activity-light" aria-hidden="true" data-pulse={state === "working" || state === "output" ? 1400 : undefined} />{activityLabels[state]}{state === "working" && <span className="sr-only"> (inferred from console)</span>}</span>;
}

export function SessionsIcon() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="18" height="15" rx="3" /><path d="M7 3h10M7 11l3 3-3 3m6 0h4" /></svg>;
}
