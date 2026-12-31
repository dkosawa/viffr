import type { IncomingMessage } from "node:http";
import { body } from "../transport.ts";
import { resourceId } from "../../../packages/sessions/index.ts";
import type { WorkspaceDirectories } from "../workspace-directories.ts";
import { FileLibraries } from "./library.ts";
import { WorkspaceFiles } from "./service.ts";
import { FileTransfers } from './transfer.ts';

export const transfers = new FileTransfers();

export async function fileRequest(request: IncomingMessage, url: URL, dataRoot: string, directories: WorkspaceDirectories) {
  const id = resourceId(url.searchParams.get("workspaceId"));
  const action = url.pathname.slice("/api/files/".length);
  const getActions = ["library", "list", "read"];
  if (request.method !== (getActions.includes(action) ? "GET" : "POST")) throw new Error("Unsupported file request method.");
  const limit = action === "write" ? 3 * 1024 * 1024 : action === "session-files" ? 384 * 1024 : 65536;
  const input = request.method === "POST" ? await body(request, limit) : {};
  if (action === "library") return { library: new FileLibraries(dataRoot).load(id), root: directories.find(id) };
  const root = action === "init" ? directories.ensure(id, typeof input.workspaceName === "string" ? input.workspaceName : undefined) : directories.find(id);
  if (!root) throw new Error("Open the workspace file browser first to initialize its directory.");
  const service = new WorkspaceFiles(dataRoot, id, root);
  switch (action) {
    case "init": return { root, library: service.library() };
    case "list": return service.list(url.searchParams.get("path") ?? undefined);
    case "read": return service.read(url.searchParams.get("path"));
    case "open": return service.open(input.path);
    case "session-files": return service.sessionFiles(input.paths);
    case "prepare": return transfers.prepare(id, service, input.path);
    case "write": return service.write(input.path, input.content, input.revision);
    case "bookmark": return service.bookmark(input.path);
    case "unbookmark": return service.unbookmark(input.path);
    case "preferences": return service.preferences(input.preferences);
    case "clear-history": return service.clearHistory();
    case "create": return service.create(input.parent, input.name, input.kind);
    case "copy": case "move": case "rename": return service.transfer(input.path, input.parent, input.name, action !== "copy");
    case "delete": return service.remove(input.path, input.confirmPath);
    default: throw new Error("Unknown file action.");
  }
}
