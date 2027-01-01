# Terminal types

A terminal type is a configured way to start a terminal: a program, its
arguments, an icon, how activity is detected and an optional startup prompt.
**Add terminal** offers the host's types. Manage them in **Settings > Workspace
tools > Terminals**:

- In dashboard settings, the tab edits this computer's types.
- In a workspace's settings, it edits the types of the machine that workspace
  runs on, which may be a remote machine.

Types belong to a host and are shared by all of its workspaces. Each host keeps
them in `<dataDirectory>/terminal-types.json`. Until someone edits them, a host
offers the built-in types:

| Type | Command | Activity detection |
| --- | --- | --- |
| Shell | The host's default shell: `$SHELL`, otherwise Bash on Linux and Zsh on macOS | None |
| Codex | `codex` | Codex screen |
| Claude Code | `claude` | Claude Code screen |
| Antigravity | `agy` | Antigravity screen |
| Grok CLI | `grok` | Grok CLI screen |

Built-in types can be edited, reordered and removed like any other. **Restore
defaults** replaces the whole list with the five built-ins. Removing or
editing a type never affects terminals that are already running.

## Setting up a missing AI CLI

If a host doesn't have Codex, Claude Code, Antigravity or Grok CLI, **Add
terminal** marks it **Set up**. Choosing it opens the host's shell with a guide
above it:

1. **Install** types the vendor's official installer command into the terminal.
   The command is shown first, and nothing runs until you press the button. On
   a host without `curl`, the guide offers to install that first.
2. Viffr checks every few seconds for the program, so the guide moves on by
   itself. **Start** replaces the shell with the CLI in the same terminal.
   From a phone or another computer, **Sign in from this device** runs the
   CLI's remote sign-in first, where it has one.
3. The guide lists the sign-in steps until you press **I'm signed in**. Chat
   view becomes available then.

Viffr looks on the service's `PATH`, in `~/.local/bin`, in Homebrew's folders on
macOS, and in each vendor's install folder on Windows, so a new install needs
no restart. Before starting one of these CLIs it runs `--version` once per
installed copy. A copy that fails, such as an npm install without Node, is
skipped, and the type offers setup again. A slow reply counts as working.

Setup applies to types whose command is exactly `codex`, `claude`, `agy` or
`grok`. It needs Bash, Zsh, Fish or another common shell, or PowerShell on
Windows. Special agents and startup prompts aren't sent during setup; start
them again once you've signed in. MCP clients get an error for a missing CLI,
not a setup terminal. Installer commands live in `apps/host/platform/ai-cli.ts`.

## Task headers

Terminals with an AI activity profile show the current task above the console
and on dashboard cards. The host shortens your prompt; it isn't sent to an AI.

- Prompts must be submitted with Enter through Viffr. Hidden input isn't read.
  When a CLI shows only part of a long prompt, or collapses a paste, the host
  completes it from text pasted through Viffr since the last Enter. That text is
  kept in memory only, and used only if it matches what's on screen.
- Short replies such as "yes" or "proceed" keep the current title and restart
  the clock. Bare commands such as `/model` change nothing; `/clear` removes
  the header.
- Working, Needs you and Finished are read from the screen, so they can
  occasionally be wrong. Finished means the AI stopped, not that it succeeded.
- The header closes until your next prompt. Its text, up to 1,000 characters,
  is saved with the terminal's runtime files and deleted with the terminal.

## Grok CLI

Install [Grok Build](https://docs.grok.com/build/overview) on the workspace
host. Choose **Add terminal → Grok CLI**. Viffr launches `grok` with no
arguments, using your account, model and permissions. To sign in from a phone,
run `grok login --device-auth` in a Shell on that host and follow the link.
The sign-in page may say Cursor.

Chat reads the boxed prompt in the default Grok Build interface. Switch to
Terminal to answer sign-in, trust and permission questions. Grok handles its
own tool approvals. Viffr only sends startup prompts to a recognized empty
composer. If setup blocked a special agent, launch it again after sign-in.

On hosts with a saved terminal list, add a type with the command `grok`,
the **Grok CLI** icon and **Grok CLI screen** activity detection to keep
custom types and their order.

## Google Antigravity

Install Google's Antigravity CLI on the workspace host. Choose **Antigravity**
in **Add terminal** and finish sign-in and folder trust before using a special
agent. For a remote host, you can also run `agy login --no-browser` in a Shell
terminal. The built-in runs `agy` without arguments, using the CLI's selected
model and account.

Viffr flags recognized sign-in and trust prompts as **Needs input**. If one
blocks a startup prompt, Viffr skips the prompt. Start the agent again after
completing setup. Auto-approval recognizes one-time confirmations for running
commands, creating and editing files, accessing files and URLs, and calling
tools. The matching one-time answer must be selected with a visible No option.
Viffr leaves persistent permissions, elevation and setup decisions to you.

Hosts with a saved terminal list keep their choices on upgrade. To add this
type without resetting custom entries, use **Add terminal type**, set the
command to `agy`, choose **Antigravity screen** and select the Antigravity icon.

## Fields

- **Command**: a program name found on the host service's `PATH`, in
  `~/.local/bin` or in an AI CLI's install folder, or an absolute path. Leave it empty for the default shell.
  Relative paths such as `bin/tool` are rejected. The program runs directly in
  the workspace folder, not through a shell.
- **Arguments**: separated by spaces. Quote an argument that contains spaces
  (`"two words"` or `'two words'`), or escape a space with `\`. Nothing is
  expanded: `$HOME`, `~` and `*` are passed literally. For a shell with an
  empty command, the type's arguments replace the default `-i`.
- **Icon**: a built-in glyph, up to three characters (letters or an emoji), or a
  PNG, JPEG, GIF, WebP or SVG image under 70 KB. Images are stored in the
  types file and shown with `<img>`, where SVG scripts don't run.
- **Activity detection**: which AI console the host reads for *Working*,
  *Needs input* and last prompts. Choose None for shells and other programs.
  These are screen heuristics, not provider events.
- **Startup prompt**: text typed into the terminal once its program is ready,
  optionally followed by Enter. Line breaks are typed as Enter, so a shell runs
  each line and an AI CLI submits at each break.

## Special agents

[Special agents](special-agents.md) are named, reusable prompts with their own
icons. Select one in **Add terminal**, then choose an AI console.
Create and manage the library alongside terminal types in Settings. Codex, Claude Code, Antigravity and Grok CLI are
eligible by default; enable **AI console — allow special agents** for custom AI
tools, independently of activity detection. Agent launches replace the type's
startup input with a single pasted prompt; ordinary launches are unchanged.

## How startup prompts are sent

After starting the terminal, the host reads it as a separate client. When the
program has drawn something and then stayed quiet for 0.8 seconds, the host
types the prompt, waits briefly and presses Enter. Enter is sent separately so
full-screen CLIs don't treat the text and Enter as a single paste. If the
program keeps producing output, the host types the prompt after 20 seconds
anyway. It never types into a program that has exited.

The host holds input control while it waits, so the window that opens with the
new terminal shows *Viewing · another window has input control* until the
prompt has been sent, usually one or two seconds. The prompt is sent once, at
creation; it isn't sent again after reconnecting or restarting the host.

## Security

Terminal types run commands on the host, so anyone who can change them could
already run any command through a Shell terminal. Saving types uses the same
authenticated host API as creating terminals, with revision checks so two
clients don't overwrite each other. Commands are argument arrays and are never
concatenated into a shell command line. On Windows, the platform rules in
[platforms](platforms.md) apply: only `.exe` and `.com` programs resolve.

## Compatibility

Terminals record the ID of the type they started from (`typeId`) and keep
their `profile` (`shell`, `codex`, `claude`, `antigravity` or `grok`), which drives activity detection
and prompt capture. Terminals created before types have no `typeId`; they use
the built-in type that matches their profile, whose IDs are the same. Older
clients that send only a profile get the type with that ID.

A host from before terminal types has no `/api/terminal-types` endpoint. The
app then offers the built-in three, read-only, with a notice to restart the
updated host.
