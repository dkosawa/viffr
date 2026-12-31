import type { FileEntry, FileViewMode } from "../../../../packages/files/index.ts";
import { FileIcon } from "./FileIcon.tsx";
export function formatBytes(bytes: number) { return bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`; }
export function FileEntries({ entries, mode, selected, onSelect, onOpen, onContext, onDragItems }: {
  entries: FileEntry[]; mode: FileViewMode; selected: string[];
  onSelect: (entry: FileEntry, extend: boolean, range: boolean) => void;
  onOpen: (entry: FileEntry) => void; onContext: (entry: FileEntry, point: { x: number; y: number }) => void;
  onDragItems: (entry: FileEntry, transfer: DataTransfer) => void;
}) {
  return <div className={`file-entries file-entries-${mode}`} role="group" aria-label="Folder contents">
    {mode === "details" && <div className="file-column-head" aria-hidden="true"><span>Name</span><span>Modified</span><span>Kind</span><span>Size</span></div>}
    {entries.map(entry => <button type="button" className={`file-entry${selected.includes(entry.path) ? " is-selected" : ""}`} key={entry.path} aria-pressed={selected.includes(entry.path)} title={entry.path} draggable onDragStart={e => onDragItems(entry, e.dataTransfer)}
      onClick={e => onSelect(entry, e.metaKey || e.ctrlKey, e.shiftKey)} onDoubleClick={() => onOpen(entry)}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); e.currentTarget.focus(); onContext(entry, { x: e.clientX, y: e.clientY }); }}
      onKeyDown={e => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); onOpen(entry); }
        else if (e.key === "ContextMenu" || e.shiftKey && e.key === "F10") {
          e.preventDefault(); e.stopPropagation(); const rect = e.currentTarget.getBoundingClientRect();
          onContext(entry, { x: rect.left + 20, y: rect.top + 20 });
        }
      }}>
      <span className="file-entry-identity"><FileIcon kind={entry.kind} name={entry.name} size={mode === "icons" ? 46 : 20}/><span>{entry.name}</span></span>
      {mode === "details" && <><span className="file-entry-date">{entry.unavailable ? "—" : new Date(entry.modifiedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span><span className="file-entry-kind">{entry.kind === "directory" ? (/\.viff$/i.test(entry.name) ? "Viff" : "Folder") : entry.kind === "symlink" ? "Link" : entry.kind === "special" ? "Special" : entry.name.includes(".") ? `${entry.name.split(".").at(-1)?.toUpperCase()} file` : "File"}</span></>}
      {mode !== "icons" && <span className="file-entry-size">{entry.kind === "directory" ? "—" : entry.unavailable ? "—" : formatBytes(entry.size)}</span>}
    </button>)}
  </div>;
}
