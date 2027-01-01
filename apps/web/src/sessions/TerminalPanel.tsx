import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { DebateProgress, TerminalRecord, TerminalUpdate } from "../../../../packages/sessions/index.ts";
import { autoApprovalActive, isInputLeaseRejection } from "../../../../packages/sessions/index.ts";
import { sessionApi } from "./api.ts";
import { account } from "../account.ts";
import { suppressViewQueryReplies } from './terminal-queries.ts';
import { useWindowCloseAction } from '../ui/WindowCloseAction.ts';
import { TerminalStream } from './terminal-stream.ts';
import { TerminalSetupGuide } from './TerminalSetupGuide.tsx';
import { TerminalInputQueue, TerminalOutputPacer, TerminalOutputPoller, terminalSize } from './terminal-transport.ts';
import { TerminalTiming } from './terminal-timing.ts';
import { attachRenderer } from './terminal-renderer.ts';
import { browserIsMac, isTerminalPasteKey } from './terminal-keys.ts';
import { TerminalDictationPanel } from './TerminalDictationPanel.tsx';
import { TerminalDictationActions } from './terminal-dictation-actions.ts';
import { inspectSnapshot, snapshotApproval } from './terminal-approval-screen.ts';
import { PromptDeliveryError, PromptReviewError } from './prompt-delivery.ts';
import { ChatDraftField } from './ChatDraftField.tsx';
import { TerminalChat, TerminalMode, useTerminalChat } from './TerminalChat.tsx';
import { useAppSettings } from '../apps/useAppSettings.ts';
import { buttonKind, showsButton, type TerminalButton } from './terminal-buttons.ts';
import './terminal-buttons.css';
import { useButtonOrder } from './useButtonOrder.tsx';
import { appendDictation, emptyChatDraft } from './chat-draft.ts';
import { useSessionColor } from './SessionColor.tsx';
import { modelPrompt } from './model-picker.ts';
import { ModelButton, ModelKeys, ModelQueue, useModelPicker } from './ModelPicker.tsx';
import { chatInput, chatScreen, submittedPrompt } from './terminal-chat.ts';
import { ContextMenu } from '../ui/ContextMenu.tsx';
import { KillConfirmation } from './KillTerminalButton.tsx';
import { TerminalApprovalActions } from './TerminalApprovalActions.tsx';
import { attachTerminalTouchScroll } from './terminal-touch-scroll.ts';
import './terminal-touch-scroll.css';
import { TerminalCopyView } from './TerminalCopyView.tsx';
import { useStableCallback } from '../ui/useStableCallback.ts';
import { viffApi } from '../viffs/api.ts';
import { VIFF_START_WINDOW, viffWindowId } from '../viffs/viff-windows.ts';
import { DebateUpdates } from './DebateUpdates.tsx';
import { SessionTaskHeader } from './SessionTask.tsx';
import { TerminalFollow } from './terminal-follow.ts';
import { attachSessionFiles, debatePickerLabel, sessionViff, terminalLinkPath } from './terminal-files.ts';
import { FileTransferDialog } from '../files/FileTransfer.tsx';
import { AttachmentSources, AttachmentTray, useSessionAttachments } from './SessionAttachments.tsx';
import { terminalCardText, terminalCopyText, terminalScreens } from './terminal-copy-text.ts';
import type { TerminalCopyText } from './terminal-copy-text.ts';

// Long enough to ignore a transient zero size, short enough that another view (such as the
// dashboard's terminal preview) gets input control right away.
const parkAfterMs = 1_000;

/** Setup turns a shell into an AI console within one runtime. Reconnect then, so nothing keeps treating it as a shell. */
export default function TerminalPanel(props: TerminalPanelProps) { return <Panel key={props.record.profile} {...props}/>; }
interface TerminalPanelProps {
  record: TerminalRecord; onChanged: () => void; onKilled: (id: string) => void; killUnavailableReason?: string; initialDictation?: boolean;
  keepClaimOnHide?: boolean;
  debates?: DebateProgress[];
  onOpenViff: (id: string) => void;
}
function Panel({ record, debates, onOpenViff, onChanged, onKilled, killUnavailableReason, initialDictation = false, keepClaimOnHide = false }: TerminalPanelProps) {
  const container = useRef<HTMLDivElement>(null);
  const retainClaim = useRef(keepClaimOnHide); retainClaim.current = keepClaimOnHide;
  const [dictationBusy, setDictationBusy] = useState(false);
  const [viewVisible, setViewVisible] = useState(true);
  const [liveTerminal, setLiveTerminal] = useState<Terminal>();
  const color = useSessionColor(record.profile);
  useEffect(() => {
    if (!liveTerminal || record.profile === 'shell') return;
    liveTerminal.options.theme = { ...liveTerminal.options.theme, cursor: color.accent, selectionBackground: color.accent + '55' };
  }, [liveTerminal, color.accent, record.profile]);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [copySnapshot, setCopySnapshot] = useState<TerminalCopyText>();
  const attachments = useSessionAttachments(record.workspaceId, record.runtimeId);
  const uploading = !!attachments.progress;
  const [insertPicked, setInsertPicked] = useState(false);
  const [picking, setPicking] = useState(false);
  const { settings } = useAppSettings();
  const shows = (id: TerminalButton) => showsButton(settings.apps.terminal?.buttons, buttonKind(record.profile), id);
  const chat = useTerminalChat(record, liveTerminal, viewVisible, picking || voiceBusy || dictationBusy || uploading || !!copySnapshot, shows('chat') && !record.setup);
  const submitted = chat.submitted;
  const [files, setFiles] = useState<{ initialPath?: string; paths?: string[] }>();
  const [viffError, setViffError] = useState('');
  const openViff = useStableCallback(async (path: string) => {
    if (path === debatePickerLabel) { setViffError(''); onOpenViff(VIFF_START_WINDOW); return; }
    const relative = sessionViff(path);
    if (!relative) return;
    setViffError('');
    try {
      const viff = await viffApi.read(record.workspaceId, relative);
      onOpenViff(viffWindowId(viff.path));
    } catch (error) {
      setViffError(error instanceof Error ? error.message : 'Could not open this Viff.');
    }
  });
  const sessionFiles = useRef<(replies: string[]) => string[]>(() => []);
  const dictationAction = useRef<((text?: string, mode?: 'send' | 'attach', enter?: boolean) => Promise<{ promptWarning?: string }>) | null>(null);
  const confirmModelPrompt = useRef<() => Promise<boolean>>(async () => false);
  const sendKeys = useRef<(data: string) => boolean>(() => false);
  const [status, setStatus] = useState("Connecting…");
  const [control, setControl] = useState(false);
  const [handoff, setHandoff] = useState<string>();
  const [takingControl, setTakingControl] = useState(false);
  const [handoffError, setHandoffError] = useState('');
  const takeControl = useRef<(ticket: string) => void>(() => {});
  const [promptWarning, setPromptWarning] = useState("");
  const [running, setRunning] = useState(record.state === "running" || record.state === "starting");
  const [killing, setKilling] = useState(false);
  const [killError, setKillError] = useState('');
  const exitId = useId();
  const [offlineMenu, setOfflineMenu] = useState<{ x: number; y: number } | 'confirm'>();
  const offline = record.state === 'unavailable' && !control && !copySnapshot;
  useEffect(() => { if (!offline) setOfflineMenu(undefined); }, [offline]);
  const killed = useRef(onKilled); killed.current = onKilled;
  const kill = useRef<() => void>(() => {});
  const exitDisabled = killing || dictationBusy || uploading || !!killUnavailableReason;
  useWindowCloseAction({ label: 'Close terminal', title: killUnavailableReason ?? (killing ? 'Terminating terminal…' : 'Terminate and remove this terminal'),
    disabled: exitDisabled,
    onClose: () => { if (!exitDisabled) kill.current(); } });
  const blurTerminal = useRef<() => void>(() => {});
  const timing = useRef(new TerminalTiming());
  const [reconnecting, setReconnecting] = useState(false);
  const [reviewInput, setReviewInput] = useState(false);
  const retry = useRef(() => {});
  const resumeInput = useRef(() => {});
  const renderer = useRef('dom');
  useEffect(() => {
    if (!container.current) return;
    setKilling(false); setKillError(''); setDictationBusy(false); setCopySnapshot(undefined);
    setHandoff(undefined); setHandoffError(''); setTakingControl(false);
    setReconnecting(false); setReviewInput(false); setControl(false); setStatus("Connecting…");
    setFiles(undefined);
    const scope = { origin: location.origin, workspaceId: record.workspaceId };
    const openFile = (path: string) => {
      terminal.blur();
      if (sessionViff(path) || path === debatePickerLabel) void openViff(path);
      else setFiles({ initialPath: path });
    };
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: "monospace", scrollback: 2000,
      linkHandler: { allowNonHttpProtocols: true, activate: (_, uri, range) => {
        const path = terminalLinkPath(terminal, uri, range, scope);
        if (path) openFile(path);
        else if (/^file:\/\/.*\.viff$/i.test(uri)) setViffError('Could not verify this link. Open Viffs and select the saved debate.');
        else if (/^https?:\/\//i.test(uri)) {
          if (window.confirm('Open this external link?\n\n' + uri)) window.open(uri, '_blank', 'noopener,noreferrer');
        }
      } },
      disableStdin: true, allowProposedApi: true, theme: { background: "#151b25", foreground: "#d8dee9", cursor: "#a0dccb" } });
    const fit = new FitAddon(); terminal.loadAddon(fit); terminal.open(container.current);
    setLiveTerminal(terminal);
    const links = attachSessionFiles(terminal, openFile, scope);
    sessionFiles.current = links.list;
    // Returning false leaves the key uncancelled, so the browser pastes into xterm (bracketed when enabled).
    const mac = browserIsMac();
    terminal.attachCustomKeyEventHandler(event => !isTerminalPasteKey(event, mac));
    const screen = container.current;
    const follow = new TerminalFollow(terminal), following = new AbortController();
    const listen = (target: EventTarget, type: string, run: (event: Event) => void) =>
      target.addEventListener(type, run, { capture: true, passive: true, signal: following.signal });
    for (const type of ['wheel', 'touchmove']) listen(screen, type, follow.gesture);
    listen(screen, 'keydown', event => { if (/^(?:Page|Home|End|Arrow)/.test((event as KeyboardEvent).key) && (event as KeyboardEvent).shiftKey) follow.gesture(); });
    listen(screen, 'pointerdown', () => follow.hold(true));
    for (const type of ['pointerup', 'pointercancel', 'blur']) listen(window, type, () => follow.hold(false));
    // Added after open(), so xterm has already applied this scroll.
    terminal.element!.querySelector('.xterm-viewport')!.addEventListener('scroll', follow.settle, { signal: following.signal });
    terminal.onResize(follow.settle); terminal.onWriteParsed(follow.settle);
    // A full refresh briefly empties xterm before it parses the replacement.
    // A card opened in that interval should show the completed screen.
    let painting: Promise<void> | undefined;
    const visibleOutput = () => active ? terminalCardText(terminal.buffer.active, terminal.rows) : '';
    terminalScreens.set(screen, () => painting ? painting.then(visibleOutput) : visibleOutput());
    let disposeRenderer: (() => void) | undefined;
    let rendererFrame: number | undefined, visibleTimer: ReturnType<typeof setTimeout> | undefined;
    const setRenderer = (name: string) => { renderer.current = name; screen.dataset.renderer = name; };
    blurTerminal.current = () => terminal.blur();
    const disposeQueries = suppressViewQueryReplies(terminal.parser);
    let active = true, hasControl = false, exited = false;
    let hidden = false, claimed = false, parked = false, parkTimer: ReturnType<typeof setTimeout> | undefined;
    let needsResize = true, review = false, killingNow = false;
    let attachment: { client: string; disconnect(): void; refresh(): void; stopInput(): Promise<void> } | undefined;
    let parkedClient: string | undefined;
    let lastUpdate = 0, failures = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let dictationInFlight = false;
    const canInput = () => active && !hidden && hasControl && !exited && !review && !killingNow;
    const disposeTouchScroll = attachTerminalTouchScroll(terminal,
      () => canInput() && !dictationInFlight,
      () => { if (active) { terminal.blur(); setCopySnapshot(terminalCopyText(terminal.buffer.active)); } });
    let lastInputAt = -Infinity;
    const probe = timing.current;
    let waitingForOutput: number | undefined, waitingForRender: number | undefined;
    const keyTiming = (event: KeyboardEvent) => {
      if (!probe.enabled) return;
      const age = performance.now() - event.timeStamp;
      // Some engines use epoch timestamps. Do not report incomparable clocks.
      if (age >= 0 && age < 60000) probe.record('key', age);
    };
    container.current.addEventListener('keydown', keyTiming, true);
    const renderTiming = terminal.onRender(() => {
      if (waitingForRender !== undefined) probe.record('render', performance.now() - waitingForRender);
      waitingForRender = undefined;
    });
    const write = (data: string) => new Promise<void>(resolve => {
      const started = probe.enabled ? performance.now() : undefined;
      if (started !== undefined) waitingForRender ??= started;
      terminal.write(data, () => {
        if (started !== undefined) probe.record('parse', performance.now() - started);
        resolve();
      });
    });
    // Output the user is not interacting with is drawn at a few frames a second.
    const pacer = new TerminalOutputPacer(data => terminal.write(data));
    const foreground = () => screen.contains(document.activeElement) || performance.now() - lastInputAt < 1000;
    function reconnect() {
      if (!active || parked || exited) return;
      clearTimeout(retryTimer);
      attachment?.disconnect();
      setReconnecting(true); setStatus('Reconnecting…');
      connect(parkedClient);
      parkedClient = undefined;
    }
    retry.current = reconnect;
    // Phone browsers can suspend both network events and timers for minutes.
    // Probe a recent connection, but replace a stale one before accepting input.
    const wake = (event: Event) => {
      if (!active || parked || hidden || document.hidden || exited) return;
      if (!attachment || event.type === 'online' || Date.now() - lastUpdate >= 5000) reconnect();
      else attachment.refresh();
    };
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);
    document.addEventListener('visibilitychange', wake);
    const observer = new ResizeObserver(([entry]) => {
      const wasHidden = hidden;
      hidden = !entry || entry.contentRect.width === 0 || entry.contentRect.height === 0;
      // Rendering here would change the layout again before this delivery ends.
      visibleTimer ??= setTimeout(() => { visibleTimer = undefined; if (active) setViewVisible(!hidden); });
      terminal.options.disableStdin = !canInput() || dictationInFlight;
      if (hidden) { parkTimer ??= setTimeout(park, parkAfterMs); return; }
      clearTimeout(parkTimer); parkTimer = undefined;
      // Both canvas attachment and an immediate stream refresh can change
      // layout (including the Take control row). Finish resize delivery first.
      needsResize = true;
      rendererFrame ??= requestAnimationFrame(() => {
        rendererFrame = undefined;
        if (!active || hidden) return;
        disposeRenderer ??= attachRenderer(terminal, setRenderer);
        if (parked) { parked = false; reconnect(); }
        else if (wasHidden && (!attachment || Date.now() - lastUpdate >= 5000)) reconnect();
        else attachment?.refresh();
      });
    }); observer.observe(container.current);
    function park() {
      parkTimer = undefined;
      if (parked || !active || !hidden) return;
      // Drop GPU/canvas surfaces independently of the input lease. xterm keeps
      // its buffer and falls back to DOM until the panel has dimensions again.
      disposeRenderer?.(); disposeRenderer = undefined; setRenderer('dom');
      // Dashboard and card switches hide a phone preview without dismissing it.
      // Keep only an explicit handoff alive. Never request a second handoff on resume.
      if (retainClaim.current && claimed && hasControl) return;
      parked = true;
      parkedClient = attachment?.client;
      clearTimeout(retryTimer); attachment?.disconnect();
    }
    kill.current = () => {
      if (killingNow || dictationInFlight) return;
      killingNow = true; setKilling(true); setKillError('');
      void (async () => {
        await attachment?.stopInput();
        try {
          await sessionApi.kill(record);
          if (active) { killed.current(record.id); onChanged(); }
        } catch (error) {
          if (active) { killingNow = false; setKilling(false); setKillError(error instanceof Error ? error.message : 'Kill failed. Retry to finish cleanup.'); }
        }
      })();
    };

    // Keep the client when simply parking a card. After a connection failure,
    // use a fresh client so an old release cannot drop the new input lease.
    function connect(client: string = crypto.randomUUID()) {
      const controller = new AbortController();
      let attached = true, after = -1;
      lastUpdate = Date.now();
      let stream: TerminalStream | undefined;
      const read = (cursor: number) => sessionApi.read(record, client, cursor,
        AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
      const wakeOutput = () => { if (attached && !stream) output.wake(); };
      function loseControl() {
        claimed = false; hasControl = false; terminal.options.disableStdin = true; setControl(false);
        input.clear(); setReviewInput(false);
        if (hidden && !parked) parkTimer ??= setTimeout(park, parkAfterMs);
      }
      const connectionFailed = (error: unknown) => {
        if (!attached || !active) return;
        attachment?.disconnect();
        if (parked || exited) return;
        setReconnecting(true);
        setStatus('Reconnecting… · ' + (error instanceof Error ? error.message : 'Connection lost'));
        const delay = Math.min(8000, 400 * 2 ** Math.min(failures++, 5));
        if (!document.hidden) retryTimer = setTimeout(reconnect, delay + Math.random() * 200);
      };
      const input = new TerminalInputQueue(async ({ action, payload }) => {
        if (!attached || !hasControl || killingNow) { input.clear(); return; }
        const sent = probe.enabled && action === 'write' ? performance.now() : undefined;
        if (sent !== undefined) waitingForOutput ??= sent;
        const prompt = payload.capturePrompt && record.profile !== 'shell'
          ? submittedPrompt(terminal.buffer.active, record.profile) : undefined;
        let result;
        try {
          result = stream?.connected ? await stream.command({ action, payload })
            : await sessionApi.control(record, client, action, payload, controller.signal);
        } catch (error) {
          // A handoff can beat the last keystroke or resize to the host. Keep watching,
          // discard unsent input and wait for the stream to confirm the new owner.
          if (!isInputLeaseRejection(error)) throw error;
          if (attached) {
            loseControl();
            stream?.refresh(); wakeOutput();
          }
          return;
        }
        if (sent !== undefined) probe.record('ack', performance.now() - sent);
        if (attached && prompt) submitted(prompt);
        if (attached && result.promptChecked) setPromptWarning(result.promptWarning ?? "");
        if (attached) wakeOutput();
      }, connectionFailed, wait => probe.record('queue', wait));
      const listener = terminal.onData(data => {
        if (!attached || !canInput() || dictationInFlight) return;
        lastInputAt = performance.now();
        input.enqueue("write", { data, capturePrompt: data === "\r" || (record.profile === "shell" && data === "\n") });
        wakeOutput();
      });
      // A queued request may be minutes old. Confirm against the owning runtime,
      // even if the local renderer still shows a previous empty prompt.
      confirmModelPrompt.current = async () => {
        const idle = () => attached && canInput() && !dictationInFlight && !input.pendingWrite;
        if (!idle()) return false;
        const before = lastInputAt;
        const update = await read(-1);
        if (update.version !== 1 || update.runtimeId !== record.runtimeId || update.state !== 'running' ||
            !update.control || update.readError || !idle()) return false;
        const ready = await inspectSnapshot(update, screen =>
          modelPrompt(screen.buffer.active, screen.rows, record.profile) === 'ready');
        return !!ready && idle() && before === lastInputAt;
      };
      sendKeys.current = data => {
        if (!attached || !canInput() || dictationInFlight) return false;
        lastInputAt = performance.now();
        input.enqueue('write', { data, capturePrompt: false });
        wakeOutput();
        return true;
      };
      const dictation = new TerminalDictationActions({
        read: () => read(-1),
        write: async (data, capturePrompt) => {
          if (!attached || !canInput()) throw new Error('Terminal input is unavailable.');
          return stream?.connected ? stream.command({ action: 'write', payload: { data, capturePrompt } })
            : sessionApi.control(record, client, 'write', { data, capturePrompt }, controller.signal);
        },
        approval: update => snapshotApproval(update, record.profile),
        bracketedPaste: () => terminal.modes.bracketedPasteMode,
      }, record.runtimeId);
      dictationAction.current = async (text, mode, enter = false) => {
        if (dictationInFlight) throw new Error('Input is still being sent.');
        dictationInFlight = true; setDictationBusy(true); terminal.options.disableStdin = true;
        try {
          // Finish existing keystrokes first; keep typing and resize commands out of this insertion.
          await input.idle();
          // Snapshot resets briefly clear paste mode until xterm parses their queued bytes.
          // Drain the renderer before choosing how to insert a released recording.
          pacer.flush(); await new Promise<void>(resolve => terminal.write('', resolve));
          if (!attached || !canInput()) throw new Error('Terminal input is unavailable.');
          lastInputAt = performance.now();
          let result;
          const inspect = (update: TerminalUpdate) => inspectSnapshot(update, screen => chatScreen(screen.buffer.active, record.profile));
          if (text === undefined || enter && mode !== 'send') {
            const { beforeEnter, ...ack } = text === undefined ? await dictation.enter()
              : await dictation.insertAndEnter(text, record.profile === 'shell' ? undefined : inspect, mode === 'attach');
            result = ack;
            if (beforeEnter && record.profile !== 'shell') {
              const prompt = await inspectSnapshot(beforeEnter, screen => submittedPrompt(screen.buffer.active, record.profile)).catch(() => undefined);
              if (attached && prompt) submitted(prompt);
            }
          } else {
            result = mode === 'send' ? await dictation.sendChat(text, inspect)
              : await dictation.insert(text, mode === 'attach' ? inspect : undefined);
          }
          if (attached) setPromptWarning(result.promptWarning ?? '');
          return result;
        } catch (error) {
          if (error instanceof PromptDeliveryError && error.uncertain) connectionFailed(error);
          throw error;
        } finally {
          dictationInFlight = false;
          if (active) {
            setDictationBusy(false); terminal.options.disableStdin = !canInput();
            stream?.refresh(); wakeOutput();
          }
        }
      };
      const applyUpdate = async (result: TerminalUpdate) => {
        if (!attached || parked) return;
        if (result.runtimeId !== record.runtimeId || result.version !== 1) throw new Error("Runtime identity or protocol changed");
        if (!result.control || result.state === 'exited' || killingNow) loseControl();
        if (result.snapshot !== undefined || result.output) {
          if (waitingForOutput !== undefined) probe.record('output', performance.now() - waitingForOutput);
          waitingForOutput = undefined;
        }
        if (terminal.cols !== result.cols || terminal.rows !== result.rows) { pacer.flush(); terminal.resize(result.cols, result.rows); }
        if (result.snapshot !== undefined) {
          pacer.discard(); terminal.reset();
          const pending = painting = write(result.snapshot);
          try { await pending; } finally { if (painting === pending) painting = undefined; }
        }
        else if (result.output && foreground()) { pacer.flush(); await write(result.output); }
        else if (result.output) pacer.push(result.output);
        if (!attached) return;
        after = result.sequence;
        lastUpdate = Date.now(); failures = 0;
        setReconnecting(false);
        if (result.control && !hasControl) needsResize = true;
        exited = result.state === "exited";
        if (result.control && !exited && !killingNow) {
          hasControl = true; setControl(!review); setReviewInput(review);
        }
        setRunning(!exited);
        setHandoff(!hasControl && !exited && !parked ? result.handoff : undefined);
        if (hasControl) setHandoffError('');
        terminal.options.disableStdin = !canInput() || dictationInFlight;
        if (needsResize && canInput() && !dictationInFlight) {
          // Keep the request pending until the view is laid out again.
          const size = terminalSize(fit.proposeDimensions());
          if (size) {
            needsResize = false;
            if (size.cols !== result.cols || size.rows !== result.rows) input.enqueue("resize", size);
          }
        }
        const state = exited ? `Exited · code ${result.exitCode ?? "unknown"}` : hasControl ? "Connected · minimize to keep running" : result.handoff ? "Viewing · another screen controls input" : "Viewing · input busy";
        setStatus([state, result.readError, result.storageError].filter(Boolean).join(' · '));
      };

      const output = new TerminalOutputPoller(async () => {
        if (!attached || parked || stream) return 1500;
        try { await applyUpdate(await read(after)); }
        catch (error) { connectionFailed(error); }
        return exited || hidden ? 1500 : performance.now() - lastInputAt < 750 ? 25 : 150;
      });
      takeControl.current = async ticket => {
        if (!attached || parked || hasControl || killingNow || exited) return;
        setTakingControl(true); setHandoffError('');
        try {
          const grant = await sessionApi.takeControl(record, client, ticket, controller.signal);
          if (grant.runtimeId !== record.runtimeId || !grant.control) throw new Error('Input control changed. Try again.');
          // Only a fresh update from the normal stream enables keyboard and voice input.
          if (!attached || parked) {
            void sessionApi.control(record, client, 'release').catch(() => {});
            return;
          }
          claimed = true;
        } catch (error) {
          if (attached) setHandoffError(error instanceof Error ? error.message : 'Could not take control.');
        } finally {
          if (attached) {
            setTakingControl(false);
            if (!parked) { stream?.refresh(); wakeOutput(); }
          }
        }
      };
      const refresh = () => { stream?.refresh(); wakeOutput(); };
      resumeInput.current = () => {
        if (!attached || !hasControl || killingNow || exited) return;
        review = false; setReviewInput(false); setControl(true);
        terminal.options.disableStdin = !canInput() || dictationInFlight;
        refresh();
      };
      const disconnect = () => {
        attached = false; attachment = undefined;
        if (active) {
          if (input.pendingWrite || dictationInFlight) review = true;
          loseControl(); setHandoff(undefined); setTakingControl(false);
        }
        listener.dispose(); input.stop(); output.stop(); controller.abort(); pacer.discard();
        stream?.close();
        void sessionApi.control(record, client, 'release').catch(() => {});
      };
      attachment = { client, refresh, disconnect, stopInput: () => { loseControl(); return input.idle(); } };
      stream = new TerminalStream(sessionApi.streamUrl(record, client), applyUpdate, connectionFailed);
      void stream.start().catch(error => {
        if (!attached) return;
        // Approval devices need the WebSocket line gate. HTTP writes are blocked.
        if (account?.approval && !account.admin) { connectionFailed(error); return; }
        stream = undefined; output.wake();
      });
    }
    connect();
    return () => {
      terminalScreens.delete(screen);
      if (rendererFrame !== undefined) cancelAnimationFrame(rendererFrame);
      links.dispose(); sessionFiles.current = () => [];
      active = false; dictationAction.current = null; sendKeys.current = () => false; clearTimeout(parkTimer); clearTimeout(retryTimer);
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', wake);
      document.removeEventListener('visibilitychange', wake);
      attachment?.disconnect(); blurTerminal.current = () => {}; observer.disconnect(); disposeQueries();
      container.current?.removeEventListener('keydown', keyTiming, true); renderTiming.dispose(); disposeTouchScroll();
      following.abort(); clearTimeout(visibleTimer);
      disposeRenderer?.();
      // xterm schedules viewport work for the next frame that fails on a disposed terminal.
      terminal.element?.remove();
      requestAnimationFrame(() => setTimeout(() => terminal.dispose()));
    };
  }, [record.workspaceId, record.id, record.runtimeId, onChanged, submitted]);
  async function insertDictation(text?: string) {
    if (chat.open && text !== undefined) {
      chat.dictate(text);
      if (!shows('dictate-enter')) return {};
      if (chatInput(chat.turn) !== 'ready') return { promptWarning: 'Not sent yet. Tap Send when the AI is ready.' };
      // The words are safe in the draft, so a failed send is only a warning.
      try { return await sendDraft(appendDictation({ ...emptyChatDraft, text: chat.draft }, text).text); }
      catch (error) { return { promptWarning: error instanceof Error ? error.message : 'Your message was not sent.' }; }
    }
    if (chat.open) return sendDraft(chat.draft);
    const action = dictationAction.current;
    if (!action) throw new Error('Terminal is not connected.');
    return action(text, undefined, shows('dictate-enter'));
  }
  async function sendDraft(text: string) {
    const action = dictationAction.current;
    if (!action) throw new Error('Terminal is not connected.');
    const send = async (paths: string[]) => {
      const draft = text.trim();
      const message = paths.length ? [draft || 'Please review the attached files.',
        'Open these workspace files:', ...paths.map(path => `"${path}"`)].join(' ') : draft;
      try {
        const result = await action(message, 'send');
        chat.sent(message);
        return result;
      } catch (error) {
        if (error instanceof PromptReviewError) chat.review();
        throw error;
      }
    };
    return attachments.items.length ? attachments.deliver(send) : send([]);
  }
  async function insertAttachments() {
    const action = dictationAction.current;
    if (!action) return;
    try { await attachments.deliver(paths => action(paths.map(path => `"${path}"`).join(' '), 'attach', shows('files-enter'))); }
    catch (error) { attachments.setError(error instanceof Error ? error.message : 'Could not insert the files.'); }
  }
  /** Sent like a Chat message: only into an empty prompt, leaving any Chat draft alone. Without Enter, it waits in the prompt or draft. */
  async function commitAndPush() {
    const action = dictationAction.current, message = 'Commit and push';
    if (!action) return;
    blurTerminal.current(); setPromptWarning('');
    if (!shows('commit-enter') && chat.open) { chat.dictate(message); return; }
    try {
      if (!shows('commit-enter')) { await action(message, 'attach'); return; }
      await action(message, 'send'); submitted(message);
    }
    catch (error) {
      if (chat.open && error instanceof PromptReviewError) chat.review();
      setPromptWarning(error instanceof Error ? error.message : 'Commit and push was not sent.');
    }
  }
  function changeMode(open: boolean) {
    blurTerminal.current();
    if (picking) model.stop();
    chat.setOpen(open);
  }
  // Approval devices hold typing until Enter, so the command can't be checked first.
  const canSwitchModel = !account?.approval || account.admin;
  const modelControl = canSwitchModel && control && running && !killing;
  const modelReady = modelControl && !dictationBusy && !uploading && !voiceBusy && !copySnapshot && !files && viewVisible;
  const model = useModelPicker({ record, terminal: liveTerminal, available: modelReady, picking, setPicking,
    control: modelControl, confirmPrompt: () => confirmModelPrompt.current(),
    send: data => sendKeys.current(data), notify: setPromptWarning,
    onOpen: () => { blurTerminal.current(); if (chat.open) chat.review(); } });
  const panel = useRef<HTMLDivElement>(null);
  const buttons = useButtonOrder({ root: panel, view: record.profile === 'shell' ? 'shell' : chat.open ? 'chat' : 'terminal',
    blocked: picking || voiceBusy || dictationBusy || uploading || !!copySnapshot, onStart: () => blurTerminal.current() });
  const connectionStatus = reviewInput ? 'Check last input. Delivery uncertain.' : control && running && promptWarning ? promptWarning : status;
  const draftReadOnly = !control || !running || killing || dictationBusy || uploading;
  const canAttach = record.profile !== 'shell' && !draftReadOnly && !voiceBusy && !copySnapshot;
  // Terminal has no Send that would carry waiting files, so they go into the prompt as soon as they're picked.
  // Opening the phone's photo picker can drop the connection; this waits until typing is available again.
  useEffect(() => {
    if (!insertPicked) return;
    if (chat.open || !attachments.items.length) setInsertPicked(false);
    else if (canAttach && viewVisible) { setInsertPicked(false); void insertAttachments(); }
  }, [insertPicked, chat.open, attachments.items, canAttach, viewVisible]);
  // Auto-approve is never hidden while it can act.
  const approval = (shows('approve') || autoApprovalActive(record.autoApproval, Date.now()) || !!record.autoApprovalError) && <TerminalApprovalActions key={`approval-${record.runtimeId}`} terminal={record} onChanged={onChanged} button disabled={!running || killing}/>;
  return <div ref={panel} className="viewer terminal-view" data-chat={chat.open} {...buttons.props} style={{ ...buttons.style, '--session-accent': color.accent } as CSSProperties}>
    {record.profile !== 'shell' && <TerminalMode switchable={shows('chat') && !record.setup} status={!running ? 'Stopped' : control ? 'Connected' : handoff ? 'Viewing' : status.split(' · ')[0]!} chat={chat.open} latest={chat.latest}
      approval={<>{chat.open && approval}{canSwitchModel && shows('model') && <ModelButton disabled={!modelReady} pressed={picking || !!model.queued} onClick={() => model.queued ? model.stop() : void model.open()}/>}</>}
      disabled={!!copySnapshot || voiceBusy || dictationBusy || uploading} onChange={changeMode}/>}
    {model.queued && <ModelQueue state={model.queued} cancel={model.stop}/>}
    <SessionTaskHeader key={`task-${record.runtimeId}`} terminal={record}/>
    {debates?.length ? <DebateUpdates debates={debates} open={openViff}/> : null}
    {viffError && <div className="debate-error" role="alert">{viffError} <button onClick={() => setViffError('')}>Dismiss</button></div>}
    {record.setup && running && <TerminalSetupGuide record={record} disabled={!control || killing || dictationBusy || voiceBusy || !!copySnapshot}
      send={line => sendKeys.current(line + '\r')} onFocus={() => liveTerminal?.focus()} onChanged={onChanged}/>}
    <div className="terminal-output"><div ref={container} className="terminal-screen" inert={chat.open}
      onContextMenuCapture={event => {
        if (!offline || window.getSelection()?.toString()) return;
        event.preventDefault(); event.stopPropagation();
        setOfflineMenu({ x: event.clientX, y: event.clientY });
      }} />
      {chat.open && <TerminalChat chat={chat} record={record} openViff={openViff}/>}
      {offline && offlineMenu && offlineMenu !== 'confirm' && <ContextMenu point={offlineMenu} label={`Terminal actions for ${record.name}`}
        onClose={() => setOfflineMenu(undefined)} items={[{ label: 'Exit terminal…', danger: true, disabled: exitDisabled,
          title: killUnavailableReason, run: () => setOfflineMenu('confirm') }]}/>}
      {offline && offlineMenu === 'confirm' && container.current && <KillConfirmation id={exitId} name={record.name} anchor={container.current}
        action="Exit" disabled={exitDisabled} error={killUnavailableReason} onDismiss={() => setOfflineMenu(undefined)}
        onConfirm={() => { setOfflineMenu(undefined); if (!exitDisabled) kill.current(); }}/>}
      {copySnapshot && <TerminalCopyView snapshot={copySnapshot} onClose={() => setCopySnapshot(undefined)}/>}</div>
    {buttons.bar}
    <footer data-picking={picking}>{(!chat.open || !control || !running || killError || promptWarning) && <span role="status">{killError || (handoff && handoffError) || connectionStatus}</span>}
      {reconnecting && viewVisible && !copySnapshot &&
        <button type="button" className="terminal-take-control" disabled={killing} onClick={() => retry.current()}>Reconnect now</button>}
      {reviewInput && viewVisible && !copySnapshot &&
        <button type="button" className="terminal-take-control" disabled={killing || dictationBusy} onClick={() => resumeInput.current()}>Resume typing</button>}
      {handoff && !control && running && viewVisible && !copySnapshot &&
        <button type="button" className="terminal-take-control" disabled={takingControl || killing || dictationBusy}
          title="Switch typing and dictation to this screen. Other screens can keep watching."
          onClick={() => takeControl.current(handoff)}>{takingControl ? 'Switching…' : 'Take control'}</button>}
      {chat.open && <ChatDraftField key={`draft-${record.runtimeId}`} chat={chat} readOnly={draftReadOnly}/>}
      {picking && <ModelKeys picker={model} disabled={!modelReady}/>}
      <AttachmentTray attachments={attachments} insert={chat.open ? undefined : insertAttachments} disabled={!canAttach}/>
      {chat.open && shows('sentences') && (chat.draft.trim() || chat.canUndo) &&
        <div className="chat-sentence-actions" role="group" aria-label="Edit draft">
          <button type="button" disabled={draftReadOnly || voiceBusy || !chat.draft.trim()}
            onPointerDown={event => event.preventDefault()} onClick={chat.deleteSentence}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5h12v14H9l-7-7zM12 9l6 6m0-6-6 6"/></svg>
            Delete last sentence
          </button>
          <button type="button" disabled={draftReadOnly || voiceBusy || !chat.canUndo}
            onPointerDown={event => event.preventDefault()} onClick={chat.undoSentence}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5 3 10l5 5M3 10h11a6 6 0 0 1 6 6v3"/></svg>
            Undo
          </button>
        </div>}
      <TerminalDictationPanel key={record.runtimeId} onBusy={setVoiceBusy} showDictate={shows('dictate') || initialDictation} showEnter={shows('enter')}
        chat={chat.open ? { sendButton: chat.sendButton, canSend: (!!chat.draft.trim() || !!attachments.items.length) && chatInput(chat.turn) === 'ready' } : undefined}
        draftKey={JSON.stringify([record.workspaceId, record.id, record.runtimeId])}
        enabled={control && running && !killing && !copySnapshot && !uploading} visible={viewVisible} initialFocus={initialDictation}
        onInsert={text => insertDictation(text)} onEnter={() => insertDictation()}
        onBlurTerminal={() => blurTerminal.current()}/>
      {shows('escape') && <button type="button" className="terminal-escape" title="Send Escape to the terminal"
        disabled={!liveTerminal || draftReadOnly || !viewVisible || voiceBusy || !!copySnapshot}
        onPointerDown={event => event.preventDefault()} onClick={() => liveTerminal?.input('\x1b')}>Esc</button>}
      {shows('files') && <button type="button" className="session-files-button" aria-haspopup="dialog" title="Session files and attachments" onClick={() => {
        blurTerminal.current();
        const replies = [...chat.history, chat.turn].flatMap(turn => turn.reply ? [turn.reply] : []);
        setFiles({ paths: sessionFiles.current(replies) });
      }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7L9 17.4a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>
        Files
      </button>}
      {record.profile !== 'shell' && shows('commit') && <button type="button" className="terminal-commit" title="Ask the AI to commit and push"
        disabled={!canAttach || !viewVisible || picking || chatInput(chat.turn) !== 'ready'}
        onPointerDown={event => event.preventDefault()} onClick={() => void commitAndPush()}>Commit & push</button>}
      {!chat.open && approval}
    </footer>
    {files && <FileTransferDialog workspaceId={record.workspaceId} {...files} onClose={() => setFiles(undefined)}>
      {canAttach && <AttachmentSources pick={picked => { setInsertPicked(attachments.pick(picked) && !chat.open); setFiles(undefined); }}/>}
    </FileTransferDialog>}
  </div>;
}
