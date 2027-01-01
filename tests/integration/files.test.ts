import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { join, parse } from "node:path";
import { tmpdir } from "node:os";
import { WorkspaceFiles } from "../../apps/host/files/service.ts";
import { FileTransfers } from '../../apps/host/files/transfer.ts';
import { receiveAttachment } from '../../apps/host/files/attachment.ts';
import { FileLibraries } from "../../apps/host/files/library.ts";
async function fixture(t: TestContext) {
  const temp = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "workspace-files-")));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const dataRoot = join(temp, "host"), root = join(dataRoot, "workspaces", "project"), external = join(temp, "external");
  await fs.mkdir(root, { recursive: true }); await fs.mkdir(external);
  const files = new WorkspaceFiles(dataRoot, "workspace-1", root);
  return { temp, dataRoot, root, external, files };
}
test('attachments preserve bytes, isolate duplicate names and reject links and incomplete data', async t => {
  const { dataRoot, root, external } = await fixture(t);
  const stream = async function* () { yield Buffer.from([0, 255]); yield Buffer.from([3]); };
  const receive = (name: string, size = '3') => receiveAttachment(dataRoot, new URLSearchParams({ name, size }), stream());
  await assert.rejects(receive('../file.png'), /slashes/);
  await assert.rejects(receive('big.bin', '52428801'), /50 MiB/);
  await assert.rejects(receive('file', '2'), /exceeded/);
  await assert.rejects(receive('file', '4'), /Incomplete/);
  assert.equal((await fs.readdir(dataRoot)).some(entry => entry.startsWith('.attachment-')), false);
  const upload = await receive('My "photo" $(TEST).jpg');
  try {
    const a = await upload.save(root), b = await upload.save(root);
    assert.notEqual(a.path, b.path);
    assert.deepEqual(await fs.readFile(a.path), Buffer.from([0, 255, 3]));
    assert.match(a.path, /Attachments[/\\][\w-]+\.jpg$/);
    await fs.rename(join(root, 'Attachments'), join(root, 'saved'));
    await fs.symlink(external, join(root, 'Attachments'), 'junction');
    await assert.rejects(upload.save(root), /regular folder/);
    assert.deepEqual(await fs.readdir(external), []);
  } finally { await upload.discard(); }
});

test('session files list only readable regular files, preserving terminal order and checking again on reopen', async t => {
  const { files, root, external } = await fixture(t);
  const attachment = join('Attachments', 'viffr-cloudflare.txt');
  await fs.mkdir(join(root, 'Attachments'));
  await fs.writeFile(join(root, attachment), 'records');
  await fs.writeFile(join(root, 'empty.txt'), '');
  await fs.writeFile(join(external, 'outside.txt'), 'data');
  await fs.symlink(external, join(root, 'linked'), 'junction');
  const candidates = ['_openai-site-verification.viffr.com', 'domains.chatgpt.site', 'www.viffr.com', 'viffr.com',
    'Attachments', 'missing.txt', attachment, join(root, attachment), 'empty.txt', root,
    join('linked', 'outside.txt'), join('..', '..', '..', 'external', 'outside.txt'), join(external, 'outside.txt')];
  assert.deepEqual(await files.sessionFiles(candidates), { paths: [attachment, 'empty.txt', join(external, 'outside.txt')] });
  assert.deepEqual(files.library().recent, []);
  await fs.unlink(join(root, attachment));
  await fs.writeFile(join(root, 'viffr.com'), 'a real file with a domain-like name');
  assert.deepEqual(await files.sessionFiles(candidates), { paths: ['viffr.com', 'empty.txt', join(external, 'outside.txt')] });
  await assert.rejects(files.sessionFiles(Array(101).fill('empty.txt')), /100/);
});

test('downloads and playback accept large regular files and limit relative links to the workspace', async t => {
  const { files, root, external } = await fixture(t);
  const movie = join(root, 'movie.MP4');
  await fs.writeFile(movie, Buffer.alloc(3 * 1024 * 1024));
  const transfers = new FileTransfers();
  const file = await transfers.prepare('workspace-1', files, './movie.MP4');
  assert.equal(file.media, 'video/mp4');
  assert.equal(file.size, 3 * 1024 * 1024);
  assert.equal((await files.open(movie)).writable, false);
  await assert.rejects(files.read(movie), /2 MiB/);
  await assert.rejects(transfers.prepare('workspace-1', files, root), /regular files/);
  await fs.writeFile(join(external, 'outside.txt'), 'data');
  await assert.rejects(transfers.prepare('workspace-1', files, '../../../external/outside.txt'), /workspace/);
  assert.equal((await transfers.prepare('workspace-1', files, join(external, 'outside.txt'))).size, 4);
});
test("real file and folder creation, rename, copy, move, and confirmed deletion", async t => {
  const { files, root } = await fixture(t);
  await files.create(root, "notes", "directory"); await files.create(root, "hello.md", "file");
  const original = join(root, "hello.md");
  assert.deepEqual((await files.list()).entries.map(e => e.name).sort(), ["hello.md", "notes"]);
  const renamed = (await files.transfer(original, root, "renamed.md", true)).path;
  await files.transfer(renamed, join(root, "notes"), "copy.md", false);
  assert.equal(await fs.readFile(join(root, "notes/copy.md"), "utf8"), "");
  await assert.rejects(files.remove(renamed, "wrong"), /Confirm/);
  assert.equal((await fs.stat(renamed)).isFile(), true);
  await files.remove(renamed, renamed);
  await assert.rejects(fs.stat(renamed), { code: "ENOENT" });
});
test("existing destinations, traversal, moving into self and root deletion are rejected", async t => {
  const { files, root } = await fixture(t);
  await files.create(root, "folder", "directory"); await files.create(root, "a", "file"); await files.create(root, "b", "file");
  await fs.writeFile(join(root, "b"), "keep");
  await assert.rejects(files.transfer(join(root, "a"), root, "b", true), /already exists/);
  await assert.rejects(files.transfer(join(root, "folder"), join(root, "folder"), "nested", false), /itself/);
  await assert.rejects(files.create(root, "../escape", "file"), /name/);
  await assert.rejects(files.remove(root, root), /roots/);
  assert.equal(await fs.readFile(join(root, "b"), "utf8"), "keep");
});
test("external files work without bookmarks and removing a shortcut does not revoke access", async t => {
  const { files, root, external, dataRoot } = await fixture(t);
  const path = join(external, "outside.txt"); await fs.writeFile(path, "outside");
  assert.equal((await files.read(path)).file.path, path);
  assert.equal((await files.list(external)).entries[0]?.name, "outside.txt");
  await files.bookmark(external); await files.open(path);
  const fresh = new WorkspaceFiles(dataRoot, "workspace-1", root);
  assert.equal(fresh.library().recent[0]?.path, path);
  assert.equal((await fresh.read(path)).file.name, "outside.txt");
  assert.deepEqual(new WorkspaceFiles(dataRoot, "workspace-2", root).library().bookmarks, []);
  fresh.unbookmark(external);
  assert.equal((await fresh.read(path)).file.path, path);
});
test("folder links can be navigated and deleting a link preserves its target", async t => {
  const { files, root, external } = await fixture(t);
  await fs.writeFile(join(external, "keep"), "safe"); await fs.symlink(external, join(root, "link"));
  assert.equal((await files.list()).entries[0]?.kind, "symlink");
  assert.equal((await files.list()).entries[0]?.targetKind, "directory");
  assert.equal((await files.list(join(root, "link"))).path, external);
  assert.equal((await files.read(join(root, "link/keep"))).file.path, join(external, "keep"));
  await files.remove(join(root, "link"), join(root, "link"));
  assert.equal(await fs.readFile(join(external, "keep"), "utf8"), "safe");
});
test("host folders are visible while destructive operations on active service roots remain protected", async t => {
  const { files, dataRoot, temp, root } = await fixture(t);
  await fs.writeFile(join(dataRoot, "host.token"), "private");
  assert.ok((await files.list(dataRoot)).entries.some(e => e.name === "host.token"));
  assert.equal((await files.read(join(dataRoot, "host.token"))).content, Buffer.from("private").toString("base64"));
  await assert.rejects(files.remove(temp, temp), /roots/);
  await assert.rejects(files.transfer(dataRoot, root, "copied-host", false), /itself/);
});
test("workspace and host roots remain protected when configured through a directory alias", async t => {
  const { temp, root, dataRoot, external } = await fixture(t);
  const alias = join(temp, "alias"); await fs.symlink(temp, alias);
  const files = new WorkspaceFiles(join(alias, "host"), "workspace-1", join(alias, "host/workspaces/project"));
  const marker = join(root, "keep.txt"); await fs.writeFile(marker, "preserved");
  assert.equal((await files.list()).path, root);
  await assert.rejects(files.remove(root, root), /roots/);
  await assert.rejects(files.remove(dataRoot, dataRoot), /roots/);
  await assert.rejects(files.transfer(root, external, "moved-root", true), /roots/);
  assert.equal(await fs.readFile(marker, "utf8"), "preserved");
});
test("navigation goes above the workspace up to the filesystem root", async t => {
  const { files, root, dataRoot } = await fixture(t);
  assert.equal((await files.list()).path, root);
  const volumeRoot = parse(root).root;
  assert.equal((await files.list(dataRoot)).scope, volumeRoot);
  const top = await files.list(volumeRoot);
  assert.equal(top.path, volumeRoot); assert.equal(top.scope, volumeRoot);
});
test("unbookmarked external folders support creation, transfers and deletion", async t => {
  const { files, root, external } = await fixture(t);
  const created = await files.create(external, "external.txt", "file");
  await files.transfer(created.path, root, "copied.txt", false);
  await files.transfer(created.path, external, "renamed.txt", true);
  await files.remove(join(external, "renamed.txt"), join(external, "renamed.txt"));
  assert.equal((await fs.stat(join(root, "copied.txt"))).isFile(), true);
  assert.deepEqual(files.library().bookmarks, []);
});
test("file symlinks open and save their targets without replacing the link", async t => {
  const { files, root, external } = await fixture(t);
  const target = join(external, "target.txt"), link = join(root, "alias.txt");
  await fs.writeFile(target, "original"); await fs.symlink(target, link);
  const initial = await files.open(link);
  assert.equal(initial.path, target);
  assert.equal((await files.list()).entries[0]?.targetKind, "file");
  await files.write(link, Buffer.from("updated").toString("base64"), initial.revision);
  assert.equal((await fs.lstat(link)).isSymbolicLink(), true);
  assert.equal(await fs.readFile(target, "utf8"), "updated");
});
test("operating system folder permissions still apply", async t => {
  if (process.getuid?.() === 0) { t.skip("Root bypasses ordinary directory permissions"); return; }
  const { files, external } = await fixture(t);
  if (process.platform === 'win32') {
    const exec = promisify(execFile);
    await exec('icacls.exe', [external, '/deny', '*S-1-1-0:(RX)']);
    try {
      const result = await files.list(external).then(() => 'listed', (error: NodeJS.ErrnoException) => error.code ?? error.message);
      if (!['EACCES', 'EPERM'].includes(result)) {
        // Record whether the rule is missing or this account holds a privilege that bypasses it.
        const [rules, account] = await Promise.all([exec('icacls.exe', [external]), exec(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe'), ['/priv'])]);
        assert.fail(`Denied folder returned ${result} on Node ${process.version}.\n${rules.stdout}\n${account.stdout}`);
      }
    }
    finally { await exec('icacls.exe', [external, '/remove:d', '*S-1-1-0']); }
    return;
  }
  await fs.chmod(external, 0);
  try { await assert.rejects(files.list(external), { code: "EACCES" }); }
  finally { await fs.chmod(external, 0o700); }
});
test("saving detects external changes and preserves the disk version", async t => {
  const { files, root } = await fixture(t); const path = join(root, "test.txt");
  await fs.writeFile(path, "original"); const initial = (await files.read(path)).file;
  const updated = await files.write(path, Buffer.from("saved").toString("base64"), initial.revision);
  assert.equal(await fs.readFile(path, "utf8"), "saved"); assert.notEqual(updated.revision, initial.revision);
  await fs.writeFile(path, "external edit");
  await assert.rejects(files.write(path, Buffer.from("stale edit").toString("base64"), updated.revision), /changed/);
  assert.equal(await fs.readFile(path, "utf8"), "external edit");
});
test("binary detection, size limits and history updates apply only to successful explicit opens", async t => {
  const { files, root } = await fixture(t);
  const bin = join(root, "binary.bin"); await fs.writeFile(bin, Buffer.from([0,255,1]));
  const read = await files.read(bin); assert.equal(read.file.kind, "binary"); assert.equal(read.file.writable, false);
  assert.equal(files.library().recent.length, 0);
  await files.open(bin); assert.equal(files.library().recent.length, 1);
  const big = join(root, "large"); await fs.writeFile(big, Buffer.alloc(2 * 1024 * 1024 + 1));
  await assert.rejects(files.open(big), /2 MiB/); assert.equal(files.library().recent.length, 1);
});
test("history follows renamed folders and prunes deletions, preferences persist", async t => {
  const { files, root, dataRoot } = await fixture(t);
  await fs.mkdir(join(root, "before")); await fs.writeFile(join(root, "before/a.md"), "hi"); await files.open(join(root, "before/a.md"));
  await files.bookmark(join(root, "before/a.md"));
  await files.transfer(join(root, "before"), root, "after", true);
  assert.equal(files.library().recent[0]?.path, join(root, "after/a.md"));
  assert.equal(files.library().bookmarks[0]?.path, join(root, "after/a.md"));
  files.preferences({ view: "icons", historyLimit: 10, showHidden: true });
  assert.equal(new FileLibraries(dataRoot).load("workspace-1").preferences.view, "icons");
  await files.remove(join(root, "after"), join(root, "after")); assert.deepEqual(files.library().recent, []);
  assert.deepEqual(files.library().bookmarks, []);
});
test("corrupt file libraries fail visibly and are not overwritten", async t => {
  const { files, dataRoot, root } = await fixture(t);
  await fs.mkdir(join(dataRoot, "file-state")); const path = join(dataRoot, "file-state/workspace-1.json");
  await fs.writeFile(path, '{"version":99}');
  assert.throws(() => files.preferences({ view: "list", historyLimit: 20, showHidden: false }), /invalid/);
  assert.equal(await fs.readFile(path, "utf8"), '{"version":99}');
  await fs.writeFile(path, "null");
  assert.throws(() => files.clearHistory(), /invalid/);
  assert.equal(await fs.readFile(path, "utf8"), "null");
  const original = join(root, "preserved.txt"); await fs.writeFile(original, "keep");
  await assert.rejects(files.transfer(original, root, "renamed.txt", true), /invalid/);
  await assert.rejects(files.remove(original, original), /invalid/);
  assert.equal(await fs.readFile(original, "utf8"), "keep");
});
test("large supported saves are bounded and can be read back without truncation", async t => {
  const { files, root } = await fixture(t); const path = join(root, "large.txt");
  await fs.writeFile(path, "small"); const { file } = await files.read(path);
  const content = Buffer.alloc(2 * 1024 * 1024, 97).toString("base64");
  await files.write(path, content, file.revision);
  assert.equal((await files.read(path)).content, content);
});
