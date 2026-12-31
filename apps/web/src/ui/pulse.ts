/**
 * Low-rate activity animation. WebKitGTK runs every CSS animation frame through
 * a main-thread rendering update, so even opacity/transform keyframes cost a
 * large share of a core and delay terminal input. One shared 10 Hz ticker sets
 * `--pulse` (1 → 0 → 1 per period) on elements marked `data-pulse="<period ms>"`;
 * CSS derives their appearance from it. Measured on Linux WebKitGTK 2.52:
 * ~4% of a core at 10 Hz versus 35–50% for an infinite CSS animation.
 */
export const pulseIntervalMs = 100;

export function pulseValue(now: number, periodMs: number): number {
  if (!(periodMs > 0)) return 1;
  return 0.5 + 0.5 * Math.cos(((now % periodMs) / periodMs) * 2 * Math.PI);
}

export function startPulse(root: Document = document): () => void {
  const reduced = root.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)");
  const timer = setInterval(() => {
    if (root.hidden || reduced?.matches) return;
    const now = performance.now();
    for (const element of root.querySelectorAll<HTMLElement>("[data-pulse]")) {
      element.style.setProperty("--pulse", pulseValue(now, Number(element.dataset.pulse)).toFixed(2));
    }
  }, pulseIntervalMs);
  return () => clearInterval(timer);
}
