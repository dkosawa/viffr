import { useState } from 'react';
import { TERMINAL_GLYPHS, MAX_ICON_IMAGE } from '../../../../packages/sessions/index.ts';
import type { TerminalProfile, TerminalTypeIcon } from '../../../../packages/sessions/index.ts';
import { TerminalIcon } from './TerminalIcon.tsx';
export function IconPicker({ icon, profile, name, disabled, onChange, onProblem }: {
  icon: TerminalTypeIcon; profile: TerminalProfile; name: string; disabled: boolean; onChange: (icon: TerminalTypeIcon) => void; onProblem: (problem: string) => void;
}) {
  const [text, setText] = useState(icon.kind === 'text' ? icon.text : '');
  return <fieldset className="icon-picker" disabled={disabled}><legend>Icon</legend>
    <div className="icon-picker-preview"><TerminalIcon profile={profile} icon={icon} label={name || 'Preview'}/></div>
    <div className="icon-picker-glyphs" role="group" aria-label="Built-in icons">{TERMINAL_GLYPHS.map(glyph => <button type="button" key={glyph} aria-label={glyph} title={glyph}
      aria-pressed={icon.kind === 'glyph' && icon.glyph === glyph} onClick={() => onChange({ kind: 'glyph', glyph })}><TerminalIcon icon={{ kind: 'glyph', glyph }} label={glyph}/></button>)}</div>
    <div className="icon-picker-custom">
      <label><span>Text</span><input value={text} maxLength={6} placeholder="zsh, 🐍" onChange={event => {
        setText(event.target.value);
        if (Array.from(event.target.value.trim()).length > 3) onProblem('Use at most three characters for a text icon.');
        else if (event.target.value.trim()) onChange({ kind: 'text', text: event.target.value.trim() });
      }}/></label>
      <label className="icon-upload"><span>Image</span><input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" onChange={event => {
        const file = event.target.files?.[0]; event.target.value = '';
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const src = String(reader.result);
          if (src.length > MAX_ICON_IMAGE) onProblem('Choose an image under 70 KB.'); else onChange({ kind: 'image', src });
        };
        reader.onerror = () => onProblem('The image could not be read.');
        reader.readAsDataURL(file);
      }}/></label>
    </div>
  </fieldset>;
}
