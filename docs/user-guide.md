# User guide

How Viffr behaves day to day. For installation, see the [README](../README.md).

## Everyday use

- Tap **Dictate** in Chat or Terminal to speak in English. On a new installation,
  built-in Whisper runs on the Viffr computer, including when you use an iPhone.
  Allow microphone access when asked. No API key or separate speech server is
  required. [Voice settings](voice-prompts.md) also support other providers.
- Organize projects into reorderable dashboard cards with terminal activity,
  quick terminal views and the last captured prompt.
  Right-click a dashboard terminal or press Shift+F10 for session actions.
  Choose **Exit terminal…** to end the session after confirmation on a host
  that supports verified cleanup.
  Cards also show files and linked Repos, with floating file, note and repository
  previews available from the dashboard. Terminals starts expanded; Files,
  Repos and Shares start collapsed. Shares is marked Planned until file sharing
  is implemented.
  Each terminal type chooses its CPU, memory and token graphs; hover or
  focus a graph to inspect values. Linux CPU/memory are measured; token telemetry
  is currently unavailable. See [measurement details](terminal-telemetry.md).
- On phones, swipe between workspace cards or tap **Browse** to see the
  stack. Tap a terminal or app to open a full-screen preview, or tap
  **Launch app** on the card to start a new terminal, open a workspace
  web app or choose an editor. **Grid** shows all cards for reordering.
  The full workspace desktop opens only on larger screens.
- Open several terminals from the dashboard, even across workspaces. Click
  a window or its tab to bring it forward. On phones, app windows join
  the terminal stack. Tap **+ Add** to pick another item. **Dashboard**
  returns to your workspace card and **Resume** brings back your previews.
  The center of the bottom bar lets you browse without swiping inside an app.
  Swipes stay in the current workspace. When you have previews from multiple
  workspaces, **All open** shows the full stack of previews you already opened.
  Picking one makes its workspace the current group for swiping.
- When a terminal is open on another screen, tap **Take control** to move
  typing, dictation and terminal sizing to this view. On a phone, that choice
  stays in effect while you visit **Dashboard** or switch cards. Minimize the
  preview with **−** to release control. The other screen can keep watching
  and take control back at any time. Check any partially typed command
  before pressing Enter. Both screens share the same running session.
- Tap **Esc** in the bottom toolbar in Chat or Terminal to send Escape to
  the active session. This leaves your Chat draft intact. The running app
  decides whether Escape dismisses a prompt, interrupts work, or does nothing.
- Tap **Model** beside the view switch to change a Codex, Claude Code, Antigravity
  or Grok CLI session's model. Viffr opens that CLI's own model list with arrow,
  **Select** and **Cancel** buttons, then returns to your previous view. Left and
  right adjust effort where the CLI offers it. In Claude Code, **This session**
  leaves your default model alone. If the agent is working, tap **Model** once
  to queue the picker. Keep the session open. The list opens when the task
  finishes and the terminal prompt is empty. You can still answer questions,
  edit your Chat draft, switch views or cancel the request. Cancelling leaves
  the task running. Closing the view or losing input control clears the request.
  Devices that need parental approval don't show this button.
- Codex, Claude Code, Antigravity and Grok CLI open in **Chat** by default. Switch
  between **Terminal** and **Chat** without leaving the session. Each browser
  remembers your choice per terminal. Set each CLI's color in
  **Settings > Appearance > Terminal colors**. It applies to all of that CLI's
  sessions in this browser. Codex starts in mint, Claude Code in apricot,
  Antigravity in iris and Grok CLI in sky blue.
  Chat shows moving dots while the
  agent works, then the final reply it recognizes on the terminal screen.
  Scroll up for earlier exchanges or tap **Latest** to return to the end.
  Chat also picks up visible prompts submitted from Terminal by typing or
  dictation. It keeps up to 80 recent exchanges per session in page memory.
  After a reload, it can only recover exchanges still in terminal scrollback.
  Type or tap **Dictate** to add to an editable draft. Drag the bar above the
  text up or down to resize the draft, or tap it to expand and tap again to
  restore automatic sizing. With the bar focused, use the arrow keys or Enter.
  The **Auto-approve** menu beside the view switch controls the same settings
  and timer as in Terminal. In the message field, **Send** or Enter
  submits it, including while the agent works if its prompt is available.
  Shift+Enter adds a line. Tap **Delete last sentence** repeatedly
  to trim the draft from the end, or **Undo** to restore one sentence at a time.
  Typing or dictating more clears this undo history. Switching views keeps
  the draft while the window stays open. **Review in Terminal** temporarily
  opens Terminal for a question or approval. Chat reopens when the agent
  resumes or returns to an empty prompt. Choose **Terminal** manually to
  stay there and see the full output.
- Swipe left or right on a workspace card or terminal to switch once.
  Keep your finger down for about a third of a second to browse smaller
  cards. Workspace cards show their backgrounds and list their contents.
  Terminal cards show the terminal type, session name and last visible
  output. App cards show the app's name and icon. Both use the workspace
  artwork in the footer.
  Move farther from where you started to cycle faster, return to that point
  to pause, or cross it to reverse. Lift to stay in card view. Swipe again
  to move one card or flick to coast through several. Touch the moving
  cards to stop them. Tap a card to open it. Tap outside the cards to
  return without switching terminals.
  Swipe vertically to scroll output. **−** dismisses just that preview
  and leaves its terminal running. Dashboard previews last until you enter
  a workspace or reload the page.
- Run Shell, Codex, Claude Code, Antigravity and Grok CLI terminals in floating, resizable windows.
  Add your own [terminal types](terminal-types.md), such as Zsh or another
  AI CLI, with their own arguments, icon and startup prompt.
- Choose a sci-fi [backdrop](appearance.md) for the dashboard and for each
  workspace, or use your own image.
  Snap windows left, right or full size; return to the saved layout later.
  Minimize a window to the sidebar, which lists each app's windows, flat or
  grouped, with a live status line: click one to bring
  it forward, restore it, or minimize it again.
  Right-click a terminal in the sidebar and choose **Exit terminal…** to end it
  whether its window is open or minimized. Confirming removes the terminal and its saved
  output. Workspace files stay intact. The title-bar **×** exits immediately
  on hosts that support verified cleanup.
- Browse the host filesystem with history, bookmarks, list/details/icon views
  and context menus for creating, renaming, copying, moving and deleting files.
- Select a file and choose **Download…** to save it on your device. Tap **Play**
  for MP4 video with sound and seeking. On iPhone, **Share…** can also open
  **Save to Files** for supported files up to 100 MiB. If prompted, tap **Share now**
  once the file is ready. Regular downloads stream directly without this limit.
- To give an AI session a photo or document, tap **Files** in **Chat** or
  **Terminal**. Under **Add files to session**, choose **Photos**, **Camera**
  or **Choose files**. Pick up to five files of 50 MiB each. Tap a selected file to remove
  it, then type or dictate a question and tap **Send**. In **Terminal**, tap
  **Insert paths** and review the prompt before pressing Enter.
  Sending or inserting saves a copy in the owning workspace's **Attachments**
  folder, including on connected computers. Copies stay there until deleted,
  even if the agent prompt is blocked after upload. The agent receives local
  paths and needs file access and support for the selected formats.
- In a terminal or AI console, tap a local file path or choose **Files** to see
  files mentioned in terminal output. The workspace host checks that each path
  points to a readable regular file before listing it. You can also paste a
  path directly. Relative paths start at the workspace root.
  Use a full path for files elsewhere on the host. For a file inside your
  workspace, choose **Open in new tab** to get a bookmarkable Viffr page.
  On your phone, open the page through your private Viffr address with
  Tailscale connected. The page requests a fresh download or playback link
  each time it loads. These temporary links expire after an hour of inactivity
  or when the host restarts.
- Edit text with Monaco, preview Markdown, inspect binaries with a basic hex
  viewer, recover browser-local drafts and compare conflicting edits.
- Choose which apps are on, how the sidebar lists each one, and which app opens each
  file extension in **Settings > Apps**. See [apps](apps.md).
- Link local Git repositories; browse their commit graph and inspect changes
  using Monaco diffs. Repository tools have a configurable extension registry.
- Create searchable rich-text Notes with tables, lists, fonts, colors, images
  and stable snippet IDs. Each note is a `.vnote` file you can keep anywhere in
  the workspace. Notes MCP tools let AI create, append, read, search
  and update notes using revision checks.
- Keep viffs: `.viff` folders of entries that people and AI tools both add to.
  Each entry is a folder named after its short description, with who wrote it,
  when, and any data files. The Viff editor filters by people and AI; MCP tools
  let any AI client create, read and write entries. See [Viffs](viffs.md).
- See what each AI session is doing. After you press Enter, a header shows a
  shortened version of your prompt with **Working**, **Needs you** or
  **Finished** and how long it took. Tap it for the prompt, or close it until
  your next one. Dashboard cards show the same line. See
  [Task headers](terminal-types.md#task-headers).
- Ask any AI session to debate something with itself, Codex, Claude Code,
  Antigravity or Grok. Each turn and the final result go into a viff named after
  the topic. See [Debates](debates.md).

Git, Codex, Claude Code, Google Antigravity CLI (`agy`) and Grok CLI (`grok`) are installed and authenticated separately on the
host. Viffr does not bundle those executables or provide their subscriptions.

See [UI responsiveness](responsiveness.md) for terminal input behavior,
workspace interaction improvements and measured performance limits.
Linux desktop typing lag under Tauri/WebKitGTK led to the switch to Electron; see the
[latency investigation](linux-tauri-terminal-latency.md).

## Persistence and limits

Each new terminal uses the selected detached Rust runtime to hold its PTY and
screen state. Existing Node keepers remain connected through the same protocol.
Source checkouts without a built Rust manifest retain the legacy Node fallback. Browser disconnection and normal host restarts do not intentionally end
it. This is not process restoration: reboot, keeper crash or operating-system
session cleanup can end running work. Linux logout/boot persistence requires
user lingering; macOS logout persistence is not promised.

Workspace catalog, dashboard order and window layouts persist on the host and
are available from other browsers connecting to it. After upgrading, restart the
host and refresh your original browser/profile once to import its existing
workspaces and layouts; browser originals remain as a backup. See
[workspace persistence and migration](workspace-persistence.md).
Editor drafts and appearance preferences remain browser-local. Host files,
terminal metadata, repository links and file-library preferences persist
in the configured data directory; Notes are `.vnote` files in each workspace's folder. Keep that directory outside Git.

macOS cannot yet safely delete workspaces containing terminal records; those
deletions fail before files are removed. AI activity and last-prompt capture
are best-effort interpretations of terminal text. Text file editing is limited
to 2 MiB. File deletion is permanent. See [platform support](platforms.md),
[editor behavior](editors.md) and [Notes](notes.md) for details.

Viffr runs with your OS user's filesystem and terminal permissions. It is a
local, single-user tool. Keep listeners on loopback; dashboard machine connections
use SSH to reach remote services. Optional phone access uses the
[private Tailscale gateway](remote-machines.md#private-browser-access-from-a-phone-with-tailscale). [Viffr MCP](mcp.md)
provides host-wide terminal reads/input, configured-type creation, window/grid placement and notes in one connection.
Public file shares are planned. The Rust
runtime is implemented as a preview; advanced terminal compatibility and native
macOS acceptance remain release gates. See its [upgrade contract](terminal-runtime.md).
