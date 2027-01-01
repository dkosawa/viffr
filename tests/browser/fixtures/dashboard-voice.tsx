import { SidebarLayoutContext } from '../../../apps/web/src/workspaces/SidebarLayout.tsx';
import { emptySidebarLayout } from '../../../packages/workspace-tools/index.ts';
import { StandaloneItem, appSidebarEntries } from '../../../apps/web/src/workspaces/StandaloneAppItems.tsx';
import { TaskbarContext } from '../../../apps/web/src/workspaces/taskbar.tsx';
import { terminalApp } from '../../../apps/web/src/sessions/terminal-app.tsx';
import { useSessions } from '../../../apps/web/src/sessions/useSessions.ts';
import { useState } from 'react';
import { connectionsApi } from '../../../apps/web/src/connections/api.ts';
import { createRoot } from 'react-dom/client';
import { TerminalColors } from '../../../apps/web/src/sessions/SessionColor.tsx';
import { TerminalPreviews, useDashboardTerminals } from '../../../apps/web/src/sessions/TerminalPreview.tsx';
import { WorkspaceDashboard } from '../../../apps/web/src/workspaces/WorkspaceDashboard.tsx';
import { sessionApi } from '../../../apps/web/src/sessions/api.ts';
import { enterAccount } from '../../../apps/web/src/account.ts';
import { fileApi } from '../../../apps/web/src/files/api.ts';
import { defaultFileLibrary } from '../../../packages/files/index.ts';
import { workspaceApi } from '../../../apps/web/src/workspaces/api.ts';
import { autoApprovalSetting, defaultTerminalTypes, extendAutoApproval } from '../../../packages/sessions/index.ts';
import type { TerminalRecord } from '../../../packages/sessions/index.ts';
import type { DashboardWorkspace, MachineIndex } from '../../../packages/connections/index.ts';
import { dictationApi } from '../../../apps/web/src/sessions/dictation-api.ts';
import type { DictationSettings, DictationSettingsInput } from '../../../packages/transcription/index.ts';
import { defaultDictationConfiguration, newTranscriptionProfile } from '../../../packages/transcription/index.ts';
import '../../../apps/web/src/style.css';

// Real dashboard composition; only host I/O and speech results are fixtures.
const state = { opens: 0, workspaceOpens: 0, dashboardOpens: 0, writes: [] as unknown[], autoApprovalRequests: [] as { id: string; runtimeId: string; choice: string; minutes?: number }[], autoApprovalError: false,
  recording: '', pcm: '',
  uploads: [] as string[], uploadError: false,
  starts: 0, stops: 0, released: 0, transcript: 'Research Apple', transcriptionError: false, transcriptionPending: false,
  clipboardWrites: [] as string[], clipboardError: false, exits: [] as string[], exitError: false,
  providerSaves: [] as DictationSettingsInput[], transcriptionRequests: [] as { id: string; bytes: number; mime: string }[], finishTranscription: null as (() => void) | null,
  silentStream: false, stallHttp: false,
  screen: 'Stock Scout ready.\r\n', pasteScreen: '', control: true, handoffs: 0, readError: false, writeError: false, reads: 0, errors: [] as string[], clients: [] as string[] };
const browser = window as typeof window & { voiceTest: typeof state; SpeechRecognition?: unknown };
browser.voiceTest = state;
Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => {
  if (state.clipboardError) throw new Error('Clipboard unavailable');
  state.clipboardWrites.push(text);
} } });
localStorage.setItem('viffr.terminalRenderer', new URLSearchParams(location.search).has('canvas') ? 'canvas' : 'dom');
window.addEventListener('unhandledrejection', event => state.errors.push(String(event.reason)));
window.addEventListener('error', event => state.errors.push(event.error?.stack || event.message));
const grouped = location.search.includes('grouped'), custom = location.search.includes('custom');
const scrolling = new URLSearchParams(location.search).get('scroll');
if (scrolling) state.screen = scrolling === 'history'
  ? Array.from({ length: 120 }, (_, i) => `History line ${i + 1}`).join('\r\n')
  : '\x1b[?1049h\x1b[?1000h\x1b[?1006hAI response with application mouse scrolling';
const deliveredScreens = new Map<string, string>();
let terminal: TerminalRecord = { id: 't', runtimeId: 'r', workspaceId: 'w', sessionId: 's', name: 'Stock Scout',
  profile: custom ? 'shell' : 'codex', typeId: custom ? 'custom-ai' : 'codex', state: 'running', createdAt: '' };
const shell: TerminalRecord = { ...terminal, id: 'sh', runtimeId: 'sh-r', name: 'Shell', profile: 'shell', typeId: 'shell' };
let tailscale = { accountLogin: true, available: true, writable: true, revision: 'one', active: false, localUrl: 'http://localhost:5173',
  configuration: { enabled: false, origin: '', login: '', port: 5180 } };
const chatProfile = new URLSearchParams(location.search).get('chatProfile');
if (chatProfile === 'codex' || chatProfile === 'claude' || chatProfile === 'antigravity' || chatProfile === 'grok') {
  terminal = { ...terminal, id: (custom ? 'custom-' : 'session-') + chatProfile,
    profile: chatProfile, typeId: custom ? 'custom-ai' : chatProfile };
  if (location.search.includes('special')) terminal.specialAgent = { id: 'scout', name: 'Analyst', icon: { kind: 'text', text: 'A' } };
}
const workspace: DashboardWorkspace = { id: 'w', name: 'Stocks', description: '', createdAt: '', template: 'empty',
  hostId: 'h', rootPath: '/fixture', online: true, machineName: 'Fixture' };
let appSettings = { version: 1, revision: 0, apps: grouped ? { terminal: { grouped: true } } : {}, associations: {} };
if (location.search.includes('savedApps')) appSettings = JSON.parse(sessionStorage.getItem('savedApps') ?? 'null') ?? appSettings;
const nativeFetch = window.fetch.bind(window);
const liveTranscription = location.search.includes('live-transcription');
window.fetch = async (input, init) => {
  if (liveTranscription && String(input).includes('/api/dictation/')) return nativeFetch(input, init);
  const path = String(input);
  if (path.startsWith('data:audio/')) return nativeFetch(input, init);
  if (/^\/api\/terminals\/t\/prompt\?/.test(path)) return Response.json({ prompt: { text: 'Compare the options', submittedAt: new Date().toISOString(), source: 'visible-input', truncated: false } });
  if (/^\/api\/terminals\/t\/rename\?/.test(path)) { terminal = { ...terminal, name: JSON.parse(String(init?.body)).name }; return Response.json(terminal); }
  if (path === '/api/auth/devices') return Response.json({ choices: ['off', '1h'], devices: [
    { id: 'self', name: 'Host computer', admin: true, enabled: true, scope: 'all', workspaces: [], created: [], approval: false, browser: 'Chrome on Linux', lastVia: 'local', sessions: 1, waiting: 0 },
    { id: 'peer', kind: 'host', name: 'studio-desktop', admin: false, enabled: true, scope: 'all', workspaces: [], created: [], approval: false, lastVia: 'local', sessions: 1, waiting: 0 }] });
  if (path === '/api/auth/requests') return Response.json([]);
  if (path === '/api/auth/approve') return Response.json({ approved: true, kind: 'host' });
  if (path === '/api/auth/status') return Response.json({ tag: 'fixture' });
  if (path === '/api/auth/feedback') {
    if (new Headers(init?.headers).get('x-viffr-session') !== 'fixture') return Response.json({}, {status: 403});
    if (sessionStorage.getItem('rejectFeedback')) return Response.json({error:'Unavailable'}, {status: 503});
    sessionStorage.setItem('savedFeedback', String(init?.body));
    return Response.json({saved: true});
  }
  if (path.startsWith('/api/files/attach?')) {
    const query = new URL(path, location.href).searchParams;
    if (query.get('workspaceId') !== 'w' || !(init?.body instanceof File) || init.body.size !== Number(query.get('size')))
      throw new Error('Invalid attachment request');
    state.uploads.push(init.body.name);
    if (state.uploadError) return Response.json({ error: 'Upload unavailable' }, { status: 503 });
    return Response.json({ path: '/fixture/Attachments/' + init.body.name, size: init.body.size });
  }
  if (location.search.includes('stacks') && path.includes('/api/files/read')) {
    const source = JSON.stringify({ type: 'viffr-app', version: 2, id: 'watchlist', entry: 'index.html',
      name: 'My watchlist', description: 'Companies to follow' });
    const id = '/fixture/watchlist.vapp';
    return new Response(JSON.stringify({ file: { id, name: 'watchlist.vapp', path: id, kind: 'text',
      mime: 'application/json', revision: 'v1', size: source.length, writable: false }, content: btoa(source) }));
  }
  if (path.includes('/api/workspace-apps/bundle')) return new Response(JSON.stringify({ html: '<main>Watchlist</main>' }));
  if (path.includes('/api/special-agents')) return new Response(JSON.stringify({ version: 1, revision: 0, agents: [] }));
  if (path === '/api/settings/tailscale') {
    // A new setup with device approval on, where the host still needs an account.
    const { revision: _revision, ...configuration } = init?.method === 'POST' ? JSON.parse(String(init.body)) : { enabled: false, origin: '', login: '', port: 5180 };
    if (configuration.enabled && !configuration.login) return Response.json({ error: 'Use the exact ASCII Tailscale login name.' }, { status: 400 });
    if (init?.method === 'POST') tailscale = { ...tailscale, configuration, active: configuration.enabled };
    return Response.json(tailscale);
  }
  if (path.includes('/api/app-settings') && init?.method === 'POST') {
    appSettings = { ...appSettings, ...JSON.parse(String(init.body)), revision: appSettings.revision + 1 };
    sessionStorage.setItem('savedApps', JSON.stringify(appSettings));
  }
  const value = path.includes('/api/terminal-types') ? { version: 1, revision: 0, types: [...defaultTerminalTypes().map(type => ({ ...type, available: true })),
    { id: 'custom-ai', name: 'Custom AI', command: 'fixture', args: [], aiConsole: true, profile: custom ? terminal.profile : 'shell', icon: { kind: 'text', text: 'A' } }] }
    : path.includes('/api/app-settings') ? appSettings : {};
  if ((location.search.includes('desktop') || location.search.includes('phone-navigation')) && !Object.keys(value).length) return new Response('{}', { status: 404 });
  return new Response(JSON.stringify(value));
};
if (location.search.includes('approvalDevice')) enterAccount({
  id: 'phone', name: 'Phone', tag: 'fixture', approval: true, admin: false, scope: 'all', workspaces: [],
  feedback: JSON.parse(sessionStorage.getItem('savedFeedback') ?? 'null'),
});
workspaceApi.layout = async () => ({ version: 1, revision: 0, windows: [] });
if (location.search.includes('stacks')) {
  fileApi.init = async () => ({ root: '/fixture', library: defaultFileLibrary() });
  fileApi.list = async () => ({ root: '/fixture', path: '/fixture', parent: '/fixture', scope: 'workspace', entries: [], truncated: false });
  const bounds = { x: 0, y: 0, width: 380, height: 650 };
  workspaceApi.layout = async () => ({ version: 1, revision: 0, windows: [
    { id: 'browser', resourceId: 'file-browser', mode: 'maximized', bounds, floatingBounds: bounds },
    { id: 'app', resourceId: 'web-app:/fixture/watchlist.vapp', mode: 'maximized', bounds, floatingBounds: bounds },
  ] });
  workspace.theme = { revision: 1, opacity: 24, imageId: 'a'.repeat(64) };
  workspaceApi.themeImage = async () => ({ src: '/brand/icon-v1.png' });
}
const removed = new Set<string>();
const dock = location.search.includes('dock');
if (dock) shell.state = 'unavailable';
const offlineClaude = location.search.includes('offline-claude');
if (offlineClaude) {
  terminal = { ...terminal, name: 'Claude Code', profile: 'claude', typeId: 'claude', state: 'unavailable' };
  state.readError = true;
}
const extra: TerminalRecord[] = location.search.includes('multi')
  ? [{ ...terminal, id: 'claude', runtimeId: 'claude-r', name: 'Claude Code', profile: 'claude', typeId: 'claude' }] : [];
const otherWorkspace = { ...workspace, id: 'other', name: 'Tools', theme: undefined };
const dashboardWorkspaces = extra.length ? [workspace, otherWorkspace] : [workspace];
const withTask = (item: TerminalRecord): TerminalRecord => {
  const saved = item.id === 't' && location.search.includes('taskFixture') && sessionStorage.getItem('taskFixture');
  return saved ? { ...item, ...JSON.parse(saved) } : item;
};
sessionApi.list = async workspaceId => ({ terminals: (workspaceId === 'other'
  ? [{ ...terminal, name: 'Tools session', workspaceId }] : [terminal, shell, ...extra]).filter(item => !removed.has(item.id)).map(withTask), sessions: [], rootPath: '/fixture',
  debates: location.search.includes('debateFixture') ? JSON.parse(sessionStorage.getItem('debateFixture') ?? '[]') : undefined,
  terminalCleanup: { available: !location.search.includes('blocked'), reason: 'Cleanup unavailable' } });
sessionApi.kill = async record => {
  state.exits.push(record.runtimeId);
  if (state.exitError) throw new Error('Cannot verify terminal exit');
  removed.add(record.id);
  return { deleted: true };
};
sessionApi.autoApproval = async (record, choice, minutes) => {
  state.autoApprovalRequests.push({ id: record.id, runtimeId: record.runtimeId, choice, minutes });
  if (state.autoApprovalError) throw new Error('Fixture auto-approval save failed');
  terminal = { ...terminal, autoApproval: choice === 'extend'
    ? extendAutoApproval(terminal.autoApproval, minutes, record.autoApproval?.mode === 'until' ? record.autoApproval.until : undefined, Date.now())
    : autoApprovalSetting(choice, Date.now()) };
  return terminal;
};
const sizes = new Map<string, { cols: number; rows: number }>();
sessionApi.read = async (record, client, after, signal) => {
  if (!state.clients.includes(client)) state.clients.push(client);
  state.reads++;
  if (state.stallHttp && signal) {
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  }
  if (state.readError) throw new Error('Fixture connection lost');
  const snapshot = !scrolling || after === -1 || deliveredScreens.get(client) !== state.screen
    ? (location.search.includes('unbracketed') ? '' : '\x1b[?2004h') + state.screen : undefined;
  deliveredScreens.set(client, state.screen);
  const size = location.search.includes('phoneWrap') ? { cols: 49, rows: 40 } : sizes.get(record.runtimeId);
  return { version: 1, runtimeId: record.runtimeId, sequence: 0, ...(size ?? { cols: 80, rows: 24 }), state: 'running', control: state.control,
    handoff: !state.control && location.search.includes('handoff') ? 'desktop' : undefined, snapshot };
};
sessionApi.takeControl = async (record, client, handoff) => {
  if (handoff !== 'desktop' || !state.clients.includes(client)) throw new Error('Unknown handoff');
  state.handoffs++; state.control = true;
  return { runtimeId: record.runtimeId, control: true };
};
sessionApi.control = async (_terminal, _client, action, payload) => {
  state.writes.push({ action, ...payload });
  // A desktop watching this terminal gets input back as soon as the phone releases it.
  if (action === 'release' && location.search.includes('handoff')) state.control = false;
  if (action === 'resize') {
    sizes.set(_terminal.runtimeId, { cols: Number(payload?.cols), rows: Number(payload?.rows) });
  }
  if (action === 'write' && state.writeError) throw new Error('Fixture acknowledgement lost');
  if (action === 'write' && !scrolling) {
    const data = String(payload?.data ?? '');
    if (state.pasteScreen && data.startsWith('\x1b[200~')) state.screen = state.pasteScreen;
    else state.screen += data.replace(/\x1b\[20[01]~/g, '');
  }
  return {};
};
const NativeWebSocket = window.WebSocket;
class FixtureTerminalSocket {
  readyState: number = NativeWebSocket.OPEN;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval>;
  private record: TerminalRecord;
  private client: string;
  constructor(url: string) {
    const request = new URL(url);
    this.record = request.searchParams.get('runtimeId') === shell.runtimeId ? shell : terminal;
    this.client = request.searchParams.get('client')!;
    this.timer = setInterval(() => { void this.update(); }, 100);
  }
  private emit(value: unknown) { if (this.readyState === NativeWebSocket.OPEN) this.onmessage?.({ data: JSON.stringify(value) } as MessageEvent); }
  async update() {
    if (state.silentStream) return;
    try { this.emit({ type: 'output', update: await sessionApi.read(this.record, this.client, -1) }); }
    catch { this.onerror?.(); }
  }
  send(data: string) {
    const message = JSON.parse(data);
    if (message.type === 'seen') return;
    if (message.type === 'refresh') { void this.update(); return; }
    void sessionApi.control(this.record, this.client, message.action, message.payload)
      .then(result => this.emit({ type: 'ack', id: message.id, result }), () => this.onerror?.());
  }
  close() { clearInterval(this.timer); this.readyState = NativeWebSocket.CLOSED; }
}
window.WebSocket = new Proxy(NativeWebSocket, { construct(target, args) {
  if ([args[1]].flat().includes('viffr-terminal-v1')) {
    if (location.search.includes('stream')) return new FixtureTerminalSocket(String(args[0]));
    throw new Error('Fixture uses HTTP transport');
  }
  return Reflect.construct(target, args);
} });
// The removed Web Speech path must never be used.
browser.SpeechRecognition = class { constructor() { throw new Error('Browser speech recognition must not run'); } };
const realTranscribe = dictationApi.transcribe;
let voiceSettings: DictationSettings = { ...defaultDictationConfiguration, enabled: !location.search.includes('unconfigured'), version: 2, revision: 0, activeProviderId: 'openai', providers: [{ ...newTranscriptionProfile('openai', 'openai'), hasApiKey: true, credentialSource: 'stored' }], ready: !location.search.includes('unconfigured') };
if (location.search.includes('builtin-whisper')) {
  voiceSettings.activeProviderId = 'builtin-whisper';
  voiceSettings.providers = [{ ...newTranscriptionProfile('builtin', 'builtin-whisper'), hasApiKey: false, credentialSource: 'none' }];
}
if (!liveTranscription) {
  dictationApi.settings = async () => structuredClone(voiceSettings);
  dictationApi.save = async input => {
    state.providerSaves.push(structuredClone(input));
    voiceSettings = { ...input, version: 2, revision: voiceSettings.revision + 1, ready: input.enabled && !!input.activeProviderId,
      providers: input.providers.map(({ apiKey, ...profile }) => ({ ...profile, hasApiKey: !!apiKey || voiceSettings.providers.find(item=>item.id===profile.id)?.hasApiKey || false, credentialSource: apiKey ? 'stored' : 'none' })) };
    window.dispatchEvent(new Event('viffr:voice-settings')); return structuredClone(voiceSettings);
  };
}
dictationApi.transcribe = async (audio, id, signal, progress) => {
  state.transcriptionRequests.push({ id, bytes: audio.size, mime: audio.type });
  if (liveTranscription) return realTranscribe(audio, id, signal, progress);
  if (state.recording) state.pcm = btoa(Array.from(new Uint8Array(await audio.arrayBuffer()), byte => String.fromCharCode(byte)).join(''));
  if (state.transcriptionPending) await new Promise<void>((resolve, reject) => {
    state.finishTranscription = resolve;
    signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
  });
  if (state.transcriptionError) throw new Error('Transcription service unavailable. Your recording is retained for retry.');
  return { text: state.transcript };
};
if (location.search.includes('unsupported')) Object.defineProperty(window, 'MediaRecorder', { value: undefined });
else if (!location.search.includes('native')) {
  if (!location.search.includes('feedback')) Object.defineProperty(window, 'AudioContext', { value: undefined });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => {
    const track = { readyState: 'live', onended: null, stop() { state.released++; this.readyState = 'ended'; } };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } } });
  Object.defineProperty(window, 'MediaRecorder', { value: class {
    static isTypeSupported(mime: string) { return mime === 'audio/mp4'; }
    mimeType = 'audio/mp4'; state = 'inactive';
    onstart: (() => void) | null = null; onstop: (() => void) | null = null;
    ondataavailable: ((event: { data: Blob }) => void) | null = null; onerror = null;
    start() { state.starts++; this.state = 'recording'; this.onstart?.(); }
    stop() {
      state.stops++; this.state = 'inactive';
      const data = state.recording ? Uint8Array.from(atob(state.recording), c => c.charCodeAt(0)) : 'complete audio including final chunk';
      setTimeout(() => { this.ondataavailable?.({ data: new Blob([data], { type: this.mimeType }) }); this.onstop?.(); }, 20);
    }
  } });
}
function DockFixture() {
  const services = useSessions(workspace.id);
  return <TaskbarContext.Provider value={{ windows: new Map(), presence: id => offlineClaude && id === 'terminal:t' ? 'open' : 'minimized', status: () => undefined, activate: () => state.opens++ }}>
    <SidebarLayoutContext.Provider value={{ layout: emptySidebarLayout(), ids: ['t', 'sh'], maximum: 500, disabled: false, save: async () => {} }}>
      {appSidebarEntries(terminalApp, services, []).map(entry =>
        <StandaloneItem key={entry.resourceId} {...entry} app={terminalApp} services={services} grouped={entry.item.profile !== 'shell'} ready/>)}
    </SidebarLayoutContext.Provider>
  </TaskbarContext.Provider>;
}
function Fixture() {
  const previews = useDashboardTerminals();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return <div className="dashboard-stage" style={{height:'100dvh'}}><WorkspaceDashboard selectedId={selectedId} onSelect={setSelectedId} workspaces={dashboardWorkspaces} disabled={false}
    onTerminal={(terminal, options) => { state.opens++; previews.open(terminal, options); }} onOpen={() => state.workspaceOpens++} onMove={async () => {}}
    onThemeSave={async () => {}} onReconnect={() => {}} onResource={() => {}} onCreate={() => {}}
    onPreview={() => {}} onWindow={(id, resource) => previews.openApp(dashboardWorkspaces.find(item => item.id === id)!, resource)} onDelete={() => {}}/>
    <TerminalPreviews previews={previews} workspaces={dashboardWorkspaces}/>
    {location.search.includes('chatProfile') && <div hidden><TerminalColors/></div>}
  </div>;
}
const root = createRoot(document.getElementById('root')!);
if (location.search.includes('hostApproval')) {
  const index: MachineIndex = { version: 1, revision: 0, order: [], ssh: { available: true }, machines: [{ id: 'm', name: 'Home server', kind: 'ssh', host: 'home-server', username: 'dev',
    sshPort: 22, webPort: 5173, localPort: 5174, enabled: true, workspaces: [], status: 'connecting', approval: { code: '48213907' }, retryAt: 1 }] };
  void Promise.all([import('../../../apps/web/src/connections/MachinesDialog.tsx'), import('../../../apps/web/src/connections/MachineSignIn.tsx')]).then(([{ MachinesDialog }, { MachineConnectionStatus }]) =>
    root.render(location.search.includes('status') ? <MachineConnectionStatus machine={index.machines[0]!} onChanged={() => {}}/> : <MachinesDialog index={index} error="" onChanged={() => {}} onClose={() => {}}/>));
} else if (location.search.includes('hostDevices')) {
  workspaceApi.list = async () => ({ version: 1, hostId: 'h', revision: 0, workspaces: [] });
  void Promise.all([import('../../../apps/web/src/AccountAccess.tsx'), import('../../../apps/web/src/login.css')]).then(([{ Devices }]) => root.render(<div className="account-settings"><Devices/></div>));
} else if (location.search.includes('phone-navigation')) {
  sessionStorage.setItem('workspace-framework.active-workspace.v1', 'other');
  localStorage.setItem('workspace-framework.host-import.v1:h', 'complete');
  workspaceApi.list = async () => ({ version: 1, hostId: 'h', revision: 0, workspaces: dashboardWorkspaces });
  connectionsApi.list = async () => ({ version: 1, revision: 0, machines: [], order: [], ssh: { available: false } });
  // This app is on disk in Tools with no saved desktop window or previous launch.
  workspaceApi.layout = async () => ({ version: 1, revision: 0, windows: [] });
  const app = { path: '/fixture/watchlist.vapp', name: 'watchlist.vapp', size: 100 };
  fileApi.list = async id => ({ root: '/fixture', path: '/fixture', parent: '/fixture', scope: 'workspace',
    entries: id === 'other' ? [{ ...app, kind: 'file', modifiedAt: '' }] : [], truncated: false });
  fileApi.open = async () => ({ ...app, id: app.path, kind: 'text', mime: 'application/json', revision: 'v1', writable: false });
  sessionApi.create = async input => {
    const created = { ...shell, id: 'created', runtimeId: 'created-r', workspaceId: input.workspaceId, name: input.workspaceName + ' shell' };
    const list = sessionApi.list;
    sessionApi.list = async id => {
      const result = await list(id);
      return id === created.workspaceId ? { ...result, terminals: [...result.terminals, created] } : result;
    };
    return created;
  };
  void import('../../../apps/web/src/App.tsx').then(({ App }) => root.render(<App/>));
} else if (location.search.includes('desktop')) {
  const bounds = { x: 0, y: 0, width: 380, height: 650 };
  let layout: Awaited<ReturnType<typeof workspaceApi.layout>> = { version: 1, revision: 0,
    windows: [terminal, shell, ...extra].map(record => ({ id: record.id, resourceId: 'terminal:' + record.id, mode: 'maximized', bounds, floatingBounds: bounds })) };
  workspaceApi.layout = async () => layout;
  workspaceApi.saveLayout = async (_, windows, revision) => layout = { version: 1, revision: revision + 1, windows };
  workspaceApi.tools = async () => ({ version: 1, revision: 0, tools: {} });
  localStorage.setItem('workspace-framework.sidebar.v1:' + JSON.stringify([workspace.hostId, workspace.id]), 'collapsed');
  void import('../../../apps/web/src/workspaces/WorkspaceDesktop.tsx').then(({ WorkspaceDesktop }) =>
    root.render(<div className="app"><main><WorkspaceDesktop workspace={workspace} onDashboard={() => state.dashboardOpens++}/></main></div>));
} else root.render(dock ? <DockFixture/> : <Fixture/>);
