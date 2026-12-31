import { useEffect, useId, useState } from 'react';
import type { TerminalRecord } from '../../../../packages/sessions/index.ts';
import { taskDuration } from '../../../../packages/session-tasks/index.ts';
import type { TerminalTask } from '../../../../packages/session-tasks/index.ts';
import './session-task.css';

type Phase = TerminalTask['state'] | 'ended' | 'offline';
const phaseLabels: Record<Phase, string> = { working: 'Working', attention: 'Needs you', finished: 'Finished', ended: 'Ended', offline: 'Offline' };
export function taskPhase(terminal: Pick<TerminalRecord, 'state' | 'task'>, offline = false): Phase {
  return offline || terminal.state === 'unavailable' ? 'offline' : terminal.state === 'exited' ? 'ended' : terminal.task!.state;
}

function Elapsed({ task, live }: { task: TerminalTask; live: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live, task.startedAt]);
  if (!live && task.finishedAt === undefined) return null;
  return <span className="task-time" aria-hidden={live || undefined}>{!live && 'in '}{taskDuration((live ? now : task.finishedAt!) - task.startedAt)}</span>;
}
function TaskState({ terminal, offline }: { terminal: TerminalRecord; offline?: boolean }) {
  const phase = taskPhase(terminal, offline), task = terminal.task!;
  return <span className="task-state" data-phase={phase} title="Read from the console, so it can occasionally be wrong.">
    <span role="status">{phaseLabels[phase]}</span> <Elapsed task={task} live={phase === 'working' || phase === 'attention'}/></span>;
}

const closedKey = 'viffr.closedTaskHeaders';
/** Closed headers stay closed in this browser after reopening the terminal or reloading. */
function closedTasks(): [string, string][] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(closedKey) ?? '[]');
    return Array.isArray(saved) ? saved.filter((item): item is [string, string] => Array.isArray(item) && item.length === 2 && item.every(value => typeof value === 'string')) : [];
  } catch { return []; }
}
function closeTask(runtimeId: string, taskId: string) {
  try { localStorage.setItem(closedKey, JSON.stringify([...closedTasks().filter(([id]) => id !== runtimeId), [runtimeId, taskId]].slice(-100))); }
  catch { /* Private browsing: it stays closed until this view is reopened. */ }
}

/** What this session was asked to do. One fixed line, so progress never resizes the terminal. */
export function SessionTaskHeader({ terminal }: { terminal: TerminalRecord }) {
  const { task, runtimeId } = terminal, details = useId();
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(() => closedTasks().find(([id]) => id === runtimeId)?.[1]);
  useEffect(() => { setOpen(false); }, [task?.id]);
  if (!task || closed === task.id) return null;
  return <section className="session-task" aria-label="Current task" onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); }
  }}>
    <button type="button" className="task-line" aria-expanded={open} aria-controls={details} onPointerDown={event => event.preventDefault()}
      title={open ? 'Hide the prompt' : 'Show the prompt'} onClick={() => setOpen(!open)}>
      <TaskState terminal={terminal}/><span className="task-title">{task.title}</span>
    </button>
    <button type="button" className="task-close" aria-label="Close task header" title="Close until your next prompt" onPointerDown={event => event.preventDefault()}
      onClick={() => { closeTask(runtimeId, task.id); setClosed(task.id); }}>×</button>
    <div id={details} className="task-details" hidden={!open} tabIndex={0}>{task.text}</div>
  </section>;
}

/** The same line for a dashboard row. */
export function SessionTaskLine({ terminal, offline }: { terminal: TerminalRecord; offline: boolean }) {
  if (!terminal.task) return null;
  return <small className="session-task-line"><TaskState terminal={terminal} offline={offline}/> <span aria-hidden="true">·</span> {terminal.task.title}</small>;
}
