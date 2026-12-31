import type { FileAccess, FileDescriptor, FileSnapshot } from "../contracts/index.ts";

/** Demo/test adapter only. Does not access real host files. */
export class MemoryFiles implements FileAccess {
  readonly persistence = "memory" as const;
  private readonly files = new Map<string, FileSnapshot>();
  private nextRevision = 1;
  constructor(files: readonly FileSnapshot[]) {
    for (const snapshot of files) {
      if (this.files.has(snapshot.file.id)) throw new Error("Duplicate file ID");
      this.files.set(snapshot.file.id, { file: { ...snapshot.file }, bytes: snapshot.bytes.slice() });
    }
  }
  async read(id: string, signal?: AbortSignal): Promise<FileSnapshot> {
    signal?.throwIfAborted();
    const snapshot = this.files.get(id);
    if (!snapshot) throw new Error("File not found");
    return { file: { ...snapshot.file }, bytes: snapshot.bytes.slice() };
  }
  async write(id: string, bytes: Uint8Array, expectedRevision: string): Promise<FileDescriptor> {
    const previous = await this.read(id);
    if (!previous.file.writable) throw new Error("File is read-only");
    // Re-read after awaiting: competing writers must not both accept the same revision.
    const current = this.files.get(id)!;
    if (current.file.revision !== expectedRevision) throw new Error("Revision conflict");
    let revision: string;
    do { revision = `memory-${this.nextRevision++}`; } while (revision === current.file.revision);
    const file = { ...current.file, revision, size: bytes.length };
    this.files.set(id, { file, bytes: bytes.slice() });
    return { ...file };
  }
}
