import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { installLocalWhisperService, localTranscriptionCapability, localTranscriptionService, localWhisperUnit } from '../apps/host/platform/index.ts';
import type { LocalWhisperService } from '../apps/host/platform/index.ts';
const { values, positionals } = parseArgs({ allowPositionals: true, options: { config: { type: 'string' } } });
const action = positionals[0] ?? 'help';
try {
  if (action === 'help') console.log('Local transcription: plan|install --config FILE, enable, restart, stop, status, capability. Config contains absolute server, ffmpeg, model and vadModel paths plus port, threads and memoryMaxMiB. Installation never changes Viffr terminals.');
  else if (action === 'capability') console.log(JSON.stringify(localTranscriptionCapability()));
  else if (action === 'plan' || action === 'install') {
    if (!values.config) throw new Error('Supply --config FILE.');
    const config = JSON.parse(readFileSync(values.config, 'utf8')) as LocalWhisperService;
    const unit = localWhisperUnit(config);
    if (action === 'plan') console.log(unit);
    else { console.log(`Installed ${installLocalWhisperService(config)}`); await localTranscriptionService('reload'); }
  } else if (['enable', 'restart', 'stop', 'status'].includes(action)) console.log(await localTranscriptionService(action as 'enable' | 'restart' | 'stop' | 'status'));
  else throw new Error('Unknown local transcription command.');
} catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
