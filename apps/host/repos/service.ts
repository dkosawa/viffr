import { realpath } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import { objectId, parseCommits, parseRawChanges, validateTools, parseRemotes, parseRepositoryStatus, repositoryProjectName } from "../../../packages/repositories/index.ts";
import type { GitBlob, GitCommitDetail, GitDiff, GitHistory, RepositoryLink } from "../../../packages/repositories/index.ts";
import { readGit, GitCommandError } from "../platform/git.ts";
import { RepositoryLibraries } from "./library.ts";

export type GitReader = (cwd: string, args: readonly string[]) => Promise<Buffer>;
const format = "%H%x00%P%x00%an%x00%aI%x00%s%x00%D%x00";
const decoder = () => new TextDecoder("utf-8", { fatal: true });
export class RepositoryService {
  private readonly libraries: RepositoryLibraries;
  private readonly id: string;
  private readonly git: GitReader;
  constructor(root: string, workspaceId: string, git: GitReader = readGit) { this.libraries = new RepositoryLibraries(root); this.id = workspaceId; this.git = git; }
  library() { return this.libraries.load(this.id); }
  private async remotes(path: string) {
    try { return parseRemotes(decoder().decode(await this.git(path, ["config", "--null", "--get-regexp", "^remote\\..*\\.(url|pushurl)$"]))); }
    catch (error) { if (error instanceof GitCommandError && error.code === 1) return []; throw error; }
  }
  async displayLibrary(state = this.library()) {
    const repositories = [...state.repositories];
    for (let start = 0; start < repositories.length; start += 4) {
      await Promise.all(repositories.slice(start, start + 4).map(async (repo, index) => {
        try { repositories[start + index] = { ...repo, name: repositoryProjectName(await this.remotes(repo.path), basename(repo.path) || repo.name) }; }
        catch { /* Keep missing/offline repository links visible under their saved names. */ }
      }));
    }
    return { ...state, repositories };
  }
  async inspect(id: unknown) {
    const repo = this.library().repositories.find(repo => repo.id === id);
    if (!repo) throw new Error("Repository link not found in this workspace.");
    const [remotes, raw] = await Promise.all([this.remotes(repo.path), this.git(repo.path, ["status", "--porcelain=v1", "--branch", "-z", "--untracked-files=normal"])]);
    return { remotes, status: parseRepositoryStatus(decoder().decode(raw)) };
  }
  async link(value: unknown, revision: unknown) {
    if (typeof value !== "string" || !isAbsolute(value) || value.includes("\0") || value.length > 4096) throw new Error("Choose an absolute repository folder path.");
    const selected = await realpath(value);
    const bare = (await this.git(selected, ["rev-parse", "--is-bare-repository"])).toString().trim();
    if (bare === "true") throw new Error("Choose a repository working folder. Bare repositories are not supported yet.");
    const path = await realpath((await this.git(selected, ["rev-parse", "--show-toplevel"])).toString().replace(/\r?\n$/, ""));
    const state = this.library();
    if (state.repositories.some(repo => repo.path === path)) return state;
    if (state.repositories.length >= 100) throw new Error("A workspace can link up to 100 repositories.");
    return this.libraries.save(this.id, { ...state, repositories: [...state.repositories, { id: randomUUID(), name: repositoryProjectName(await this.remotes(path), basename(path) || path), path }] }, revision);
  }
  unlink(id: unknown, revision: unknown) {
    const state = this.library();
    if (typeof id !== "string" || !state.repositories.some(repo => repo.id === id)) throw new Error("Repository link not found.");
    return this.libraries.save(this.id, { ...state, repositories: state.repositories.filter(repo => repo.id !== id) }, revision);
  }
  settings(tools: unknown, revision: unknown) { const state = this.library(); return this.libraries.save(this.id, { ...state, tools: validateTools(tools) }, revision); }
  private repo(id: unknown): RepositoryLink {
    const state = this.library();
    if (!state.tools["git-history"]?.enabled) throw new Error("Git graph is disabled in workspace settings.");
    const repo = state.repositories.find(repo => repo.id === id);
    if (!repo) throw new Error("Repository link not found in this workspace.");
    return repo;
  }
  async history(id: unknown, skip: unknown, roots?: unknown): Promise<GitHistory> {
    const repo = this.repo(id), options = this.library().tools["git-history"]!.options;
    if (!Number.isSafeInteger(skip) || (skip as number) < 0 || (skip as number) > 1000000) throw new Error("Invalid history page.");
    let tips: string[];
    if (roots !== undefined) {
      if (!Array.isArray(roots) || roots.length > 256) throw new Error("Invalid history snapshot.");
      tips = roots.map(objectId);
    } else {
      tips = options.allBranches ? (await this.git(repo.path, ["for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes"])).toString().trim().split("\n").filter(Boolean).map(objectId) : [];
      try { tips.push(objectId((await this.git(repo.path, ["rev-parse", "--verify", "--quiet", "HEAD"])).toString().trim())); }
      catch (error) { if (!(error instanceof GitCommandError) || error.code !== 1) throw error; }
      tips = [...new Set(tips)];
      if (tips.length > 256) throw new Error("This repository has more than 256 branch tips. Disable all-branches history in settings to browse HEAD.");
    }
    if (!tips.length) return { tips, commits: [], more: false };
    const limit = options.pageSize as number;
    const raw = await this.git(repo.path, ["log", "--topo-order", "--no-show-signature", "--decorate=short", `--format=${format}`, `--max-count=${limit + 1}`, `--skip=${skip}`, ...tips, "--"]);
    const commits = parseCommits(decoder().decode(raw));
    return { tips, commits: commits.slice(0, limit), more: commits.length > limit };
  }
  async commit(id: unknown, hash: unknown, parentIndex: unknown = 0): Promise<GitCommitDetail> {
    const repo = this.repo(id), commitId = objectId(hash);
    const commit = parseCommits(decoder().decode(await this.git(repo.path, ["show", "-s", "--no-show-signature", "--decorate=short", `--format=${format}%B%x00`, commitId, "--"])), true)[0];
    if (!commit) throw new Error("Commit not found.");
    if (!Number.isInteger(parentIndex) || (parentIndex as number) < 0 || (parentIndex as number) >= Math.max(1, commit.parents.length)) throw new Error("Invalid merge parent.");
    const parent = commit.parents[parentIndex as number] ?? null;
    const args = ["diff-tree", "--no-commit-id", "--no-ext-diff", "--no-textconv", "--no-abbrev", "--raw", "-r", "-z", "-M", "-l1000", ...(parent ? [parent, commitId] : ["--root", commitId]), "--"];
    return { commit, parent, changes: parseRawChanges(decoder().decode(await this.git(repo.path, args))) };
  }
  private async blob(path: string, id: string, mode: string): Promise<GitBlob> {
    if (/^0+$/.test(id)) return { text: "", size: 0 };
    if (mode === "160000") { const text = `Submodule commit ${id}\n`; return { text, size: text.length }; }
    const size = Number((await this.git(path, ["cat-file", "-s", objectId(id)])).toString().trim());
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("Invalid Git blob size.");
    if (size > 2 * 1024 * 1024) return { size, reason: "File exceeds the 2 MiB diff limit." };
    const bytes = await this.git(path, ["cat-file", "blob", id]);
    if (bytes.includes(0)) return { size, reason: "Binary content has no text diff." };
    try { return { size, text: decoder().decode(bytes) }; }
    catch { return { size, reason: "This file is not UTF-8 text." }; }
  }
  async diff(id: unknown, hash: unknown, parentIndex: unknown, fileIndex: unknown): Promise<GitDiff> {
    const repo = this.repo(id), detail = await this.commit(id, hash, parentIndex);
    if (!Number.isInteger(fileIndex) || (fileIndex as number) < 0 || (fileIndex as number) >= detail.changes.length) throw new Error("Changed file not found.");
    const change = detail.changes[fileIndex as number]!;
    const [original, modified] = await Promise.all([this.blob(repo.path, change.oldId, change.oldMode), this.blob(repo.path, change.newId, change.newMode)]);
    return { change, original, modified };
  }
}
