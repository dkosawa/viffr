# Special agents

Special agents are reusable startup prompts with a name, icon, and optional
short description. They are independent of terminal types: the same Financial
analyst agent can start with Codex, Claude Code, Antigravity, Grok CLI, or a configured custom AI
console.

## Create and launch

1. Open **Settings > Workspace tools > Terminals**, then **New special agent**. The **Use financial
   analyst example** button opens an editable example when the library is empty.
2. Set the name, icon, description, and startup prompt, then **Save agent**.
   Icons support built-in glyphs, up to three characters (including emoji), and
   uploaded images, just like terminal types.
3. Open **Add terminal**, select the saved agent, choose an available AI terminal
   type, and press **Start agent**. Optionally
   enter a different name for this particular terminal.

Return to **Add terminal** any time to select an existing agent and launch a new
instance. **None — ordinary terminal** retains the usual terminal launch flow.
The launch dialog only selects and previews saved agents. Create, edit, and remove agents in **Settings > Workspace tools > Terminals**.
Saving a preset does not start a terminal. Editing or removing one does not
change existing terminals, which retain the agent's name and icon at launch.

Codex, Claude Code, Antigravity and Grok CLI types are eligible by default. For other AI tools, enable
**AI console — allow special agents** in the terminal type editor. This is
independent of activity detection; a custom console can use **None** for screen
reading. Only types whose executable is available on the workspace's host can
start. Custom consoles must accept bracketed paste followed by Enter.

## Prompt delivery

An agent's startup prompt **replaces** the selected terminal type's optional
startup input for that launch. Ordinary launches continue to use the type's
startup input. The agent prompt is pasted with line breaks intact, then Enter
is sent separately, giving the CLI one complete prompt. The host uses the same
startup readiness heuristic as terminal types: output followed by 0.8 seconds
of quiet, with a 20-second maximum wait. This is not a provider readiness API;
complete the AI tool's sign-in and initial setup before using agent launches.

The host holds input control during delivery. Prompts are sent at creation,
never automatically on reconnect, host restart, or a repeated creation request.
The AI tool retains its normal permissions and sign-in. Agent instructions do
not enable automatic approval or grant additional capabilities.

## Storage and compatibility

Each host stores its library in `<dataDirectory>/special-agents.json`, using a
version-1 format and revision checks. Agents are shared across workspaces on
that host. Workspace settings and launches use the workspace's machine;
dashboard settings use this computer. The remote proxy supports the same
library API. Older hosts show an update notice while ordinary launches remain
available.

The authenticated API exposes `GET /api/special-agents` and
`POST /api/special-agents` with `{ revision, agents }`. Terminal creation accepts
an optional `specialAgentId`; the host resolves and validates the preset and
terminal type before creating any runtime. Each agent has `id`, `name`,
`description`, `icon`, and `prompt`. Up to 50 presets are supported, with an
8,000-character prompt limit. Terminal control characters are rejected except
line breaks and tabs. Corrupt or unsupported saved files are preserved.

The implementation uses the existing platform runtime and portable host path
APIs. Unit tests cover validation, storage, revision conflicts, eligibility,
remote route policy, and multiline delivery. The integration fixture starts an
isolated host and real PTY running a Node console, verifies exact prompt bytes,
and checks retry behavior and preset deletion. It does not authenticate or run
an actual AI provider CLI. Native platform support remains as documented in
[platforms](platforms.md).
