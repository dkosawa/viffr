import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { verifiedWhisperModel, whisperAssets } from './whisper.ts';

const assets = whisperAssets();
if (!assets || !await verifiedWhisperModel(assets.model)) throw new Error('Invalid Whisper installation.');
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const { WhisperContext } = createRequire(import.meta.url)(assets.engine);
const context = new WhisperContext({ filePath: assets.model, useGpu: false });
try {
  const { promise } = context.transcribeData(Buffer.concat(chunks), {
    language: 'en', maxThreads: Math.min(4, availableParallelism()),
  });
  const { result } = await promise;
  if (typeof result !== 'string') throw new Error('Invalid Whisper result.');
  process.stdout.write(result);
} finally { context.releaseSync(); }
