import { localStorage } from '../account.ts';
import type { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { CanvasAddon } from "@xterm/addon-canvas";

export type TerminalRendererName = "webgl" | "canvas" | "dom";
const preferenceKey = "viffr.terminalRenderer";

/** Explicit per-browser override for diagnostics; anything else selects automatically. */
export function rendererPreference(): TerminalRendererName | "auto" {
  try {
    const value = localStorage.getItem(preferenceKey);
    return value === "webgl" || value === "canvas" || value === "dom" ? value : "auto";
  } catch { return "auto"; }
}

/**
 * xterm's DOM renderer rebuilds row elements on every update, which saturates
 * WebKitGTK's main thread under continuous TUI output. Prefer GPU rendering,
 * then a single 2D canvas, keeping DOM as the last resort. Call after open().
 */
export function attachRenderer(terminal: Terminal, onChange: (name: TerminalRendererName) => void, preference = rendererPreference()): () => void {
  let addon: { dispose(): void } | undefined;
  const useCanvas = (): boolean => {
    try { const canvas = new CanvasAddon(); terminal.loadAddon(canvas); addon = canvas; onChange("canvas"); return true; }
    catch { return false; }
  };
  const useWebgl = (): boolean => {
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        // GPU resets or driver failures: continue on the CPU instead of a blank terminal.
        webgl.dispose(); addon = undefined;
        if (!useCanvas()) onChange("dom");
      });
      terminal.loadAddon(webgl); addon = webgl; onChange("webgl"); return true;
    } catch { return false; }
  };
  const loaded = preference === "dom" ? false
    : preference === "canvas" ? useCanvas()
    : useWebgl() || useCanvas();
  if (!loaded) onChange("dom");
  return () => { addon?.dispose(); addon = undefined; };
}
