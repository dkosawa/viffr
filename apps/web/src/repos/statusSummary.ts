import type { RepositoryStatus } from "../../../../packages/repositories/index.ts";

export function repositoryStatusSummary(status: RepositoryStatus) {
  const unborn = /^(?:No commits yet on |Initial commit on )/.test(status.branch);
  const branch = status.branch.replace(/^(?:No commits yet on |Initial commit on )/, "");
  const tracking = branch.indexOf("...");
  const name = branch.startsWith("HEAD (") ? "Detached HEAD" : tracking < 0 ? branch : branch.slice(0, tracking);
  const ahead = /\bahead (\d+)/.exec(branch)?.[1], behind = /\bbehind (\d+)/.exec(branch)?.[1];
  const conflicts = status.changes.some(change => /U/.test(change.status) || ["AA", "DD"].includes(change.status));
  const pieces = [name];
  if (unborn) pieces.push("No commits");
  pieces.push(status.total ? `${status.total} change${status.total === 1 ? "" : "s"}` : "Clean");
  if (conflicts) pieces.push("Conflicts");
  if (ahead || behind) pieces.push([ahead && `↑${ahead}`, behind && `↓${behind}`].filter(Boolean).join(" "));
  if (branch.endsWith("[gone]")) pieces.push("Upstream gone");
  else if (!unborn && tracking < 0 && name !== "Detached HEAD") pieces.push("No upstream");
  return { text: pieces.join(" · "), tone: conflicts ? "conflict" : status.total || ahead || behind ? "changed" : "clean",
    tooltip: `${status.branch}\n${status.total} changed entries${conflicts ? " · Merge conflicts present" : ""}\n↑ ahead / ↓ behind: local tracking data; no fetch performed.` };
}
