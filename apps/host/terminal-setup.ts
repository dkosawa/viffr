import { resourceId } from "../../packages/sessions/index.ts";
import type { TerminalRecord, TerminalType } from "../../packages/sessions/index.ts";
import { aiCli, checkProgram, hostPlatform, shellLine } from "./platform/index.ts";
import type { HostPlatform } from "./platform/index.ts";
import { launchType } from "./profiles.ts";
import type { Catalog } from "./storage.ts";

/** What a type starts. For an AI CLI, the first installed copy that runs: each copy that fails is skipped by the next lookup. */
export async function launchableType(type: TerminalType, platform: HostPlatform = hostPlatform, check = checkProgram) {
  for (let launch = launchType(type, platform), last = ''; launch; last = launch.command, launch = launchType(type, platform)) {
    if (launch.command === last) return undefined;
    if (!aiCli(type.command) || !await check(launch.command)) return launch;
  }
  return undefined;
}

/** Moves a setup terminal on: `start` replaces its shell with the installed program, `done` puts the sign-in steps away. */
export async function advanceSetup(terminalId: string, workspaceId: string, runtimeId: unknown, step: unknown, catalog: Catalog, host: {
  type(id: string): TerminalType | undefined; write(terminal: TerminalRecord, line: string): Promise<void>; save(next: Catalog): void;
}, platform: HostPlatform = hostPlatform, launchable = launchableType): Promise<TerminalRecord> {
  resourceId(terminalId); resourceId(runtimeId);
  const terminal = catalog.terminals.find(item => item.id === terminalId);
  if (!terminal || terminal.workspaceId !== workspaceId || terminal.runtimeId !== runtimeId) throw new Error("Terminal identity does not match this workspace and runtime");
  if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId) || catalog.terminalDeletions?.some(item => item.terminalId === terminalId)) throw new Error("Deletion is in progress; this terminal cannot be set up");
  if (step !== "start" && step !== "done") throw new Error("Unknown setup step");
  const save = (next: TerminalRecord) => { host.save({ ...catalog, terminals: catalog.terminals.map(item => item.id === terminalId ? next : item) }); return next; };
  const { setup, ...rest } = terminal;
  if (step === "done") return setup === "sign-in" ? save(rest) : terminal;
  // A repeated click must not type the command into the program it started.
  if (setup !== "install") return terminal;
  const type = host.type(terminal.typeId ?? "");
  if (!type) throw new Error("This terminal type no longer exists. Close this terminal and choose another type.");
  const launch = await launchable(type, platform), shell = platform.shell();
  if (!launch) throw new Error(`${type.name} isn't installed yet, or doesn't run. Check the terminal for errors, then install it again.`);
  const line = shell && shellLine(shell, launch, true);
  if (!line) throw new Error(`${type.name} is installed. Close this terminal and start ${type.name} from Add terminal.`);
  await host.write(terminal, line);
  return save({ ...rest, profile: type.profile, setup: "sign-in" });
}
