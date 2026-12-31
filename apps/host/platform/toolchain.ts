import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import { commandResolver } from './launch.ts';
import type { LaunchEnvironment } from './launch.ts';

/** Link the Windows C runtime into the executable so the ZIP needs no VC redistributable. */
export function runtimeBuildArguments(id: NodeJS.Platform = process.platform) {
  return id === 'win32'
    ? ['rustc', '--release', '--locked', '-p', 'viffr-runtime', '--', '-C', 'target-feature=+crt-static']
    : ['build', '--release', '--locked', '-p', 'viffr-runtime'];
}

/** Rustup can live in CARGO_HOME or on PATH, including Homebrew-managed CI images. */
export function rustTool(name: 'cargo' | 'rustc', id: NodeJS.Platform = process.platform, context: LaunchEnvironment = { env: process.env, home: homedir() }) {
  const commands = commandResolver(id, context), path = id === 'win32' ? win32 : posix;
  const override = context.env[name.toUpperCase()];
  const cargoHome = context.env.CARGO_HOME ?? path.join(context.home, '.cargo');
  const executable = override ? commands.executable(override) : commands.executable(name)
    ?? commands.executable(path.join(cargoHome, 'bin', name));
  if (!executable) throw new Error(`Cannot find ${name}. Install Rust and add its bin directory to PATH, or set ${name.toUpperCase()} to an absolute executable path.`);
  return executable;
}
