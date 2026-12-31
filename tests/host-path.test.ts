import test from 'node:test';
import assert from 'node:assert/strict';
import { hostPathName, hostFileParent, hostPathRelative, hostPathJoin, hostPathBreadcrumbs } from '../packages/files/index.ts';

test('remote drive and UNC breadcrumbs keep absolute host paths regardless of browser OS', () => {
  assert.deepEqual(hostPathBreadcrumbs('C:\\', 'C:\\Users\\Ada\\notes'), [
    { name: 'Users', path: 'C:\\Users' }, { name: 'Ada', path: 'C:\\Users\\Ada' }, { name: 'notes', path: 'C:\\Users\\Ada\\notes' },
  ]);
  assert.deepEqual(hostPathBreadcrumbs('\\\\server\\share\\', '\\\\server\\share\\folder\\notes'), [
    { name: 'folder', path: '\\\\server\\share\\folder' }, { name: 'notes', path: '\\\\server\\share\\folder\\notes' },
  ]);
  assert.deepEqual(hostPathBreadcrumbs('D:/', 'D:/work/file'), [{ name: 'work', path: 'D:/work' }, { name: 'file', path: 'D:/work/file' }]);
  assert.deepEqual(hostPathBreadcrumbs('C:\\work', 'D:\\work\\file'), []);
});

test('renamed directories and unsaved checks match complete path components, including Windows separators', () => {
  assert.equal(hostPathRelative('C:\\work', 'C:\\work\\folder\\file'), 'folder/file');
  assert.equal(hostPathRelative('C:\\work', 'C:/work/folder/file'), 'folder/file');
  assert.equal(hostPathRelative('C:\\work', 'C:\\workspace\\file'), null);
  assert.equal(hostPathRelative('/work', '/workspace/file'), null);
  assert.equal(hostPathRelative('/work', '/work'), '');
  assert.equal(hostPathRelative('C:\\work', 'C:\\Work\\file'), null, 'Do not assume a case-insensitive volume');
  assert.equal(hostPathJoin('D:\\moved', 'folder/file'), 'D:\\moved\\folder\\file');
});

test('POSIX backslashes stay in filenames and root breadcrumbs remain absolute', () => {
  assert.equal(hostPathName('/work/a\\b.txt'), 'a\\b.txt');
  assert.equal(hostPathName('C:\\work\\file.txt'), 'file.txt');
  assert.equal(hostFileParent('C:\\file.txt'), 'C:\\');
  assert.equal(hostFileParent('\\\\server\\share\\file.txt'), '\\\\server\\share\\');
  assert.equal(hostFileParent('/work/a\\b.txt'), '/work/');
  assert.equal(hostPathRelative('/work/a\\b', '/work/a\\b/file'), 'file');
  assert.equal(hostPathRelative('/work/a', '/work/a\\b/file'), null);
  assert.deepEqual(hostPathBreadcrumbs('/', '/work/a\\b'), [{ name: 'work', path: '/work' }, { name: 'a\\b', path: '/work/a\\b' }]);
  assert.equal(hostPathJoin('/', 'file'), '/file');
});
