import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const script = readFileSync(new URL('../apps/desktop/ui/connection.js', import.meta.url), 'utf8');
test('desktop automatically opens the local dashboard and ignores the former remote-port preference', async () => {
  for (const saved of [undefined, '5180']) {
    const storage = new Map([['viffr.desktop.web-port', '9999'], ...(saved ? [['viffr.desktop.local-port', saved] as [string, string]] : [])]);
    const elements = new Map<string, { value: string; disabled: boolean; textContent: string; classList: { add(): void; remove(): void }; reportValidity(): boolean; addEventListener(): void }>();
    const getElementById = (id: string) => {
      if (!elements.has(id)) elements.set(id, { value: '', disabled: false, textContent: '', classList: { add() {}, remove() {} }, reportValidity: () => true, addEventListener() {} });
      return elements.get(id)!;
    };
    const calls: number[] = []; let location = '';
    runInNewContext(script, { setTimeout, clearTimeout, document: { getElementById }, localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
      window: { VIFFR_BRANDING: { productName: 'Viffr', tagline: '' }, location: { replace: (url: string) => { location = url; } },
        viffrDesktop: { connect: async (port: number) => { calls.push(port); return `http://localhost:${port}`; } } } });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [Number(saved ?? 5173)]);
    assert.equal(location, `http://localhost:${saved ?? 5173}`);
    assert.equal(getElementById('connect').disabled, false);
  }
});

test('a slow Desktop setup reports progress, prevents parallel installs and allows retry after failure', async () => {
  const elements = new Map<string, ReturnType<typeof element>>();
  let submit!: (event: { preventDefault(): void }) => void;
  function element() {
    return { value: '', textContent: '', hidden: false, disabled: false, reportValidity: () => true,
      classList: { add() {}, remove() {} }, addEventListener(_name: string, fn: typeof submit) { submit = fn; } };
  }
  function getElementById(id: string) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id)!;
  }
  let delayed!: () => void;
  let failed!: (error: Error) => void;
  let calls = 0, cleared = 0, location = '';
  getElementById('port').value = '5173'; // Default from the form when storage is unavailable.
  runInNewContext(script, {
    document: { getElementById },
    setTimeout(fn: () => void, ms: number) { assert.equal(ms, 30000); delayed = fn; },
    clearTimeout() { cleared++; },
    window: { VIFFR_BRANDING: { productName: 'Viffr' }, location: { replace(url: string) { location = url; } },
      viffrDesktop: { connect(port: number, progress: (message: string) => void) {
        if (++calls > 1) return Promise.resolve(`http://localhost:${port}/`);
        progress('Unpacking the bundled service…');
        return new Promise<string>((_, reject) => { failed = reject; });
      } } },
  });
  assert.match(getElementById('status').textContent, /Unpacking/);
  assert.equal(getElementById('connect').disabled, true);
  submit({ preventDefault() {} });
  assert.equal(calls, 1);
  delayed();
  assert.equal(getElementById('hint').hidden, false);
  assert.match(getElementById('hint').textContent, /localhost:5173/);
  failed(new Error('Disk full'));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(cleared, 1);
  assert.match(getElementById('status').textContent, /Unpacking.*Disk full/);
  assert.equal(getElementById('connect').disabled, false);
  assert.equal(location, '');
  submit({ preventDefault() {} });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(location, 'http://localhost:5173/');
  assert.equal(getElementById('hint').hidden, true);
  assert.equal(cleared, 2);
});
