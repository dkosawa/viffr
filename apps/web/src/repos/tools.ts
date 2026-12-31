import { lazy } from "react";
import type { ComponentType, LazyExoticComponent } from "react";
import { repositoryTools } from "../../../../packages/repositories/index.ts";
import type { RepositoryLink, ToolSettings } from "../../../../packages/repositories/index.ts";

export interface RepositoryToolProps { hostId: string; workspaceId: string; repository: RepositoryLink; settings: ToolSettings; onSettings: () => void }
type Loader = () => Promise<{ default: ComponentType<RepositoryToolProps> }>;
export class RepositoryToolViews {
  private readonly views = new Map<string, LazyExoticComponent<ComponentType<RepositoryToolProps>>>();
  register(id: string, load: Loader) {
    if (!repositoryTools.some(tool => tool.id === id)) throw new Error(`Repository tool has no shared definition: ${id}`);
    if (this.views.has(id)) throw new Error(`Duplicate repository tool: ${id}`);
    this.views.set(id, lazy(load));
  }
  get(id: string) { return this.views.get(id); }
}
export const repositoryToolViews = new RepositoryToolViews();
repositoryToolViews.register("git-history", () => import("./GitHistoryTool.tsx"));
