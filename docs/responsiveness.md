# UI responsiveness

The Linux desktop typing lag under Tauri/WebKitGTK was resolved by moving the
desktop to Electron; see the [latency investigation](linux-tauri-terminal-latency.md).
Sections below that describe Tauri measurements are historical.

## Switching between the dashboard and workspaces

The four most recently used workspaces stay mounted while hidden, and the
dashboard is kept in a React `<Activity>` boundary, which pauses its polling
while a workspace is open. Switching back is then a style change instead of a
rebuild. The dashboard and workspace views are memoized with stable callbacks,
so navigating does not re-render hidden views. A terminal hidden for one second
stops reading and releases input control, so the dashboard's terminal preview,
another window or a phone can type in it right away.
It keeps its xterm instance and WebGL renderer, and reconnects (with a fresh
snapshot) when shown again.

Measured in Electron on the Jetson against the development service (React
development build), with two terminals in the workspace:

| Switch | Before | After |
| --- | --- | --- |
| Dashboard to a previously opened workspace | 400–550 ms, long tasks up to 420 ms | ~100–120 ms, no long tasks |
| Workspace to dashboard | 100–200 ms | About the same (100–250 ms); one ~60 ms task re-renders the dashboard cards |
| First visit to a workspace after launch | 900–1300 ms | Unchanged |

The first visit still creates each terminal's WebGL context (~170 ms each) and
glyph atlas. React's development StrictMode doubles that by mounting effects
twice. The remaining dashboard cost is mostly React development-build overhead;
a production build of the web UI avoids both.

Terminal input sends its first keystroke immediately. While a request is in
flight, subsequent keystrokes are combined into bounded, ordered writes instead
of accumulating one network round trip per character. Enter remains a separate
operation for prompt capture; resize operations preserve their position in the
input stream. Large pastes retain Unicode pairs and terminal control sequences.
Failed writes are never automatically retried. Closing a view, losing input
ownership or an uncertain write discards queued input.

Terminal views prefer an authenticated WebSocket connection for input and output,
including through remote-host gateways and Tailscale. The host wakes output reads
on input and pushes changed output immediately. Existing keepers retain their
protocol: the host reads them serially with an 8 ms pause during activity and
50 ms when idle, instead of adding a browser HTTP round trip for every read.
Input remains ordered, bounded and acknowledged. Slow readers are bounded;
closing a view releases its lease after outstanding work finishes. A client that
stops acknowledging output is disconnected, so it cannot hold input indefinitely.

Older hosts or gateways without upgrade support fall back to HTTP before accepting
input. In that mode, typing and acknowledgments wake reads immediately, with a
25 ms pause while typing and 150 ms when idle. An established stream that fails
never silently retries input; refresh or reopen the view after checking the error.
Host/service updates require a service restart; terminal processes and keeper
executables are not replaced.

Window moves and resizes paint once per animation frame and commit their final
arrangement when the gesture ends. They do not publish a React/layout update for
every pointer event. Workspace settings open before their background refresh;
cached layouts and session lists remain visible when returning to a workspace.
Cards and previews share one session poll per workspace, and background session
polling pauses while the document is hidden. Older refresh responses cannot
overwrite layout changes made while the request was pending.

## Verification

The former **Timing** overlay was removed from the footer in favor of the
always-visible Enter button. The historical measurements below used that overlay
while typing slowly in a plain shell. It reported maximum elapsed milliseconds: `key` is browser key-event age, `queue` is time
waiting to send a command, `ack` is a write's acknowledgment round trip, `output`
is time from a sent write to the next output update, `parse` is xterm's write
callback delay, `render` is time from that write to xterm's next DOM render, and
`stall` is lateness of a 250 ms browser timer. It also identifies WebSocket or
HTTP transport. Toggling the overlay reset the peaks after initial loading.
Measurements are local numeric values; no typed keys or terminal content are
recorded or uploaded. Output may be unrelated background output, and DOM render
timing does not measure physical screen presentation. These are diagnostic
signals, not exact per-character echo measurements. Background tabs and a
silent terminal program can invalidate comparisons.

On the affected Linux desktop, disabling WebKit's DMA-BUF renderer did not
resolve the user's terminal delay. Ordinary text fields were less affected.
The graphics override has therefore not been made a product default.

The affected live desktop subsequently reported maximum timings of key 1,643 ms,
queue 0 ms, acknowledgment 239 ms, output 240 ms, parsing callback 223 ms,
rendering 229 ms, and timer stall 463 ms. These maxima need not describe the same
keystroke. They demonstrate delay before terminal input handling and browser
scheduling delays; acknowledgment time also includes browser scheduling, so it
cannot be attributed solely to the service. No CPU quota throttling was recorded
for the desktop's cgroup. An app-only trial of
`WEBKIT_DISABLE_COMPOSITING_MODE=1` has not been made a default. The normal
desktop close guard was honored, and all five live
terminal identities remained running after reopening the desktop.

With accelerated compositing disabled, the user reported key 3 ms, queue 2 ms,
acknowledgment 10 ms, output 15 ms, parsing callback 1 ms, rendering 18 ms and
timer stall 428 ms, but still described typing as sluggish. This is a measured
improvement, not user acceptance. A warmed-up Tauri workspace replica then
observed DOM echo in 19–41 ms, a maximum timer stall of 25 ms and no stalls over
100 ms across 114 timer samples. The replica simulates terminal input and cannot
validate the live desktop or physical display. A separate screen-presentation
test timed out and yielded no valid presentation measurements. The maximum
stall may include initial loading; the user subsequently confirmed that the
remaining perceived delay was consistent.

The user subsequently confirmed that the remaining delay is consistent and that
typing in Chrome against the same local Viffr service is responsive. This
isolates the remaining acceptance failure to the native client path on this
machine, though it does not identify the specific WebKit/GTK/driver fault.
Neither tested graphics override has produced an accepted native fix. Do not
change host input semantics or claim success based only on DOM timings. A
Chromium app-window fallback is a possible desktop alternative; switching the
desktop approach remains a user decision, and no fallback or engine replacement
has been installed.

With timing enabled, an isolated Linux WebKitGTK test using native GTK key
events and a disposable Rust PTY observed DOM echo in 20–46 ms. Its overlay
reported peak acknowledgment 12 ms, output 23 ms, parsing 3 ms, rendering 15 ms
and timer stall 3 ms. This verifies the diagnostic path, not the affected live
desktop. After adding the diagnostics, `npm run check` passed all 212 tests on
Linux ARM64; macOS and Windows were not run locally.

On Linux ARM64, 2026-10-17, `npm run check` passed with 210 tests. Regression tests
cover input batching/order, Enter boundaries, Unicode paste limits, uncertain
writes, view disposal, non-overlapping output reads, shared session requests and
stale layout responses, stream output ordering, acknowledgments and disconnects.

An isolated headless Chrome harness compared the previous and updated React
terminal/window components using simulated API responses and real elapsed time.
It typed 36 characters at 30 ms intervals and checked that all characters arrived
once, in order, and appeared in the terminal. These are sample measurements of
the last keystroke's display delay, not guarantees or native-device benchmarks:

| Simulated request latency | Before | After |
| --- | --- | --- |
| 10 ms | 100 ms | 30 ms |
| 80 ms | 1,940 ms | 223 ms |

The same fixture exercised 40 drag pointer events and 20 resize events. Workspace
re-renders during dragging decreased from 39 to 1; resize layout commits decreased
from 18 to 1. Final window geometry was verified in both versions.

Read-only measurements of the live service/status endpoints were 2–23 ms during
the investigation. The browser benchmark used mock terminals and did not type
into, take control of or restart existing user terminals. A follow-up Linux WebKitGTK benchmark used the actual TerminalPanel component,
two disposable Rust PTYs and loopback connections. Across 36 individually echoed
keystrokes, the previous optimized HTTP path measured 33 ms median / 48 ms p95;
the stream measured 32 ms median / 34 ms p95, with several 16–18 ms samples. This
is an isolated native-engine test, not a measurement of the user's full Tauri
workspace or of Claude/Codex processing. The small median improvement alone does
not establish that a reported slowdown is resolved.

These timing harnesses detect updated terminal DOM text. They do not measure
when the Linux compositor presents those pixels on the physical display. A
follow-up user check still reported 1–2 second delays in a plain shell inside
Tauri; that remains an unresolved acceptance failure. Isolated native GTK input
and a Tauri workspace replica did not reproduce the sustained delay. Do not
treat the microbenchmarks as evidence that the live desktop issue is fixed.

Integration tests exercise real PTY output through two headless service gateways,
remote disconnect/reconnect, host identity checks, lease release, prompt capture,
origin rejection, Tailscale WebSocket forwarding and service handoff. They passed
on Linux ARM64. iPhone, macOS, Windows and full Tauri interaction performance still
need device acceptance.
