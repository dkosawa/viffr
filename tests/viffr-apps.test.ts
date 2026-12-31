import test from 'node:test';
import assert from 'node:assert/strict';
import { parseViffrApp, canEmbedApp } from '../packages/viffr-apps/index.ts';
import { fileHandlers } from '../apps/web/src/extensions/index.ts';
import { appRules } from '../apps/web/src/apps/rules.ts';
import { describeWebAppWindow, ownsWebAppWindow, webAppPath, webAppWindowId } from '../apps/web/src/viffr-apps/app-windows.ts';
import { listViffrApps } from '../apps/web/src/viffr-apps/useViffrApps.ts';

const descriptor = { type: 'viffr-app', version: 1, name: 'Retirement Bridge', description: 'Plan together', url: 'https://calculator.example/app', mcp: { url: 'https://calculator.example/mcp', transport: 'streamable-http', authentication: 'oauth' } };
test('portable app descriptor preserves its hosted app and authenticated MCP connection', () => {
  const parsed = parseViffrApp(JSON.stringify(descriptor));
  assert.equal(parsed.version, 1);
  if (parsed.version !== 1) throw new Error("Expected hosted app");
  assert.deepEqual(parsed, descriptor);
  assert.equal(canEmbedApp(parsed, 'https://viffr.example'), true);
  assert.equal(canEmbedApp(parsed, 'https://calculator.example:443'), false);
});
test('app descriptor cannot introduce script URLs, local files, credentials or bearer query strings', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,test', 'file:///tmp/app', '/app', 'http://example.com', 'https://user:secret@example.com', 'https://example.com?token=secret', 'https://example.com/#token']) {
    assert.throws(() => parseViffrApp(JSON.stringify({ ...descriptor, url })));
    assert.throws(() => parseViffrApp(JSON.stringify({ ...descriptor, mcp: { ...descriptor.mcp, url } })));
  }
  assert.throws(() => parseViffrApp(JSON.stringify({ ...descriptor, token: 'secret' })), /Unknown/);
  assert.throws(() => parseViffrApp(JSON.stringify({ ...descriptor, mcp: { ...descriptor.mcp, headers: { Authorization: 'secret' } } })), /credentials/);
});
test('unsupported versions, malformed manifests and oversized files are actionable errors', () => {
  assert.throws(() => parseViffrApp('{'), /Text editor/);
  assert.throws(() => parseViffrApp(JSON.stringify({ ...descriptor, version: 3 })), /version 1/);
  assert.throws(() => parseViffrApp(JSON.stringify({ ...descriptor, name: ' ' })), /name/);
  assert.throws(() => parseViffrApp(' '.repeat(17000)), /16 KB/);
});
test('Viffr App opens by default on Linux, Windows drive and UNC paths, with text editing available', () => {
  for (const path of ['/plans/bridge.vapp', 'C:\\Plans\\Bridge.VAPP', '\\\\host\\share\\Bridge.vapp']) {
    const file = { id: path, path, name: 'Bridge.VAPP', kind: 'text' as const, mime: 'text/plain', size: 200, revision: '1', writable: true };
    assert.equal(fileHandlers.select(file)?.id, 'viffr-app');
    assert.equal(fileHandlers.select(file, 'text')?.id, 'text');
    assert.notEqual(fileHandlers.select({ ...file, kind: 'binary' })?.id, 'viffr-app');
  }
});
test('web app resource ownership, restored file windows and titles use the app registry rules', () => {
  const rules = appRules([{ id: 'viffr-app', opensFiles: true }, { id: 'text', opensFiles: true }], undefined,
    name => name.toLowerCase().endsWith('.vapp') ? ['viffr-app', 'text'] : ['text']);
  for (const path of ['/workspace/retirement-bridge.vapp', 'C:\\Plans\\bridge.vapp', '\\\\server\\share\\bridge.vapp']) {
    const id = webAppWindowId(path);
    assert.equal(webAppPath(id), path);
    assert.equal(ownsWebAppWindow(id, rules), true);
    assert.equal(ownsWebAppWindow(`host-file:${path}`, rules), true);
    assert.equal(describeWebAppWindow(id, [{ path, name: 'Retirement Bridge', app: descriptor }]).title, 'Retirement Bridge');
  }
  assert.equal(ownsWebAppWindow('terminal:123', rules), false);
  assert.equal(ownsWebAppWindow('host-file:/notes/readme.md', rules), false);
  assert.equal(ownsWebAppWindow('app-file:text:/plans/bridge.vapp', rules), false);
  assert.equal(ownsWebAppWindow('web-app:', rules), false);
  assert.equal(webAppPath('web-apps'), null);
});
test('workspace discovery reads only app descriptors and keeps malformed entries actionable', async t => {
  const original = globalThis.fetch, requests: string[] = [];
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), 'http://localhost'); requests.push(url.pathname);
    if (url.pathname.endsWith('/list')) return Response.json({ entries: [
      { path: 'C:\\Plans\\Bridge.VAPP', name: 'Bridge.VAPP', kind: 'file', size: 500 },
      { path: 'C:\\Plans\\bad.vapp', name: 'bad.vapp', kind: 'file', size: 5 },
      { path: 'C:\\Plans\\private.json', name: 'private.json', kind: 'file', size: 500 },
    ], truncated: false });
    const text = url.searchParams.get('path')?.endsWith('Bridge.VAPP') ? JSON.stringify(descriptor) : '{bad';
    return Response.json({ file: {}, content: Buffer.from(text).toString('base64') });
  };
  const result = await listViffrApps('workspace', 'C:\\Plans');
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries.find(item => item.app)?.name, 'Retirement Bridge');
  assert.match(result.entries.find(item => item.error)!.error!, /not valid JSON/);
  assert.equal(requests.filter(path => path.endsWith('/read')).length, 2);
});
