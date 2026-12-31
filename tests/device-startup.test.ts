import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { restoreDevice } from '../apps/web/src/account.ts';

const expired = { setup: false, waiting: false };
const device = { tag: 'restored', scope: 'created', approval: true, workspaces: ['w1'] };

function responses(t: TestContext, ...results: [number, object][]) {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(init.method + ' ' + url);
    if (init.method === 'POST') assert.equal(init.body, '{}');
    const [status, result] = results.shift()!;
    return Response.json(result, { status });
  });
  return calls;
}

test('startup restores an approved device before returning its workspace and approval settings', async t => {
  const calls = responses(t, [200, expired], [200, { loggedIn: true }], [200, device]);
  assert.deepEqual(await restoreDevice(), device);
  assert.deepEqual(calls, ['GET /api/auth/status', 'POST /api/auth/login', 'GET /api/auth/status']);
});

test('active sessions, first setup and waiting for host setup need no reconnect', async t => {
  const states = [device, { setup: true }, { waiting: true }];
  const calls = responses(t, ...states.map((s): [number, object] => [200, s]));
  for (const state of states) assert.deepEqual(await restoreDevice(), state);
  assert.deepEqual(calls, states.map(() => 'GET /api/auth/status'));
});

test('only an unrecognized browser gets the device naming form', async t => {
  responses(t, [200, expired], [400, { error: 'Device name required' }],
    [200, expired], [403, { error: 'Device disabled' }], [200, expired],
    [200, expired], [503, { error: 'Host unavailable' }],
    [200, expired], [200, { loggedIn: true }], [200, expired]);
  assert.deepEqual(await restoreDevice(), expired);
  await assert.rejects(restoreDevice(), /Device disabled/);
  await assert.rejects(restoreDevice(), /Host unavailable/);
  await assert.rejects(restoreDevice(), /cookies/);
});

test('a second tab picks up the session restored by another tab', async t => {
  responses(t, [200, expired], [403, { error: 'Refresh to continue.' }], [200, device]);
  assert.deepEqual(await restoreDevice(), device);
});
