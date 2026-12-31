import { MemoryFiles } from "../../../packages/memory-files/index.ts";
import type { FileSnapshot } from "../../../packages/contracts/index.ts";

const encoder = new TextEncoder();
const sources = [
  { id: "welcome", name: "Welcome.md", mime: "text/markdown", content: "# A place for your work\n\nThis is the first workspace prototype.\n\n- Double-click files to open them.\n- Try **Open with** to switch between editors.\n- Drag window headers or snap windows left and right.\n\nEdits currently live in this browser tab's memory. Real files, persistent terminals, notes, and remote hosts are future milestones.\n" },
  { id: "example", name: "example.ts", mime: "text/typescript", content: "// An extension receives services through explicit interfaces.\nexport function greet(name: string): string {\n  return `Welcome, ${name}`;\n}\n" },
];
export const snapshots: FileSnapshot[] = sources.map(source => ({
  file: { id: source.id, name: source.name, path: `/demo/${source.name}`, mime: source.mime,
    kind: "text", size: encoder.encode(source.content).length, revision: "initial", writable: true },
  bytes: encoder.encode(source.content),
}));
snapshots.push({ file: { id: "binary", name: "sample.bin", path: "/demo/sample.bin", mime: "application/octet-stream",
  kind: "binary", size: 64, revision: "initial", writable: false }, bytes: Uint8Array.from({ length: 64 }, (_, i) => i + 32) });
export const files = snapshots.map(snapshot => snapshot.file);
export const fileAccess = new MemoryFiles(snapshots);
