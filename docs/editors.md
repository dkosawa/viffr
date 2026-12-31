# File editors

## Creating, opening and saving

In a workspace, the **＋** beside Files offers **New text file**, **New
Markdown file** and **Open file…**. Every text and Markdown editor window has
the same commands in its toolbar: **New…**, **Open…** and **Save as…**.

A new document opens straight away as *Untitled-1.md* (numbered after the
untitled documents already open). It exists only as this browser's recovery
draft until it is saved: **Save** (Ctrl/Cmd+S) asks where to put it. Closing
an untitled document that has text asks before discarding it. Because its
text is local to this browser, an untitled window opened on another device
starts empty.

The Open and Save pickers browse folders on the workspace's host, starting in
the current file's folder or the workspace folder. Hidden files are not listed.
Saving never silently overwrites: a new name is created exclusively, and
choosing an existing file asks before replacing it, then writes against that
file's current revision. **Save as…** (Ctrl/Cmd+Shift+S) writes the editor's
current text, including unsaved edits, to the new file and moves the window to
it. The original file keeps its saved contents, and its unsaved edits are
discarded, as in most desktop editors. Dashboard previews open files read-write
but don't offer New, Open or Save as.

An editor offers **New** for its file type by registering `creates` (a title, a
default file name such as `untitled.md`, and a MIME type) along with the `edit`
capability; see [extension points](extensions.md).

## Editing

Double-click a text file in Files to open Monaco in a floating workspace window. Common source-file extensions select a language automatically; the language menu also allows manual selection. Find/replace, multiple cursors, folding, and Ctrl/Cmd+S use Monaco. Wrap toggles line wrapping. Markdown uses the same editor with Source, Split, and Preview modes. HTML in Markdown is not executed; remote images are not loaded automatically. Files remain limited to 2 MiB by the host adapter.

Edits stay unsaved until Save or Ctrl/Cmd+S. A dirty indicator distinguishes edits from saved contents. Draft recovery stores text and its original revision in this browser's localStorage after a short debounce, and flushes when leaving a view. Cursor, selection, and scroll position are stored separately. Closing an editor retains its draft; reopening the file restores it. Browser reload asks for confirmation when edits are unsaved. Recovery is local to this origin/browser, not synchronized to the host or other devices, and clearing browser data removes it. Storage/quota failures are visible and the Download edits action offers an escape path. Undo history remains local to the mounted Monaco editor.

Open text documents check the disk every five seconds while the page is visible and on browser-window focus. Clean documents reload automatically. With unsaved edits, changes on disk show a conflict banner and Monaco comparison (disk versus your edits). Use disk discards your draft after confirmation; Keep my edits retains your complete version, and a subsequent Save explicitly replaces the disk version if it has not changed again. This is a comparison with explicit resolution, not an automatic three-way merge. File moves/renames/deletions through the browser are blocked while affected unsaved drafts exist. Failed reads retain recovered drafts for download. UTF-8 BOM and CRLF are preserved on normal saves.

Syntax highlighting is available across Monaco's built-in languages. Browser workers provide Monaco's JavaScript/TypeScript, JSON, HTML, and CSS language services; project-wide filesystem/import discovery and additional language servers are future work. Extensions are viffr file handlers, not VS Code extensions. Monaco and its workers load with the editor; the larger editor/TypeScript assets are not part of the initial dashboard bundle.
