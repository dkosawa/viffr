import type { IncomingMessage } from "node:http";
import { resourceId } from "../../../packages/sessions/index.ts";
import { body } from "../transport.ts";
import { RepositoryService } from "./service.ts";

export async function repositoryRequest(request: IncomingMessage, url: URL, root: string) {
  const service = new RepositoryService(root, resourceId(url.searchParams.get("workspaceId")));
  const action = url.pathname.slice("/api/repos/".length);
  if (action === "library" && request.method === "GET") return service.displayLibrary();
  if (request.method !== "POST") throw new Error("Unsupported repository request.");
  const input = await body(request);
  switch (action) {
    case "link": return service.link(input.path, input.revision);
    case "unlink": return service.unlink(input.repoId, input.revision);
    case "settings": return service.settings(input.tools, input.revision);
    case "inspect": return service.inspect(input.repoId);
    case "history": return service.history(input.repoId, input.skip ?? 0, input.tips);
    case "commit": return service.commit(input.repoId, input.commit, input.parent ?? 0);
    case "diff": return service.diff(input.repoId, input.commit, input.parent ?? 0, input.fileIndex);
    default: throw new Error("Unknown repository action.");
  }
}
