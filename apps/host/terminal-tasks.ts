import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { resourceId } from '../../packages/sessions/index.ts';
import type { TerminalActivity } from '../../packages/sessions/index.ts';
import { promptKind, taskText, taskTitle } from '../../packages/session-tasks/index.ts';
import type { TerminalTask } from '../../packages/session-tasks/index.ts';
import { readJson, writeJson } from './storage.ts';

interface SavedTask { version: 1; runtimeId: string; task: TerminalTask | null }
interface Tracked { task: TerminalTask | null; idleSince?: number; sawWork?: boolean }

// "Quiet" already means four seconds without output. A console that keeps repainting
// while idle never becomes quiet, so a missing working indicator eventually counts too.
const QUIET_MS = 2000, UNSEEN_MS = 8000, OUTPUT_MS = 20_000, RESUME_MS = 60_000;

function valid(saved: SavedTask, runtimeId: string) {
  const task = saved.task;
  return saved.version === 1 && saved.runtimeId === runtimeId && (task === null || !!task && typeof task === 'object'
    && [task.id, task.title, task.text].every(value => typeof value === 'string') && Number.isFinite(task.startedAt)
    && (task.finishedAt === undefined || Number.isFinite(task.finishedAt)) && ['working', 'attention', 'finished'].includes(task.state));
}

/** The current task of each AI terminal: its latest real prompt, plus progress read from the console. */
export class TerminalTasks {
  private readonly tracked = new Map<string, Tracked>();
  private readonly root: string;
  constructor(root: string) { this.root = root; }
  private path(runtimeId: string) { return join(this.root, 'runtimes', resourceId(runtimeId), 'task.json'); }
  private load(runtimeId: string): Tracked {
    let entry = this.tracked.get(runtimeId);
    if (!entry) {
      let task: TerminalTask | null = null;
      try {
        const saved = readJson<SavedTask>(this.path(runtimeId));
        if (saved && valid(saved, runtimeId)) task = saved.task;
      } catch { /* A header is a convenience. The next prompt writes a new one. */ }
      this.tracked.set(runtimeId, entry = { task });
    }
    return entry;
  }
  private save(runtimeId: string, entry: Tracked) {
    // Losing a header must never affect input or the session list.
    try { writeJson(this.path(runtimeId), { version: 1, runtimeId, task: entry.task } satisfies SavedTask); } catch { /* Kept in memory. */ }
  }
  submitted(runtimeId: string, prompt: string, now: number) {
    const kind = promptKind(prompt), previous = this.load(runtimeId).task;
    if (kind === 'command' || kind === 'reply' && !previous) return;
    const next: Tracked = { task: kind === 'clear' ? null : {
      id: randomUUID(), startedAt: now, state: 'working',
      ...(kind === 'reply' ? { title: previous!.title, text: previous!.text } : { title: taskTitle(prompt), text: taskText(prompt) }),
    } };
    this.tracked.set(runtimeId, next); this.save(runtimeId, next);
  }
  unfinished(runtimeId: string) { const task = this.load(runtimeId).task; return !!task && task.state !== 'finished'; }
  observe(runtimeId: string, activity: TerminalActivity | undefined, now: number): TerminalTask | undefined {
    const entry = this.load(runtimeId), task = entry.task;
    if (!task) return undefined;
    const state = activity?.state;
    if (state === 'working' || state === 'attention') {
      entry.idleSince = undefined; entry.sawWork = true;
      if (task.state !== state) {
        // Work that starts again long after finishing, such as a background job reporting back, is timed anew.
        const resumed = task.finishedAt !== undefined && now - task.finishedAt > RESUME_MS;
        const { finishedAt: _finishedAt, ...rest } = task;
        entry.task = { ...rest, state, ...(resumed ? { startedAt: now } : {}) };
        this.save(runtimeId, entry);
      }
    } else if (task.state !== 'finished' && (state === 'quiet' || state === 'output' || state === 'exited')) {
      const idleSince = entry.idleSince ??= now;
      const limit = state === 'exited' ? 0 : state === 'output' ? OUTPUT_MS : entry.sawWork ? QUIET_MS : UNSEEN_MS;
      if (now - idleSince >= limit) {
        entry.task = { ...task, state: 'finished', finishedAt: Math.max(task.startedAt, idleSince) };
        this.save(runtimeId, entry);
      } else if (task.state === 'attention') { entry.task = { ...task, state: 'working' }; }
    }
    return entry.task!;
  }
  /** Forget terminals that no longer exist. Their files go with the runtime directory. */
  retain(runtimeIds: ReadonlySet<string>) { for (const id of this.tracked.keys()) if (!runtimeIds.has(id)) this.tracked.delete(id); }
}
