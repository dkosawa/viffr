# Debates

Ask any AI session connected to the [Viffr MCP server](mcp.md) to debate
something with other AI agents:

> Debate what you're telling me with yourself and Codex.
>
> Debate this with Antigravity and Grok, 4 rounds.
>
> Debate whether we should drop SQLite.

If you don't say who, the session looks up which agents are set up in Viffr and
picks from them. If you don't say how long, it runs 2 rounds. In each round every
participant speaks once; 1–10 rounds and 2–5 participants are allowed.

## Following a debate

The session coordinating the debate should introduce the speakers and give a brief
update when each round changes. In both Chat and Terminal, the workspace also
shows the current round, stage, speaker and latest public point. These updates
come from the host even if a different agent takes over. When the debate ends,
select its Viff name to open the built-in viewer on the verdict. You can dismiss
the update or let it expire after 15 minutes. The Viff stays in the workspace.
The final reply uses the Viff filename as its link label, so even a terminal
that strips the link destination can open it. In earlier replies where only
“Open debate in Viffr” survived, select the name in the Viff picker.

New debates with two or more rounds start with **independent openings**. Each
speaker gets the topic, background and their own role. Viffr holds the answers
out of the other prompts, progress responses and Viff until the round ends.
This reduces anchoring. The calling session still knows its conversation, and
agents may find earlier work in files they can read. Give the participants
facts and constraints without your preferred verdict or scores. For immediate
rebuttals, ask for sequential openings. Single-round debates default to sequential.

To revisit an earlier decision, ask for a follow-up debate and include any new
evidence. Viffr creates a new Viff and copies the previous topic, up to 6,000
characters of the verdict, and short turn summaries from a completed debate in
this workspace. This material appears after independent openings, or at the
start for sequential debates. The original Viff stays unchanged. Once the
host removes the earlier debate state, provide the relevant Viff as background.

## Who takes part

- **Yourself**: the session you are talking to. It argues its own turns with
  everything it already knows from your conversation.
- **An agent set up in Viffr**: any [terminal type](terminal-types.md) with the
  Codex, Claude Code, Antigravity or Grok CLI activity profile. It starts fresh
  and sees only the topic, the background your session writes for it, and the
  debate so far. The same agent can take part twice, including a fresh copy of the
  session's own AI.
- **A [special agent](special-agents.md)** can lend its role to any of those.

A participant argues the position it finds best supported unless it is given a
side. After the last round your session weighs the arguments and records the
result, so a session that took part is also the judge; it is told to judge fairly,
and every argument is in the viff for you to check.

## What is recorded

Each debate creates `Debate - <topic>.viff` in the workspace folder, with one
entry for the setup, one per turn (its one-sentence summary and full argument,
attributed to the speaker) and one for the final result, which also lists every
turn's summary. Independent openings appear together, including any answers
already collected if a debate stops early. Later entries appear as speakers finish. See [Viffs](viffs.md).

## What debaters can do

Debaters run without a terminal, one at a time, in the workspace folder. They can
read files and search the web. They can't change files or reach your connected
apps or MCP servers, including Viffr's own tools:

| CLI | How it is limited |
| --- | --- |
| Claude Code | Restricted mode with only the read, search and web search tools, and no MCP servers |
| Codex | Read-only sandbox, without your config file, connected apps, plugins or hooks |
| Antigravity | Deny rules for file writes, commands, MCP servers and browser actions |
| Grok CLI | Read-only sandbox and tools, with MCP tools removed and denied |

These limits are the CLIs' own, so they depend on the installed version. Tested
with Codex 0.177.3 and Antigravity 1.6.3. Codex and Grok can read files outside
the workspace folder. Only the model is taken from a terminal type's arguments, as
others could lift these limits. Codex and Claude Code use the default model from
their own settings.

Every turn uses that CLI's account and quota, and its provider receives the topic,
the background, the arguments so far and any files it reads. Antigravity and Grok
also keep the run in their own history.

## Reliability

- The host runs the debate, so it carries on if the session disconnects. Ask any
  session in the workspace to pick it up again; it finds it with `debates_list`.
- After a host restart an interrupted turn is taken again, at most once more.
- An agent that fails is retried once, then recorded as not answering and left
  out of later rounds. With fewer than two left, the debate ends early. A turn can
  take up to 10 minutes and isn't retried after that.
- On Linux with a systemd user session, each run has its own 1.5 GB memory limit,
  so an agent that runs out of memory ends alone and doesn't take the Viffr service
  with it, and a time limit that ends it even if the host crashed. Elsewhere runs have no such limit.
- `debate_agents_list` checks that a program is installed, not that it is signed in.

State is kept in `<dataDirectory>/debates/`, and removed 30 days after a debate
ends; the viff stays. Debates run on the host the MCP server is connected to, not
on remote connections. Devices that need approval for what they send can't start
or change debates directly.

## Code

| Path | Purpose |
| --- | --- |
| `apps/host/debates/service.ts` | Turns, retries, resuming and recording |
| `apps/host/debates/agents.ts` | How each CLI is launched and limited |
| `apps/host/debates/format.ts` | Prompts, answer parsing and viff text |
| `apps/host/debates/mcp-tools.ts`, `routes.ts` | MCP tools and `/api/debates/*` |
| `apps/host/platform/agent-run.ts` | Process launching, time and memory limits |

`tests/debates.test.ts` covers the turns, failures, limits and MCP access with fake
agents. `tests/integration/debates.test.ts` runs a debate over MCP on an isolated
host with stand-in CLIs, including a host restart; it is skipped on Windows. Agent
runs on macOS and Windows haven't been tried.
