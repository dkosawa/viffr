import { hostPlatform } from "./platform/index.ts";
import type { Catalog } from "./storage.ts";

// Creation is serialized, appends both entries before launching, and never relaunches a
// runtime. Require both creation records to agree before using a later launch as evidence.
function laterRuntimes(catalog: Catalog, runtimeId: string): string[] {
  const { terminals, requests } = catalog;
  const index = terminals.findIndex(item => item.runtimeId === runtimeId);
  if (index < 0 || new Set(terminals.map(item => item.runtimeId)).size !== terminals.length
      || new Set(terminals.map(item => item.id)).size !== terminals.length) return [];
  // Integer property keys enumerate in numeric order, independent of insertion order.
  const order = Object.entries(requests).filter(([key]) => !/^\d+$/.test(key)).map(([, request]) => request.terminalId);
  const position = order.indexOf(terminals[index]!.id);
  if (position < 0 || new Set(order).size !== order.length) return [];
  const later = new Set(order.slice(position + 1));
  return terminals.slice(index + 1).filter(item => later.has(item.id)).map(item => item.runtimeId);
}

/** Compatibility entry point; platform implementations own process-tree cleanup. */
export function prepareRuntimeCleanup(dataRoot: string, runtimeId: string, catalog?: Catalog): () => Promise<void> {
  return hostPlatform.prepareRuntimeCleanup(dataRoot, runtimeId, catalog && (() => laterRuntimes(catalog, runtimeId)));
}
