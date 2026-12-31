import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { associatedApp, defaultAppSettings, fileExtension, parseAppSettings } from '../packages/apps/index.ts';
import { appRules } from '../apps/web/src/apps/rules.ts';
import { FileHandlerRegistry } from '../packages/file-handlers/index.ts';
import { buttonOrder, moveButton, showsButton, terminalButtons, toggleButton, withOrder } from '../apps/web/src/sessions/terminal-buttons.ts';
import { AppSettingsStore } from '../apps/host/app-settings.ts';

const apps = [{ id: 'terminal' }, { id: 'text', grouped: true, opensFiles: true }, { id: 'markdown', grouped: true, opensFiles: true }, { id: 'hex', grouped: true, opensFiles: true }];
const handlers = new FileHandlerRegistry<null>();
handlers.register({ id: 'text', title: 'Text', matches: [{ kind: 'text' }], priority: 10, capabilities: ['view', 'edit'], load: async () => null });
handlers.register({ id: 'markdown', title: 'Markdown', matches: [{ extension: '.md', kind: 'text' }, { mime: 'text/markdown', kind: 'text' }], priority: 20, capabilities: ['view', 'edit'], load: async () => null });
handlers.register({ id: 'hex', title: 'Hex', matches: [{}], priority: 0, capabilities: ['view'], load: async () => null });
const forName = (name: string) => handlers.forName(name).map(handler => handler.id);
const settings = (change: Partial<ReturnType<typeof defaultAppSettings>>) => ({ ...defaultAppSettings(), ...change });

test('file extensions are normalized and compared without case; the longest association wins', () => {
  assert.equal(fileExtension('MD'), '.md');
  assert.equal(fileExtension('*.Tar.GZ'), '.tar.gz');
  for (const bad of ['', '.', 'a b', '../x', '.a/b', 'x'.repeat(30)]) assert.throws(() => fileExtension(bad), /file extension/);
  const associations = { '.gz': 'hex', '.tar.gz': 'text' };
  assert.equal(associatedApp('Backup.TAR.GZ', associations), 'text');
  assert.equal(associatedApp('log.gz', associations), 'hex');
  assert.equal(associatedApp('.gz', associations), undefined);
  assert.equal(associatedApp('C:\\data\\notes.md', { '.md': 'markdown' }), 'markdown');
});
test('settings keep unknown apps, and reject malformed preferences and associations', () => {
  const parsed = parseAppSettings({ version: 1, revision: 2, apps: { future: { enabled: false }, text: { grouped: false } }, associations: { '.log': 'text' } });
  assert.deepEqual(parsed.apps, { future: { enabled: false }, text: { grouped: false } });
  for (const bad of [{ apps: { text: { enabled: 'no' } } }, { apps: { text: { grouped: 'yes' } } }, { apps: { text: { color: 1 } } }, { apps: { 'Bad ID': {} } }, { associations: { '.LOG': 'text' } }, { associations: { log: 'text' } }, { associations: { '.log': 'Bad' } }]) {
    assert.throws(() => parseAppSettings({ version: 1, revision: 0, apps: {}, associations: {}, ...bad }), /Invalid|file extension/);
  }
});
test('terminal buttons show by default except Commit & push, and only it presses Enter, chosen separately for AI sessions and plain terminals', () => {
  assert.deepEqual(terminalButtons.filter(({ id }) => !showsButton(undefined, 'ai', id)).map(({ id }) => id), ['dictate-enter', 'files-enter', 'commit']);
  const choices = toggleButton(toggleButton(undefined, 'ai', 'escape', false), 'ai', 'commit', true);
  assert.deepEqual(choices, { ai: { escape: false, commit: true } });
  assert.equal(showsButton(choices, 'ai', 'escape'), false);
  assert.equal(showsButton(choices, 'ai', 'commit'), true);
  assert.equal(showsButton(choices, 'shell', 'escape'), true);
  assert.equal(toggleButton(toggleButton(choices, 'ai', 'escape', true), 'ai', 'commit', false), undefined);
  const parse = (buttons: unknown) => parseAppSettings({ version: 1, revision: 0, associations: {}, apps: { terminal: { grouped: true, buttons } } }).apps.terminal;
  assert.deepEqual(parse({ ai: { escape: false, future: true } }), { grouped: true, buttons: { ai: { escape: false, future: true } } });
  for (const bad of [null, [1], { ai: ['escape'] }, { ai: { escape: 1 } }, { other: {} }]) assert.throws(() => parse(bad), /Invalid/);
});
test('moved terminal buttons keep their order per view, and buttons added later join their built-in neighbor', () => {
  const builtIn = buttonOrder(undefined, 'shell');
  assert.deepEqual(builtIn, ['dictate', 'enter', 'escape', 'files']);
  const moved = moveButton(builtIn, 'files', 'dictate', true);
  assert.deepEqual(moved, ['files', 'dictate', 'enter', 'escape']);
  assert.deepEqual(moveButton(moved, 'files', 'escape', false), builtIn);
  const saved = withOrder({ chat: ['enter'] }, 'shell', moved);
  assert.deepEqual(saved, { chat: ['enter'], shell: moved });
  assert.deepEqual(buttonOrder(saved, 'shell'), moved);
  assert.equal(withOrder({ shell: moved }, 'shell', builtIn), undefined);
  assert.deepEqual(buttonOrder({ shell: ['files', 'future', 'enter', 'files'] }, 'shell'), ['dictate', 'files', 'enter', 'escape']);
  const parse = (order: unknown) => parseAppSettings({ version: 1, revision: 0, associations: {}, apps: { terminal: { order } } }).apps.terminal;
  assert.deepEqual(parse({ shell: ['files', 'future', 'files'] }), { order: { shell: ['files', 'future'] } });
  for (const bad of [null, [], { shell: 'files' }, { shell: [1] }, { other: [] }]) assert.throws(() => parse(bad), /Invalid/);
});
test('rules resolve sidebar grouping, on/off and the app that opens a file', () => {
  const builtIn = appRules(apps, defaultAppSettings(), forName);
  assert.equal(builtIn.grouped('terminal'), false);
  assert.equal(builtIn.grouped('text'), true);
  assert.equal(builtIn.grouped('unknown'), false);
  assert.equal(builtIn.fileApp('README.md'), 'markdown');
  assert.equal(builtIn.fileApp('main.ts'), 'text');
  // The Markdown editor's MIME-only rule says nothing about names, so it doesn't claim other text files.
  assert.deepEqual(forName('main.ts'), ['text', 'hex']);
  const custom = appRules(apps, settings({ apps: { markdown: { enabled: false }, hex: { grouped: false }, terminal: { grouped: true } }, associations: { '.png': 'hex', '.md': 'markdown' } }), forName);
  assert.equal(custom.grouped('hex'), false);
  assert.equal(custom.grouped('terminal'), true);
  assert.equal(custom.enabled('markdown'), false);
  // An association to an app that is off falls back to the best app that is on.
  assert.equal(custom.fileApp('README.md'), 'text');
  assert.equal(custom.fileApp('photo.PNG'), 'hex');
  assert.equal(appRules(apps, settings({ apps: { text: { enabled: false }, markdown: { enabled: false }, hex: { enabled: false } } }), forName).fileApp('a.txt'), undefined);
});
test('the host store saves with revisions and preserves an unreadable file', () => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-apps-'));
  try {
    const store = new AppSettingsStore(root);
    assert.deepEqual(store.list(), defaultAppSettings());
    const saved = store.save({ revision: 0, apps: { hex: { grouped: false } }, associations: { '.bin': 'hex' } });
    assert.equal(saved.revision, 1);
    assert.deepEqual(new AppSettingsStore(root).list().associations, { '.bin': 'hex' });
    assert.throws(() => store.save({ revision: 0, apps: {}, associations: {} }), /another connection/);
    assert.throws(() => store.save({ revision: 1, apps: {}, associations: { 'bad ext': 'hex' } }), /file extension/);
    writeFileSync(join(root, 'app-settings.json'), '{"version": 9}');
    assert.throws(() => store.list(), /preserved/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('settings saved with AppHubs still load; hub choices no longer affect the sidebar', () => {
  const old = parseAppSettings({ version: 1, revision: 11, apps: { terminal: { hub: 'terminals' }, text: { hub: null }, hex: { hub: 'custom-work', enabled: false } },
    associations: { '.md': 'text' }, hubs: { 'custom-work': { title: 'Work', icon: 'star' } } });
  assert.deepEqual(old, { version: 1, revision: 11, apps: { terminal: { hub: 'terminals' }, text: { hub: null }, hex: { enabled: false, hub: 'custom-work' } }, associations: { '.md': 'text' } });
  const rules = appRules(apps, old, forName);
  assert.equal(rules.grouped('terminal'), false); assert.equal(rules.grouped('text'), true);
  assert.equal(rules.enabled('hex'), false); assert.equal(rules.fileApp('README.md'), 'text');
});
