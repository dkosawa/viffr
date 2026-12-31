import { localStorage } from '../account.ts';
import { useSyncExternalStore } from 'react';
import { builtInTerminals, type TerminalProfile } from '../../../../packages/sessions/index.ts';
import { TerminalIcon } from './TerminalIcon.tsx';
import './session-color.css';

const colors = {
  Mint: '#8de2c1', Apricot: '#ffa986', Iris: '#baaeff',
  Sky: '#84d1ff', Rose: '#ffa6c7', Honey: '#f9d17e',
};
type Color = keyof typeof colors;
const defaults = { codex: 'Mint', claude: 'Apricot', antigravity: 'Iris', grok: 'Sky', shell: 'Mint' } as const;
const consoles = ['codex', 'claude', 'antigravity', 'grok'] as const;
const storageKey = (profile: TerminalProfile) => 'viffr.terminalColor.' + profile;

// Keeps a choice for the open page even if this browser blocks storage.
const chosen = new Map<TerminalProfile, Color>();
const listeners = new Set<() => void>();
function current(profile: TerminalProfile): Color {
  try {
    const name = localStorage.getItem(storageKey(profile));
    if (name && Object.hasOwn(colors, name)) return name as Color;
  } catch { /* Storage is optional. */ }
  return chosen.get(profile) ?? defaults[profile];
}
function choose(profile: TerminalProfile, name: Color) {
  chosen.set(profile, name);
  try {
    if (name === defaults[profile]) localStorage.removeItem(storageKey(profile));
    else localStorage.setItem(storageKey(profile), name);
  } catch { /* Kept in memory above. */ }
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  // Another tab's choice replaces the one remembered here.
  const changed = (event: StorageEvent) => {
    const profile = consoles.find(id => event.key === storageKey(id));
    if (profile) { chosen.delete(profile); listener(); }
  };
  listeners.add(listener); window.addEventListener('storage', changed);
  return () => { listeners.delete(listener); window.removeEventListener('storage', changed); };
}

export function useSessionColor(profile: TerminalProfile) {
  const name = useSyncExternalStore(subscribe, () => current(profile));
  return { name, accent: colors[name] };
}

/** One color per AI console, stored in this browser and applied to open sessions at once. */
export function TerminalColors() {
  return <section className="terminal-colors">
    <h3>Terminal colors</h3>
    <p>Used by every session of that type. Saved in this browser as you choose.</p>
    {consoles.map(profile => <TerminalColorRow key={profile} profile={profile}/>)}
  </section>;
}
function TerminalColorRow({ profile }: { profile: typeof consoles[number] }) {
  const { name } = useSessionColor(profile);
  const title = builtInTerminals[profile].name;
  return <fieldset data-profile={profile}>
    <legend>{title}</legend><TerminalIcon profile={profile}/>
    {(Object.keys(colors) as Color[]).map(color => <button key={color} type="button" aria-pressed={name === color}
      aria-label={`${color}${color === defaults[profile] ? ' (default)' : ''}`} title={color} onClick={() => choose(profile, color)}>
      <span style={{ background: colors[color] }} aria-hidden="true">{name === color && '✓'}</span></button>)}
  </fieldset>;
}
