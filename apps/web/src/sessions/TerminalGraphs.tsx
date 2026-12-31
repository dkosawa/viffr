import { useState } from 'react';
import { terminalGraphs } from '../../../../packages/sessions/index.ts';
import type { TerminalMetricSample, TerminalRecord } from '../../../../packages/sessions/index.ts';
import { useSessions } from './useSessions.ts';
import { terminalTypeOf, useTerminalTypes } from './useTerminalTypes.ts';
import type { TerminalGraphChoice } from '../../../../packages/sessions/index.ts';
import { cpuActivity, graphCeiling, graphSamples } from './graph-data.ts';
import type { GraphMetric } from './graph-data.ts';
import './terminal-graphs.css';

type Metric = GraphMetric;
function format(value: number | null, metric: Metric): string {
  if (value === null) return 'Unavailable';
  if (metric === 'cpuPercent') return `${value.toFixed(1)}%`;
  if (metric === 'tokens') return value.toLocaleString();
  return value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GiB` : `${(value / 1024 ** 2).toFixed(1)} MiB`;
}
function Graph({ metric, label, samples, reason, stale }: { metric: Metric; label: string; samples: TerminalMetricSample[]; reason: string; stale: boolean }) {
  const [selectedAt, setSelectedAt] = useState<number | null>(null);
  const [active, setActive] = useState(false);
  const index = selectedAt === null ? samples.length - 1 : Math.max(0, samples.findIndex(sample => sample.at >= selectedAt));
  const sample = samples[index], value = sample?.[metric] ?? null;
  const max = graphCeiling(metric, samples);
  const scale = metric === 'cpuPercent' ? `0–${max}%` : undefined;
  const activity = metric === 'cpuPercent' ? cpuActivity(samples.at(-1)?.cpuPercent ?? null, stale) : undefined;
  const x = (i: number) => 2 + (i / Math.max(1, samples.length - 1)) * 96;
  const y = (value: number) => 29 - (value / max) * 25;
  let pen = false;
  const path = samples.map((point, i) => {
    const value = point[metric];
    if (value === null) { pen = false; return ''; }
    const segment = `${pen ? 'L' : 'M'}${x(i).toFixed(2)},${y(value).toFixed(2)}`; pen = true; return segment;
  }).join(' ');
  const detail = `${label}: ${format(value, metric)}${stale ? ' · stale' : ''}${sample ? ` · ${new Date(sample.at).toLocaleTimeString()}` : ''}. ${activity ? `Current CPU activity: ${activity.label}. ` : ''}${value === null ? reason : metric === 'cpuPercent' ? `Auto scale ${scale}. 100% equals one CPU core. Includes runtime and descendants.` : metric === 'memoryBytes' ? 'Process tree resident memory; shared pages may be counted more than once.' : 'Provider-reported tokens.'}`;
  return <div className={`terminal-graph graph-${metric}${activity ? ` cpu-${activity.id}` : ''}${stale ? ' is-stale' : ''}`} tabIndex={0} role="img" aria-label={detail} title={detail}
    onFocus={() => { setActive(true); setSelectedAt(null); }} onBlur={() => { setActive(false); setSelectedAt(null); }}
    onPointerMove={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      const i = Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * (samples.length - 1));
      setSelectedAt(samples[i]?.at ?? null); setActive(true);
    }} onPointerLeave={event => { setSelectedAt(null); setActive(event.currentTarget === document.activeElement); }}
    onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? samples.length - 1 : Math.max(0, Math.min(samples.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1)));
      setSelectedAt(samples[next]?.at ?? null);
    }}>
    <span className="graph-caption"><span>{label}{activity && <span className="cpu-status"> · {activity.label}</span>}</span><span>{active ? value === null ? '—' : format(value, metric) : stale ? 'STALE' : value === null ? 'N/A' : scale ?? 'LIVE'}</span></span>
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      <path className="graph-grid" d="M0 8H100M0 19H100M0 30H100M25 0V32M50 0V32M75 0V32"/>
      {path && <path className="graph-trace" d={path}/>}
      {!path && <path className="graph-empty" d="M3 22H97"/>}
      {active && value !== null && <><path className="graph-cursor" d={`M${x(index)} 0V32`}/><circle cx={x(index)} cy={y(value)} r="2"/></>}
    </svg>
    {active && <span className="graph-readout">{value === null ? reason : `${new Date(sample!.at).toLocaleTimeString()}${scale ? ` · scale ${scale}` : ''}${stale ? ' · last known' : ''}`}</span>}
  </div>;
}

/** Subscribes to samples itself, so the rest of the dashboard doesn't redraw every second. */
export function DashboardTerminalGraphs({ terminal, offline }: { terminal: TerminalRecord; offline: boolean }) {
  const { terminals } = useSessions(terminal.workspaceId), { index } = useTerminalTypes(terminal.workspaceId);
  const record = terminals.find(item => item.id === terminal.id && item.runtimeId === terminal.runtimeId);
  return record && record.state === 'running' ? <TerminalGraphs terminal={record} visible={terminalGraphs(terminalTypeOf(record, index.types))} offline={offline}/> : null;
}

export function TerminalGraphs({ terminal, visible, offline }: { terminal: TerminalRecord; visible: TerminalGraphChoice; offline: boolean }) {
  const telemetry = terminal.telemetry, samples = graphSamples(telemetry?.samples ?? []);
  const stale = offline || (!!samples.length && Date.now() - samples.at(-1)!.at > 8000);
  const waiting = 'Waiting for host telemetry. Restart the host after updating.';
  const entries = [
    { show: visible.cpu, metric: 'cpuPercent' as const, label: 'CPU', reason: telemetry?.resourceReason ?? 'Waiting for the next CPU sample.' },
    { show: visible.memory, metric: 'memoryBytes' as const, label: 'MEM', reason: telemetry?.resourceReason ?? waiting },
    { show: visible.tokens, metric: 'tokens' as const, label: 'TOK', reason: telemetry?.tokenReason ?? (terminal.profile === 'shell' ? 'Not applicable to shells.' : 'Provider token telemetry unavailable.') },
  ].filter(entry => entry.show);
  if (!entries.length) return null;
  return <div className="terminal-graphs" aria-label={`${terminal.name} measurements`}>{entries.map(entry => <Graph key={entry.metric} {...entry} samples={samples} stale={stale} reason={!telemetry && entry.metric !== 'tokens' ? waiting : entry.reason}/>)}</div>;
}
