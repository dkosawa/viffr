# Viffs

A **viff** is a loosely structured collection that people and AI tools both add
to. It is a folder whose name ends in `.viff`, kept anywhere in a workspace
folder. Each **entry** in it is a folder too, named after the entry's short
description:

```
Jetson reboot.viff/
  Kill fails after reboot/        ← an entry
    entry.json                    ← when, who, short description
    description.md                ← optional longer description (Markdown)
    journal.txt                   ← data: everything else, any nesting
    screenshots/before.png
  Boot ID root cause/
    entry.json
    runtime-dirs/…
  Boot ID root cause (2)/
```

There is no schema and no manifest. `entry.json` describes the entry, not its
data, and contains only:

```json
{ "version": 1, "created": "2026-11-03T18:22:05.120Z",
  "author": { "kind": "ai", "name": "Dots" }, "summary": "Boot ID root cause" }
```

`author.kind` is `user` or `ai`, the high-level category the viewer filters by.
Everything else in the entry folder is data. Only `entry.json` and
`description.md` at the top of an entry are reserved; a data folder may contain
files with those names.

## Names

An entry's folder name comes from its short description (about six words, at
most 80 characters). It is made valid on Windows, macOS and Linux alike, so a
viff can be copied between hosts:

- `< > : " / \ | ? *` and control characters become spaces, and runs of spaces
  collapse to one.
- Leading dots (which would hide the folder) and trailing dots or spaces are
  removed, and names are cut to 60 characters.
- Windows device names such as `CON`, `NUL` or `COM1` get ` entry` appended.
- Uniqueness ignores case and Unicode normalization, as default macOS and
  Windows volumes do: a second "Boot ID root cause" becomes
  `Boot ID root cause (2)`.

The host creates the folder exclusively, so two writers can't claim the same
name. `entry.json` keeps the exact summary, including characters that were
replaced in the folder name. Data paths written through the API must follow
the same portable rules.

## Creating and editing

The **Viff editor** both views and edits, and creating and opening work like a
desktop document app. Opening it from the application launcher, or **New or
open…** in a viff's toolbar, shows its start window:

- **New viff** takes a name, creates `<name>.viff` in the workspace folder
  (setting that folder up if needed) and opens it ready for its first entry.
- **Open** lists the viffs in this workspace, with their entry counts.

The launcher also lists recently opened viffs. A viff elsewhere on the host can
be opened from the file browser.

In the file browser, a `.viff` folder has its own icon and opens in the editor
instead of being browsed; **Show contents** in its right-click menu browses inside
it.

The left side lists entries newest first, filtered by All, People or AI. Clicking
an entry expands it to show its description and files; a viff opens with every
entry collapsed. Right-clicking an entry or file offers **New file…**, **Add
files…**, **Add folder…** and, on a file, **Delete**, which **✕** beside a file
also does. **＋ Entry** adds an entry as a person in a dialog, with a short
description, an optional long one and optional files. People's entries are
attributed to the host's account name.

Files and folders can be dragged in from the computer's own file manager or from
Viffr's file browser, including one showing another machine, and in another tab or
window. Dropping on an entry adds to it, whether or not it's expanded; dropping on
the empty part of the list starts a new entry with those files. Folders keep their
structure, though empty ones and links are left out. One drop can hold up to 1,000
files.

The right side only views or edits the one item selected. Markdown and HTML show
as documents (see [Documents](#documents)), images show inline and other text as
plain text. **Edit** switches a text item to an editor; Ctrl+S or Cmd+S saves.
**Open in app** opens a file in the app chosen for its type, for anything that
can't be shown here. Saving empty text removes a description.

The editor refreshes every five seconds while visible, so entries and files written
by AI tools appear on their own without disturbing an open editor. Saving is refused
if someone else, person or AI, changed the item since you began editing; your text
stays in the editor to copy. Adding a file never replaces one of the same name.

The editor can't yet change an entry's short description, delete an entry or
create an empty folder; use the file browser for those. Files over 2 MiB can't be
added, edited or deleted here, as the API reads and writes files whole. Closing the
window doesn't warn about unsaved text, though switching items does. Opening a viff
from a dashboard folder preview shows the editor over the dashboard.

## Documents

Long descriptions and `.md` data files show as formatted documents in the viewer:
GitHub-style tables, task lists and footnotes, syntax-highlighted code with a copy
button, KaTeX math (`$…$`, `$$…$$`), `> [!NOTE]`-style callouts, a contents list
for longer documents, and images stored in the entry. Front matter is hidden. An
entry with no description opens on its first document.

HTML in Markdown is sanitized: formatting such as `<details>`, `<kbd>` and tables
is kept, while scripts, event handlers, styles and embedded frames are removed.
Images on other sites aren't loaded, so viewing a document can't reveal that it
was opened; they show as links.

`.html` files run in full, scripts included, in a sandboxed frame with a unique
origin. They can't read Viffr, its API, its cookies or other files, can't submit
forms, and a content security policy blocks their network requests. Keep them
self-contained. This limits what a page can do but isn't a guarantee of silence:
a page script can still navigate its own frame, and a clicked link opens normally.

## AI access

The [Viffr MCP server](mcp.md) has nine viff tools. AI clients address a viff by
its path relative to the workspace folder (`research/Findings.viff`), so they
can't reach viffs elsewhere on the host; the host rejects relative paths that
resolve outside the folder through links.

| Tool | Purpose |
| --- | --- |
| `viffs_list` | Find viffs in a workspace, with their entry counts |
| `viff_create` | Create an empty viff in the workspace folder or a subfolder |
| `viff_read` | List entries, newest first, with author and summary |
| `viff_entry_create` | Add an entry, optionally with a description and data files |
| `viff_entry_read` | Read an entry's details, description and data tree |
| `viff_entry_describe` | Set or remove the long description |
| `viff_file_read` | Read a data file as UTF-8 text or base64 |
| `viff_file_write` | Create a data file, or replace one at the revision read |
| `viff_file_delete` | Delete a data file at the revision read |

AI tools are asked to write entries as Markdown: reports go in the description,
and a new text file written without an extension is saved as `.md`. The tool
result gives the final path. Binary data and replacements keep their names.

Entries created through MCP are `ai` entries named after the client, as it
identifies itself in the MCP handshake (for example `Dots`). The bridge passes
that name to the host; it is attribution for people reading the viff, not
authentication. The `viffs` access preset limits a connection to these tools
plus workspace and connection discovery; `read-only` includes the four read
tools. Viff tools accept the same remote `target` as notes.

## Limits and guarantees

- Files are read and written whole, up to 2 MiB each, including
  `description.md`. A new entry's files can total 8 MiB; add more with
  `viff_file_write`. Larger data can be placed with the file browser or a
  terminal and is listed, but not read, through MCP.
- Writes use revision checks: creating a file fails if it exists, and replacing
  or deleting one requires the revision it was read at. A failed new entry
  removes its folder, so a listed entry is never half written.
- Links are never followed inside a viff. They are listed as links; reads and
  writes through them fail.
- Workspace scans skip hidden folders and dependency/build folders, as notes do,
  and don't search inside viffs.
- All viff operations run in the host mutation queue with workspace deletion.

## Code

| Path | Purpose |
| --- | --- |
| `packages/viffs/index.ts` | Format, naming and path rules, shared by host and browser |
| `apps/host/viffs/service.ts` | Disk operations, link and revision checks |
| `apps/host/viffs/routes.ts` | `/api/viffs/*` |
| `apps/host/viffs/mcp-tools.ts` | MCP tool definitions and dispatch |
| `apps/web/src/viffs/` | The Viff editor app, window IDs and API client |

`tests/viffs.test.ts` covers naming, validation, entry creation and cleanup,
revision checks and link handling; `tests/mcp.test.ts` covers the preset,
attribution and path confinement. Link handling is tested on POSIX hosts.
