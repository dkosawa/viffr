import { localStorage } from '../account.ts';
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { BlockWindowList } from "./taskbar.tsx";
import { SidebarMoveHandle, SidebarResizeHandle, useSidebarLayout } from './SidebarLayout.tsx';
import "./resource-sections.css";

export type SectionKind = "terminals" | "files" | "repos";
export function SectionIcon({ kind }: { kind: SectionKind }) {
  return <svg className="resource-section-icon" aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    {kind === "terminals" && <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/></>}
    {kind === "files" && <path d="M3 7V5h7l2 3h9v12H3V7Z"/>}
    {kind === "repos" && <><circle cx="6" cy="5" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="19" r="2"/><path d="M6 7v10m0-3h5a7 7 0 0 0 7-6"/></>}
  </svg>;
}

/** Common sidebar framing; each section keeps ownership of its controls and content. */
export function ResourceSection({ kind, icon, title, actions, children, hostId, workspaceId, defaultExpanded = true, listed }: {
  /** The block's ID (an app ID); it keys the saved expanded state and styling, and selects the windows listed. */
  kind: string; icon: ReactNode; title: string; actions?: ReactNode; children?: ReactNode;
  hostId: string; workspaceId: string; defaultExpanded?: boolean;
  /** Resources the content already shows and marks with their window state, so the window list skips them. */
  listed?: (resourceId: string) => boolean;
}) {
  const contentId = useId();
  const sidebar = useSidebarLayout();
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);
  const preferredHeight = previewHeight ?? sidebar?.layout.heights[kind];
  const height = preferredHeight === undefined ? undefined : Math.min(preferredHeight, sidebar?.maximum ?? preferredHeight);
  const storageKey = `workspace-framework.sidebar-section.v1:${JSON.stringify([hostId, workspaceId, kind])}`;
  const [expanded, setExpanded] = useState(() => {
    try { const saved = localStorage.getItem(storageKey); return saved === "collapsed" ? false : saved === "expanded" ? true : defaultExpanded; }
    catch { return defaultExpanded; }
  });
  const [error, setError] = useState("");
  function toggle() {
    setPreviewHeight(null);
    const next = !expanded;
    setExpanded(next);
    try { localStorage.setItem(storageKey, next ? "expanded" : "collapsed"); setError(""); }
    catch { setError("This section’s state could not be saved in this browser."); }
  }
  return <section data-sidebar-section={kind} className={`workspace-resource-section resource-${kind}${expanded ? " is-expanded" : " is-collapsed"}${sidebar ? ' is-arrangeable' : ''}`}
    aria-label={title} style={expanded && sidebar ? { height, maxHeight: sidebar.maximum } : undefined}>
    <div className="resource-section-heading">{sidebar && <SidebarMoveHandle id={kind} title={title}/>}<h3><button className="resource-section-toggle" aria-expanded={expanded} aria-controls={contentId} title={`${expanded ? "Collapse" : "Expand"} ${title}`} onClick={toggle}>
      <svg className="resource-section-chevron" aria-hidden="true" width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m4 2 4 4-4 4"/></svg>
      {icon}<span>{title}</span>
    </button></h3>
      {actions && <div className="resource-section-actions">{actions}</div>}
    </div>
    {error && <p className="host-status" role="status">{error}</p>}
    <div id={contentId} className="resource-section-content" hidden={!expanded}><BlockWindowList group={kind} listed={listed}/>{children}</div>
    {sidebar && expanded && <SidebarResizeHandle id={kind} title={title} contentId={contentId} height={height} onPreview={setPreviewHeight}/>}
  </section>;
}
