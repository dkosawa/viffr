import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ServiceVersions } from '../../../packages/contracts/index.ts';
import { runtimeSourceRoot } from './runtime.ts';
import { bundledWhisperCapability, whisperAssets, whisperModel } from './whisper.ts';

function metadata(file: string) {
  try { return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null; }
  catch { return null; }
}
const version = (value: unknown) => typeof value === 'string' && /^\d+\.\d+\.\d+[-+.\w]{0,64}$/.test(value) ? value : undefined;
const revision = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{40,64}$/i.test(value) ? value.slice(0, 12) : undefined;

/** Snapshot at service startup. Never infer the running version from the Desktop
 * installer or a config file that may have been switched to a newer release. */
export function serviceVersions(root = runtimeSourceRoot): ServiceVersions {
  const release = metadata(join(root, 'viffr-release.json'));
  const runtime = metadata(join(root, 'runtime-manifest.json'));
  const whisper = whisperAssets(root);
  const voice = whisper && bundledWhisperCapability(whisper).available;
  return {
    service: version(release?.releaseVersion),
    launcher: version(process.env.WORKSPACE_LAUNCHER_VERSION),
    source: !release && process.env.WORKSPACE_EXECUTION_MODE !== 'release' ? version(metadata(join(root, 'package.json'))?.version) : undefined,
    build: revision(release?.commit),
    distribution: release?.distribution === 'service' ? 'headless' : release?.distribution === 'full' ? 'full' : undefined,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    runtime: runtime ? 'Rust' : 'node-pty',
    runtimeVersion: runtime ? version(runtime.engineVersion) : version(metadata(join(root, 'node_modules', 'node-pty', 'package.json'))?.version),
    runtimeBuild: revision(runtime?.sha256),
    whisper: voice ? version(metadata(join(dirname(whisper.engine), 'package.json'))?.version) : undefined,
    model: voice ? whisperModel.name : undefined,
  };
}
