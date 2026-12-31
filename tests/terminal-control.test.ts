import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { TerminalControl } from '../apps/host/terminal-control.ts';
import { TerminalPrompts } from '../apps/host/terminal-prompts.ts';
import { InputLease } from '../packages/sessions/index.ts';

function fixture() {
  const lease = new InputLease(), queue = new TerminalPrompts(tmpdir());
  let now = 0;
  const control = new TerminalControl(queue).forRuntime('runtime', {
    async read(client) {
      return { version: 1, runtimeId: 'runtime', state: 'running', cols: 80, rows: 24,
        control: lease.acquire(client, now), sequence: 0 };
    },
    async release(client) { lease.release(client); },
  });
  return { control, lease, expire: () => { now += 6000; } };
}

test('one of two simultaneous handoffs wins, even with a polling desktop and a late release', async () => {
  const { control } = fixture();
  assert.equal((await control.read('desktop', -1, true)).control, true);
  const ticket = (await control.read('phone', -1, true)).handoff!;
  assert.ok(ticket);
  const requests = await Promise.allSettled([
    control.take('phone', ticket, true), control.read('desktop', 0, true), control.take('tablet', ticket, true),
  ]);
  assert.deepEqual(requests.map(item => item.status), ['fulfilled', 'fulfilled', 'rejected']);
  await control.release('desktop');
  assert.equal((await control.read('phone', 0, true)).control, true);
  assert.equal((await control.read('desktop', 0, true)).control, false);
});

test('startup and automation leases are protected, including after a view expires', async () => {
  const { control, lease, expire } = fixture();
  lease.acquire('startup', 0);
  assert.equal((await control.read('phone', -1, true)).handoff, undefined);
  expire();
  await control.read('desktop', -1, true);
  const ticket = (await control.read('phone', -1, true)).handoff!;
  expire();
  assert.equal((await control.read('mcp', -1, false)).control, true);
  await assert.rejects(control.take('phone', ticket, true), /changed/);
  assert.equal((await control.read('phone', -1, true)).handoff, undefined);
  assert.equal((await control.read('mcp', -1, false)).control, true);
  await control.release('mcp');
  assert.equal((await control.read('phone', -1, true)).control, true);
});
