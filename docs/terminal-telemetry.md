# Dashboard terminal measurements

Each [terminal type](terminal-types.md) chooses which graphs (CPU, memory and
AI tokens) appear under its terminals on dashboard cards. The host stores the
choice with the type, so every browser and device shows the same graphs. A type
that hasn't chosen, including the built-in types until they are edited, shows
CPU only. Turning all three off removes the graph row. The choice doesn't affect
terminal execution or host sampling. The earlier browser-wide "Terminal graphs"
setting was removed; choices saved there are no longer read.

CPU colors reflect the latest measured utilization, independent of chart scaling
or the hovered sample: muted gray below 1%, cyan from 1% to below 5%, green from
5% to below 25%, and amber at 25% or above. Active and busy graphs also have a
brighter border and glow. A single graph includes the activity label; accessible
descriptions always include it. Stale and unavailable data are muted. This shows
local process CPU activity, not whether a remote AI model is generating tokens.

The Linux host samples every second, independently of browser connections,
and retains 120 samples per runtime in memory. Host restart starts a fresh history
without restarting terminals. Deleted terminals are pruned. API responses add an
optional `telemetry` property to terminal records; older hosts remain usable and
the UI explains when measurements are missing. Disconnected or delayed data is
marked stale. Missing readings are gaps, never invented zero values.

CPU measures the runtime process and its currently observed descendants. 100%
means one fully occupied CPU core, so parallel work can exceed 100%. Deltas use
monotonic time and PID/start-time identities. A new process needs a baseline;
short-lived children that exit between samples can be missed. This is a sampled
activity view, not complete CPU accounting. Memory sums resident bytes across
the same process tree, including runtime overhead; shared pages can be counted
more than once. These local measurements do not represent remote AI inference
resources. Detached processes that leave this tree are not attributed to it.

The adapter reads only the host user's processes, matches exact keeper config
arguments under trusted runtime sources, and queries system clock/page units
with `getconf`. It never attaches to a terminal, takes input control, sends
signals or replaces a runtime. Missing access or platform support produces an
unavailable reason. macOS/Windows native resource adapters are not implemented.

Token measurements currently report unavailable for AI CLIs and not applicable
for shells. There is no provider token adapter yet. Terminal output length is
not used to guess usage. The additive sample contract reserves `tokens` for
future provider-reported measurements with explicitly defined accounting.

Hover a graph to inspect a sample's value and timestamp. Keyboard focus shows the
latest value; Left/Right and Home/End select samples. The native tooltip and
accessible description include measurement semantics or the unavailable reason.
The compact graphs display the latest 30 seconds of available history. CPU uses
a linear, zero-based automatic scale with a minimum ceiling of 10% and headroom
above recent peaks. The current scale is shown in the CPU caption and hover
readout; displayed utilization values remain actual measured percentages. An old
spike stops affecting the scale when it leaves the visible window. Memory scales
to the visible history. Graphs across terminals therefore do not imply a common
CPU or memory scale.

Validation includes process parsing, host page sizes, PID reuse, multi-core CPU,
missing samples, bounded histories, pruning, platform gating and preference
recovery. A Linux integration fixture samples a real owned CPU-consuming process
without modifying it. The service handoff integration also checks measurements
from legacy Node and Rust terminals together; that socket-dependent check must
run outside restricted sandboxes.
