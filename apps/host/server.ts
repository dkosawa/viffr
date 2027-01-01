import { workspaceAppRequest } from './workspace-apps/routes.ts';
import { WorkspaceAppError } from './workspace-apps/service.ts';
import { TerminalControl } from './terminal-control.ts';
import { TerminalStreams } from './terminal-stream.ts';
import { viffrMcpConfiguration } from './mcp/config.ts';
import { forwardUpgrade, rejectUpgrade } from './web/upgrade.ts';
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { grokComposer, grokNeedsInput, grokWorking, supportsAutoApproval, antigravityMenu, antigravitySetup, autoApprovalActive, autoApprovalChoices, autoApprovalSetting, defaultTerminalTypes, parseCreate, resourceId, specialAgentStartup, terminalActivity } from "../../packages/sessions/index.ts";
import type { TerminalRecord, TerminalType } from "../../packages/sessions/index.ts";
import { dataRoot, ensureDirectory, loadCatalog, readJson, saveCatalog, writeJson } from "./storage.ts";
import { availableProfiles, terminalTypeViews } from "./profiles.ts";
import { advanceSetup, launchableType } from "./terminal-setup.ts";
import { SpecialAgentStore } from "./special-agents.ts";
import { TerminalTypeStore } from "./terminal-types.ts";
import { AppearanceStore } from "./appearance.ts";
import { AppSettingsStore } from "./app-settings.ts";
import { DictationError, DictationService } from './dictation.ts';
import { DeviceSettings } from './device-settings.ts';
import { whisperMaxBytes } from '../../packages/transcription/index.ts';
import { sendStartupInput } from "./terminal-startup.ts";
import { body, rpc } from "./transport.ts";
import type { KeeperConfig } from "./runtime-config.ts";
import { CheckpointActivity } from "./activity.ts";
import { WorkspaceDirectories } from "./workspace-directories.ts";
import { deleteWorkspace } from "./workspace-deletion.ts";
import { killTerminal } from './terminal-deletion.ts';
import { renameTerminal } from './terminal-metadata.ts';
import { TerminalPrompts } from "./terminal-prompts.ts";
import { TerminalTasks } from "./terminal-tasks.ts";
import { approvalScreen, TerminalApprovals, configureAutoApproval } from './terminal-approvals.ts';
import type { TerminalUpdate } from '../../packages/sessions/index.ts';
import { fileRequest, transfers } from "./files/routes.ts";
import { receiveAttachment } from './files/attachment.ts';
import { transferPath } from './files/transfer.ts';
import { hostPlatform, serviceVersions, runAgent, ensurePrivateDirectory, validatePrivateFile, createPrivateFile } from "./platform/index.ts";
import { noteRequest } from "./notes/routes.ts";
import { viffRequest } from "./viffs/routes.ts";
import { debateRequest } from "./debates/routes.ts";
import { DebateService } from "./debates/service.ts";
import { acquireHostLock } from "./platform/service.ts";
import type { Catalog } from "./storage.ts";
import { repositoryRequest } from "./repos/routes.ts";

import { WorkspaceStateStore, WorkspaceStateError } from './workspaces/store.ts';
import { workspaceRequest } from './workspaces/routes.ts';
import { Connections, ConnectionError } from './connections/manager.ts';
import { connectionRequest } from './connections/routes.ts';
import { tailscaleSettingsRequest } from './service/tailscale-settings.ts';
import type { TailscaleSettingsController } from './service/tailscale-settings.ts';
let tailscaleSettings: TailscaleSettingsController | undefined;
let managedShutdown: (() => void) | undefined;
export function setManagedShutdown(handler: () => void) { managedShutdown = handler; }
export function setTailscaleSettings(controller: TailscaleSettingsController) { tailscaleSettings = controller; }

hostPlatform.assertHostAvailable();
ensurePrivateDirectory(dataRoot);
const releaseOwnership = await acquireHostLock(dataRoot);
const versions = serviceVersions();
const tokenPath = join(dataRoot, "host.token");
if (!existsSync(tokenPath)) createPrivateFile(tokenPath, randomBytes(32).toString("hex"));
validatePrivateFile(tokenPath);
const token = readFileSync(tokenPath, "utf8").trim();
let catalog: Catalog;
const port = Number(process.env.WORKSPACE_HOST_PORT ?? 4317);
let mutation = Promise.resolve();
const checkpointActivity = new CheckpointActivity();
const workspaceDirectories = new WorkspaceDirectories(dataRoot);
const workspaceState = new WorkspaceStateStore(dataRoot);
const connections = new Connections(dataRoot, () => workspaceState.list().hostId);
const terminalTasks = new TerminalTasks(dataRoot);
const terminalPrompts = new TerminalPrompts(dataRoot, (runtimeId, text, now) => terminalTasks.submitted(runtimeId, text, now));
const terminalControl = new TerminalControl(terminalPrompts);
const terminalApprovals = new TerminalApprovals(dataRoot);
const approvalChecks = new Map<string, Promise<void>>();
let approvalsClosing = false;
const terminalTypes = new TerminalTypeStore(dataRoot);
const specialAgents = new SpecialAgentStore(dataRoot);
const appearance = new AppearanceStore(dataRoot);
const appSettings = new AppSettingsStore(dataRoot);
const dictation = new DictationService(dataRoot);
const deviceSettings = new DeviceSettings(dataRoot, { appearance, apps: appSettings, voice: dictation });
const debates = new DebateService({
  dataRoot,
  folder: workspaceId => {
    if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)) throw new Error("Workspace deletion is in progress or completed.");
    return workspaceDirectories.ensure(workspaceId, workspaceState.list().workspaces.find(item => item.id === workspaceId)?.name);
  },
  types: () => terminalTypeViews(terminalTypes.list().types),
  specialAgents: () => specialAgents.list().agents,
  mutate: run => { const operation = mutation.then(run); mutation = operation.then(() => {}, () => {}); return operation; },
  run: input => runAgent(input, hostPlatform.resolveExecutable),
});
function configFor(terminal: TerminalRecord): KeeperConfig {
  const config = readJson<KeeperConfig>(join(dataRoot, "runtimes", terminal.runtimeId, "config.json"));
  if (!config) throw new Error("Runtime configuration is missing");
  return config;
}
async function status(terminal: TerminalRecord): Promise<TerminalRecord> {
  terminal = { ...terminal, autoApproval: autoApprovalActive(terminal.autoApproval, Date.now()) ? terminal.autoApproval : undefined,
    autoApprovalError: terminalApprovals.error(terminal.runtimeId) };
  try {
    const config = configFor(terminal);
    const result = await rpc<{ state: "running" | "exited"; exitCode?: number; screenTail?: string; lastOutputAt?: number }>(hostPlatform.runtimeEndpoint(config.directory), config.token, "/status");
    const sample = result.screenTail === undefined && result.state === "running"
      ? await checkpointActivity.read(terminal.runtimeId, join(config.directory, "state.json"), Date.now()) : result;
    const now = Date.now(), activity = terminalActivity(terminal.profile, result.state, now, sample?.screenTail, sample?.lastOutputAt);
    return { ...terminal, state: result.state, exitCode: result.exitCode, error: undefined, activity,
      task: terminal.profile === 'shell' ? undefined : terminalTasks.observe(terminal.runtimeId, activity, now) };
  } catch {
    const saved = readJson<{ state: string; exitCode?: number; error?: string }>(join(dataRoot, "runtimes", terminal.runtimeId, "state.json"));
    return { ...terminal, state: saved?.state === "exited" ? "exited" : "unavailable", exitCode: saved?.exitCode,
      error: saved?.error ?? "Runtime is unavailable. A host reboot or runtime failure may have ended this process." };
  }
}
function controlFor(terminal: TerminalRecord, config: KeeperConfig) {
  const runtimeId = terminal.runtimeId;
  if (runtimeId !== config.runtimeId || config.directory !== join(dataRoot, 'runtimes', runtimeId)) throw new Error('Runtime identity changed');
  const endpoint = hostPlatform.runtimeEndpoint(config.directory);
  return terminalControl.forRuntime(runtimeId, {
    read: (client, after) => rpc<TerminalUpdate>(endpoint, config.token, `/read?client=${client}&after=${after}`),
    release: client => rpc(endpoint, config.token, '/release', { runtimeId, client }),
  });
}
function currentTerminal(terminal: TerminalRecord) {
  return catalog.terminals.find(item => item.id === terminal.id && item.runtimeId === terminal.runtimeId
    && !catalog.terminalDeletions?.some(deletion => deletion.terminalId === item.id)
    && !catalog.workspaceDeletions?.some(deletion => deletion.workspaceId === item.workspaceId));
}
function checkApproval(terminal: TerminalRecord, client: string, release = false) {
  if (approvalsClosing || approvalChecks.has(terminal.runtimeId) || !autoApprovalActive(currentTerminal(terminal)?.autoApproval, Date.now())) return;
  const operation = terminalPrompts.exclusive(terminal.runtimeId, async () => {
    const config = configFor(terminal);
    if (config.runtimeId !== terminal.runtimeId || config.directory !== join(dataRoot, 'runtimes', terminal.runtimeId)) throw new Error('Runtime identity changed');
    const endpoint = hostPlatform.runtimeEndpoint(config.directory);
    try {
      await terminalApprovals.check(() => currentTerminal(terminal), {
        read: () => rpc<TerminalUpdate>(endpoint, config.token, `/read?client=${client}&after=-1`),
        enter: () => rpc(endpoint, config.token, '/write', { runtimeId: terminal.runtimeId, client, commandId: randomUUID(), data: '\r' }),
      });
    } finally {
      if (release) await rpc(endpoint, config.token, '/release', { runtimeId: terminal.runtimeId, client }).catch(() => {});
    }
  }).catch(() => {}).finally(() => { approvalChecks.delete(terminal.runtimeId); });
  approvalChecks.set(terminal.runtimeId, operation);
}
/** Runs in the background so creation returns at once; the new view watches until the prompt is typed. */
function startupInput(terminal: TerminalRecord, config: KeeperConfig, type: TerminalType, agentPrompt?: string) {
  if (!type.startupInput && agentPrompt === undefined) return;
  const endpoint = hostPlatform.runtimeEndpoint(config.directory), client = `startup-${randomUUID()}`;
  const command = (path: string, data: Record<string, unknown> = {}) => rpc(endpoint, config.token, path, { ...data, runtimeId: terminal.runtimeId, client });
  void sendStartupInput({
    read: after => rpc(endpoint, config.token, `/read?client=${client}&after=${after}`),
    // Never paste a preset or press Enter into a first-run menu.
    ready: type.profile !== 'antigravity' && type.profile !== 'grok' ? undefined : async () => {
      const snapshot = await rpc<TerminalUpdate>(endpoint, config.token, `/read?client=${client}&after=-1`);
      const screen = await approvalScreen(snapshot);
      if (type.profile === 'grok') {
        if (!screen || grokNeedsInput(screen) || grokWorking(screen)) return false;
        return grokComposer(screen.split('\n'))?.text === '';
      }
      return !!screen?.trim() && !antigravitySetup(screen) && !antigravityMenu(screen);
    },
    write: data => command("/write", { commandId: randomUUID(), data }),
    release: () => command("/release"),
  }, agentPrompt ?? type.startupInput, agentPrompt === undefined ? type.submitStartupInput : true, { bracketedPaste: agentPrompt !== undefined }).catch(() => {});
}
/** Submits one line as the host, borrowing input from the view that holds it. */
async function typeLine(terminal: TerminalRecord, line: string) {
  const config = configFor(terminal), endpoint = hostPlatform.runtimeEndpoint(config.directory);
  const control = controlFor(terminal, config), client = `setup-${randomUUID()}`;
  const update = await control.read(client, -1, false);
  try {
    if (update.state !== 'running') throw new Error('That terminal has exited.');
    if (!update.control) {
      if (!update.handoff) throw new Error('The terminal is busy. Try again in a moment.');
      await control.take(client, update.handoff, false);
    }
    await rpc(endpoint, config.token, '/write', { runtimeId: terminal.runtimeId, client, commandId: randomUUID(), data: line + '\r' });
  } finally { await control.release(client).catch(() => {}); }
}
async function createTerminal(value: unknown): Promise<TerminalRecord> {
  const input = parseCreate(value);
  if (catalog.workspaceDeletions?.some(item => item.workspaceId === input.workspaceId)) throw new Error("This workspace is being deleted or has been deleted. Retry deletion or return to the dashboard.");
  const fingerprint = JSON.stringify(input);
  const previous = catalog.requests[input.requestId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error("Creation request ID was reused");
    const terminal = catalog.terminals.find(terminal => terminal.id === previous.terminalId);
    if (!terminal || catalog.terminalDeletions?.some(item => item.terminalId === terminal.id)) throw new Error('This creation request belongs to a killed terminal. Create a new terminal instead.');
    return status(terminal);
  }
  // Older clients send only a profile; the built-in types share those IDs.
  const typeId = input.typeId ?? input.profile;
  const type = terminalTypes.find(typeId) ?? (input.typeId === undefined ? defaultTerminalTypes().find(item => item.id === typeId) : undefined);
  if (!type) throw new Error("This terminal type no longer exists. Choose another type, or add it again in Settings → Apps → Terminal.");
  if (!supportsAutoApproval(type.profile) && input.autoApproval && input.autoApproval !== 'off') throw new Error('Auto-approval requires an AI activity profile with supported approvals.');
  const agent = input.specialAgentId === undefined ? undefined : specialAgents.find(input.specialAgentId);
  if (input.specialAgentId !== undefined && !agent) throw new Error("This special agent no longer exists. Choose another agent or create it again.");
  const agentPrompt = agent ? specialAgentStartup(type, agent) : undefined;
  let launch = await launchableType(type), profile = type.profile, setup: TerminalRecord['setup'];
  if (!launch && input.setup && terminalTypeViews([type])[0]!.setup) {
    if (agent) throw new Error(`Set up ${type.name} first, then start ${agent.name}.`);
    launch = hostPlatform.shell(); profile = 'shell'; setup = 'install';
  }
  const problem = launch ? undefined : terminalTypeViews([type])[0]!.reason;
  if (problem?.includes('doesn’t run')) throw new Error(`${problem}. Choose ${type.name} again to set it up.`);
  if (!launch) throw new Error(`${type.name} can't start: ${type.command || "the default shell"} was not found on this host. Install it or change the type's command in Settings → Apps → Terminal.`);
  // Fail before writing a session record when its native dependency is missing.
  const runtime = await hostPlatform.verifyTerminalRuntime();
  let session = catalog.sessions.find(item => item.workspaceId === input.workspaceId);
  if (input.sessionId && input.sessionId !== session?.id) throw new Error("Refresh the app to use this workspace's session");
  const createdAt = new Date().toISOString();
  // Persist the deadline with the terminal. A retried creation returns above,
  // preserving any later change to the setting, including expiry or Off.
  const autoApproval = autoApprovalSetting(input.autoApproval ?? 'off', Date.now());
  if (catalog.terminals.some(item => item.workspaceId === input.workspaceId) && !workspaceDirectories.find(input.workspaceId)) {
    throw new Error("Existing workspace directory could not be located; restore its directory mapping before starting another terminal");
  }
  const cwd = workspaceDirectories.ensure(input.workspaceId, input.workspaceName);
  if (!session) session = { id: randomUUID(), workspaceId: input.workspaceId, name: "Session", createdAt };
  const terminal: TerminalRecord = { id: randomUUID(), runtimeId: randomUUID(), workspaceId: input.workspaceId,
    sessionId: session.id, name: input.name, profile, typeId: type.id, state: "starting", createdAt,
    ...(setup ? { setup } : {}),
    ...(autoApproval ? { autoApproval } : {}),
    ...(agent ? { specialAgent: { id: agent.id, name: agent.name, icon: agent.icon } } : {}) };
  const directory = join(dataRoot, "runtimes", terminal.runtimeId); ensurePrivateDirectory(directory);
  const config: KeeperConfig = { version: 1, runtimeId: terminal.runtimeId, token: randomBytes(32).toString("hex"), directory, cwd, runtime, ...launch };
  createPrivateFile(join(directory, "config.json"), JSON.stringify(config));
  const next = { ...catalog,
    sessions: catalog.sessions.some(item => item.id === session!.id) ? catalog.sessions : [...catalog.sessions, session],
    terminals: [...catalog.terminals, terminal],
    requests: { ...catalog.requests, [input.requestId]: { fingerprint, terminalId: terminal.id } },
  };
  saveCatalog(next); catalog = next;
  hostPlatform.launchKeeper({ configPath: join(directory, "config.json"), cwd, logPath: join(directory, "keeper.log"), runtime,
    onError: error => writeJson(join(directory, "state.json"), { state: "unavailable", error: error.message }) });
  for (let attempt = 0; attempt < 30; attempt++) {
    await delay(100);
    const result = await status(terminal);
    if (result.state !== "unavailable") { if (!setup) startupInput(terminal, config, type, agentPrompt); return result; }
  }
  return status(terminal);
}
const server = createServer(async (request, response) => {
  response.setHeader("content-type", "application/json"); response.setHeader("cache-control", "no-store");
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(JSON.stringify({ error: "Unauthorized" })); return; }
  try {
    const url = new URL(request.url ?? "/", "http://host");
    const targetHost = request.headers['x-viffr-target-host'];
    if (targetHost !== undefined && targetHost !== workspaceState.list().hostId) throw new ConnectionError('The remote host identity changed. Verify the machine and add the connection again.', 409);
    if (request.method === 'GET' && url.pathname === '/api/service/status') {
      response.writeHead(managedShutdown ? 200 : process.env.WORKSPACE_MANAGED_SERVICE === '1' ? 503 : 404).end(JSON.stringify({ ready: !!managedShutdown, versions }));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/service/stop') {
      if (!managedShutdown || (await body(request)).confirm !== 'stop-host') throw new Error('This host is not a managed service or shutdown was not confirmed.');
      response.setHeader('connection', 'close');
      response.writeHead(202).end(JSON.stringify({ stopping: true }), () => setImmediate(managedShutdown!));
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/mcp/config') {
      response.end(JSON.stringify(viffrMcpConfiguration(dataRoot, {
        access: url.searchParams.get('access') ?? undefined, workspaceId: url.searchParams.get('workspaceId') ?? undefined,
      }))); return;
    }
    if (url.pathname === '/api/settings/tailscale') {
      response.end(JSON.stringify(await tailscaleSettingsRequest(request, tailscaleSettings))); return;
    }
    if (url.pathname === '/api/dictation/settings') {
      if (request.method === 'GET') { response.end(JSON.stringify(deviceSettings.store(request, 'voice').settings())); return; }
      if (request.method !== 'POST') throw new DictationError('Unsupported voice settings method.', 405);
      const input = await body(request, 2 * 1024 * 1024);
      const operation = mutation.then(() => deviceSettings.store(request, 'voice', true).save(input)); mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    if (url.pathname === '/api/dictation/transcribe') {
      if (request.method !== 'POST') throw new DictationError('Unsupported transcription method.', 405);
      const controller = new AbortController();
      const cancel = () => { if (!response.writableFinished) controller.abort(); };
      response.on('close', cancel);
      try { response.end(JSON.stringify(await deviceSettings.store(request, 'voice').transcribe(await body(request, 16 * 1024 * 1024 + 65536), controller.signal))); }
      finally { response.off('close', cancel); }
      return;
    }
    if (url.pathname === '/api/dictation/jobs') {
      if (request.method !== 'POST') throw new DictationError('Unsupported transcription method.', 405);
      const result = deviceSettings.store(request, 'voice').start(await body(request, Math.ceil(whisperMaxBytes / 3) * 4 + 65536));
      response.writeHead(result.status === 'complete' ? 200 : 202).end(JSON.stringify(result)); return;
    }
    const dictationJob = url.pathname.match(/^\/api\/dictation\/jobs\/([a-zA-Z0-9_-]{10,96})$/);
    if (dictationJob) {
      if (request.method !== 'GET' && request.method !== 'DELETE') throw new DictationError('Unsupported transcription job method.', 405);
      const voice = deviceSettings.store(request, 'voice');
      response.end(JSON.stringify(request.method === 'DELETE' ? voice.cancel(dictationJob[1]!) : voice.job(dictationJob[1]!))); return;
    }
    if (url.pathname === '/api/connections' || url.pathname.startsWith('/api/connections/')) {
      await connectionRequest(request, response, url, connections); return;
    }
    if (url.pathname.startsWith('/api/workspace-state/')) {
      const operation = mutation.then(() => {
        workspaceState.reconcileDeleted((catalog.workspaceDeletions ?? []).filter(item => item.phase === 'deleted').map(item => item.workspaceId));
        return workspaceRequest(request, url, workspaceState, (catalog.workspaceDeletions ?? []).map(item => item.workspaceId));
      });
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    if (url.pathname.startsWith("/api/notes/")) {
      const workspaceId = resourceId(url.searchParams.get("workspaceId"));
      const operation = mutation.then(() => {
        if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)) throw new Error("Workspace deletion is in progress or completed.");
        return noteRequest(request, url, dataRoot, workspaceDirectories);
      });
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    if (url.pathname.startsWith('/api/workspace-apps/')) {
      const workspaceId = resourceId(url.searchParams.get('workspaceId'));
      const operation = mutation.then(() => {
        if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)) throw new Error('Workspace deletion is in progress or completed.');
        return workspaceAppRequest(request, url, workspaceId, dataRoot, workspaceDirectories);
      });
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    if (url.pathname.startsWith("/api/viffs/")) {
      const workspaceId = resourceId(url.searchParams.get("workspaceId"));
      const operation = mutation.then(() => {
        if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)) throw new Error("Workspace deletion is in progress or completed.");
        return viffRequest(request, url, workspaceId, workspaceDirectories);
      });
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    if (url.pathname.startsWith("/api/debates/")) {
      response.end(JSON.stringify(await debateRequest(request, url, debates, path => workspaceDirectories.containing(path)))); return;
    }
    if (url.pathname.startsWith("/api/repos/")) {
      const workspaceId = resourceId(url.searchParams.get("workspaceId"));
      const run = () => {
        if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)) throw new Error("Workspace deletion is in progress or completed.");
        return repositoryRequest(request, url, dataRoot);
      };
      if (["link", "unlink", "settings"].includes(url.pathname.slice("/api/repos/".length))) {
        const operation = mutation.then(run);
        mutation = operation.then(() => {}, () => {});
        response.end(JSON.stringify(await operation));
      } else response.end(JSON.stringify(await run()));
      return;
    }
    if ((request.method === 'GET' || request.method === 'HEAD') && transferPath.test(request.url!)) {
      await transfers.serve(request, response, dataRoot, workspaceDirectories,
        id => !!catalog.workspaceDeletions?.some(item => item.workspaceId === id));
      return;
    }
    if (url.pathname.startsWith("/api/files/")) {
      const workspaceId = resourceId(url.searchParams.get("workspaceId"));
      const attachment = request.method === 'POST' && url.pathname === '/api/files/attach'
        ? await receiveAttachment(dataRoot, url.searchParams, request) : undefined;
      try {
        const operation = mutation.then(() => {
          if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)) throw new Error("Workspace deletion is in progress or completed.");
          if (attachment) return attachment.save(workspaceDirectories.find(workspaceId));
          return fileRequest(request, url, dataRoot, workspaceDirectories);
        });
        mutation = operation.then(() => {}, () => {});
        response.end(JSON.stringify(await operation)); return;
      } finally { await attachment?.discard(); }
    }
    if (request.method === "GET" && url.pathname === "/api/host") {
      response.setHeader("x-viffr-host", "1");
      response.end(JSON.stringify({ version: 1, connectionProtocol: 1, versions, profiles: availableProfiles(), platform: hostPlatform.id, capabilities: hostPlatform.capabilities, executionMode: process.env.WORKSPACE_EXECUTION_MODE ?? "manual" })); return;
    }
    if (url.pathname === "/api/appearance" || url.pathname === "/api/appearance/image") {
      const image = url.pathname.endsWith("/image");
      if (request.method === "GET") { response.end(JSON.stringify(image ? appearance.image(String(url.searchParams.get("id"))) : deviceSettings.store(request, 'appearance').list())); return; }
      const input = await body(request, image ? 4 * 1024 * 1024 : 65536);
      const operation = mutation.then(() => {
        if (image) return appearance.storeImage(input.src);
        if (input.workspaceId !== undefined && (catalog.workspaceDeletions ?? []).some(item => item.workspaceId === input.workspaceId)) throw new Error("Workspace deletion is in progress or completed.");
        return deviceSettings.store(request, 'appearance', true).save(input, workspaceState.list().workspaces.map(item => item.id));
      });
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    if (url.pathname === "/api/device-settings") {
      if (request.method === "GET") { response.end(JSON.stringify(deviceSettings.list(request))); return; }
      const input = await body(request);
      response.end(JSON.stringify(deviceSettings.reset(request, input.reset))); return;
    }
    if (url.pathname === "/api/app-settings") {
      if (request.method === "GET") { response.end(JSON.stringify(deviceSettings.store(request, 'apps').list())); return; }
      const input = await body(request, 262144);
      const operation = mutation.then(() => deviceSettings.store(request, 'apps', true).save(input));
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    if (url.pathname === "/api/special-agents") {
      if (request.method === "GET") { response.end(JSON.stringify(specialAgents.list())); return; }
      if (request.method !== "POST") { response.writeHead(405).end(JSON.stringify({ error: "Method not allowed" })); return; }
      const input = await body(request, 8 * 1024 * 1024);
      const operation = mutation.then(() => specialAgents.save(input));
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    if (url.pathname === "/api/terminal-types") {
      if (request.method === "GET") { const list = terminalTypes.list(); response.end(JSON.stringify({ ...list, types: terminalTypeViews(list.types), autoApprovalChoices })); return; }
      const input = await body(request, 2 * 1024 * 1024);
      const operation = mutation.then(() => terminalTypes.save(input));
      mutation = operation.then(() => {}, () => {});
      const saved = await operation;
      response.end(JSON.stringify({ ...saved, types: terminalTypeViews(saved.types), autoApprovalChoices })); return;
    }
    if (request.method === "GET" && url.pathname === "/api/sessions") {
      const workspaceId = resourceId(url.searchParams.get("workspaceId"));
      response.end(JSON.stringify({ sessions: catalog.sessions.filter(session => session.workspaceId === workspaceId),
        deletedTerminalIds: (catalog.terminalDeletions ?? []).filter(item => item.workspaceId === workspaceId && item.phase === 'deleted').map(item => item.terminalId),
        terminalCleanup: hostPlatform.capabilities.runtimeCleanup,
        debates: debates.progressFor(workspaceId),
        terminals: await Promise.all(catalog.terminals.filter(terminal => terminal.workspaceId === workspaceId).map(status)),
        rootPath: catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)
          ? workspaceDirectories.deletionPath(workspaceId) : workspaceDirectories.find(workspaceId) })); return;
    }
    if (request.method === "POST" && url.pathname === "/api/terminals") {
      const input = await body(request);
      const operation = mutation.then(() => createTerminal(input));
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    const deletion = /^\/api\/workspaces\/([a-zA-Z0-9_-]+)\/delete$/.exec(url.pathname);
    if (request.method === "POST" && deletion) {
      const input = await body(request);
      const operation = mutation.then(async () => {
        // Check workspace metadata before destructive work. Completed runtime deletions are reconciled on retry/read.
        workspaceState.list();
        await deleteWorkspace(deletion[1]!, input.confirmWorkspaceId, catalog, {
          dataRoot, directories: workspaceDirectories, save: next => { saveCatalog(next); catalog = next; },
        });
        workspaceState.reconcileDeleted([deletion[1]!]);
      });
      mutation = operation.then(() => {}, () => {});
      await operation; response.end(JSON.stringify({ deleted: true })); return;
    }
    const approval = /^\/api\/terminals\/([a-zA-Z0-9_-]+)\/auto-approval$/.exec(url.pathname);
    if (request.method === 'POST' && approval) {
      const input = await body(request), workspaceId = resourceId(url.searchParams.get('workspaceId'));
      const operation = mutation.then(() => configureAutoApproval(approval[1]!, workspaceId, input.runtimeId, input.choice, catalog,
        next => { saveCatalog(next); catalog = next; }, Date.now(), { minutes: input.minutes, expectedUntil: input.expectedUntil }));
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    const rename = /^\/api\/terminals\/([a-zA-Z0-9_-]+)\/rename$/.exec(url.pathname);
    if (request.method === 'POST' && rename) {
      const input = await body(request);
      const workspaceId = resourceId(url.searchParams.get('workspaceId'));
      const operation = mutation.then(() => renameTerminal(rename[1]!, workspaceId, input.runtimeId, input.name, input.expectedName, catalog,
        next => { saveCatalog(next); catalog = next; }));
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await operation)); return;
    }
    const setup = /^\/api\/terminals\/([a-zA-Z0-9_-]+)\/setup$/.exec(url.pathname);
    if (request.method === 'POST' && setup) {
      const input = await body(request), workspaceId = resourceId(url.searchParams.get('workspaceId'));
      const operation = mutation.then(() => advanceSetup(setup[1]!, workspaceId, input.runtimeId, input.step, catalog, {
        type: id => terminalTypes.find(id),
        write: (terminal, data) => typeLine(terminal, data),
        save: next => { saveCatalog(next); catalog = next; },
      }));
      mutation = operation.then(() => {}, () => {});
      response.end(JSON.stringify(await status(await operation))); return;
    }
    const kill = /^\/api\/terminals\/([a-zA-Z0-9_-]+)\/kill$/.exec(url.pathname);
    if (request.method === 'POST' && kill) {
      const input = await body(request);
      const workspaceId = resourceId(url.searchParams.get('workspaceId'));
      const operation = mutation.then(() => killTerminal(kill[1]!, workspaceId, input.runtimeId, input.confirmTerminalId, catalog, {
        dataRoot, save: next => { saveCatalog(next); catalog = next; },
      }));
      mutation = operation.then(() => {}, () => {});
      await operation; response.end(JSON.stringify({ deleted: true })); return;
    }
    const match = /^\/api\/terminals\/([a-zA-Z0-9_-]+)\/(read|write|resize|stop|release|prompt|take-control)$/.exec(url.pathname);
    if (!match) { response.writeHead(404).end(JSON.stringify({ error: "Unknown endpoint" })); return; }
    const terminal = catalog.terminals.find(item => item.id === match[1]);
    if (!terminal || terminal.workspaceId !== url.searchParams.get("workspaceId")) { response.writeHead(404).end(JSON.stringify({ error: "Terminal not found in workspace" })); return; }
    if (catalog.terminalDeletions?.some(item => item.terminalId === terminal.id)) throw new Error('Terminal cleanup is in progress. Retry Kill to finish.');
    if (["read", "prompt"].includes(match[2]!) !== (request.method === "GET")) throw new Error("Unsupported HTTP method");
    if (match[2] === "prompt") { response.end(JSON.stringify({ prompt: terminalPrompts.read(terminal.runtimeId) })); return; }
    const config = configFor(terminal);
    const data = request.method === "GET" ? undefined : await body(request);
    if (catalog.terminalDeletions?.some(item => item.terminalId === terminal.id)) throw new Error('Terminal cleanup is in progress. Retry Kill to finish.');
    if (match[2] === 'read') {
      const client = resourceId(url.searchParams.get('client'));
      const result = await controlFor(terminal, config).read(client, Number(url.searchParams.get('after') ?? -1), url.searchParams.get('view') === '1');
      if (result.control) checkApproval(terminal, client);
      response.end(JSON.stringify(result)); return;
    }
    if (match[2] === 'take-control' || match[2] === 'release') {
      if (!data || data.runtimeId !== terminal.runtimeId) throw new Error('Stale runtime identity.');
      const control = controlFor(terminal, config), client = resourceId(data.client);
      if (match[2] === 'release') {
        await control.release(client); response.end('{}'); return;
      }
      if (request.method !== 'POST' || !currentTerminal(terminal)) throw new Error('Terminal is unavailable.');
      response.end(JSON.stringify(await control.take(client, resourceId(data.handoff), data.view === true))); return;
    }
    const path = `/${match[2]}`;
    const socket = hostPlatform.runtimeEndpoint(config.directory);
    if (match[2] === "write") {
      if (catalog.workspaceDeletions?.some(item => item.workspaceId === terminal.workspaceId)) throw new Error("Workspace deletion is in progress");
      if (!data || data.runtimeId !== terminal.runtimeId || typeof data.data !== "string" || data.data.length > 16384) throw new Error("Invalid terminal input");
      const client = resourceId(data.client);
      terminalApprovals.humanInput(terminal.runtimeId);
      response.end(JSON.stringify(await terminalPrompts.write({ runtimeId: terminal.runtimeId, commandId: resourceId(data.commandId), profile: terminal.profile,
        data: data.data, capture: data.capturePrompt === true,
        snapshot: () => rpc(socket, config.token, `/read?client=${encodeURIComponent(client)}&after=-1`),
        send: () => rpc(socket, config.token, path, data) })));
      return;
    }
    const result = await rpc<TerminalUpdate>(socket, config.token, path, data);
    response.end(JSON.stringify(result));
  } catch (error) { if (!response.destroyed) response.writeHead(error instanceof WorkspaceStateError || error instanceof ConnectionError || error instanceof WorkspaceAppError || error instanceof DictationError ? error.status : 400).end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) })); }
});
const streams = new TerminalStreams();
server.on('upgrade', (request, socket, head) => {
  try {
    if (request.headers.authorization !== `Bearer ${token}` || request.headers['sec-websocket-protocol'] !== 'viffr-terminal-v1') { rejectUpgrade(socket); return; }
    if (request.headers['x-viffr-target-host'] && request.headers['x-viffr-target-host'] !== workspaceState.list().hostId) { rejectUpgrade(socket, 409); return; }
    const url = new URL(request.url ?? '/', 'http://localhost');
    const remote = /^\/api\/connections\/([a-zA-Z0-9_-]+)\/host\/([a-zA-Z0-9_-]+)(\/api\/terminals\/[a-zA-Z0-9_-]+\/stream)$/.exec(url.pathname);
    if (remote) {
      const path = remote[3]! + url.search, target = connections.streamTarget(remote[1]!, remote[2]!, path);
      target.track(socket);
      forwardUpgrade(request, socket, head, target.upstream, {
        ...target.headers, connection: 'Upgrade', upgrade: 'websocket',
        'sec-websocket-key': request.headers['sec-websocket-key'], 'sec-websocket-version': request.headers['sec-websocket-version'],
        'sec-websocket-protocol': 'viffr-terminal-v1', 'x-viffr-target-host': remote[2]!,
      }, path); return;
    }
    const match = /^\/api\/terminals\/([a-zA-Z0-9_-]+)\/stream$/.exec(url.pathname);
    const terminal = catalog.terminals.find(item => item.id === match?.[1] && item.workspaceId === url.searchParams.get('workspaceId'));
    if (!terminal || terminal.runtimeId !== url.searchParams.get('runtimeId')) { rejectUpgrade(socket, 404); return; }
    const client = resourceId(url.searchParams.get('client'));
    const config = configFor(terminal), endpoint = hostPlatform.runtimeEndpoint(config.directory);
    const available = () => {
      if (!catalog.terminals.some(item => item.id === terminal.id && item.runtimeId === terminal.runtimeId)
        || catalog.terminalDeletions?.some(item => item.terminalId === terminal.id)
        || catalog.workspaceDeletions?.some(item => item.workspaceId === terminal.workspaceId)) throw new Error('Terminal cleanup is in progress');
    };
    available();
    const control = controlFor(terminal, config);
    streams.upgrade(request, socket, head, {
      read: async after => {
        available(); const result = await control.read(client, after, true);
        if (result.control) checkApproval(terminal, client);
        return result;
      },
      command: async (action, payload) => {
        available();
        const data = { ...payload, runtimeId: terminal.runtimeId, client };
        if (action === 'write') {
          if (typeof payload.data !== 'string' || payload.data.length > 16384) throw new Error('Invalid terminal input');
          terminalApprovals.humanInput(terminal.runtimeId);
          return terminalPrompts.write({ runtimeId: terminal.runtimeId, commandId: resourceId(payload.commandId), profile: terminal.profile,
            data: payload.data, capture: payload.capturePrompt === true,
            snapshot: () => rpc(endpoint, config.token, `/read?client=${client}&after=-1`),
            send: () => rpc(endpoint, config.token, '/write', data) });
        }
        return rpc(endpoint, config.token, '/resize', data);
      },
      release: () => control.release(client),
    });
  } catch { rejectUpgrade(socket, 400); }
});
// The phone may be uploading over a cellular connection. Match the gateway's
// transfer deadline while retaining a short deadline for request headers.
server.headersTimeout = 15000;
server.requestTimeout = 120000;
try {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  catalog = loadCatalog();
} catch (error) {
  if (server.listening) server.close();
  await releaseOwnership();
  throw error;
}
console.log(`Workspace host listening on 127.0.0.1:${port}. Detached terminals survive host restarts.`);
debates.resume();
const approvalTimer = setInterval(() => {
  for (const terminal of catalog.terminals) checkApproval(terminal, `approval-${terminal.id}`, true);
}, 1000);
approvalTimer.unref();
// Notice when a task finishes even while no browser is asking, so its duration is right later.
let watchingTasks = false;
const taskTimer = setInterval(() => {
  if (watchingTasks) return;
  watchingTasks = true;
  terminalTasks.retain(new Set(catalog.terminals.map(terminal => terminal.runtimeId)));
  void Promise.allSettled(catalog.terminals.filter(terminal => terminal.profile !== 'shell' && terminalTasks.unfinished(terminal.runtimeId)).map(status))
    .finally(() => { watchingTasks = false; });
}, 3000);
taskTimer.unref();
export async function stopHost() {
  approvalsClosing = true;
  dictation.close(); deviceSettings.close();
  await debates.close();
  clearInterval(approvalTimer); clearInterval(taskTimer);
  await Promise.allSettled(approvalChecks.values());
  streams.close();
  await connections.close();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await mutation;
  await releaseOwnership();
}
if (process.env.WORKSPACE_MANAGED_SERVICE !== '1') {
  let closing = false;
  hostPlatform.onShutdown(() => { if (closing) return; closing = true; void stopHost().then(() => process.exit(0), error => { console.error(error); process.exit(1); }); });
}
