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
    runInNewContext(script, { document: { getElementById }, localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
      window: { VIFFR_BRANDING: { productName: 'Viffr', tagline: '' }, location: { replace: (url: string) => { location = url; } },
        viffrDesktop: { connect: async (port: number) => { calls.push(port); return `http://localhost:${port}`; } } } });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [Number(saved ?? 5173)]);
    assert.equal(location, `http://localhost:${saved ?? 5173}`);
    assert.equal(getElementById('connect').disabled, false);
  }
});
