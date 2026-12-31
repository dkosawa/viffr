import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, renameSync, copyFileSync, existsSync, readdirSync, utimesSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { emptyNote, noteText, plainNote, validateNoteDoc, parseSnippetId, noteFileName, parseNoteFile } from '../packages/notes/index.ts';
import { NoteService } from '../apps/host/notes/service.ts';
import { executeNoteTool } from '../apps/host/notes/mcp-tools.ts';

/** A host data folder and a workspace folder, as the host would allocate them. */
function fixture(t: { after: (fn: () => void) => void }, workspace = 'workspace-1') {
    const data = mkdtempSync(join(tmpdir(), 'workspace-notes-')), folder = join(data, 'workspaces', workspace);
    mkdirSync(folder, { recursive: true });
    t.after(() => rmSync(data, { recursive: true, force: true }));
    return { data, folder, service: new NoteService(data, workspace, folder) };
}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlS8AAAAASUVORK5CYII=';

test('rich notes preserve supported formatting and reject executable or foreign image content', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello', marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { fontFamily: 'Georgia', fontSize: '24px', color: '#abcdef' } }] }] }] };
    assert.equal(noteText(validateNoteDoc(doc)), 'Hello');
    assert.throws(() => validateNoteDoc({ type: 'doc', content: [{ type: 'script', text: 'bad' }] }), /Unsupported/);
    assert.throws(() => validateNoteDoc({ type: 'doc', content: [{ type: 'image', attrs: { src: 'https://example.com/image.png' } }] }), /Unsupported/);
    assert.throws(() => validateNoteDoc({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'bad', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }] }), /Unsupported/);
    assert.throws(() => validateNoteDoc({ type: 'doc', content: [{ type: 'paragraph', attrs: { style: 'position:fixed' } }] }), /Unsupported/);
});
test('note file names are portable across Windows, macOS and Linux', () => {
    assert.equal(noteFileName('Plan: Q3/Q4?'), 'Plan- Q3-Q4-.vnote');
    assert.equal(noteFileName('trailing dots...'), 'trailing dots.vnote');
    assert.equal(noteFileName('CON'), 'CON note.vnote');
    assert.equal(noteFileName('...'), 'Untitled note.vnote');
    assert.equal(noteFileName('Ideas', 3), 'Ideas 3.vnote');
    assert.ok(new TextEncoder().encode(noteFileName('é'.repeat(200))).length <= 126);
});
test('notes are .vnote files at the workspace root by default, found anywhere, and kept across moves', async t => {
    const { folder, service, data } = fixture(t);
    const note = await service.create('Research', 'Alpha\nBeta');
    assert.equal(note.path, join(folder, 'Research.vnote'));
    assert.equal(parseNoteFile(JSON.parse(readFileSync(note.path!, 'utf8'))).id, note.id);
    assert.equal((await service.create('Research')).path, join(folder, 'Research 2.vnote'));
    // Moved into a subfolder and renamed by the user: the same note, found by the ID inside it.
    mkdirSync(join(folder, 'docs', 'deep'), { recursive: true });
    renameSync(note.path!, join(folder, 'docs', 'deep', 'renamed.vnote'));
    assert.equal((await new NoteService(data, 'workspace-1', folder).read(note.id)).path, join(folder, 'docs', 'deep', 'renamed.vnote'));
    // Hidden folders and dependency folders aren't searched.
    mkdirSync(join(folder, 'node_modules', 'pkg'), { recursive: true });
    copyFileSync(join(folder, 'Research 2.vnote'), join(folder, 'node_modules', 'pkg', 'x.vnote'));
    assert.equal((await service.list()).length, 2);
    const inFolder = await service.create('Sub', undefined, undefined, join(folder, 'docs'));
    assert.equal(inFolder.path, join(folder, 'docs', 'Sub.vnote'));
    await assert.rejects(service.create('Outside', undefined, undefined, data), /in the workspace/);
});
test('a note keeps the workspace folder’s spelling when the folder is reached through a link', async t => {
    // Like macOS /var -> /private/var or Windows short names: the workspace path is an alias of its real path.
    const { data } = fixture(t), real = join(data, 'real'), alias = join(data, 'alias');
    mkdirSync(join(real, 'docs'), { recursive: true });
    symlinkSync(real, alias, 'junction');
    const service = new NoteService(data, 'workspace-1', alias);
    assert.equal((await service.create('Sub', undefined, undefined, join(alias, 'docs'))).path, join(alias, 'docs', 'Sub.vnote'));
    assert.equal((await service.create('Root')).path, join(alias, 'Root.vnote'));
});
test('notes search titles and body, and reject stale writes without losing newer edits', async t => {
    const { service } = fixture(t), note = await service.create('Research', 'Alpha\nBeta');
    assert.equal((await service.search('research')).length, 1);
    assert.match((await service.search('beta'))[0]!.excerpt, /Beta/);
    const next = await service.append(note.id, 'AI addition');
    assert.equal(next.revision, 2);
    assert.equal(noteText(next.doc), 'Alpha\nBeta\nAI addition');
    await assert.rejects(service.update(note.id, 1, 'Old', emptyNote()), /changed/);
    assert.match(noteText((await service.read(note.id)).doc), /AI addition/);
    await assert.rejects(service.append(note.id, 'old', 1), /conflict/);
});
test('a copied note becomes a second note; the original keeps its ID even after being moved', async t => {
    const { folder, service } = fixture(t), note = await service.create('Original', 'Text');
    mkdirSync(join(folder, 'docs'));
    renameSync(note.path!, join(folder, 'docs', 'Moved.vnote'));
    // Copying keeps the modification time on macOS and Windows, so the copy can't be told apart by its times.
    copyFileSync(join(folder, 'docs', 'Moved.vnote'), join(folder, 'A copy.vnote'));
    utimesSync(join(folder, 'A copy.vnote'), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const list = await service.list();
    assert.equal(list.length, 2);
    assert.equal(list.find(item => item.id === note.id)?.path, join(folder, 'docs', 'Moved.vnote'));
    assert.notEqual(JSON.parse(readFileSync(join(folder, 'A copy.vnote'), 'utf8')).id, note.id);
    assert.equal((await service.open(join(folder, 'docs', 'Moved.vnote'))).id, note.id);
    await assert.rejects(service.open(join(folder, '..', 'elsewhere.vnote')), /inside the workspace|ENOENT/);
});
test('snippet IDs retrieve immutable original passages across later edits and are workspace scoped', async t => {
    const { service, data } = fixture(t), note = await service.create('Ideas', 'Keep this exact passage.');
    const { note: saved, snippet } = await service.reference(note.id, note.revision, 'exact passage');
    assert.equal(parseSnippetId(snippet.id).noteId, note.id);
    await service.update(note.id, saved.revision, note.title, plainNote('Completely rewritten'));
    assert.equal((await service.resolve(snippet.id)).text, 'exact passage');
    assert.equal((await service.resolve(snippet.id)).snapshot, true);
    await assert.rejects(new NoteService(data, 'workspace-2', '').resolve(snippet.id), /another workspace/);
    await assert.rejects(service.reference(note.id, 1, 'missing'), /Save/);
    await assert.rejects(service.reference(note.id, 3, 'missing'), /matched/);
    assert.throws(() => parseSnippetId('note:../x:evil:id'), /Invalid/);
});
test('images live inside the note file, are bounded and scoped to their note, and unused ones are dropped', async t => {
    const { service } = fixture(t), note = await service.create('Image note'), other = await service.create('Other');
    const asset = await service.upload(note.id, 'pixel.png', png);
    assert.equal(asset.mime, 'image/png');
    assert.equal((await service.image(note.id, asset.id)).data, png);
    await assert.rejects(service.image(other.id, asset.id));
    await assert.rejects(service.upload(note.id, 'script.svg', Buffer.from('<svg/>').toString('base64')), /PNG/);
    const saved = await service.update(note.id, note.revision, note.title, { type: 'doc', content: [{ type: 'image', attrs: { src: `note-asset:${asset.id}`, width: 320, alt: 'pixel' } }] });
    await assert.rejects(service.update(other.id, 1, other.title, saved.doc), /Upload/);
    assert.equal(JSON.parse(readFileSync(saved.path!, 'utf8')).images[asset.id].data, png);
    const cleared = await service.update(note.id, saved.revision, note.title, emptyNote());
    assert.deepEqual(JSON.parse(readFileSync(cleared.path!, 'utf8')).images, {});
    await service.remove(note.id, cleared.revision);
    assert.equal(existsSync(cleared.path!), false);
    assert.equal((await service.list()).length, 1);
});
test('an unreadable note file is left unchanged and skipped in the list', async t => {
    const { folder, service } = fixture(t), note = await service.create('Saved');
    writeFileSync(join(folder, 'Broken.vnote'), '{"broken":true}');
    assert.deepEqual((await service.list()).map(item => item.id), [note.id]);
    assert.equal(readFileSync(join(folder, 'Broken.vnote'), 'utf8'), '{"broken":true}');
    await assert.rejects(service.open(join(folder, 'Broken.vnote')), /can’t be read as a note/);
});
test('notes from the host’s old store move into .vnote files once, keeping a backup', async t => {
    const { data, folder } = fixture(t), legacy = join(data, 'notes', 'workspace-1'), id = 'legacy-note', asset = 'image-1';
    mkdirSync(join(legacy, 'assets', id), { recursive: true });
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Old text' }] }, { type: 'image', attrs: { src: `note-asset:${asset}` } }] };
    writeFileSync(join(legacy, `${id}.json`), JSON.stringify({ version: 1, id, workspaceId: 'workspace-1', title: 'Old: note', revision: 4, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z', doc, snippets: [] }));
    writeFileSync(join(legacy, 'assets', id, `${asset}.json`), JSON.stringify({ id: asset, mime: 'image/png', data: png, name: 'pixel.png', size: 70 }));
    const service = new NoteService(data, 'workspace-1', folder), list = await service.list();
    assert.deepEqual(list.map(item => [item.id, item.path]), [[id, join(folder, 'Old- note.vnote')]]);
    assert.equal((await service.read(id)).revision, 4);
    assert.equal((await service.image(id, asset)).data, png);
    assert.equal(existsSync(legacy), false);
    assert.equal(readdirSync(join(data, 'notes-migrated')).length, 1);
    // Without a workspace folder nothing moves, and nothing is listed.
    assert.deepEqual(await new NoteService(data, 'workspace-3', '').list(), []);
});
test('MCP tool dispatch resolves snippets directly and enforces configured workspace scope', async () => {
    const calls: unknown[] = [];
    const call = async (...args: unknown[]) => { calls.push(args); return { ok: true }; };
    await executeNoteTool('notes_create', { workspaceId: 'workspace-1', title: 'AI plan', text: 'Steps' }, call, 'workspace-1');
    assert.deepEqual(calls[0], ['workspace-1', 'create', { title: 'AI plan', text: 'Steps' }]);
    await executeNoteTool('notes_get_snippet', { snippetId: 'note:workspace-1:note-1:snippet-1' }, call, 'workspace-1');
    assert.deepEqual(calls[1], ['workspace-1', 'snippet', undefined, { id: 'note:workspace-1:note-1:snippet-1' }]);
    await assert.rejects(executeNoteTool('notes_read', { workspaceId: 'workspace-2', noteId: 'note-1' }, call, 'workspace-1'), /scoped/);
    await assert.rejects(executeNoteTool('notes_append', { workspaceId: 'workspace-1', noteId: 'note-1' }, call), /Missing/);
});
