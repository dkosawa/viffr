export interface RepositoryLink { id: string; name: string; path: string }
export interface RepositoryRemote { name: string; url: string; kind: "fetch" | "push" }
export interface RepositoryStatus { branch: string; changes: { status: string; path: string; oldPath?: string }[]; total: number; truncated: boolean }
export interface RepositoryInspection { remotes: RepositoryRemote[]; status: RepositoryStatus }
/** Config's NUL records contain a key, newline, then the unquoted value. */
export function parseRemotes(raw: string): RepositoryRemote[] {
  return raw.split("\0").filter(Boolean).map(record => {
    const split = record.indexOf("\n"), key = record.slice(0, split), value = record.slice(split + 1);
    const match = /^remote\.(.+)\.(url|pushurl)$/.exec(key);
    if (split < 0 || !match) throw new Error("Invalid Git remote record.");
    let url = value;
    if (value.includes("://")) {
      try { const parsed = new URL(value); parsed.username = ""; parsed.password = ""; parsed.search = ""; parsed.hash = ""; url = parsed.toString(); }
      catch { url = "(unrecognized remote URL)"; }
    }
    return { name: match[1]!, url, kind: match[2] === "pushurl" ? "push" : "fetch" };
  });
}
export function repositoryProjectName(remotes: readonly RepositoryRemote[], fallback: string): string {
  const remote = remotes.find(remote => remote.name === "origin" && remote.kind === "fetch") ?? remotes.find(remote => remote.kind === "fetch");
  const name = remote?.url.replace(/[\\/]+$/, "").split(/[/:\\]/).at(-1)?.replace(/\.git$/i, "");
  if (!name || remote?.url.startsWith("(")) return fallback;
  try { return decodeURIComponent(name); } catch { return name; }
}
export function parseRepositoryStatus(raw: string): RepositoryStatus {
  const records = raw.split("\0"), header = records[0];
  if (!header?.startsWith("## ")) throw new Error("Invalid Git status response.");
  const changes: RepositoryStatus["changes"] = []; let total = 0, index = 1;
  while (index < records.length - 1) {
    const record = records[index++]!;
    if (record.length < 4 || record[2] !== " ") throw new Error("Invalid Git status entry.");
    const status = record.slice(0, 2), path = record.slice(3);
    const oldPath = /[RC]/.test(status) ? records[index++] : undefined;
    if (/[RC]/.test(status) && !oldPath) throw new Error("Incomplete Git rename status.");
    total++;
    if (changes.length < 500) changes.push({ status, path, ...(oldPath ? { oldPath } : {}) });
  }
  if (index !== records.length - 1 || records.at(-1) !== "") throw new Error("Incomplete Git status response.");
  return { branch: header.slice(3), changes, total, truncated: total > changes.length };
}
export interface ToolSettings { enabled: boolean; options: Record<string, boolean | number> }
export interface RepositoryLibrary { version: 1; revision: number; repositories: RepositoryLink[]; tools: Record<string, ToolSettings> }
export interface ToolOption { id: string; title: string; default: boolean | number; choices?: readonly number[] }
export interface RepositoryToolDefinition { id: string; title: string; description: string; options: readonly ToolOption[] }
export const repositoryTools: readonly RepositoryToolDefinition[] = [{ id: "git-history", title: "Git graph",
  description: "Browse commit history, branches, changed files, and read-only diffs.", options: [
    { id: "allBranches", title: "Include all local and remote-tracking branches", default: true },
    { id: "pageSize", title: "Commits per page", default: 100, choices: [50, 100, 200] },
    { id: "sideBySide", title: "Show diffs side by side", default: true },
  ] }];
export function defaultTools(): Record<string, ToolSettings> {
  return Object.fromEntries(repositoryTools.map(tool => [tool.id, { enabled: true, options: Object.fromEntries(tool.options.map(option => [option.id, option.default])) }]));
}
export const defaultRepositoryLibrary = (): RepositoryLibrary => ({ version: 1, revision: 0, repositories: [], tools: defaultTools() });
export function validateTools(value: unknown): Record<string, ToolSettings> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid repository tool settings.");
  const input = value as Record<string, ToolSettings>, result = defaultTools();
  for (const [id, saved] of Object.entries(input)) {
    const definition = repositoryTools.find(tool => tool.id === id);
    if (!definition || !saved || typeof saved.enabled !== "boolean" || !saved.options || typeof saved.options !== "object" || Array.isArray(saved.options)) throw new Error("Unknown or invalid repository tool settings; existing settings were preserved.");
    for (const [key, option] of Object.entries(saved.options)) {
      const spec = definition.options.find(item => item.id === key);
      if (!spec || typeof option !== typeof spec.default || (spec.choices && !spec.choices.includes(option as number))) throw new Error(`Invalid setting for ${definition.title}: ${key}`);
      result[id]!.options[key] = option;
    }
    result[id]!.enabled = saved.enabled;
  }
  return result;
}
export function objectId(value: unknown): string {
  if (typeof value !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) throw new Error("Invalid Git object ID.");
  return value;
}
export interface GitCommit { id: string; parents: string[]; author: string; date: string; subject: string; refs: string; message?: string }
export interface GitHistory { commits: GitCommit[]; tips: string[]; more: boolean }
export interface GitChange { status: string; oldPath: string; path: string; oldId: string; newId: string; oldMode: string; newMode: string }
export interface GitCommitDetail { commit: GitCommit; parent: string | null; changes: GitChange[] }
export interface GitBlob { text?: string; size: number; reason?: string }
export interface GitDiff { change: GitChange; original: GitBlob; modified: GitBlob }

/** NUL framing preserves tabs and newlines in Git paths. */
export function parseRawChanges(raw: string): GitChange[] {
  if (!raw) return [];
  const fields = raw.split("\0"), result: GitChange[] = [];
  let index = 0;
  while (index < fields.length - 1) {
    const match = /^:(\d{6}) (\d{6}) ([a-f0-9]{40}|[a-f0-9]{64}) ([a-f0-9]{40}|[a-f0-9]{64}) ([AMDRCTUXB]\d*)$/.exec(fields[index++]!);
    if (!match) throw new Error("Unsupported Git change record.");
    const oldPath = fields[index++];
    const path = /^[RC]/.test(match[5]!) ? fields[index++] : oldPath;
    if (!oldPath || !path || result.length >= 10000) throw new Error("Invalid or oversized Git change list.");
    result.push({ oldMode: match[1]!, newMode: match[2]!, oldId: match[3]!, newId: match[4]!, status: match[5]!, oldPath, path });
  }
  if (index !== fields.length - 1 || fields.at(-1) !== "") throw new Error("Incomplete Git change list.");
  return result;
}
export function parseCommits(raw: string, message = false): GitCommit[] {
  const fields = raw.split("\0"), width = message ? 7 : 6, result: GitCommit[] = [];
  while (fields.length > 1) {
    if (fields.length < width + 1) throw new Error("Incomplete Git history response.");
    const [id, parents, author, date, subject, refs, body] = fields.splice(0, width);
    result.push({ id: objectId(id!.replace(/^\n/, "")), parents: parents ? parents.split(" ").map(objectId) : [], author: author!, date: date!, subject: subject!, refs: refs!, ...(message ? { message: body! } : {}) });
  }
  if (fields[0]?.trim()) throw new Error("Invalid Git history response.");
  return result;
}
export interface GraphRow { column: number; incoming: boolean; lanes: number; edges: { from: number; to: number; parent: boolean }[] }
export function graphRows(commits: readonly GitCommit[]): GraphRow[] {
  let active: string[] = [];
  return commits.map(commit => {
    const incoming = active.includes(commit.id);
    if (!incoming) active.push(commit.id);
    const before = [...active], column = active.indexOf(commit.id);
    active.splice(column, 1);
    for (const [index, parent] of [...new Set(commit.parents)].entries()) if (!active.includes(parent)) active.splice(Math.min(column + index, active.length), 0, parent);
    const edges = before.flatMap((id, from) => id === commit.id ? [] : [{ from, to: active.indexOf(id), parent: false }]);
    for (const parent of new Set(commit.parents)) edges.push({ from: column, to: active.indexOf(parent), parent: true });
    return { column, incoming, lanes: Math.max(before.length, active.length), edges };
  });
}

/** Tool IDs, not executable commands, identify durable workspace windows. */
export function repositoryWindowId(repoId: string, toolId: string): string { return `repo-tool:${repoId}:${toolId}`; }
export function parseRepositoryWindowId(id: string): { repoId: string; toolId: string } | null {
  const match = /^repo-tool:([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+)$/.exec(id);
  return match ? { repoId: match[1]!, toolId: match[2]! } : null;
}
