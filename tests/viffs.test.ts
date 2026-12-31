import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dataPath, parseEntryMeta, portableName, relativeViffPath, uniqueName, validSummary } from '../packages/viffs/index.ts';
import { ViffService } from '../apps/host/viffs/service.ts';

test('entry folder names are valid on every OS and unique without regard to case', () => {
  assert.equal(portableName('Kill fails after reboot'), 'Kill fails after reboot');
  assert.equal(portableName('  What: a/b <test>?  '), 'What a b test');
  assert.equal(portableName('...hidden. '), 'hidden');
  assert.equal(portableName('CON'), 'CON entry');
  assert.equal(portableName('nul.txt'), 'nul.txt entry');
  assert.equal(portableName('???'), 'Entry');
  assert.equal([...portableName('x'.repeat(200))].length, 60);
  assert.equal(portableName('Cafe\u0301'), 'Café');
  assert.equal(uniqueName('Notes', ['notes', 'NOTES (2)']), 'Notes (3)');
  assert.equal(uniqueName('Café', ['Cafe\u0301']), 'Café (2)');
  assert.equal([...uniqueName('y'.repeat(60), ['y'.repeat(60)])].length, 60);
});

test('summaries, metadata and data paths are validated', () => {
  assert.equal(validSummary('  Boot   ID root cause '), 'Boot ID root cause');
  assert.throws(() => validSummary(''), /short description/); assert.throws(() => validSummary('x'.repeat(81)), /short description/);
  assert.throws(() => parseEntryMeta({ version: 1, created: 'yesterday', author: { kind: 'user', name: 'a' }, summary: 's' }), /version 1/);
  assert.throws(() => parseEntryMeta({ version: 1, created: '2026-11-03T00:00:00Z', author: { kind: 'robot', name: 'a' }, summary: 's' }), /author/);
  assert.deepEqual(dataPath('logs\\boot.txt'), ['logs', 'boot.txt']);
  for (const bad of ['', '/etc/passwd', 'C:\\x', '../x', 'a/../b', 'entry.json', 'ENTRY.JSON', 'Description.md', 'a/con', 'a/b.', 'a:b'])
    assert.throws(() => dataPath(bad), Error, bad);
  assert.deepEqual(dataPath('sub/entry.json'), ['sub', 'entry.json']);
  assert.deepEqual(relativeViffPath('research/Findings.viff'), ['research', 'Findings.viff']);
  for (const bad of ['/abs/X.viff', 'C:/X.viff', '\\\\server\\X.viff', '../X.viff', 'Findings', 'a/.viff']) assert.throws(() => relativeViffPath(bad), Error, bad);
});

function workspace(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'viffs-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, service: new ViffService(root) };
}

test('entries are created atomically with metadata, a description and nested data', async t => {
  const { root, service } = workspace(t);
  mkdirSync(join(root, 'research'));
  const viff = await service.create('Findings', 'research');
  assert.equal(viff.relativePath, 'research/Findings.viff');
  await assert.rejects(service.create('Findings', 'research'), /already exists/);
  await assert.rejects(service.create('x', '../..'), /every OS/);

  const entry = await service.createEntry('research/Findings.viff', { summary: 'Boot ID root cause', description: '# Why\nThe reboot.',
    author: { kind: 'ai', name: 'Dots' }, files: [{ path: 'logs/boot.txt', content: 'boot' }, { path: 'raw.bin', content: Buffer.from([0, 1, 2]).toString('base64'), encoding: 'base64' }] });
  assert.equal(entry.name, 'Boot ID root cause');
  assert.deepEqual(entry.meta?.author, { kind: 'ai', name: 'Dots' });
  assert.equal(entry.description?.text, '# Why\nThe reboot.');
  assert.deepEqual(entry.data.map(item => [item.relative, item.kind]), [['logs', 'directory'], ['logs/boot.txt', 'file'], ['raw.bin', 'file']]);
  const meta = JSON.parse(readFileSync(join(root, 'research', 'Findings.viff', 'Boot ID root cause', 'entry.json'), 'utf8'));
  assert.deepEqual(Object.keys(meta), ['version', 'created', 'author', 'summary']);

  // People's entries name the host account; a client can't claim to be a person by name.
  const person = await service.createEntry(viff.path, { summary: 'boot id ROOT cause', author: { kind: 'user', name: 'Someone else' } });
  assert.equal(person.name, 'boot id ROOT cause (2)'); assert.equal(person.meta?.author.kind, 'user'); assert.notEqual(person.meta?.author.name, 'Someone else');

  // A failure after the folder exists removes it: a file where a later path needs a folder.
  await assert.rejects(service.createEntry(viff.path, { summary: 'Broken', files: [{ path: 'a', content: '1' }, { path: 'a/b', content: '2' }] }));
  await assert.rejects(service.createEntry(viff.path, { summary: 'Reserved', files: [{ path: 'entry.json', content: '{}' }] }), /reserved/);
  assert.deepEqual(readdirSync(viff.path).sort(), ['Boot ID root cause', 'boot id ROOT cause (2)']);

  const listed = await service.read(viff.path);
  assert.equal(listed.entries.length, 2);
  assert.deepEqual((await service.list()).map(item => [item.relativePath, item.entries]), [['research/Findings.viff', 2]]);
});

test('data files are read and written with revision checks', async t => {
  const { service } = workspace(t);
  const viff = await service.create('Log');
  await service.createEntry('Log.viff', { summary: 'Run one', author: { kind: 'ai', name: 'Dots' } });
  const written = await service.writeData('Log.viff', 'Run one', 'out/result.txt', 'first', 'utf8', undefined);
  await assert.rejects(service.writeData('Log.viff', 'Run one', 'out/result.txt', 'again', 'utf8', undefined), /already exists/);
  await assert.rejects(service.writeData('Log.viff', 'Run one', 'out/result.txt', 'again', 'utf8', 'stale'), /changed/);
  const replaced = await service.writeData('Log.viff', 'Run one', 'out/result.txt', 'second', 'utf8', written.revision);
  const read = await service.readData(viff.path, 'Run one', 'out/result.txt');
  assert.deepEqual([read.encoding, read.content, read.revision], ['utf8', 'second', replaced.revision]);
  await service.writeData('Log.viff', 'Run one', 'b.bin', Buffer.from([0, 255]).toString('base64'), 'base64', undefined);
  assert.equal((await service.readData('Log.viff', 'Run one', 'b.bin')).encoding, 'base64');
  await assert.rejects(service.deleteData('Log.viff', 'Run one', 'out/result.txt', written.revision), /changed/);
  await service.deleteData('Log.viff', 'Run one', 'out/result.txt', replaced.revision);
  await assert.rejects(service.readData('Log.viff', 'Run one', 'out/result.txt'), /No such file/);
  await assert.rejects(service.entry('Log.viff', 'Missing'), /No entry/);

  const described = await service.describe('Log.viff', 'Run one', 'Details', undefined);
  await assert.rejects(service.describe('Log.viff', 'Run one', 'Other', undefined), /changed/);
  await service.describe('Log.viff', 'Run one', 'Updated', described.description!.revision);
  assert.equal((await service.entry('Log.viff', 'Run one')).description?.text, 'Updated');
});

test('links are never followed and relative viffs stay inside the workspace folder', { skip: process.platform === 'win32' && 'Creating symlinks needs elevation on Windows; this checks POSIX link handling.' }, async t => {
  const { root, service } = workspace(t);
  const outside = mkdtempSync(join(tmpdir(), 'viffs-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  mkdirSync(join(outside, 'Elsewhere.viff'));
  symlinkSync(join(outside, 'Elsewhere.viff'), join(root, 'Linked.viff'));
  await assert.rejects(service.read('Linked.viff'), /outside/);
  assert.deepEqual(await service.list(), []);

  await service.create('Inside');
  await service.createEntry('Inside.viff', { summary: 'Has a link', author: { kind: 'ai', name: 'Dots' } });
  const entry = join(root, 'Inside.viff', 'Has a link');
  writeFileSync(join(outside, 'secret.txt'), 'secret');
  symlinkSync(outside, join(entry, 'out'));
  symlinkSync(join(outside, 'secret.txt'), join(entry, 'secret.txt'));
  assert.deepEqual((await service.entry('Inside.viff', 'Has a link')).data.map(item => [item.relative, item.kind]), [['out', 'link'], ['secret.txt', 'link']]);
  await assert.rejects(service.readData('Inside.viff', 'Has a link', 'out/secret.txt'), /link/);
  await assert.rejects(service.readData('Inside.viff', 'Has a link', 'secret.txt'));
  await assert.rejects(service.writeData('Inside.viff', 'Has a link', 'out/new.txt', 'x', 'utf8', undefined), /link/);
  assert.equal(existsSync(join(outside, 'new.txt')), false);
});

test('viff window IDs keep host paths, including Windows paths seen from any browser', async () => {
  const { VIFF_START_WINDOW, viffWindowId, viffWindowPath, describeViffWindow } = await import('../apps/web/src/viffs/viff-windows.ts');
  assert.equal(viffWindowPath(VIFF_START_WINDOW), null); assert.equal(describeViffWindow(VIFF_START_WINDOW).title, 'Viff editor');
  assert.equal(viffWindowPath(viffWindowId('/home/a/Findings.viff')), '/home/a/Findings.viff');
  assert.equal(viffWindowPath('viff:'), null); assert.equal(viffWindowPath('host-file:/x'), null);
  assert.deepEqual(describeViffWindow(viffWindowId('C:\\Users\\a\\Run log.viff')), { kind: 'tool', title: 'Run log', detail: 'C:\\Users\\a\\Run log.viff' });
  assert.equal(describeViffWindow(viffWindowId('/srv/data/Notes.VIFF')).title, 'Notes');
});

test('files picked in the editor keep their paths and exact bytes, within the host limits', async () => {
  const { encodeBase64, encodeSource, localSource, fileSizeProblem, newEntryFilesProblem, uploadPath } = await import('../apps/web/src/viffs/upload.ts');
  const { decodeContent } = await import('../apps/host/viffs/service.ts');
  const { MAX_DATA_FILE, MAX_NEW_ENTRY_FILES } = await import('../packages/viffs/index.ts');
  // Larger than one encoding chunk, with every byte value, and canonical enough for the host's strict decoder.
  const bytes = Uint8Array.from({ length: 0x8000 * 2 + 3 }, (_, index) => index % 256);
  assert.deepEqual(new Uint8Array(decodeContent(await encodeBase64(new Blob([bytes])), 'base64')), bytes);
  assert.equal(await encodeBase64(new Blob([])), '');

  assert.equal(uploadPath({ name: 'run.txt', webkitRelativePath: 'logs/run.txt' }), 'logs/run.txt');
  assert.equal(uploadPath({ name: 'run.txt', webkitRelativePath: '' }), 'run.txt');
  assert.deepEqual(await encodeSource(localSource(new File(['hi'], 'a.txt'))), { path: 'a.txt', encoding: 'base64', content: 'aGk=' });

  const sized = (size: number) => ({ path: 'f', size });
  assert.equal(fileSizeProblem(sized(MAX_DATA_FILE)), null);
  assert.match(fileSizeProblem(sized(MAX_DATA_FILE + 1))!, /over 2 MiB/);
  assert.equal(newEntryFilesProblem([sized(MAX_DATA_FILE), sized(MAX_DATA_FILE), sized(MAX_DATA_FILE), sized(MAX_DATA_FILE)]), null);
  assert.match(newEntryFilesProblem([sized(MAX_DATA_FILE), sized(MAX_DATA_FILE), sized(MAX_DATA_FILE), sized(MAX_DATA_FILE), sized(1)])!, /total at most 8 MiB/);
  assert.match(newEntryFilesProblem(Array.from({ length: MAX_NEW_ENTRY_FILES + 1 }, () => sized(1)))!, /at most 200 files/);
});

test('a manually built viff: uploads, description edits and conflicts work through the routes the editor uses', async () => {
  const root = mkdtempSync(join(tmpdir(), 'viff-editor-'));
  try {
    const { encodeSource, localSource } = await import('../apps/web/src/viffs/upload.ts');
    const service = new ViffService(root), viff = await service.create('Manual', '');
    const picture = await encodeSource(localSource(new File([new Uint8Array([0, 255, 1])], 'shot.png')));
    const created = await service.createEntry(viff.path, { summary: 'First note', files: [picture] });
    assert.equal(created.meta?.author.kind, 'user');
    assert.deepEqual([...readFileSync(join(created.path, 'shot.png'))], [0, 255, 1]);

    // A folder pick and a typed text file, into the existing entry; adding never replaces.
    const nested = await encodeSource(localSource(Object.defineProperty(new File(['log'], 'run.txt'), 'webkitRelativePath', { value: 'logs/run.txt' })));
    await service.writeData(viff.path, created.name, nested.path, nested.content, nested.encoding, undefined);
    assert.equal(readFileSync(join(created.path, 'logs', 'run.txt'), 'utf8'), 'log');
    await assert.rejects(service.writeData(viff.path, created.name, 'logs/run.txt', 'other', 'utf8', undefined), /already exists/);

    // Two people open the same text: the second save is refused and the first is kept.
    await service.describe(viff.path, created.name, 'one', undefined);
    const opened = (await service.entry(viff.path, created.name)).description!;
    await service.describe(viff.path, created.name, 'two', opened.revision);
    await assert.rejects(service.describe(viff.path, created.name, 'three', opened.revision), /changed/);
    assert.equal((await service.entry(viff.path, created.name)).description?.text, 'two');
    // Starting from no description doesn't overwrite one written meanwhile, and saving empty removes it.
    const current = (await service.entry(viff.path, created.name)).description!;
    await assert.rejects(service.describe(viff.path, created.name, 'late', undefined), /changed/);
    await service.describe(viff.path, created.name, '', current.revision);
    assert.equal((await service.entry(viff.path, created.name)).description, null);

    const { revision } = await service.readData(viff.path, created.name, 'shot.png');
    await service.deleteData(viff.path, created.name, 'shot.png', revision);
    assert.equal(existsSync(join(created.path, 'shot.png')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('AI text files default to Markdown without renaming data or replacements', async () => {
  const { aiDataPath } = await import('../packages/viffs/index.ts');
  assert.equal(aiDataPath('analysis'), 'analysis.md');
  assert.equal(aiDataPath('logs/run'), 'logs/run.md');
  assert.equal(aiDataPath('logs.d\\run'), 'logs.d\\run.md');
  assert.equal(aiDataPath('page.html'), 'page.html');
  assert.equal(aiDataPath('archive.tar.gz'), 'archive.tar.gz');
  assert.equal(aiDataPath('.env'), '.env.md');
  assert.equal(aiDataPath('blob', 'base64'), 'blob');
  assert.equal(aiDataPath('LICENSE', 'utf8', 'revision'), 'LICENSE');
  assert.equal(aiDataPath(7), 7);
});

test('documents resolve images inside their entry and HTML keeps its sandbox policy first', async () => {
  const { documentKind, entryImagePath, HTML_SANDBOX, imageDataUrl, initialTarget, isImage, sameTarget, sandboxedHtml, withoutFrontMatter } = await import('../apps/web/src/viffs/documents.ts');
  assert.equal(documentKind('a/B.MD'), 'markdown'); assert.equal(documentKind('page.htm'), 'html'); assert.equal(documentKind('a.txt'), null);
  assert.equal(entryImagePath('', 'shots/a%20b.png?x=1'), 'shots/a b.png');
  assert.equal(entryImagePath('docs/report.md', '../shots/a.png'), 'shots/a.png');
  assert.equal(entryImagePath('docs/report.md', './a.png'), 'docs/a.png');
  for (const outside of ['../../secret.png', '../a.png', 'https://example.com/a.png', 'data:image/png;base64,AA', '/etc/x.png', '\\\\host\\x.png', 'C:\\x.png', 'file:///x.png', '%E0%A4%A'])
    assert.equal(entryImagePath(outside === '../a.png' ? '' : 'report.md', outside), null, outside);
  assert.equal(imageDataUrl({ relative: 'a.PNG', encoding: 'base64', content: 'AA==' }), 'data:image/png;base64,AA==');
  assert.equal(imageDataUrl({ relative: 'a.svg', encoding: 'utf8', content: '<svg/>' }), 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E');
  assert.equal(imageDataUrl({ relative: 'a.html', encoding: 'utf8', content: '<svg/>' }), null);

  const item = (relative: string, kind = 'file') => ({ relative, kind, path: relative, size: 1, modifiedAt: '' }) as never;
  const file = (relative: string) => ({ kind: 'file', relative });
  assert.deepEqual(initialTarget({ description: { text: 'x', revision: 'r' }, data: [item('report.md')] }), { kind: 'description' });
  assert.deepEqual(initialTarget({ description: null, data: [item('run.log'), item('report.md')] }), file('report.md'));
  assert.deepEqual(initialTarget({ description: null, data: [item('deep/a.md'), item('page.html')] }), file('page.html'));
  assert.deepEqual(initialTarget({ description: null, data: [item('logs', 'directory'), item('logs/a.md')] }), file('logs/a.md'));
  assert.deepEqual(initialTarget({ description: null, data: [item('run.log')] }), file('run.log'));
  assert.deepEqual(initialTarget({ description: null, data: [] }), { kind: 'description' });
  assert.ok(sameTarget(file('a') as never, file('a') as never)); assert.ok(!sameTarget(file('a') as never, file('b') as never)); assert.ok(!sameTarget({ kind: 'description' }, file('a') as never));
  assert.ok(isImage('a.PNG')); assert.ok(!isImage('a.md'));

  assert.equal(withoutFrontMatter('---\nowner: me\ntitle: x\n---\n\n# Hi'), '\n# Hi');
  assert.equal(withoutFrontMatter('---\r\nowner: me\r\n---\r\nBody'), 'Body');
  assert.equal(withoutFrontMatter('---\n\nA rule, not metadata.\n\n---\n'), '---\n\nA rule, not metadata.\n\n---\n');
  assert.equal(withoutFrontMatter('Text\n---\nowner: me\n---\n'), 'Text\n---\nowner: me\n---\n');

  const page = sandboxedHtml('<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body>x</body></html>');
  assert.ok(page.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\';'));
  // The frame must never share Viffr's origin, navigate the app or submit forms.
  for (const forbidden of ['allow-same-origin', 'allow-top-navigation', 'allow-forms']) assert.ok(!HTML_SANDBOX.includes(forbidden), forbidden);
});

test('dropped files keep their folders and are read only when sent', async () => {
  const { hostSources, localSources, MAX_DROP_FILES } = await import('../apps/web/src/viffs/drop.ts');
  const entry = (name: string, path: string, kind: string, size = 2) => ({ name, path, kind, size }) as never;

  // Host paths are opaque, here Windows ones, and the result always uses `/`.
  const reads: string[] = [];
  const api = {
    list: async (_: string, path: string) => ({ truncated: false, entries: path === 'C:\\logs' ? [entry('run.txt', 'C:\\logs\\run.txt', 'file'), entry('old', 'C:\\logs\\old', 'directory'), entry('latest', 'C:\\logs\\latest', 'symlink')] : [entry('a.txt', 'C:\\logs\\old\\a.txt', 'file')] }),
    read: async (workspace: string, path: string) => { reads.push(`${workspace} ${path}`); return 'aGk='; },
  };
  const remote = await hostSources({ workspaceId: 'remote-ws', entries: [entry('logs', 'C:\\logs', 'directory'), entry('top.md', 'C:\\top.md', 'file'), entry('fifo', 'C:\\fifo', 'special')] }, api);
  assert.deepEqual(remote.sources.map(source => source.path), ['logs/run.txt', 'logs/old/a.txt', 'top.md']);
  assert.equal(remote.skipped, 2);
  assert.deepEqual(reads, [], 'nothing is read until it is sent');
  assert.equal(await remote.sources[1]!.content(), 'aGk=');
  assert.deepEqual(reads, ['remote-ws C:\\logs\\old\\a.txt'], 'reads go to the workspace the drag came from');

  const many = Array.from({ length: MAX_DROP_FILES + 1 }, (_, index) => entry(`${index}`, `/${index}`, 'file'));
  await assert.rejects(hostSources({ workspaceId: 'w', entries: many }, api), /more than 1,000 files/);
  await assert.rejects(hostSources({ workspaceId: 'w', entries: [entry('big', '/big', 'directory')] }, { ...api, list: async () => ({ truncated: true, entries: [] }) }), /more than 1,000 files/);

  // A directory reader hands out batches until an empty one.
  const fileEntry = (name: string) => ({ name, isFile: true, isDirectory: false, file: (done: (file: File) => void) => done(new File(['hi'], name)) });
  const folder = (name: string, children: unknown[]) => ({ name, isFile: false, isDirectory: true, createReader() { const batches = [children.slice(0, 1), children.slice(1), []]; return { readEntries: (done: (batch: unknown[]) => void) => done(batches.shift()!) }; } });
  const local = await localSources([folder('shots', [fileEntry('a.png'), folder('old', [fileEntry('b.png')]), folder('empty', [])]), new File(['x'], 'page-image.png')] as never);
  assert.deepEqual(local.sources.map(source => source.path), ['shots/a.png', 'shots/old/b.png', 'page-image.png']);
  assert.equal(await local.sources[0]!.content(), 'aGk=');
});

test('only drags from Viffr file browsers are accepted', async () => {
  const { carriesFileDrag, readFileDrag, writeFileDrag } = await import('../apps/web/src/files/file-drag.ts');
  const data = new Map<string, string>();
  const transfer = { effectAllowed: 'all', setData: (type: string, value: string) => { data.set(type, value); }, getData: (type: string) => data.get(type) ?? '', types: [] as string[] };
  writeFileDrag(transfer as never, 'remote-ws', [{ path: '/a.txt', name: 'a.txt', kind: 'file', size: 1 }]);
  transfer.types = [...data.keys()];
  assert.equal(transfer.effectAllowed, 'copy');
  assert.ok(carriesFileDrag(transfer));
  assert.equal(data.get('text/plain'), '/a.txt');
  assert.deepEqual(readFileDrag(transfer), { workspaceId: 'remote-ws', entries: [{ path: '/a.txt', name: 'a.txt', kind: 'file', size: 1 }] });
  // Another page can use the same type and name any path, but can't know the key.
  data.set('application/x-viffr-files', JSON.stringify({ key: 'guess', workspaceId: 'w', entries: [{ path: '/home/me/.ssh/id_rsa', name: 'id_rsa', kind: 'file', size: 1 }] }));
  assert.equal(readFileDrag(transfer), null);
  data.set('application/x-viffr-files', 'not json');
  assert.equal(readFileDrag(transfer), null);
});

test('a drop asks only for an operation the source offers', async () => {
  const { acceptDrop } = await import('../apps/web/src/viffs/drop.ts');
  const effect = (effectAllowed: DataTransfer['effectAllowed']) => { const transfer: Pick<DataTransfer, 'effectAllowed' | 'dropEffect'> = { effectAllowed, dropEffect: 'none' }; acceptDrop(transfer); return transfer.dropEffect; };
  for (const allowed of ['all', 'uninitialized', 'copy', 'copyMove', 'copyLink'] as const) assert.equal(effect(allowed), 'copy');
  for (const allowed of ['move', 'linkMove'] as const) assert.equal(effect(allowed), 'move');
  assert.equal(effect('link'), 'link');
  assert.equal(effect('none'), 'none');
});

test('viff paths stay relative when the workspace is reached through a directory alias', async t => {
  const { root } = workspace(t);
  const actual = join(root, 'actual'), alias = join(root, 'alias');
  mkdirSync(actual);
  symlinkSync(actual, alias, 'junction');
  const service = new ViffService(alias);
  const created = await service.create('Findings');
  assert.equal(created.relativePath, 'Findings.viff');
  assert.equal((await service.read('Findings.viff')).relativePath, 'Findings.viff');
});
