import { branding } from "../../../packages/branding/index.ts";
import type { ReactNode } from "react";

export function AppHeader({ workspaceName, onDashboard, sidebarControl, onSettings, actions }: {
  workspaceName?: string; onDashboard: () => void; sidebarControl?: ReactNode; onSettings?: () => void; actions?: ReactNode;
}) {
  return <header className={`app-header${workspaceName !== undefined ? " workspace-header" : ""}`}>
    <div className="app-header-left">
      {workspaceName === undefined && <><div className="product-brand" aria-label={branding.productName}>
        <img className="product-logo" src={branding.iconUrl} alt="" width="52" height="52" />
        <div className="product-brand-copy"><span className="product-wordmark">{branding.productName}</span><span className="product-tagline">{branding.tagline}</span></div>
      </div>
      <span className="header-divider" aria-hidden="true" /></>}
      <div className="header-context">
        {sidebarControl}
        {workspaceName !== undefined && <button className="dashboard-back" onClick={onDashboard}>← Dashboard</button>}
        <h2 title={workspaceName ?? "Workspaces"}>{workspaceName ?? "Workspaces"}</h2>
      </div>
    </div>
    <div className="app-header-actions">{actions}{onSettings && <button className="workspace-settings-button" title={workspaceName === undefined ? "Dashboard settings" : "Workspace settings"} aria-label={workspaceName === undefined ? "Dashboard settings" : "Workspace settings"} onClick={onSettings}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m10 3-1 3-3 1-2 3 2 2-1 3 2 3 3-1 2 3h3l1-3 3-1 2-3-2-2 1-3-2-3-3 1-2-3Z"/><circle cx="12" cy="12" r="3"/></svg></button>}
  </div></header>;
}
