# Linux Tauri terminal latency: investigation record

Date: 2026-10-17. Status: **resolved on 2026-10-20 by moving the desktop to
Electron.** This document is kept as the record of the Tauri/WebKitGTK diagnosis.

## Resolution 2026-10-20: Electron

A throwaway Electron 44 shell loading the same Viffr UI was measured beside the
Tauri window, with both showing the same agent terminal output. The input
thread was ~9% busy in Electron (renderer main thread; the GPU process was
another ~9%), against ~65% for the Tauri WebKit web process. Electron drew the
terminals with WebGL on the Tegra GPU through ANGLE. The user typed in it and
confirmed it "feels zippy". The desktop shell was then rewritten as an Electron
app; see [the desktop client](desktop.md). The app-side improvements below
(no infinite CSS animations, paced background terminals, fewer re-renders) are
kept, since they reduce CPU use in any engine.

## Update 2026-10-19: main-thread cause identified

The WebKit web process's **main thread** ran at ~95–100% CPU whenever any
terminal showed Working/Output activity (per-thread `/proc` sampling; earlier
whole-machine samples hid this). Profiling the live window through
`WEBKIT_INSPECTOR_HTTP_SERVER=127.0.0.1:9226` and toggling page state found:

| Live page state (compositing disabled) | Main thread |
| --- | --- |
| Normal | ~95% |
| `#root` set to `display:none` | ~3% |
| Only running animation (`activity-pulse` on the sidebar terminal's 7 px indicator) paused | ~5% |
| Same pulse, opacity-only keyframes | ~17–29% |

Typing in a shell sets its indicator to Output, starting the infinite
`box-shadow`/opacity pulse, which kept WebKitGTK repainting every frame and
starved input handling. Chrome animates it on the GPU, so it was unaffected.

Further live A/B measurements, with normal graphics settings (no `WEBKIT_*`
overrides) and an agent terminal streaming output:

- Any infinite CSS animation, including opacity/transform with `will-change`,
  cost 35–50% of a core: WebKitGTK 2.52 here runs every animation frame
  through a main-thread rendering update.
- Animating `box-shadow` cost ~75% of a core **even at 10 Hz**, because it
  changes visual overflow. Opacity/transform on a layered pseudo-element at
  10 Hz cost roughly 5–20%.
- xterm's DOM renderer spent most JavaScript time rebuilding rows
  (`renderRows`/`replaceChildren`) under TUI output.

Changes: indicators are driven by one shared 10 Hz ticker (`ui/pulse.ts`,
`data-pulse`/`--pulse`) animating only opacity/transform; terminals use the
xterm WebGL renderer, falling back to canvas, then DOM
(`sessions/terminal-renderer.ts`; override with `localStorage`
`viffr.terminalRenderer` = `webgl`/`canvas`/`dom`). Result on the live window:
main thread ~95–100% → ~15%, frame interval p95 42 → 17 ms, task-queue latency
p95 4 → 1 ms. `npm run check` passed (214 tests) on Linux ARM64; macOS/Windows
and physical key-to-pixel latency were not measured. Do not add infinite CSS
animations or animate layout-affecting properties in persistent UI; use
`data-pulse`.

## Update 2026-10-20: WebGL presentation cost, re-renders, pacing

The user still reported slight lag. With an agent terminal streaming, the main
thread was back at ~55%. Profiling showed JavaScript was only a small share;
most of the time was WebKit presenting WebGL frames. Standalone `MiniBrowser`
benchmarks (same WebKitGTK 2.52.6) on this Jetson, main-thread CPU at 16 fps:

| Page updating a 588×810 surface | Main thread |
| --- | --- |
| WebGL clear | 27% (~17 ms/frame) |
| WebGL clear, 100×100 | 9% |
| Canvas 2D fill | 8% |
| DOM text replacement | 4% |
| Static WebGL canvases + 10 Hz dot | 1% |

The cost scales with canvas size and was unchanged by `WEBKIT_WEBGL_DISABLE_GBM`,
`WEBKIT_DMABUF_RENDERER_DISABLE_GBM`, `WEBKIT_DMABUF_RENDERER_FORCE_SHM`,
`WEBKIT_DISABLE_DMABUF_RENDERER`, `WEBKIT_SKIA_GPU_PAINTING_THREADS=2`,
`WEBKIT_SKIA_ENABLE_CPU_RENDERING` and every WebGL context attribute tried.
No compositor thread appears in the web process. In the app, WebGL (~52%)
still beat the DOM (~69%) and canvas (~98%) xterm renderers, because those
renderers spend far more JavaScript per frame. The lever left to the app is
drawing fewer frames.

Changes:
- `TerminalOutputPacer`: terminals without focus (and without input in the
  last second) coalesce output to at most ~8 writes/s. Focused or typing
  terminals write immediately. A resize flushes buffered output, and a
  snapshot discards it.
- The session poll's `quietSnapshot` omits telemetry and activity clocks, so
  the workspace view re-renders only when terminal state really changes.
  Workspace and machine polls keep identical results. Whole-app renders went
  from about one per second to about one per 10 s.
- Fixed: hidden or zero-size terminal views (e.g. `display:none`) produced NaN
  sizes. The host rejected the resize with "Invalid columns", and the view
  then disabled input until it was reopened. `terminalSize` now drops such
  sizes, and the resize is retried once the view has a real size.

Live result with this terminal streaming: unfocused ~58% → ~43–49%, focused
~58% (unchanged; it still draws every frame).

## Main finding

The user confirmed that terminal typing is responsive in **Chrome connected to
the same local Viffr service**, but consistently sluggish in the **Linux Tauri
desktop client**. Ordinary text fields in Tauri are less affected than terminals.
The problem was observed in a plain Shell terminal, not only in Claude/Codex.

This comparison points to the native client path on this machine. It does **not**
identify a specific WebKit, GTK, graphics-driver, browser-profile or application
integration defect. No native fix has passed user acceptance. Fast DOM timings
must not be treated as proof of responsive on-screen typing.

Chrome is the user-confirmed responsive access method for now. An optional
Chrome app-window fallback was discussed but **not implemented or installed**.
No decision to replace Tauri was made.

## Environment observed

| Component | Observation |
| --- | --- |
| OS/hardware | Ubuntu 24.04, Linux ARM64, NVIDIA Jetson/Tegra graphics |
| Memory | Approximately 7.5 GiB RAM; no swap |
| Desktop | GNOME on X11 |
| Display | 3440 × 1440, approximately 60 Hz |
| Viffr window | 1440 × 960 during inspection |
| WebKitGTK | 2.52.6, `webkit2gtk-4.1` |
| Native dependencies | Tauri 2.12.4; Wry 0.57.0; Tao 0.37.1 |
| Terminal display | xterm.js 5.5, default DOM renderer; no WebGL addon |
| Terminal keepers | Existing independent Rust runtime processes |
| Service | Development service, Vite web port 5173; private API port 4317 |
| Test toolchain | Node 24.22.0 |

The desktop loads the web application from the independent local service.
Closing the desktop does not own or stop terminal processes. See
[desktop architecture](desktop.md) and [platform policy](platforms.md).

## Symptoms and sequence

1. The user initially reported several seconds before terminal echo, sometimes
   followed by letters arriving approximately one at a time every two seconds.
2. Input batching, faster output delivery and reduced UI updates improved
   isolated benchmarks but did not resolve the native experience.
3. A plain Shell in Tauri still showed roughly 1–2 seconds of perceived delay.
4. Disabling the DMA-BUF renderer did not resolve the problem.
5. Disabling accelerated compositing substantially improved measured input/DOM
   timings, but the user still described typing as consistently sluggish.
6. The user tested Chrome against the same local service and reported:
   **“in chrome it's responsive.”**

## Graphics tests and live measurements

The overrides below were applied only to individual test processes. No driver,
kernel, system graphics configuration or permanent application default was
changed.

| Configuration | Result |
| --- | --- |
| Normal Tauri launch | User reported severe typing delay |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1` | User still reported delay |
| `WEBKIT_DISABLE_COMPOSITING_MODE=1`, without the DMA-BUF override | Much better measured timings; user still reported consistent sluggishness |
| Chrome, same local service | User reported responsive typing |

The user supplied these maximum timings from the terminal's **Timing** overlay:

| Stage | DMA-BUF-disabled trial | Compositing-disabled trial |
| --- | ---: | ---: |
| Key-event age | 1,643 ms | 3 ms |
| Input queue | 0 ms | 2 ms |
| Write acknowledgment | 239 ms | 10 ms |
| Next output update | 240 ms | 15 ms |
| xterm write callback | 223 ms | 1 ms |
| xterm DOM render event | 229 ms | 18 ms |
| Browser timer stall | 463 ms | 428 ms |

These are **independent maxima**, not consecutive stages of one traced keystroke.
Do not add them together. The persistent high stall value might include startup;
its relationship to the user's consistent perceived delay is unproven.

The last desktop launched by the investigation used
`WEBKIT_DISABLE_COMPOSITING_MODE=1`. That setting applies to that process and
its children, not future normal launches. The failed DMA-BUF override was removed
for this comparison. All five terminals present at the desktop-relaunch check
retained their running state and runtime identities; the user later created a
separate Chrome test shell.

## What the Timing overlay measures

Implementation: [TerminalPanel](../apps/web/src/sessions/TerminalPanel.tsx),
[numeric collector](../apps/web/src/sessions/terminal-timing.ts) and
[input queue](../apps/web/src/sessions/terminal-transport.ts).

- `key`: age of the browser keyboard event when the terminal container receives
  it, when event and performance timestamps use comparable clocks.
- `queue`: time a command waits before the input queue starts sending it.
- `ack`: time from starting a write until its acknowledgment is handled by the
  browser. Browser scheduling delay is included; this is not pure server time.
- `output`: time from a sent write to the next output update. That update can be
  unrelated background output; it is not a verified echo of that key.
- `parse`: time until xterm's write callback, including scheduling delay.
- `render`: time from an xterm write to its next DOM render event, **not physical
  screen presentation**.
- `stall`: lateness of a 250 ms browser timer.

The overlay stores only bounded numeric peaks locally, with no key content,
terminal output or uploaded telemetry. Toggle Timing off/on to reset peaks
after startup. Clicking Timing now returns keyboard focus to the terminal.
Initially, the button kept focus and a user saw only a stall measurement; that
focus issue was corrected and verified in Linux WebKit.

## Other evidence and its limits

- Read-only live service/keeper requests generally took 2–23 ms. Later terminal
  snapshot reads took 3–21 ms. Snapshot sizes were small, not a large output
  backlog. These reads did not acquire input ownership or send terminal input.
- No CPU quota throttling was recorded in the desktop's cgroup hierarchy.
  Samples did not show sustained whole-machine saturation. These samples do not
  rule out short stalls or graphics synchronization problems.
- An isolated WebKitGTK test using the actual terminal component, a disposable
  Rust PTY and native GTK key events observed DOM echo in 20–46 ms. It did not
  reproduce the live user experience.
- A warmed-up Tauri workspace replica observed DOM echo in 19–41 ms, maximum
  timer lateness of 25 ms and no stalls over 100 ms across 114 timer samples.
  Its terminal input/output was simulated; it did not type into real sessions.
- A screen-presentation test timed out and produced **no valid presentation
  measurements**. We have not measured physical key-to-visible-pixel latency.
- HTTP versus WebSocket isolated WebKit measurements were approximately 33 ms
  median / 48 ms p95 versus 32 ms median / 34 ms p95. That improvement alone does
  not explain or resolve the user's original multi-second native delay.

See [UI responsiveness](responsiveness.md) for the earlier batching/dragging
benchmarks and transport behavior.

## Changes already made

At handoff, the investigation's implementation and documentation changes are
**uncommitted**, on top of an earlier commit (`Add private Tailscale phone access and
dashboard settings`). Inspect `git status` and `git diff` before resuming; do not
discard the working tree or assume these changes are available in a release.

| Area | Changes and entry points |
| --- | --- |
| Terminal transport | Bounded, ordered input batching; wakeable HTTP polling; authenticated WebSocket output and acknowledged input. `apps/web/src/sessions/terminal-transport.ts`, `terminal-stream.ts`, `TerminalPanel.tsx`; `apps/host/terminal-stream.ts`, `server.ts` |
| Gateways | WebSocket upgrade forwarding through development/static web servers, remote connections and existing private access. `apps/host/web/upgrade.ts`, `proxy.ts`, `apps/host/connections/manager.ts`, `apps/web/vite.config.ts` |
| Workspace UI | Shared session polling; cached layouts; DOM animation-frame updates during window dragging/resizing, with final layout commits. `session-store.ts`, `useSessions.ts`, `DesktopWindow.tsx`, `WorkspaceDesktop.tsx`, `layout-controller.ts` |
| Diagnostics | Opt-in Timing overlay and focus correction; numeric timing and queue-wait tests |
| Packaging | `ws` dependency, its types, updated notices and service-package dependency roots |

The Rust keeper protocol and running keeper binaries were preserved. No WebGL
renderer, alternate desktop engine or permanent graphics workaround was added.

## Validation completed

- Most recent implementation check: `npm run check` passed **212 tests**, plus
  type, module-boundary and license checks, on Linux ARM64.
- Relevant earlier native integration tests passed for terminal streams,
  prompt capture, remote connections, Rust-runtime lifecycle, service handoff
  and private Tailscale forwarding.
- Linux native GTK/Tauri isolated tests ran, with the limits described above.
- macOS, Windows and iPhone performance were not validated in this investigation.
- **Live Linux Tauri typing has not passed user acceptance.** Chrome has a
  positive user report, not a quantified physical-display benchmark.

## Resume here

1. Reproduce the user's Chrome/Tauri comparison against the same local service
   and an equivalent plain Shell workload. Record exact versions, graphics
   flags, window size, session count and whether either window is backgrounded.
2. Reset timing peaks after initial loading. Measure a sequence of actual
   keystrokes through to visible screen presentation; do not rely only on
   xterm callbacks or `requestAnimationFrame`.
3. Profile the actual affected native window while typing. Correlate input,
   JavaScript/layout, GTK drawing and compositor presentation. Distinguish a
   recurring stall from a single startup maximum.
4. Compare fresh-profile WebKitGTK and Tauri windows with the real application
   workload. Isolated replicas used fresh profiles and different loading/input
   paths; that difference remains untested by user acceptance. Preserve existing
   browser drafts and preferences rather than deleting the user's profile.
5. Make a narrowly supported native change only after finding a reproducible
   difference. Validate sustained typing, terminal output, scrolling, dragging,
   resizing and multiple open terminals on the affected machine.
6. If a native fix remains unavailable, discuss an explicit Chromium app-window
   or other desktop-engine option with the user. Preserve the independent
   service, remote workspace architecture and terminal ownership model.

### Operational precautions from this investigation

- Read `AGENTS.md` and [platform policy](platforms.md) before implementation.
  Never stop live terminals to upgrade code or run tests.
- Close desktop windows normally so unsaved-work guards run. Use **Close view**,
  not **Kill**, when releasing a terminal view for a comparison. Concurrent views
  can compete for input ownership; an existing lease can take five seconds to
  expire after a disconnect.
- No explicit native Ctrl+R refresh shortcut was implemented. Do not assume it
  works; terminal Ctrl+R also has a shell meaning.
- The command sandbox can hide host desktop processes. One sandbox-only process
  check incorrectly suggested the app had exited and caused a duplicate launch.
  The extra window was closed normally. Verify native process/window identity
  in the host context before relaunching; do not use stale saved PIDs.
- Earlier temporary profiling edits coincided with a white window. Those
  invasive edits were removed and frontend loading was verified. The precise
  cause was not established; a separate earlier `504 Outdated Optimize Dep`
  problem must not be conflated with the typing delay.
- A prior parallel desktop build coincided with an out-of-memory kill of Chrome.
  Use the existing single-job build defaults, check memory and avoid overlapping
  native builds. System packages/drivers were not changed for these graphics
  trials.

## Temporary artifacts

Some diagnostic helpers were left under `/tmp/viffr-native-input`,
`/tmp/viffr-stream-bench` and `/tmp/viffr-responsive-preview`. Read-only live
measurement helpers included `/tmp/viffr-output-latency.mjs` and
`/tmp/viffr-verify-live-machines.mjs`. They are not repository tooling, can vanish
after reboot and may contain stale assumptions. Review before reuse. The
temporary Rust `latency_probe` example source was removed; an ignored compiled
artifact may remain under the desktop target directory. Do not depend on these
artifacts to reproduce the findings documented above.

## Upstream references

These support investigation directions, not a diagnosis of this machine:

- [Tauri: Linux graphics issues](https://v2.tauri.app/develop/debug/linux-graphics/)
  documents WebKitGTK/NVIDIA issues and the two tested overrides, and cautions
  against shipping unconditional overrides without verification.
- [NVIDIA Jetson WebKit rendering report](https://forums.developer.nvidia.com/t/gtk-webkit-not-rendering-on-nvidia-jetpack-5-1-2-b104/296034)
  describes related rendering failures and the compositing workaround on older
  JetPack versions. It is not proof of the same defect on this system.
- [WebKitGTK 2.54 highlights](https://webkitgtk.org/2026/09/16/webkitgtk-2.54-highlights.html)
  describes compositor and input-latency improvements after the installed
  2.52.6 version. No upgrade was performed or established as a fix.
