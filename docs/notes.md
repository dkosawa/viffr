# Workspace notes

Notes are `.vnote` files, opened by the Note editor app (see
[apps](apps.md)). They are ordinary files with their own icon:
a note can live anywhere in the workspace folder, and you move, rename, copy,
bookmark, delete or commit it like any other file. Use **New note…** in the
Files ＋ menu to create one; new notes go in the workspace folder's root, named
after their title. Clicking a `.vnote` file in the file browser, recent files or
bookmarks opens the rich-text editor in a floating, resizable window. The Notes
settings for AI tools are on the Files tab of workspace settings.

## Editing and images

The editor uses Tiptap's open-source core and extensions over ProseMirror. It
provides headings, font families, sizes, bold/italic/underline/strike, text and
highlight colors, alignment, quotes, code blocks, numbered/bulleted lists,
undo/redo and tables. Table tools insert/delete rows and columns, toggle headers,
merge/split cells and delete tables; column boundaries can be dragged.
Fonts use those available on the browser's system, with normal fallbacks.

Use Image, paste an image from the clipboard, or drop an image file. Images
remain small in the note (320px display width initially, maximum 240px display
height). Select an image to change its display width. Click it for a full-size
viewer with Fit/Actual size and Download. The original bytes are preserved.
PNG, JPEG, GIF and WebP files up to 8 MiB are supported. SVG and remote image URLs
are not embedded. HTML pasted from another application loses external images
and unsupported font styling; paste the actual image file/clipboard image to
upload it. Clipboard buttons depend on browser permissions; standard
Ctrl/Command+X/C/V also work. Rich-text clipboard behavior needs browser testing.

Edits autosave after a brief pause. Ctrl/Command+S or Save also saves. Notes
reuse the document lifecycle module's local recovery journal, unload warnings
and revision checks. Unsaved drafts stay in this browser. A change from another
view or AI causes an explicit conflict rather than silently replacing edits.
Export draft preserves the JSON document (attachment references, not image
bytes). The user can load the saved note or explicitly replace it with their
local version. This is revision-controlled editing, not simultaneous CRDT
collaboration. Undo history is not durable across reloads.

## Search and snippets

Search under Notes matches titles and plain text across the current workspace,
case-insensitively, and returns up to 100 matching notes with excerpts. The
initial implementation scans note documents; a full-text index is future work.
It does not OCR images or search their pixels. AI uses the same search service.

Select text and choose **Create note ID**. The editor saves the note, captures
the passage, creates a unique `note:<workspace>:<note>:<snippet>` ID and marks
that selection. The IDs panel lists captured passages and copyable IDs. The
reference is an immutable snapshot: changing or removing the highlighted text
does not change what AI receives for the existing ID. Capture a new ID for a
new version. Each result includes the source note title and captured revision.
Deleting the parent note deletes its snippets; IDs are references, not public
access links or credentials. Multi-block selections must match the note's plain
text projection. Image-containing selections may need a smaller text selection.

## AI integration

The unified [Viffr MCP server](mcp.md) in `apps/host/mcp/stdio.ts` exposes
notes alongside workspaces, terminals and window layouts. It reads the private
host token locally and forwards requests to the existing loopback API. UI and
AI share storage, validation and the mutation queue; workspace deletion
tombstones and revision checks remain enforced.

Open **Settings → MCP** to copy one configuration for a client running on the
same host, then reconnect that client. Full access covers all domains and
workspaces. Choose **Notes only** to expose note tools with workspace discovery,
and **Limit to this workspace** when needed. No token needs to be pasted into
the client. Use the equivalent command, arguments and environment for clients
with TOML or CLI configuration. Keep the application host running.

Available tools:

| Tool | Behavior |
| --- | --- |
| `notes_list` | Discover workspace notes and IDs |
| `notes_search` | Search titles/content with matching excerpts |
| `notes_read` | Read text, revision and snippets; optionally the rich document |
| `notes_create` | Create a titled note from plain text |
| `notes_append` | Append paragraphs while retaining existing rich content |
| `notes_update` | Replace title/document using an expected revision |
| `notes_create_snippet` | Capture an exact saved passage at a revision |
| `notes_get_snippet` | Resolve a complete snippet ID directly |

AI append operations are serialized on the host; optional expected revisions
allow coordination. Full updates always require a revision. Snippet lookup is
direct by workspace/note/snippet IDs. Open editors and sidebar search/listing
poll the host, so AI changes appear without manually reopening a workspace.
Images are represented as attachments/alt text in text responses; image analysis
is not included in this first tool set.

## The .vnote format, storage and limits

A `.vnote` file is one UTF-8 JSON document (`application/vnd.viffr.note+json`):

```json
{
  "format": "viffr-note", "version": 1,
  "id": "3f2c…", "title": "Design ideas", "revision": 7,
  "createdAt": "…", "updatedAt": "…",
  "doc": { "type": "doc", "content": [ … ] },
  "snippets": [ { "id": "note:<workspace>:<note>:<snippet>", "text": "…", … } ],
  "images": { "<asset>": { "mime": "image/png", "name": "…", "size": 1234, "data": "<base64>" } }
}
```

- `id` stays the same when the file is renamed or moved, so open windows and
  snippet IDs keep working. The host finds a note by searching the workspace
  folder for `.vnote` files, skipping hidden folders and dependency or build
  folders such as `node_modules`, `target` and `dist`, and not following links.
  A copied file shares its original's ID until it is opened; opening it gives
  the copy a new ID.
- `revision` is checked on every save. Another program that edits the file
  should increase it, or a Viffr editor with older text may overwrite the edit.
- Images are stored inside the file. Images the document no longer shows are
  dropped on the next save, after undo can no longer bring them back in that
  editor session.
- Writes replace the file atomically and keep its permissions. A file that
  can't be read as a note is never rewritten; it is skipped in the notes list and
  shows an error when opened.
- Since notes are workspace files, back them up with the workspace folder.
  Deleting a workspace deletes its folder and the notes in it.

Notes from before `.vnote` files were stored in the host's data folder. The host
moves them into `.vnote` files at the workspace root the first time it lists
that workspace's notes, and keeps the old records under `notes-migrated/` in its
data folder.

Limits: 32 MiB per note file, images included; 1 MiB document JSON, 20,000
document nodes, 40 nesting levels, 500 snippets per note, 64,000 characters per
snippet, and 100 images of up to 8 MiB each per note. There is no trash or
historical-version browser yet; use Git or file backups for history.

`packages/notes` owns the versioned contract, validation and text projection.
`apps/host/notes` owns persistence, routes and MCP dispatch. `apps/web/src/notes`
owns the editor adapter, toolbar, image views, library/search and settings.
Rich-text extensions must update both Tiptap's schema and host validators, with
contract tests and a migration for incompatible formats. Notes reuse the shared
document lifecycle; do not introduce a second autosave/conflict implementation.

Only open-source Tiptap extensions are used, with no Pro/cloud service. Tiptap
and the MCP SDK publish MIT licenses. The locked dependency inventory is screened
by `npm run check:licenses`. Required license/notice files for the Notes dependency
tree are retained in `apps/web/public/licenses/notes-dependencies.txt` and copied
into the web distribution. Run `npm run licenses:notes` after dependency updates
and review the generated changes; the check fails if those texts are stale.
See [Tiptap's license](https://github.com/ueberdosis/tiptap/blob/main/LICENSE.md)
and [the SDK license](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/LICENSE).

## Verification status

On Linux, `npm run check` passes: TypeScript, boundaries, 140 unit tests and
license checks (311 locked records and retained notices for 157 Notes/shared
packages). The integration suite passes 29 tests with four sandbox
skips for native terminal and service lifecycle behavior. Notes tests cover persistence,
search, stale writes, immutable snippets, workspace scope, image ownership,
deletion, editor/host schema round trips and rejection of oversized editor
changes without losing the previous text. An official MCP SDK client negotiates,
lists tools, creates/appends notes and receives scope/conflict errors over the
SDK's in-memory transport, backed by real routes and temporary storage.

The Notes browser bundle succeeds independently. The complete Vite production
build was killed with exit 137 during transformation (1024 MiB Node heap limit).
Browser interaction, actual clipboard/image rendering, native macOS/Windows,
and end-to-end stdio connections from AI clients still require manual testing.
The in-memory protocol test is not a claim that those paths were exercised.

After installation, restart the host and dev server and refresh the browser.
Smoke-test rich formatting, table editing, image paste/full-size preview, saving
and reopening, search, and snippet lookup from your AI client. For conflict
behavior, edit the same note locally and through AI and verify the conflict
choices preserve both versions until you explicitly choose one.
