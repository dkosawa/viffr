import { builtInTerminals, TERMINAL_PROFILES } from "../../packages/sessions/index.ts";
import type { LaunchProfile, TerminalProfile, TerminalType, TerminalTypeView } from "../../packages/sessions/index.ts";
import { aiCli, aiCliSetup, brokenProgram, checkedVersion, hostPlatform } from "./platform/index.ts";
import type { HostPlatform } from "./platform/index.ts";

export function executable(command: string): string | undefined {
  return hostPlatform.resolveExecutable(command);
}
export function launchProfile(profile: TerminalProfile, platform: HostPlatform = hostPlatform): { command: string; args: string[] } | undefined {
  if (!platform.capabilities.terminalRuntime.available) return undefined;
  return profile === "shell" ? platform.shell() : platform.tool(profile);
}
export function availableProfiles(platform: HostPlatform = hostPlatform): LaunchProfile[] {
  return TERMINAL_PROFILES.map(id => {
    const { name: title, command } = builtInTerminals[id];
    const launch = launchProfile(id, platform);
    const available = !!launch;
    const version = launch && id !== 'shell' ? checkedVersion(launch.command) : undefined;
    return { id, title, available, ...(version && { version }), reason: available ? undefined : platform.capabilities.terminalRuntime.reason
      ?? `${command || title} is not installed or is not on the host service's PATH.` };
  });
}
/** The command a terminal type starts. An empty command is the host's default shell, with the type's arguments if it sets any. */
export function launchType(type: TerminalType, platform: HostPlatform = hostPlatform): { command: string; args: string[] } | undefined {
  if (!platform.capabilities.terminalRuntime.available) return undefined;
  if (!type.command) { const shell = platform.shell(); return shell && { command: shell.command, args: type.args.length ? [...type.args] : shell.args }; }
  const command = platform.resolveProgram(type.command, path => !!aiCli(type.command) && !!brokenProgram(path));
  return command ? { command, args: [...type.args] } : undefined;
}
export function terminalTypeViews(types: readonly TerminalType[], platform: HostPlatform = hostPlatform): TerminalTypeView[] {
  return types.map(type => {
    const launch = launchType(type, platform);
    const copy = !launch && aiCli(type.command) ? platform.resolveProgram(type.command) : undefined;
    const problem = copy && brokenProgram(copy);
    const setup = platform.capabilities.terminalRuntime.available
      ? aiCliSetup(platform.id, type.command, platform.shell(), platform.resolveExecutable, launch?.command) : undefined;
    return { ...type, available: !!launch, ...(setup ? { setup } : {}), ...(launch ? { resolvedCommand: launch.command } : { reason: platform.capabilities.terminalRuntime.reason
      ?? (problem ? `${copy} is installed but doesn’t run: ${problem}` : type.command ? `${type.command} is not installed, or is not on the host service's PATH or in ~/.local/bin.` : "No shell was found on this host.") }) };
  });
}
