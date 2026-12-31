import type { TerminalRecord, TerminalTelemetry } from '../../packages/sessions/index.ts';
import type { ResourceSnapshot, ProcessResource } from './platform/index.ts';

/** Host-owned bounded history survives browser disconnection; host restarts begin a new history. */
export class TerminalTelemetryHistory {
  private histories = new Map<string, TerminalTelemetry>();
  private previous = new Map<string, { at: number; processes: ProcessResource[] }>();
  private readonly limit: number;
  constructor(limit = 120) { this.limit = limit; }
  record(terminals: readonly TerminalRecord[], snapshot: ResourceSnapshot, at: number) {
    const live = new Set(terminals.map(terminal => terminal.runtimeId));
    for (const id of this.histories.keys()) if (!live.has(id)) { this.histories.delete(id); this.previous.delete(id); }
    for (const terminal of terminals) {
      const id = terminal.runtimeId, processes = snapshot.processes.get(id), previous = this.previous.get(id);
      let cpuPercent: number | null = null;
      if (processes && previous && snapshot.elapsedAt > previous.at) {
        const old = new Map(previous.processes.map(entry => [`${entry.pid}:${entry.started}`, entry.ticks]));
        const ticks = processes.reduce((sum, entry) => {
          const baseline = old.get(`${entry.pid}:${entry.started}`);
          return sum + (baseline === undefined ? 0 : Math.max(0, entry.ticks - baseline));
        }, 0);
        cpuPercent = ticks / snapshot.ticksPerSecond / ((snapshot.elapsedAt - previous.at) / 1000) * 100;
      }
      if (processes) this.previous.set(id, { at: snapshot.elapsedAt, processes });
      else this.previous.delete(id);
      const history = this.histories.get(id)?.samples ?? [];
      this.histories.set(id, {
        samples: [...history, { at, cpuPercent, memoryBytes: processes ? processes.reduce((sum, entry) => sum + entry.memoryBytes, 0) : null, tokens: null }].slice(-this.limit),
        resourceReason: processes ? undefined : snapshot.reason ?? 'Terminal process tree is not available.',
        tokenReason: terminal.profile === 'shell' ? 'Token usage does not apply to a shell.' : 'This AI CLI has not provided token telemetry. Output text is not a reliable token count.',
      });
    }
  }
  get(runtimeId: string): TerminalTelemetry | undefined { return this.histories.get(runtimeId); }
}
