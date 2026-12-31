import test from 'node:test';
import assert from 'node:assert/strict';
import { nextUntitledName, parseUntitledWindowId, untitledWindowId } from '../apps/web/src/files/untitled.ts';
import { FileHandlerRegistry } from '../packages/file-handlers/index.ts';

test('untitled windows carry their editor and name, including names with separators and colons', () => {
  const document = { id: '0f6a-11', handlerId: 'markdown', name: 'Plan: v2/notes.md' };
  assert.deepEqual(parseUntitledWindowId(untitledWindowId(document)), document);
  for (const id of ['host-file:/x', 'untitled:bad id:markdown:x', 'untitled:a:Markdown:x', 'untitled:a:markdown:%E0%A4%A']) assert.equal(parseUntitledWindowId(id), null);
});
test('new documents are numbered after the untitled documents already open', () => {
  const open = (name: string) => untitledWindowId({ id: name.length.toString(), handlerId: 'text', name });
  assert.equal(nextUntitledName([], 'untitled.md'), 'Untitled-1.md');
  assert.equal(nextUntitledName([open('Untitled-1.md'), open('Untitled-3.txt'), 'host-file:/Untitled-2.md'], 'untitled.txt'), 'Untitled-2.txt');
  assert.equal(nextUntitledName([open('Untitled-1.md')], 'untitled'), 'Untitled-2');
});
test('only editors that can edit and declare a new-file template are offered under New', () => {
  const registry = new FileHandlerRegistry<string>(), load = async () => 'view';
  registry.register({ id: 'markdown', title: 'Markdown', matches: [{ extension: '.md' }], priority: 1, capabilities: ['view', 'edit'], creates: { title: 'Markdown file', name: 'untitled.md', mime: 'text/markdown' }, load });
  registry.register({ id: 'hex', title: 'Hex', matches: [{}], priority: 0, capabilities: ['view'], creates: { title: 'Binary', name: 'untitled.bin', mime: 'application/octet-stream' }, load });
  registry.register({ id: 'text', title: 'Text', matches: [{ kind: 'text' }], priority: 0, capabilities: ['view', 'edit'], load });
  assert.deepEqual(registry.creators().map(handler => handler.id), ['markdown']);
  assert.equal(registry.get('markdown')?.creates?.name, 'untitled.md');
});
