import type { ContentKind, FileDescriptor } from "../contracts/index.ts";

export interface FileMatch {
  extension?: string;
  mime?: string;
  kind?: ContentKind;
}
export interface FileHandler<View> {
  id: string;
  title: string;
  /** Any matching rule qualifies; fields within a rule must all match. */
  matches: readonly FileMatch[];
  priority: number;
  capabilities: readonly ("view" | "edit")[];
  /** Offered under New: a blank document of this type, named like `untitled.md`. */
  creates?: { title: string; name: string; mime: string };
  load(): Promise<View>;
}
function matches(file: FileDescriptor, rule: FileMatch): boolean {
  return (!rule.extension || file.name.toLowerCase().endsWith(rule.extension.toLowerCase()))
    && (!rule.mime || file.mime.toLowerCase() === rule.mime.toLowerCase())
    && (!rule.kind || file.kind === rule.kind);
}
/** Pure selection; no UI, filesystem, database, or provider dependencies. */
export class FileHandlerRegistry<View> {
  private readonly entries = new Map<string, FileHandler<View>>();
  register(handler: FileHandler<View>): void {
    if (this.entries.has(handler.id)) throw new Error(`Duplicate file handler: ${handler.id}`);
    if (!handler.id || handler.matches.length === 0 || !Number.isFinite(handler.priority)) {
      throw new Error("A handler requires an ID, matching rules, and finite priority");
    }
    this.entries.set(handler.id, Object.freeze({ ...handler,
      matches: Object.freeze(handler.matches.map(rule => Object.freeze({ ...rule }))),
      capabilities: Object.freeze([...handler.capabilities]),
      ...(handler.creates ? { creates: Object.freeze({ ...handler.creates }) } : {}),
    }));
  }
  /** Handlers that can start a new document, in registration order. */
  creators(): FileHandler<View>[] { return [...this.entries.values()].filter(handler => handler.creates && handler.capabilities.includes("edit")); }
  get(id: string): FileHandler<View> | undefined { return this.entries.get(id); }
  candidates(file: FileDescriptor): FileHandler<View>[] {
    return [...this.entries.values()]
      .filter(handler => handler.capabilities.includes("view") && handler.matches.some(rule => matches(file, rule)))
      .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  }
  /**
   * Handlers that may open a file known only by name, best first: those whose rules name its extension, then
   * those with a rule that needs neither a name nor a MIME type (such as "any text file"). A MIME-only rule can't be
   * judged from a name, so it doesn't count. Contents can still rule some out.
   */
  forName(name: string): FileHandler<View>[] {
    const lower = name.toLowerCase(), rank = (handler: FileHandler<View>) =>
      handler.matches.some(rule => rule.extension && lower.endsWith(rule.extension.toLowerCase())) ? 2 : handler.matches.some(rule => !rule.extension && !rule.mime) ? 1 : 0;
    return [...this.entries.values()].filter(handler => handler.capabilities.includes("view") && rank(handler) > 0)
      .sort((a, b) => rank(b) - rank(a) || b.priority - a.priority || a.id.localeCompare(b.id));
  }
  select(file: FileDescriptor, preferredId?: string): FileHandler<View> | undefined {
    const candidates = this.candidates(file);
    return candidates.find(handler => handler.id === preferredId) ?? candidates[0];
  }
}
