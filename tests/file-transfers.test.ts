import test from 'node:test';
import assert from 'node:assert/strict';
import headless from '@xterm/headless';
import type { Terminal } from '@xterm/xterm';
import { browserTransfer, byteRange } from '../apps/host/files/transfer.ts';
import { debatePickerLabel, fileLinks, pathAt, sessionLinks, sessionPath, sessionViff, terminalLinkPath } from '../apps/web/src/sessions/terminal-files.ts';
import { downloadCandidates } from '../apps/web/src/files/session-downloads.ts';
import { mediaType, type DirectoryListing } from '../packages/files/index.ts';
import { linkedFile, privateFileLink } from '../apps/web/src/files/file-link.ts';

test('private file pages round-trip workspace-relative paths without exposing host paths in requests', () => {
  const base = 'https://viffr.example';
  const path = 'Demo/Film #1 + 50% (A).mp4';
  for (const workspaceId of ['studio', 'remote:machine:host:project']) {
    const url = new URL(privateFileLink(workspaceId, path), base);
    assert.deepEqual(linkedFile(url), { workspaceId, path });
    assert.ok(!url.search.includes('Demo'));
  }
  for (const invalid of ['/absolute', 'C:/outside', '../outside', 'folder/../outside', '\\\\host\\share', 'a\0b', '']) {
    assert.equal(linkedFile(new URL(privateFileLink('studio', invalid), base)), undefined);
  }
  assert.equal(linkedFile(new URL('/?file=remote:machine#file.mp4', base)), undefined);
  assert.equal(linkedFile(new URL('/?file=studio#%XX', base)), undefined);
});

test('only private links for the current terminal workspace open in place', () => {
  const scope = { origin: 'https://viffr.example', workspaceId: 'remote:machine:host:project' };
  const path = 'Demo/Take 1 #2 %20.mp3';
  const url = scope.origin + privateFileLink(scope.workspaceId, path);
  assert.equal(sessionPath(url, scope), path);
  assert.deepEqual(fileLinks('Listen: ' + url + '\n[Watch](' + url + ')', scope).map(link => link.path), [path, path]);
  for (const other of [url.replace('viffr.example', 'viffr.example.org'), url.replace('https:', 'http:'),
    url.replace('/?', '/other?'), scope.origin + privateFileLink('other', path),
    scope.origin + privateFileLink(scope.workspaceId, '../outside.mp3'), url + '%XX']) {
    assert.equal(sessionPath(other, scope), undefined);
    assert.deepEqual(fileLinks(other, scope), []);
  }
});

test('only exact, opaque media and download routes use native browser requests', () => {
  const path = '/api/files/transfer/' + 'b'.repeat(64) + '/play';
  assert.ok(browserTransfer('GET', path));
  assert.ok(browserTransfer('HEAD', '/api/connections/m-1/host/h_2' + path.replace('play', 'download')));
  for (const name of ['/api/files/read', '/api/files/prepare', path + '?path=file', path + '/../read', path.replace('play', 'html')])
    assert.equal(browserTransfer('GET', name), false);
  assert.equal(browserTransfer('POST', path), false);
  assert.equal(mediaType('my.video.MP4'), 'video/mp4');
  assert.equal(mediaType('my.video.mp4.html'), undefined);
});

test('media range probes, suffixes and unsatisfiable ranges', () => {
  assert.deepEqual(byteRange('bytes=0-1', 100), { start: 0, end: 1 });
  assert.deepEqual(byteRange('bytes=98-', 100), { start: 98, end: 99 });
  assert.deepEqual(byteRange('bytes=95-110', 100), { start: 95, end: 99 });
  assert.deepEqual(byteRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(byteRange(undefined, 0), { start: 0, end: -1 });
  for (const invalid of ['bytes=100-', 'bytes=-0', 'bytes=3-2', 'bytes=0-1,2-3', 'bytes=-', 'none'])
    assert.equal(byteRange(invalid, 100), null);
});

test('local session links support native paths, encoded markdown and file URIs', () => {
  const text = 'See [movie](./Demo/Film%20A.mp4), /tmp/output.zip. "C:\\two words\\cover.png" file:///tmp/notes.srt\nhttps://example.org/no.zip';
  assert.deepEqual(fileLinks(text).map(l => l.path), ['./Demo/Film A.mp4', '/tmp/output.zip', 'C:\\two words\\cover.png', '/tmp/notes.srt']);
  for (const bad of ['javascript:alert(1)', 'file://other/share/a.txt', 'https://example.org', 'file:///x%00x', '\\\\server\\file']) assert.equal(sessionPath(bad), undefined);
});

test('terminal taps resolve across soft wraps and wide glyphs without reading concealed cells', async () => {
  const term = new headless.Terminal({ cols: 15, rows: 6, allowProposedApi: true });
  try {
    await new Promise<void>(resolve => term.write('界 [Movie](./Demo/Viffr.mp4)\r\n\x1b[8msecret.mp4\x1b[0m', resolve));
    const screen = term as unknown as Terminal;
    assert.equal(pathAt(screen, 0, 0), undefined);
    assert.equal(pathAt(screen, 4, 0), './Demo/Viffr.mp4');
    assert.equal(pathAt(screen, 3, 1), './Demo/Viffr.mp4');
    assert.equal(pathAt(screen, 3, 2), undefined);
  } finally { term.dispose(); }
});

test('Viff links decode spaces and parentheses while remaining inside the workspace', () => {
  const [link] = fileLinks('[Open debate in Viffr](./Debate%20-%20test%20%282%29.viff)');
  assert.equal(sessionViff(link!.path), 'Debate - test (2).viff');
  for (const path of ['../other.viff', '/outside.viff', 'C:\\outside.viff', '\\\\host\\dir\\other.viff', 'a/../b.viff', 'readme.md'])
    assert.equal(sessionViff(path), undefined);
});

test('underlined Codex debate labels and older links remain actionable without Markdown or OSC 8', async () => {
  const name = 'Debate - Viffr debate tool improvements.viff';
  const reply = 'Saved.\n\n' + name;
  assert.deepEqual(sessionLinks(reply).map(link => link.path), [name]);
  assert.deepEqual(sessionLinks('Saved.\n\nOpen debate in Viffr').map(link => link.path), [debatePickerLabel]);
  assert.deepEqual(sessionLinks('Do not Open debate in Viffr now'), []);
  assert.deepEqual(sessionLinks('[Open debate in Viffr](https://example.org)').map(link => link.path), []);
  const term = new headless.Terminal({ cols: 32, rows: 8, allowProposedApi: true });
  try {
    const screen = term as unknown as Terminal;
    await new Promise<void>(resolve => term.write('  \x1b[38;2;137;180;250;4mOpen debate in Viffr\x1b[m\r\n\r\n  Debate - Viffr debate tool\r\n  improvements.viff', resolve));
    assert.equal(pathAt(screen, 8, 0), debatePickerLabel);
    assert.equal(pathAt(screen, 2, 1), undefined);
    assert.equal(pathAt(screen, 12, 2), name);
    assert.equal(pathAt(screen, 6, 3), name);
  } finally { term.dispose(); }
});

test('live Codex file hyperlinks use only a matching visible workspace debate name', async () => {
  const term = new headless.Terminal({ cols: 58, rows: 3, allowProposedApi: true });
  try {
    const scope = { origin: 'https://viffr.example', workspaceId: 'remote:machine:host:project' };
    const name = 'Debate - Viffr debate tool improvements.viff';
    const uri = 'file://machine/home/user/stocks/' + encodeURIComponent(name);
    const screen = term as unknown as Terminal;
    await new Promise<void>(resolve => term.write('before\r\nbefore\r\n  • \x1b]8;;' + uri + '\x07' + name + '\x1b]8;;\x07\r\n  Open debate in Viffr\r\n', resolve));
    const clicked = (uri: string, y = 3) => terminalLinkPath(screen, uri, { start: { x: 5, y }, end: { x: 4 + name.length, y } }, scope);
    assert.ok(term.buffer.active.viewportY > 0);
    assert.equal(clicked(uri), name);
    assert.equal(clicked(uri.replace('machine/home/user', '/C:/Users/user')), name);
    assert.equal(clicked(uri, 4), debatePickerLabel);
    assert.equal(clicked(uri.replace('Viffr', 'Another')), undefined);
    assert.equal(clicked(uri.replace('Viffr', 'other%2FViffr')), undefined);
    assert.equal(clicked(uri + '#other'), undefined);
    assert.equal(clicked('file://machine/home/user/other.txt'), undefined);
    assert.equal(clicked('file:///home/user/other.txt'), '/home/user/other.txt');
    assert.equal(clicked(scope.origin + privateFileLink(scope.workspaceId, name)), name);
  } finally { term.dispose(); }
});

test('session downloads recover workspace links and recent files without following arbitrary hosts', () => {
  const root = 'C:\\Work\\Viffr';
  const file = (name: string, modifiedAt: string) => ({ kind: 'file' as const, name, path: root + '\\' + name, modifiedAt, size: 100 });
  const listing: DirectoryListing = { path: root, root, scope: 'C:\\', parent: 'C:\\Work', truncated: false, entries: [
    file('old.txt', '2026-05-01'), file('viffr-cloudflare-dns.txt', '2026-05-02'), file('.env', '2026-05-03'),
    { ...file('locked.txt', ''), unavailable: 'locked' }, { ...file('folder.txt', ''), kind: 'directory' },
    { ...file('shortcut.txt', ''), kind: 'symlink' },
  ] };
  const links = ['file://machine/C:/Work/Viffr/Exports/Sales%20report.pdf', 'file://machine/C:/Work/Viffr2/other.txt',
    'file://machine/C:/Work/Viffr/../outside.txt', 'file://machine/C:/Work/Viffr/%5C%5Cother%5Cshare.txt',
    'file://machine/C:/Work/Viffr/Exports/Sales%20report.pdf?token=1', 'file://other/share/report.pdf'];
  assert.deepEqual(downloadCandidates(links, listing).paths,
    ['Exports/Sales report.pdf', 'viffr-cloudflare-dns.txt', 'old.txt']);
  assert.deepEqual(downloadCandidates([...links, 'project/report.txt']).paths, ['project/report.txt']);
  const direct = downloadCandidates(['old.txt', 'old.txt'], listing);
  assert.deepEqual([...direct.session], ['old.txt']);
  assert.deepEqual(direct.paths, ['old.txt', 'viffr-cloudflare-dns.txt']);
  const noisy = downloadCandidates(Array.from({length:100}, (_, i) => 'missing' + i + '.txt'), listing);
  assert.equal(noisy.paths.length, 100);
  assert.ok(noisy.paths.includes('viffr-cloudflare-dns.txt'));
});
