import type { TerminalTask } from '../session-tasks/index.ts';

/** How a terminal's screen is read for activity and prompts. */
export const TERMINAL_PROFILES = ["shell", "codex", "claude", "antigravity", "grok"] as const;
export type TerminalProfile = typeof TERMINAL_PROFILES[number];
/** Codex reserves the last cell. When text fills the line exactly it
 * paints the caret at the start of a blank continuation. Use the end of
 * the occupied row for both Chat and the host's submitted prompt capture. */
export function promptCursor(profile: TerminalProfile, buffer: {
  baseY: number; cursorX: number; cursorY: number;
  getLine(index: number): { length: number; isWrapped: boolean; translateToString(trimRight?: boolean): string } | undefined;
}) {
  const { cursorX: column, cursorY: row } = buffer;
  if (profile === 'codex' && column === 2 && row > 0) {
    const current = buffer.getLine(buffer.baseY + row);
    const previous = buffer.getLine(buffer.baseY + row - 1);
    if (current && !current.isWrapped && !current.translateToString(true).trim() && previous
      && /^(?:› |  ).*\S $/u.test(previous.translateToString(false))) {
      return { row: row - 1, column: previous.length - 1 };
    }
  }
  return { row, column };
}
export const builtInTerminals = {
  shell: { name: "Shell", command: "" },
  codex: { name: "Codex", command: "codex" },
  claude: { name: "Claude Code", command: "claude" },
  grok: { name: "Grok CLI", command: "grok" },
  antigravity: { name: "Antigravity", command: "agy" },
} as const satisfies Record<TerminalProfile, { name: string; command: string }>;
export interface TerminalPrompt { text: string; submittedAt: string; source: "visible-input"; truncated: boolean }
export interface LaunchProfile { id: TerminalProfile; title: string; available: boolean; reason?: string }
export interface TerminalRecord {
  id: string; workspaceId: string; sessionId: string; runtimeId: string;
  name: string; profile: TerminalProfile; createdAt: string;
  /** The terminal type it was started from. Absent on terminals created before types; use `profile` then. */
  typeId?: string;
  /** Agent identity and icon at launch, retained if its preset is later edited or removed. */
  specialAgent?: { id: string; name: string; icon: TerminalTypeIcon };
  state: "starting" | "running" | "exited" | "unavailable";
  exitCode?: number; error?: string;
  activity?: TerminalActivity;
  telemetry?: TerminalTelemetry;
  /** Absent for shells, before the first captured prompt, and from hosts that predate task headers. */
  task?: TerminalTask;
  autoApproval?: AutoApproval;
  autoApprovalError?: string;
}
export interface TerminalMetricSample { at: number; cpuPercent: number | null; memoryBytes: number | null; tokens: number | null }
export interface TerminalTelemetry { samples: TerminalMetricSample[]; resourceReason?: string; tokenReason: string }
export interface TerminalActivity {
  state: "working" | "attention" | "output" | "quiet" | "unknown" | "starting" | "exited" | "unavailable";
  source: "screen" | "output" | "process" | "unknown";
  observedAt: number;
  lastOutputAt?: number;
  request?: TerminalApproval;
}
const codexCommandHeading = 'Would you like to run the following command?';
const codexConfirmFooter = 'Press enter to confirm or esc to cancel';
// Codex asks before writing to a terminal it started earlier.
const codexInputHeading = /^Would you like to send input to terminal \d+\?$/;
const isCodexHeading = (line: string | undefined) => line === codexCommandHeading || codexInputHeading.test(line ?? '');

const lastRows = (screen: string, count: number) => screen.split('\n').map(line => line.trim()).filter(Boolean).slice(-count).join(' ');
/** Codex asks about MCP tools with its own form. Report it, but never treat it as an approval Viffr may answer. */
const codexToolQuestion = (footer: string) => /\benter to submit \| esc to cancel$/i.test(lastRows(footer, 2)) && /^\s*(?:›\s*)?\d+\. /m.test(footer);

/** Screen signals are heuristics, never authoritative provider turn events. */
export function terminalActivity(profile: TerminalProfile, state: TerminalRecord["state"], now: number,
  screenTail?: string, lastOutputAt?: number): TerminalActivity {
  const base = { observedAt: now, lastOutputAt };
  if (state !== "running") return { ...base, state, source: "process" };
  if (profile !== "shell" && screenTail !== undefined) {
    const request = terminalApproval(profile, screenTail);
    if (request) return { ...base, state: 'attention', source: 'screen', request };
    const footer = screenTail.split("\n").slice(-12).join("\n");
    const attention = profile === "grok" ? grokNeedsInput(screenTail) : profile === "antigravity"
      ? antigravitySetup(footer) || antigravityMenu(footer) || /^\s*(?:Approval Required|Run this command\?|Do you want to proceed\?)\s*$/im.test(footer)
      : profile === "codex"
        ? codexToolQuestion(footer) || footer.trimEnd().endsWith(codexConfirmFooter) && /^\s*↓\s*$/m.test(footer)
          || /(?:would you like to (?:run|allow|apply|send input)|approve|approval)/i.test(footer) && /(?:yes, proceed|yes, just this once|esc to cancel)/i.test(footer)
        // A reply can mention permission and "yes" in prose, so require an actual list of choices.
        : /(?:do you want to proceed|allow this|permission)/i.test(footer) && /^\s*(?:❯\s*)?\d+\.\s*(?:yes|allow)\b/im.test(footer)
          || /\benter to select\b.*\besc to cancel$/i.test(lastRows(footer, 3));
    if (attention) return { ...base, state: "attention", source: "screen" };
    // Restrict to a short footer/status line rather than searching the transcript.
    if (profile === "grok" && grokWorking(footer) || footer.split("\n").some(line => line.length < 200 && (/\besc(?:ape)?\s+(?:to\s+)?interrupt\b/i.test(line)
      || profile === "antigravity" && /(?:thinking|generating|working|running)\b.*\besc to cancel\b/i.test(line)))) {
      return { ...base, state: "working", source: "screen" };
    }
  }
  if (lastOutputAt !== undefined && now >= lastOutputAt && now - lastOutputAt < 4000) return { ...base, state: "output", source: "output" };
  return { ...base, state: screenTail === undefined && lastOutputAt === undefined ? "unknown" : "quiet", source: "unknown" };
}
export interface SessionRecord { id: string; workspaceId: string; name: string; createdAt: string }
/** Preserve terminal/runtime identities while folding legacy session groups together. */
export function consolidateSessions(sessions: readonly SessionRecord[], terminals: readonly TerminalRecord[]) {
  const byWorkspace = new Map<string, SessionRecord>();
  for (const session of sessions) if (!byWorkspace.has(session.workspaceId)) byWorkspace.set(session.workspaceId, session);
  return {
    sessions: [...byWorkspace.values()],
    terminals: terminals.map(terminal => {
      const session = byWorkspace.get(terminal.workspaceId);
      if (!session) throw new Error("Terminal has no workspace session; existing data was preserved");
      return terminal.sessionId === session.id ? terminal : { ...terminal, sessionId: session.id };
    }),
  };
}
export interface DebateProgress {
  id: string; viff: string; progress: string; summary?: string;
  status: 'running' | 'your-turn' | 'awaiting-result' | 'complete' | 'failed' | 'stopped';
}
export interface SessionList {
  debates?: DebateProgress[];
  sessions: SessionRecord[]; terminals: TerminalRecord[]; rootPath: string;
  deletedTerminalIds?: string[];
  terminalCleanup?: { available: boolean; reason?: string };
}
export interface CreateTerminalRequest {
  requestId: string; workspaceId: string; workspaceName?: string; sessionId?: string; sessionName?: string;
  name: string; profile: TerminalProfile;
  /** New clients choose a configured type; the host then takes the launch command and profile from it. */
  typeId?: string;
  specialAgentId?: string;
  autoApproval?: AutoApprovalChoice;
}
export interface TerminalUpdate {
  version: 1; runtimeId: string; sequence: number; cols: number; rows: number;
  state: "running" | "exited"; exitCode?: number;
  snapshot?: string; output?: string; control: boolean;
  /** Host-issued reference to the current browser owner, only for a waiting viewer. */
  handoff?: string;
  engine?: 'rust'; storageError?: string | null; readError?: string | null;
}
export function resourceId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value)) throw new Error("Invalid resource ID");
  return value;
}
export function label(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80 || /[\x00-\x1f]/.test(value)) throw new Error("Names must be 1–80 characters without control characters");
  return value.trim();
}
export function parseCreate(value: unknown): CreateTerminalRequest {
  if (!value || typeof value !== "object") throw new Error("Invalid terminal request");
  const input = value as Record<string, unknown>;
  if (!TERMINAL_PROFILES.includes(input.profile as TerminalProfile)) throw new Error("Choose a supported terminal profile");
  if (input.autoApproval !== undefined && !autoApprovalChoices.includes(input.autoApproval as AutoApprovalChoice)) throw new Error("Invalid initial auto-approval choice");
  return { requestId: resourceId(input.requestId), workspaceId: resourceId(input.workspaceId),
    ...(input.autoApproval === undefined ? {} : { autoApproval: input.autoApproval as AutoApprovalChoice }),
    ...(input.specialAgentId === undefined ? {} : { specialAgentId: resourceId(input.specialAgentId) }),
    ...(input.typeId === undefined ? {} : { typeId: terminalTypeId(input.typeId) }),
    ...(input.workspaceName === undefined ? {} : { workspaceName: label(input.workspaceName, "") }),
    sessionId: input.sessionId === undefined ? undefined : resourceId(input.sessionId),
    sessionName: label(input.sessionName, "Session"), name: label(input.name, String(input.profile)), profile: input.profile as TerminalProfile };
}
export function dimensions(cols: unknown, rows: unknown): { cols: number; rows: number } {
  if (typeof cols !== "number" || typeof rows !== "number" || !Number.isInteger(cols) || !Number.isInteger(rows)
      || cols < 2 || cols > 400 || rows < 2 || rows > 200) throw new Error("Invalid terminal dimensions");
  return { cols, rows };
}
/** Both v1 keepers reject a stale writer before applying the command. Other failures
 * (including a lost acknowledgement) cannot safely be treated as a rejected write. */
export function isInputLeaseRejection(error: unknown) {
  return error instanceof Error && error.message === 'This terminal is controlled by another view. Close that view and wait five seconds.';
}
/** A short lease prevents two tabs from interleaving keystrokes or resize commands. */
export class InputLease {
  private owner: string | null = null;
  private expires = 0;
  acquire(client: string, now: number): boolean {
    resourceId(client);
    if (this.owner && this.owner !== client && now < this.expires) return false;
    this.owner = client; this.expires = now + 5000; return true;
  }
  owns(client: string, now: number): boolean { return this.owner === client && now < this.expires; }
  release(client: string): void { if (this.owner === client) { this.owner = null; this.expires = 0; } }
}
/** Bounded replay; callers take a screen snapshot when the requested cursor is too old. */
export class OutputBuffer {
  private entries: { sequence: number; data: string }[] = [];
  private length = 0;
  sequence = 0;
  private readonly limit: number;
  constructor(limit = 512 * 1024) { if (limit < 1) throw new Error("Invalid buffer limit"); this.limit = limit; }
  append(data: string): void {
    this.entries.push({ sequence: ++this.sequence, data }); this.length += data.length;
    while (this.length > this.limit && this.entries.length) this.length -= this.entries.shift()!.data.length;
  }
  invalidate(): void { this.entries = []; this.length = 0; this.sequence++; }
  read(after: number): string | null {
    if (!Number.isInteger(after) || after < 0 || after > this.sequence) return null;
    const oldest = this.entries[0]?.sequence ?? this.sequence + 1;
    if (after < oldest - 1) return null;
    return this.entries.filter(entry => entry.sequence > after).map(entry => entry.data).join("");
  }
}

/** Built-in icons a terminal type can use; brand logos are only for their products. */
export const TERMINAL_GLYPHS = [...TERMINAL_PROFILES, "python", "node", "database", "server", "robot", "rocket", "bolt", "gear", "globe", "flask", "book"] as const;
export type TerminalGlyph = typeof TERMINAL_GLYPHS[number];
export type TerminalTypeIcon = { kind: "glyph"; glyph: TerminalGlyph } | { kind: "text"; text: string } | { kind: "image"; src: string };
/** A configured way to start a terminal: a program, its arguments, an icon and optional startup input. */
export interface TerminalType {
  id: string; name: string;
  /** An executable name found on the host's PATH (or ~/.local/bin), or an absolute path. Empty uses the host's default shell. */
  command: string;
  /** Passed as separate arguments; never interpreted by a shell. */
  args: string[];
  /** Which screen reader detects activity and prompts. */
  profile: TerminalProfile;
  icon: TerminalTypeIcon;
  /** Typed into the terminal once its program is ready, then optionally submitted with Enter. */
  startupInput: string; submitStartupInput: boolean;
  /** Graphs under its terminals on dashboard cards. Absent means `defaultTerminalGraphs()`. */
  graphs?: TerminalGraphChoice;
  /** AI console that accepts special-agent prompts; defaults to true for AI profiles. */
  aiConsole?: boolean;
}
export interface TerminalGraphChoice { cpu: boolean; memory: boolean; tokens: boolean }
/** CPU only, for types that haven't chosen (including types saved before graphs were configurable). */
export const defaultTerminalGraphs = (): TerminalGraphChoice => ({ cpu: true, memory: false, tokens: false });
export const terminalGraphs = (type: Pick<TerminalType, "graphs"> | undefined): TerminalGraphChoice => type?.graphs ?? defaultTerminalGraphs();
export interface TerminalTypeList { version: 1; revision: number; types: TerminalType[] }
/** A type as a host reports it, with whether it can launch there. */
export interface TerminalTypeView extends TerminalType { available: boolean; reason?: string; resolvedCommand?: string }
export interface TerminalTypeIndex { version: 1; revision: number; types: TerminalTypeView[]; autoApprovalChoices?: readonly AutoApprovalChoice[] }
export const MAX_TERMINAL_TYPES = 50, MAX_STARTUP_INPUT = 8000, MAX_ICON_IMAGE = 96_000;
/** The types a new host starts with. Their IDs match the original profiles, so older terminals keep their icons. */
export function defaultTerminalTypes(): TerminalType[] {
  return TERMINAL_PROFILES.map(profile => ({
    ...builtInTerminals[profile], id: profile, profile, icon: { kind: "glyph", glyph: profile },
    args: [], startupInput: "", submitStartupInput: true,
  }));
}
export function terminalTypeId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(value)) throw new Error("Invalid terminal type ID");
  return value;
}
function terminalTypeIcon(value: unknown): TerminalTypeIcon {
  const icon = value as TerminalTypeIcon;
  if (icon?.kind === "glyph" && TERMINAL_GLYPHS.includes(icon.glyph)) return { kind: "glyph", glyph: icon.glyph };
  if (icon?.kind === "text" && typeof icon.text === "string" && icon.text.trim() && Array.from(icon.text.trim()).length <= 3) return { kind: "text", text: icon.text.trim() };
  // Images render through <img>, where SVG scripts never run.
  if (icon?.kind === "image" && typeof icon.src === "string" && icon.src.length <= MAX_ICON_IMAGE
      && /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/.test(icon.src)) return { kind: "image", src: icon.src };
  throw new Error("Choose a built-in icon, up to three characters, or a PNG, JPEG, GIF, WebP or SVG image under 70 KB");
}
export function parseTerminalType(value: unknown): TerminalType {
  const input = value as Record<string, unknown>;
  if (!input || typeof input !== "object") throw new Error("Invalid terminal type");
  const name = label(input.name, "");
  if (typeof input.command !== "string" || input.command.length > 1024 || /[\x00-\x1f]/.test(input.command)) throw new Error(`${name}: the command must be a program name or path on one line`);
  if (!Array.isArray(input.args) || input.args.length > 64 || input.args.some(arg => typeof arg !== "string" || arg.length > 4096 || arg.includes("\0"))) throw new Error(`${name}: invalid arguments`);
  if (!TERMINAL_PROFILES.includes(input.profile as TerminalProfile)) throw new Error(`${name}: choose how activity is detected`);
  if (typeof input.startupInput !== "string" || input.startupInput.length > MAX_STARTUP_INPUT || input.startupInput.includes("\0")) throw new Error(`${name}: the startup prompt must be at most ${MAX_STARTUP_INPUT} characters`);
  if (typeof input.submitStartupInput !== "boolean") throw new Error(`${name}: invalid startup prompt setting`);
  if (input.aiConsole !== undefined && typeof input.aiConsole !== "boolean") throw new Error(`${name}: invalid AI console setting`);
  if (input.aiConsole === true && !input.command.trim()) throw new Error(`${name}: an AI console needs a command`);
  const graphs = input.graphs as TerminalGraphChoice | undefined | null;
  if (graphs != null && (typeof graphs !== "object" || Object.keys(graphs).length !== 3 || ![graphs.cpu, graphs.memory, graphs.tokens].every(value => typeof value === "boolean"))) throw new Error(`${name}: invalid graph choice`);
  return { id: terminalTypeId(input.id), name, command: input.command.trim(), args: [...input.args as string[]], profile: input.profile as TerminalProfile,
    icon: terminalTypeIcon(input.icon), startupInput: input.startupInput, submitStartupInput: input.submitStartupInput,
    ...(input.aiConsole === undefined ? {} : { aiConsole: input.aiConsole as boolean }),
    ...(graphs == null ? {} : { graphs: { cpu: graphs.cpu, memory: graphs.memory, tokens: graphs.tokens } }) };
}
export function parseTerminalTypes(value: unknown): TerminalType[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_TERMINAL_TYPES) throw new Error(`Keep between 1 and ${MAX_TERMINAL_TYPES} terminal types`);
  const types = value.map(parseTerminalType), ids = new Set<string>();
  for (const type of types) { if (ids.has(type.id)) throw new Error(`Two terminal types use the ID ${type.id}`); ids.add(type.id); }
  return types;
}
/** Splits an argument line like a POSIX shell would for words and quotes, without expansions. */
export function parseArguments(line: string): string[] {
  const args: string[] = []; let current = "", quote: '"' | "'" | null = null, started = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (quote) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && (line[index + 1] === '"' || line[index + 1] === "\\")) current += line[++index];
      else current += char;
    } else if (char === '"' || char === "'") { quote = char; started = true; }
    else if (char === "\\" && index + 1 < line.length) { current += line[++index]; started = true; }
    else if (/\s/.test(char)) { if (started) args.push(current); current = ""; started = false; }
    else { current += char; started = true; }
  }
  if (quote) throw new Error("Close the quote in the arguments");
  if (started) args.push(current);
  return args;
}
export function formatArguments(args: readonly string[]): string {
  return args.map(arg => /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'"'"'`)}'`).join(" ");
}


export interface TerminalApproval {
  kind: 'approval' | 'question';
  question: string;
  detail?: string;
  /** Enter currently selects a one-time affirmative answer, never a persistent permission. */
  canApprove: boolean;
}
export type AutoApproval = { mode: 'always' } | { mode: 'until'; until: number };
export const autoApprovalChoices = ['off', '30m', '1h', '6h', '24h', 'always'] as const;
export type AutoApprovalChoice = typeof autoApprovalChoices[number];
export function autoApprovalActive(setting: AutoApproval | undefined, now: number) {
  return setting?.mode === 'always' || setting?.mode === 'until' && Number.isFinite(setting.until) && setting.until > now;
}
export function autoApprovalSetting(choice: unknown, now: number): AutoApproval | undefined {
  if (choice === 'off') return undefined;
  if (choice === 'always') return { mode: 'always' };
  const durations = { '30m': 30 * 60_000, '1h': 60 * 60_000, '6h': 6 * 60 * 60_000, '24h': 24 * 60 * 60_000 };
  if (typeof choice !== 'string' || !Object.hasOwn(durations, choice)) throw new Error('Choose Off, Always, 30 minutes, 1 hour, 6 hours, or 24 hours');
  return { mode: 'until', until: now + durations[choice as keyof typeof durations] };
}
export function extendAutoApproval(setting: AutoApproval | undefined, minutes: unknown, expectedUntil: unknown, now: number): AutoApproval {
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 30 || minutes > 1440 || minutes % 30 !== 0) throw new Error('Add between 30 minutes and 24 hours in 30-minute steps');
  if (setting?.mode !== 'until' || setting.until !== expectedUntil) throw new Error('The timer changed elsewhere. Refresh before extending it.');
  return { mode: 'until', until: Math.max(now, setting.until) + minutes * 60_000 };
}

// Grok Build paints its composer as a box, even in a narrow terminal.
// Restrict recognition to the live footer. Never treat a menu arrow as input.
export function grokNeedsInput(screen: string) {
  const tail = screen.trimEnd().split('\n').slice(-26).join('\n');
  // On tall screens the keeper's last 12 rows can contain only the choices.
  if (/^\s*Yes, proceed\s+y\s*\n\s*No, quit\s+n\s*$/im.test(tail)) return true;
  return /^\s*(?:Choose a sign-in method|(?:▶ )?Sign in with (?:Cursor|Grok)|Signed out:|Waiting for (?:the )?sign-in|Open this URL in a browser|(?:Enter|Paste|Use) (?:a |your )?(?:Cursor or )?(?:xAI )?API key|(?:Do you |Can you )?trust (?:the contents of )?(?:this|the) (?:folder|directory|workspace|project)|Trust workspace|Allow (?:this |once\b)|Permission required|Select ↑\/↓|▶ )/im.test(tail);
}

export function grokWorking(footer: string) {
  return /(?:^\s*(?:[\u2800-\u28ff]\s+)?(?:Waiting for response|Responding|Thinking|Working|Starting session)(?:…|\.\.\.)|Ctrl\+c:cancel|\bEsc[: ]+(?:to )?(?:stop|interrupt|cancel)\b|\d+(?:\.\d+)?s\s+\[stop\])/im.test(footer);
}

export function grokComposer(rows: readonly string[], cursor?: number) {
  const bottom = rows.findLastIndex(row => /^\s*╰─.*╯\s*$/.test(row));
  if (bottom < 2 || rows.slice(bottom + 1).filter(row => row.trim()).length > 3) return;
  const start = rows.findLastIndex(row => /^\s*│ ❯ /.test(row));
  if (start < 1 || start >= bottom || !/^\s*╭─.*╮\s*$/.test(rows[start - 1]!)) return;
  if (cursor !== undefined && (cursor < start || cursor >= bottom)) return;
  const lines: string[] = [];
  let clipped = false;
  for (let index = start; index < bottom; index++) {
    const match = rows[index]!.match(/^\s*│ (?:❯| ) (.*)│\s*$/);
    if (!match) return;
    const text = match[1]!.replace(/ [▁-█] $/, '');
    if (text !== match[1]) clipped = true;
    lines.push(text.trim());
  }
  return { start, bottom, text: lines.join(' ').trim(), clipped };
}

/** Setup choices are never prompt text or invitations to approve a command. */
export function antigravitySetup(screen: string) {
  return /^\s*(?:Select login method:|Trust this folder\?|(?:Enter|Paste)(?: the)? authorization code\b.*|Welcome to the Antigravity CLI\. You are currently not signed in\.)\s*$/im.test(screen);
}

// The CLI has both a compact selector and a navigation row above a model/status bar.
const agyNavigation = /^↑\/↓ Navigate(?: · .+)?$/i;
export function antigravityMenu(screen: string) {
  return screen.trimEnd().split('\n').slice(-4).some(line => agyNavigation.test(line.trim()));
}

const agyApprovals = new Map<string, RegExp>([
  ['Run this command?', /^Yes, (?:approve|proceed)$/],
  ['Allow creation of this file?', /^Yes, allow creation$/],
  ['Accept this file edit?', /^Yes, accept this change$/],
  ['Allow access to this file?', /^Yes, allow access$/],
  ['Allow access to this URL?', /^Yes, allow access$/],
  ['Allow calling this tool?', /^Yes, allow tool call$/],
]);

function antigravityApproval(screen: string): TerminalApproval | undefined {
  const rows = screen.trimEnd().split('\n').slice(-200).map(line => line.trimEnd());
  const tail = rows.slice(-40).map(line => line.trimStart());
  if (antigravitySetup(tail.join('\n'))) return undefined;
  const visible = rows.filter(Boolean);
  const lines = visible.map(line => line.trimStart());
  const last = lines.pop() ?? '';
  if (/^esc to cancel(?:\s+.*)?$/i.test(last)) {
    if (!agyNavigation.test(lines.pop() ?? '')) return undefined;
  } else if (!/^↑\/↓ Navigate · enter Select$/i.test(last)) return undefined;
  const start = lines.findLastIndex(line => agyApprovals.has(line));
  if (start < 0) return undefined;
  const question = lines[start]!;
  const first = lines.findIndex((line, i) => i > start && /^(?:>\s*)?1\. /.test(line));
  if (first < 0) return undefined;
  // Only a command preview can span a tall screen between the question
  // and its menu. Never reach through a different prompt or selector.
  if (!tail.includes(question) && (question !== 'Run this command?' || first === start + 1 || !tail.includes(lines[first]!))) return undefined;
  const indent = /^\s+/.exec(visible[start + 1]!)?.[0];
  for (let i = start + 1; i < first; i++) {
    const line = lines[i]!;
    // Output redirection can wrap onto its own indented command line.
    if (i > start + 1 && question === 'Run this command?' && indent && visible[i] === indent + line && /^>>?\s+\S+$/.test(line)) continue;
    if (/^(?:>|\d+\. |↑\/↓ Navigate|esc to cancel)|\?$/.test(line) || antigravitySetup(line)) return undefined;
  }
  // A long persistent option can wrap on a phone. Include continuations in
  // the answer so a wrapped qualifier cannot look like a one-time grant.
  const options: string[] = [];
  let selected = -1;
  for (const line of lines.slice(first)) {
    const choice = /^(>\s*)?(\d+)\. (.+)$/.exec(line);
    if (!choice) {
      if (line.startsWith('>')) return undefined;
      options[options.length - 1] += ' ' + line;
      continue;
    }
    if (Number(choice[2]) !== options.length + 1) return undefined;
    if (choice[1]) {
      if (selected !== -1) return undefined;
      selected = options.length;
    }
    options.push(choice[3]!);
  }
  if (options.length < 2) return undefined;
  const detail = lines.slice(start + 1, first).join('\n');
  return { kind: 'approval', question, ...(detail ? { detail } : {}),
    canApprove: selected === 0 && agyApprovals.get(question)!.test(options[0]!) && options.some(option => /^No\b/.test(option)) };
}

// Codex repeats the command in option 2 at a different wrap width.
function matchesCodexCommand(preview: string[], second: string[], clipped: boolean) {
  const commandRow = preview.findIndex(line => line.startsWith('$ '));
  if (commandRow < 0 || second.slice(1).some(line => /^[›❯>]|^\d+[.)]\s/.test(line))) return false;
  const repeated = /^(?:›\s*)?2\. Yes, and don't ask again for commands that start with `(.+)$/.exec(second.join(' '))?.[1];
  if (!repeated) return false;
  const command = preview.slice(commandRow).join('').slice(2).replace(/\s/g, '');
  // The scroll marker can hide only the negative answer, leaving (p) visible.
  const complete = /^(.+)` \(p\)$/.exec(repeated)?.[1];
  const prefix = complete ?? (clipped ? repeated : undefined);
  return !!prefix?.trim() && command.startsWith(prefix.replace(/\s/g, ''));
}

// On a narrow screen Codex can scroll the No row out of view.
function clippedCodexApproval(lines: string[], first: number, option: number): TerminalApproval | undefined {
  if (lines[first] !== codexCommandHeading || lines.at(-1) !== codexConfirmFooter
    || !/^(?:›\s*)?1\. Yes, proceed \(y\)$/.test(lines[option] ?? '')) return undefined;
  const preview = lines.slice(first, option);
  const second = lines.slice(option + 1, -2);
  if (!matchesCodexCommand(preview, second, true)) return undefined;
  return { kind: 'approval', question: preview.filter(Boolean).join('\n'),
    canApprove: lines[option]!.startsWith('›') && !second[0]!.startsWith('›') };
}

/** Conservative screen recognition. Transcript mentions and ordinary input prompts are not approvals. */
export function terminalApproval(profile: TerminalProfile, screen: string): TerminalApproval | undefined {
  const request = fullTerminalApproval(profile, screen);
  return request && approvalSummary(request);
}

export function approvalSummary(request: TerminalApproval): TerminalApproval {
  return { kind: request.kind, canApprove: request.canApprove, question: request.question.slice(0, 1000),
    ...(request.detail ? { detail: request.detail.slice(0, 2000) } : {}) };
}

// Only profiles with a verified one-time confirmation screen may send Enter.
export function supportsAutoApproval(profile: TerminalProfile) {
  return profile === 'codex' || profile === 'claude' || profile === 'antigravity';
}

/** The host compares full requests locally. Only the bounded summary goes into activity. */
export function fullTerminalApproval(profile: TerminalProfile, screen: string): (TerminalApproval & { privateDetail?: string }) | undefined {
  if (!supportsAutoApproval(profile)) return undefined;
  if (profile === 'antigravity') return antigravityApproval(screen);
  const lines = screen.trimEnd().split('\n').slice(-200).map(line => line.trim());
  if (profile === 'codex') {
    // At phone widths the heading and confirmation hint can each take
    // multiple rows. Join only complete, exact UI phrases.
    for (const phrase of [codexCommandHeading, codexConfirmFooter]) {
      const start = lines.findLastIndex(line => line.length > 0 && phrase.startsWith(line + ' '));
      if (start < 0) continue;
      for (const count of [2, 3]) {
        if (lines.slice(start, start + count).join(' ') === phrase) {
          lines.splice(start, count, phrase);
          break;
        }
      }
    }
    const start = lines.findLastIndex(line => line.startsWith('Would you like to send'));
    for (const count of [2, 3]) {
      const joined = lines.slice(start, start + count).join(' ');
      if (start >= 0 && !codexInputHeading.test(lines[start]!) && codexInputHeading.test(joined)) {
        lines.splice(start, count, joined);
        break;
      }
    }
  }
  const recent = lines.length - 40;
  const choice = /^(?:[›❯>]\s*)?\d+[.)]\s+(.+)$/;
  const first = lines.findLastIndex(line => /^(?:Would you like to (?:run|allow|apply|make|send input to terminal)|Do you want to (?:proceed|allow|make|run|execute)|Allow (?:this|Claude)|(?:Which|What|How|Where|Would you prefer)\b).*[?:]$/i.test(line));
  if (first < 0) return undefined;
  let firstOption = lines.findIndex((line, index) => index > first && choice.test(line));
  if (profile === 'codex' && lines.at(-2) === '↓') return clippedCodexApproval(lines, first, firstOption);
  if (first < recent) {
    // Long Codex command previews can fill the entire screen. Anchor the menu
    // at the footer so numbered lines in the command cannot act as answers.
    if (profile !== 'codex' || !isCodexHeading(lines[first]) || lines.at(-1) !== codexConfirmFooter) return undefined;
    const last = lines.findLastIndex(line => choice.test(line));
    // On phones even the (esc) hint can wrap, with a blank before the footer.
    const no = /^(?:›\s*)?([23])\. No, and tell Codex what to do differently \(esc\)$/.exec(lines.slice(last, -1).filter(Boolean).join(' '));
    if (!no) return undefined;
    const second = no[1] === '2' ? last : lines.findLastIndex((line, index) => index < last && choice.test(line));
    firstOption = second - 1;
    if (!/^(?:›\s*)?1\. /.test(lines[firstOption]!) || !/^(?:›\s*)?2\. /.test(lines[firstOption + 1]!)) return undefined;
    if (second < last - 1 && !matchesCodexCommand(lines.slice(first, firstOption), lines.slice(second, last), false)) return undefined;
  }
  if (firstOption < 0) return undefined;
  const options = lines.slice(firstOption).filter(line => choice.test(line));
  if (options.length < 2) return undefined;
  // A newer input prompt below the menu means this is old output, not a live request.
  const lastChoice = lines.findLastIndex(line => choice.test(line));
  if (lines.slice(lastChoice + 1).some(line => /^[›❯>$]/.test(line))) return undefined;
  const approval = /^(?:Would you like to (?:run|allow|apply|make|send input to terminal)|Do you want to (?:proceed|allow|make|run|execute)|Allow (?:this|Claude))/i.test(lines[first]!);
  const ordered = options.every((line, i) => Number(/^(?:[›❯>]\s*)?(\d+)/.exec(line)?.[1]) === i + 1);
  const selected = options.filter(line => /^[›❯>]\s*\d/.test(line));
  // A qualifier such as "for this session" can wrap below a bare Yes.
  // Require a complete one-time choice, bounded by the next numbered row.
  const nextRow = lines.findIndex((line, i) => i > firstOption && choice.test(line));
  const answer = selected.length === 1 && selected[0] === options[0]
    ? choice.exec(lines.slice(firstOption, nextRow).filter(Boolean).join(' '))?.[1]?.trim() : undefined;
  const affirmative = !!answer && /^(?:Yes(?:,? (?:proceed|just this once))?|Allow once)(?:\s*\([yY]\))?[.!]?$/i.test(answer);
  const negative = options.some(line => /^(?:No\b|Reject\b|Deny\b)/i.test(choice.exec(line)![1]!));
  // Claude places the proposed operation above its generic permission question.
  const heading = lines.findLastIndex((line, index) => index < first && (profile === 'claude' || index >= recent)
    && /^(?:Bash command|Edit file|Write file|Read file|Tool use)\b/i.test(line));
  const detail = heading >= 0 ? lines.slice(heading, first).filter(Boolean).join('\n') : undefined;
  return { kind: approval ? 'approval' : 'question', question: lines.slice(first, firstOption).filter(Boolean).join('\n'),
    // Older rows distinguish consecutive long commands locally. Keep them out of activity.
    ...(detail ? heading < recent ? { privateDetail: detail } : { detail } : {}),
    canApprove: approval && ordered && affirmative && negative };
}

/** Special agents are reusable instructions, independent of a terminal program. */
export interface SpecialAgent { id: string; name: string; description: string; icon: TerminalTypeIcon; prompt: string }
export interface SpecialAgentList { version: 1; revision: number; agents: SpecialAgent[] }
export const MAX_SPECIAL_AGENTS = 50;
export const isAiTerminalType = (type: TerminalType): boolean => !!type.command && (type.aiConsole ?? type.profile !== 'shell');
export function parseSpecialAgent(value: unknown): SpecialAgent {
  if (!value || typeof value !== 'object') throw new Error('Invalid special agent');
  const input = value as Record<string, unknown>;
  if (typeof input.name !== 'string') throw new Error('Give the special agent a name');
  const name = label(input.name, '');
  if (typeof input.description !== 'string' || input.description.length > 500 || /[\x00-\x1f]/.test(input.description)) throw new Error('Description must be at most 500 characters on one line');
  // Prevent terminal control sequences from escaping the bracketed paste or issuing commands.
  if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > MAX_STARTUP_INPUT || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(input.prompt)) throw new Error(`Startup prompt must be 1–${MAX_STARTUP_INPUT} characters without terminal control characters`);
  return { id: resourceId(input.id), name, description: input.description.trim(), icon: terminalTypeIcon(input.icon), prompt: input.prompt };
}
export function parseSpecialAgents(value: unknown): SpecialAgent[] {
  if (!Array.isArray(value) || value.length > MAX_SPECIAL_AGENTS) throw new Error(`Keep at most ${MAX_SPECIAL_AGENTS} special agents`);
  const agents = value.map(parseSpecialAgent), ids = new Set<string>();
  for (const agent of agents) { if (ids.has(agent.id)) throw new Error(`Two special agents use the ID ${agent.id}`); ids.add(agent.id); }
  return agents;
}
/** A special-agent launch replaces the type's optional startup input, and submits one complete prompt. */
export function specialAgentStartup(type: TerminalType, agent: SpecialAgent): string {
  if (!isAiTerminalType(type)) throw new Error('Choose an AI console for this special agent. Enable AI console in the terminal type settings for custom tools.');
  return parseSpecialAgent(agent).prompt;
}
