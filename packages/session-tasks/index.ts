/** What an AI session was last asked to do, and how far its console suggests it has got. */
export interface TerminalTask {
  /** Changes with every submitted prompt, so a header closed for one prompt returns with the next. */
  id: string;
  title: string;
  /** The beginning of the prompt, for the expanded header. */
  text: string;
  /** Host clock, in epoch milliseconds. */
  startedAt: number; finishedAt?: number;
  /** Inferred from the console, like TerminalActivity. Never a provider-confirmed turn event. */
  state: 'working' | 'attention' | 'finished';
}
export const MAX_TASK_TITLE = 140, MAX_TASK_TEXT = 1000;

const clip = (text: string, limit: number) => {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1), space = cut.lastIndexOf(' ');
  return (space > limit * .6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/u, '').replace(/[\ud800-\udbff]$/, '') + '…';
};
const opening = /^(?:(?:ok|okay|yes|yeah|yep|sure|great|cool|perfect|so|well|um|uh|hey|hi|hello|alright|all right|please|thanks|thank you)\b[\s,.!]*|(?:can|could|would|will) you (?:please )?(?=\w))/i;

/** A short, one-line version of a prompt. It only trims; nothing is sent to an AI. */
export function taskTitle(prompt: string): string {
  const text = prompt.replace(/\s+/g, ' ').trim();
  let start = text;
  for (let match = opening.exec(start); match; match = opening.exec(start)) start = start.slice(match[0].length);
  // Dots inside names and versions (server.ts, 1.2) do not end a sentence.
  const sentences = (start || text).split(/(?<=[.!?])\s+/);
  let title = sentences.shift()!;
  while (title.length < 24 && sentences.length) title += ' ' + sentences.shift();
  title = clip(title.replace(/[.\s]+$/, ''), MAX_TASK_TITLE);
  return title.charAt(0).toUpperCase() + title.slice(1);
}

const replies = new Set(('yes yeah yep y ok okay sure proceed continue go ahead do it that this please thanks thank you great good '
  + 'sounds looks perfect no nope n done approved confirm confirmed keep going right correct fine cool now and so lets let us 1 2 3 4 5').split(' '));
/** What a submitted line means for the current task. A short reply continues it; a bare slash command leaves it alone. */
export function promptKind(prompt: string): 'task' | 'reply' | 'command' | 'clear' {
  const text = prompt.trim();
  if (/^\/(?:clear|new|reset)$/i.test(text)) return 'clear';
  if (/^\/[\w:-]+$/.test(text)) return 'command';
  // The highlighted row of a menu, such as "2. Allow for this session".
  if (/^\d+\. [^\n]*$/.test(text)) return 'reply';
  const words = text.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.length <= 7 && words.every(word => replies.has(word)) ? 'reply' : 'task';
}

export function taskText(prompt: string) { return clip(prompt.trim(), MAX_TASK_TEXT); }

export function taskDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000)), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}` : minutes ? `${minutes}m` : `${seconds}s`;
}
