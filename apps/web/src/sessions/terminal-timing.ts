export type TimingStage = 'key' | 'queue' | 'ack' | 'output' | 'parse' | 'render' | 'stall';
const stages: TimingStage[] = ['key', 'queue', 'ack', 'output', 'parse', 'render', 'stall'];

/** Opt-in, bounded numeric measurements. Never retains keys, output or terminal identity. */
export class TerminalTiming {
  enabled = false;
  private peaks = new Map<TimingStage, number>();
  record(stage: TimingStage, milliseconds: number) {
    if (this.enabled && Number.isFinite(milliseconds) && milliseconds >= 0) {
      this.peaks.set(stage, Math.max(this.peaks.get(stage) ?? 0, milliseconds));
    }
  }
  reset() { this.peaks.clear(); }
  summary(transport: string) {
    return `${transport} · maximum milliseconds\n${stages.map(stage => `${stage} ${this.peaks.has(stage) ? Math.round(this.peaks.get(stage)!) : '—'}`).join(' · ')}`;
  }
}
