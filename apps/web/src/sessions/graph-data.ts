import type { TerminalMetricSample } from '../../../../packages/sessions/index.ts';

export type GraphMetric = 'cpuPercent' | 'memoryBytes' | 'tokens';
/** Colors use absolute CPU, independent of chart zoom and hovered history. */
export function cpuActivity(value: number | null, stale: boolean) {
  if (stale) return { id: 'stale', label: 'Stale' };
  if (value === null || !Number.isFinite(value) || value < 0) return { id: 'unavailable', label: 'Unavailable' };
  if (value < 1) return { id: 'idle', label: 'Idle' };
  if (value < 5) return { id: 'light', label: 'Light' };
  if (value < 25) return { id: 'active', label: 'Active' };
  return { id: 'busy', label: 'Busy' };
}
/** Short visible window keeps recent changes legible in a miniature graph. */
export function graphSamples(samples: TerminalMetricSample[]): TerminalMetricSample[] {
  const latest = samples.at(-1)?.at;
  return latest === undefined ? [] : samples.filter(sample => sample.at >= latest - 30_000);
}
export function graphCeiling(metric: GraphMetric, samples: TerminalMetricSample[]): number {
  const peak = Math.max(0, ...samples.map(sample => sample[metric] ?? 0));
  // Linear, zero-based scale with headroom. A 7% reading uses 70% of a 0–10% graph.
  return metric === 'cpuPercent' ? Math.max(10, Math.ceil(peak * 1.1 / 10) * 10) : Math.max(1, peak);
}
