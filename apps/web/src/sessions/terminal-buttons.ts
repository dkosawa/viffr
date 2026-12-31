import type { ButtonChoices, ButtonOrder } from '../../../../packages/apps/index.ts';
import type { TerminalProfile } from '../../../../packages/sessions/index.ts';

/** Optional terminal buttons, and whether those that insert text also press Enter (`after` names the button). IDs are saved in app settings; never rename one without a migration. */
export const terminalButtons = [
  { id: 'chat', title: 'Terminal / Chat switch', detail: 'Without it, sessions open in Terminal.', aiOnly: true },
  { id: 'model', title: 'Model', detail: 'Switch the session’s model.', aiOnly: true },
  { id: 'approve', title: 'Auto-approve', detail: 'Still appears while auto-approve is on.', aiOnly: true },
  { id: 'dictate', title: 'Dictate', detail: 'Tap to talk, tap again to insert.' },
  { id: 'dictate-enter', after: 'Dictate', title: 'Press Enter after', detail: 'Sends your words without a check.', off: true },
  { id: 'enter', title: 'Enter', detail: 'Chat always keeps Send.' },
  { id: 'escape', title: 'Esc', detail: 'Send Escape to the terminal.' },
  { id: 'files', title: 'Files', detail: 'Session files and attachments.' },
  { id: 'files-enter', after: 'Files', title: 'Press Enter after', detail: 'When you insert file paths.', aiOnly: true, off: true },
  { id: 'sentences', title: 'Delete last sentence and Undo', detail: 'Shown in Chat while you write.', aiOnly: true },
  { id: 'commit', title: 'Commit & push', detail: 'Asks the AI to commit and push.', aiOnly: true, off: true },
  { id: 'commit-enter', after: 'Commit & push', title: 'Press Enter after', detail: 'Off: check the text, then send it.', aiOnly: true },
] as const satisfies readonly { id: string; title: string; detail: string; after?: string; aiOnly?: true; off?: true }[];
export type TerminalButton = typeof terminalButtons[number]['id'];
export type ButtonKind = keyof ButtonChoices;
export const buttonKind = (profile: TerminalProfile): ButtonKind => profile === 'shell' ? 'shell' : 'ai';

const shownByDefault = (id: TerminalButton) => !terminalButtons.some(button => button.id === id && 'off' in button);
export const showsButton = (choices: ButtonChoices | undefined, kind: ButtonKind, id: TerminalButton) => choices?.[kind]?.[id] ?? shownByDefault(id);
/** The new choices. Those equal to a default are removed, so later changes to the default apply; undefined if none are left. */
export function toggleButton(choices: ButtonChoices | undefined, kind: ButtonKind, id: TerminalButton, show: boolean): ButtonChoices | undefined {
  const next: ButtonChoices = { ...choices }, current = { ...next[kind] };
  if (show === shownByDefault(id)) delete current[id]; else current[id] = show;
  if (Object.keys(current).length) next[kind] = current; else delete next[kind];
  return Object.keys(next).length ? next : undefined;
}

export type ButtonView = keyof ButtonOrder;
/** Every movable button in its built-in order. The top bar and the bottom bar each show their own, so a button stays in its bar. */
const builtInOrder = {
  terminal: ['model', 'chat', 'dictate', 'enter', 'escape', 'files', 'commit', 'approve'],
  chat: ['approve', 'model', 'chat', 'dictate', 'escape', 'files', 'commit', 'enter'],
  shell: ['dictate', 'enter', 'escape', 'files'],
} as const satisfies Record<ButtonView, readonly TerminalButton[]>;
export type MovableButton = typeof builtInOrder[ButtonView][number];

/** The saved order. A button it doesn't mention goes after its built-in neighbor. */
export function buttonOrder(saved: ButtonOrder | undefined, view: ButtonView): MovableButton[] {
  const all: readonly MovableButton[] = builtInOrder[view];
  const order = [...new Set(saved?.[view] ?? [])].filter((id): id is MovableButton => all.some(item => item === id));
  all.forEach((id, index) => { if (!order.includes(id)) order.splice(index ? order.indexOf(all[index - 1]!) + 1 : 0, 0, id); });
  return order;
}
export function moveButton(order: readonly MovableButton[], id: MovableButton, target: MovableButton, before: boolean): MovableButton[] {
  if (id === target) return [...order];
  const next = order.filter(item => item !== id);
  next.splice(next.indexOf(target) + (before ? 0 : 1), 0, id);
  return next;
}
/** The orders to save: the built-in one is never stored; undefined if none are left. */
export function withOrder(saved: ButtonOrder | undefined, view: ButtonView, order: readonly string[]): ButtonOrder | undefined {
  const next: ButtonOrder = { ...saved };
  if (order.join() === builtInOrder[view].join()) delete next[view]; else next[view] = [...order];
  return Object.keys(next).length ? next : undefined;
}
