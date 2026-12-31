import { useEffect, useState } from "react";
import type { ViewerProps } from "./types.ts";

export default function HexViewer({ file, access }: ViewerProps) {
  const [output, setOutput] = useState("Loading…");
  useEffect(() => {
    const controller = new AbortController();
    void access.read(file.id, controller.signal).then(({ bytes }) => {
      if (controller.signal.aborted) return;
      const lines: string[] = [];
      for (let offset = 0; offset < Math.min(bytes.length, 65536); offset += 16) {
        const row = [...bytes.slice(offset, offset + 16)];
        lines.push(`${offset.toString(16).padStart(8, "0")}  ${row.map(b => b.toString(16).padStart(2, "0")).join(" ").padEnd(47)}  ${row.map(b => b >= 32 && b < 127 ? String.fromCharCode(b) : ".").join("")}`);
      }
      setOutput(lines.join("\n") || "Empty file");
    }).catch(error => { if (!controller.signal.aborted) setOutput(String(error)); });
    return () => controller.abort();
  }, [file.id, access]);
  return <div className="viewer"><pre className="hex">{output}</pre><footer>Read-only extension example · displays the first 64 KiB</footer></div>;
}
