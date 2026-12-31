import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, statSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { runtimeSourceRoot } from './runtime.ts';
import type { Capability } from './types.ts';

export const whisperModel = {
  name: 'ggml-base.en-q5_1.bin', size: 59721011,
  sha256: '4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f',
};
export function whisperAssets(root = runtimeSourceRoot, platform: NodeJS.Platform = process.platform, arch: string = process.arch) {
  if (!['linux', 'darwin', 'win32'].includes(platform) || !['x64', 'arm64'].includes(arch)) return;
  return {
    engine: join(root, 'node_modules', '@fugood', `node-whisper-${platform}-${arch}`, 'index.node'),
    model: join(root, 'bin', 'whisper', whisperModel.name),
  };
}
export function bundledWhisperCapability(assets = whisperAssets()): Capability {
  if (!assets) return { available: false, reason: 'Built-in Whisper requires x64 or ARM64 on Linux, macOS or Windows.' };
  try {
    if (!statSync(assets.engine, { throwIfNoEntry: false })?.isFile())
      return { available: false, reason: 'Built-in Whisper is missing. Install Viffr for this computer with optional npm dependencies.' };
    const model = statSync(assets.model, { throwIfNoEntry: false });
    if (!model?.isFile() || model.size !== whisperModel.size)
      return { available: false, reason: 'Whisper model missing. Run npm run whisper:install in the checkout or reinstall the Viffr release.' };
    return { available: true };
  } catch {
    return { available: false, reason: 'Viffr cannot access the built-in Whisper files. Check installation permissions.' };
  }
}
export async function verifiedWhisperModel(path: string) {
  if (statSync(path, { throwIfNoEntry: false })?.size !== whisperModel.size) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex') === whisperModel.sha256;
}
// Install-time only. Source installs retain the verified model across npm ci.
export async function installWhisperModel(path: string, localCopy?: string, request = fetch) {
  if (await verifiedWhisperModel(path)) return;
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    const source = async () => {
      if (localCopy) return createReadStream(localCopy);
      const response = await request('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/' + whisperModel.name,
        { signal: AbortSignal.timeout(180000) });
      if (!response.ok || !response.body) throw new Error('Whisper model download failed (HTTP ' + response.status + ').');
      return Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>);
    };
    let size = 0;
    await pipeline(await source(), async function* (chunks: AsyncIterable<Uint8Array>) {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > whisperModel.size) throw new Error('Whisper model exceeds expected size.');
        yield chunk;
      }
    }, createWriteStream(temp, { flags: 'wx' }));
    if (!await verifiedWhisperModel(temp)) throw new Error('Whisper model checksum mismatch.');
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}

// A fresh process per recording keeps native code out of the host and frees
// the model, audio and scratch buffers even on cancellation or native failure.
export function runBundledWhisper(audio: Uint8Array, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = fileURLToPath(new URL('./whisper-worker.ts', import.meta.url));
  return new Promise<string>((resolve, reject) => {
    const child = execFile(process.execPath, [worker], { signal, windowsHide: true, maxBuffer: 256 * 1024 },
      (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin!.on('error', reject);
    child.stdin!.end(audio);
  });
}
