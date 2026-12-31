import type { ReactNode } from "react";
import { builtInTerminals } from "../../../../packages/sessions/index.ts";
import type { TerminalGlyph, TerminalProfile, TerminalRecord, TerminalTypeIcon } from "../../../../packages/sessions/index.ts";
import { terminalTypeOf, useTerminalTypes } from "./useTerminalTypes.ts";

const stroke = (path: ReactNode) => <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{path}</svg>;
/** Built-in glyphs for terminal types. Brand artwork provenance is in public/third-party-notices.txt. */
const glyphs: Record<Exclude<TerminalGlyph, "codex" | "claude">, ReactNode> = {
  grok: <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none">
    <path d="M18 6A8.5 8.5 0 1 0 20.5 12H13" stroke="#84d1ff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="m3 21 18-18" stroke="#84d1ff" strokeWidth="2.3" strokeLinecap="round"/>
  </svg>,
  antigravity: <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none">
    <path d="M2 19C7 19 6 6 12 6" stroke="#66adff" strokeWidth="3.6" strokeLinecap="round"/>
    <path d="M12 6C18 6 17 19 22 19" stroke="#b19aff" strokeWidth="3.6" strokeLinecap="round"/>
    <path d="M12 12Q12.5 16.5 17 17Q12.5 17.5 12 22Q11.5 17.5 7 17Q11.5 16.5 12 12" fill="#7ce4d5"/>
  </svg>,
  shell: stroke(<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m7 9 3 3-3 3m6 0h4" /></>),
  python: stroke(<><path d="M12 3c-4 0-4 2-4 3v2h4.5M12 21c4 0 4-2 4-3v-2h-4.5" /><path d="M8 8H6c-2 0-3 1.5-3 4s1 4 3 4h2v-3c0-1 1-2 2-2h4c1 0 2-1 2-2V6c0-1-1-3-4-3M16 16h2c2 0 3-1.5 3-4s-1-4-3-4h-2" /><circle cx="10" cy="5.6" r=".6" fill="currentColor" /><circle cx="14" cy="18.4" r=".6" fill="currentColor" /></>),
  node: stroke(<><path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z" /><path d="M10 9.5v5c0 1-1.5 1.5-2.5.8M16 10.3c-.4-.8-1.4-1-2.2-.8-1 .3-1.1 1.5 0 1.9l1.3.5c1.2.5 1 2-.3 2.2-.9.1-1.8-.2-2.1-1" /></>),
  database: stroke(<><ellipse cx="12" cy="5.5" rx="7" ry="2.5" /><path d="M5 5.5v13c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-13M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" /></>),
  server: stroke(<><rect x="3.5" y="4" width="17" height="7" rx="2" /><rect x="3.5" y="13" width="17" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6" /></>),
  robot: stroke(<><rect x="4" y="8" width="16" height="11" rx="3" /><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5M2 13v2M22 13v2" /><circle cx="12" cy="3.5" r="1" /></>),
  rocket: stroke(<><path d="M14 4c3-1.5 5.5-1 6 0 1 .5 1.5 3 0 6l-6 6-6-6z" /><path d="M8 10H5l-2 3 4 1M14 16v3l-3 2-1-4M15.5 8.5h.01M6 18c-1 1-1.5 3-1.5 3s2-.5 3-1.5" /></>),
  bolt: stroke(<path d="M13 2 4 14h7l-1 8 9-12h-7z" />),
  gear: stroke(<><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4 5.3 5.3" /></>),
  globe: stroke(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9" /></>),
  flask: stroke(<><path d="M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3" /><path d="M7 15h10" /></>),
  book: stroke(<><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5M8 7h8" /></>),
};

/** Renders a terminal type's icon: a built-in glyph, up to three characters, or an uploaded image. */
export function TerminalIcon({ profile = "shell", icon, label }: { profile?: TerminalProfile; icon?: TerminalTypeIcon; label?: string }) {
  const shown: TerminalTypeIcon = icon ?? { kind: "glyph", glyph: profile };
  const name = label ?? (profile === "shell" ? "Shell terminal" : builtInTerminals[profile].name);
  const kind = shown.kind === "glyph" ? shown.glyph : shown.kind;
  return <span className={`terminal-icon terminal-icon-${kind}`} role="img" aria-label={name} title={name}>
    {shown.kind === "image" ? <img src={shown.src} width={20} height={20} alt="" aria-hidden="true" />
      : shown.kind === "text" ? <span className="terminal-icon-text" aria-hidden="true">{shown.text}</span>
      : shown.glyph === "codex" || shown.glyph === "claude"
        ? <img src={`/integrations/${shown.glyph === "claude" ? "claude" : "openai"}-logo.svg`} width={shown.glyph === "claude" ? 20 : 24} height={shown.glyph === "claude" ? 20 : 24} alt="" aria-hidden="true" />
        : glyphs[shown.glyph]}
  </span>;
}
/** A running terminal's icon, from the type it was started with on its host. */
export function TerminalRecordIcon({ terminal }: { terminal: Pick<TerminalRecord, "workspaceId" | "typeId" | "profile" | "specialAgent"> }) {
  const { index } = useTerminalTypes(terminal.workspaceId);
  const type = terminalTypeOf(terminal, index.types);
  return <TerminalIcon profile={terminal.profile} icon={terminal.specialAgent?.icon ?? type?.icon} label={terminal.specialAgent?.name ?? type?.name} />;
}
