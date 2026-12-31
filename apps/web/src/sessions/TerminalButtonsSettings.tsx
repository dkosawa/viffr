import { useState } from 'react';
import { useAppSettings } from '../apps/useAppSettings.ts';
import { showsButton, terminalButtons, toggleButton } from './terminal-buttons.ts';
import type { ButtonKind, TerminalButton } from './terminal-buttons.ts';
import './terminal-buttons.css';

const kinds = [['ai', 'AI sessions'], ['shell', 'Plain terminals']] as const;

/** Which optional buttons terminals show, on every device that uses this computer's host. */
export function TerminalButtonsSettings() {
  const { settings, loaded, unsupported, saving, save } = useAppSettings(), [error, setError] = useState('');
  const preference = settings.apps.terminal, choices = preference?.buttons;
  async function choose(kind: ButtonKind, id: TerminalButton, show: boolean) {
    setError('');
    const { buttons: _previous, ...rest } = preference ?? {}, { terminal: _terminal, ...others } = settings.apps;
    const next = toggleButton(choices, kind, id, show), terminal = next ? { ...rest, buttons: next } : rest;
    try { await save({ apps: Object.keys(terminal).length ? { ...others, terminal } : others }); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  }
  return <section className="terminal-buttons-settings">
    <h3>Terminal buttons</h3>
    <p>Choose the buttons shown on open terminals. Applies to all your devices.</p>
    <p>To move buttons, press and hold any of them on an open terminal, then drag.</p>
    <table><thead><tr><th scope="col">Button</th>{kinds.map(([kind, title]) => <th key={kind} scope="col">{title}</th>)}</tr></thead>
      <tbody>{terminalButtons.map(button => <tr key={button.id} className={'after' in button ? 'terminal-button-option' : undefined}>
        <th scope="row"><strong>{button.title}</strong><small>{button.detail}</small></th>
        {kinds.map(([kind, title]) => <td key={kind}>{kind === 'shell' && 'aiOnly' in button ? <span aria-label="Not available">–</span>
          : <label><input type="checkbox" aria-label={`${'after' in button ? `${button.after}: press Enter after` : button.title}, ${title}`} checked={showsButton(choices, kind, button.id)}
            disabled={!loaded || unsupported || saving} onChange={event => void choose(kind, button.id, event.target.checked)}/></label>}</td>)}
      </tr>)}</tbody></table>
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
