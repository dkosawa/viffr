import { AppIcon } from "../viffr-apps/AppIcon.tsx";
import { useId } from "react";
import type { EntryKind } from "../../../../packages/files/index.ts";
/** A viff is a vibed riff: a sound wave and a spark on a neon tile, in its own colors so it stands out in any list. */
function ViffGlyph({ size }: { size: number }) {
  const id = `viff-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return <svg aria-hidden="true" className="file-glyph viff-glyph" width={size} height={size} viewBox="0 0 24 24" fill="none">
    <defs><linearGradient id={id} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop stopColor="#ff3d9a"/><stop offset=".52" stopColor="#8a4dff"/><stop offset="1" stopColor="#19d3f3"/></linearGradient></defs>
    <rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill={`url(#${id})`}/>
    <path d="M6 11.5v3.5M9.2 8.5v9M12.4 11v5.5M15.6 9.5v6.5" stroke="#fff" strokeWidth="2.1" strokeLinecap="round"/>
    <path d="M18.3 3.9c.28 1.42.88 2.02 2.3 2.3-1.42.28-2.02.88-2.3 2.3-.28-1.42-.88-2.02-2.3-2.3 1.42-.28 2.02-.88 2.3-2.3Z" fill="#fff"/>
  </svg>;
}
export function FileIcon({ kind = "file", name = "", size = 20 }: { kind?: EntryKind; name?: string; size?: number }) {
  // A .viff folder holds entries; it shows as one item, like a file.
  if (/\.viff$/i.test(name) && name.length > 5) return <ViffGlyph size={size}/>;
  if (kind === "file" && /\.vapp$/i.test(name)) return <AppIcon size={size}/>;
  const folder = kind === "directory", code = /\.(ts|tsx|js|jsx|json|py|rs|go|sh|css|html|yaml|yml)$/i.test(name), markdown = /\.(md|markdown|txt)$/i.test(name), note = /\.vnote$/i.test(name);
  return <svg aria-hidden="true" className={`file-glyph ${folder ? "folder-glyph" : note ? "note-glyph" : code ? "code-glyph" : "document-glyph"}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
    {folder ? <><path d="M3 7V5a1.5 1.5 0 0 1 1.5-1.5H9l2.5 3H20A1.5 1.5 0 0 1 21.5 8v11A1.5 1.5 0 0 1 20 20.5H4A1.5 1.5 0 0 1 2.5 19V8.5A1.5 1.5 0 0 1 4 7Z" fill="currentColor" fillOpacity=".13"/><path d="M3 10h18" opacity=".55"/></> : note ? <><path d="M5.5 4.5h13v16.5h-13Z" fill="currentColor" fillOpacity=".12"/><path d="M9 3v3m3-3v3m3-3v3M8.5 11h7m-7 3h7m-7 3h4.5"/></> : <><path d="M5 3h9l5 5v13H5Z" fill="currentColor" fillOpacity=".06"/><path d="M14 3v5h5"/>{kind === "symlink" ? <path d="M8 15h7m-3-3 3 3-3 3"/> : code ? <path d="m9 12-2 3 2 3m6-6 2 3-2 3"/> : markdown ? <path d="M8 12h8m-8 3h8m-8 3h5"/> : <path d="M9 13h6m-6 4h6"/>}</>}
  </svg>;
}
export function ViewIcon({ mode }: { mode: "list" | "details" | "icons" }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4">{mode === "icons" ? <><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="12" y="3" width="5" height="5" rx="1"/><rect x="3" y="12" width="5" height="5" rx="1"/><rect x="12" y="12" width="5" height="5" rx="1"/></> : <>{[5,10,15].map(y => <path key={y} d={mode === "details" ? `M3 ${y}h7m3 0h4` : `M3 ${y}h2m3 0h9`}/>)}</>}</svg>;
}
