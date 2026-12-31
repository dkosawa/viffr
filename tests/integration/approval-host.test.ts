import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { hostPlatform } from '../../apps/host/platform/index.ts';
import { prepareRuntimeCleanup } from '../../apps/host/runtime-cleanup.ts';
import { hostTransport } from '../../apps/host/mcp/transport.ts';
import type { SessionList, TerminalRecord, TerminalUpdate } from '../../packages/sessions/index.ts';

test('host approves fixture PTYs while idle and viewed, exposes requests, and persists per-terminal policy', {
  timeout: 45000,
  skip: hostPlatform.capabilities.runtimeCleanup.available ? false : 'Requires native hosting and ownership-checked cleanup; portable detection and timing tests run separately.',
}, async t => {
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const root = mkdtempSync(join(tmpdir(), 'viffr-approval-host-'));
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const env = { ...process.env, WORKSPACE_DATA_DIR: root, WORKSPACE_HOST_PORT: String(port) };
  const host = spawn(process.execPath, [join(source, 'apps/host/server.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; host.stdout.on('data', data => { logs += data; }); host.stderr.on('data', data => { logs += data; });
  const call = hostTransport(root, port);
  t.after(async () => {
    try { for (const runtime of readdirSync(join(root, 'runtimes'))) await (await prepareRuntimeCleanup(root, runtime))(); }
    finally {
      if (host.exitCode === null && host.signalCode === null) {
        const exited = new Promise<void>(resolve => host.once('exit', () => resolve())); host.kill('SIGTERM');
        await Promise.race([exited, delay(5000)]);
        if (host.exitCode === null && host.signalCode === null) { host.kill('SIGKILL'); await exited; }
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (host.exitCode !== null) throw new Error(logs);
    try { await call('/api/host'); ready = true; break; } catch { await delay(100); }
  }
  assert.ok(ready, logs);
  await call('/api/workspace-state/create', { id: 'w', name: 'Fixture', description: '' });
  const program = `process.stdin.setRawMode(true); process.stdin.resume(); let count=0;
    process.stdout.write('\\x1b[2J\\x1b[H'+JSON.parse(process.argv[1]));
    process.stdin.on('data', data=>{for(const key of data.toString())if(key==='\\r')process.stdout.write('\\x1b[2J\\x1b[HAPPROVED:'+ (++count));});`;
  const screens = {
    codex: ['  Would you like to run the following command?', '', '  $ node check.mjs --report --verbose', '',
      '› 1. Yes, proceed (y)', "  2. Yes, and don't ask again for commands that",
      '     start with `node check.mjs --report', '↓', '  Press enter to confirm or esc to cancel'].join('\r\n'),
    claude: 'Do you want to proceed?\r\n❯ 1. Yes\r\n  2. No',
    antigravity: ['Create file', 'sample.json  +1', '  1  +  {}', 'Reason: outside workspace', '',
      'Allow creation of this file?', '> 1. Yes, allow creation', '  2. Yes, and always allow non-workspace access',
      '  3. No, deny creation', '', '  ↑/↓ Navigate · f full diff', 'esc to cancel                  Gemini 4 Hydrogen · high'].join('\r\n'),
  };
  await call('/api/terminal-types', { revision: 0, types: Object.entries(screens).map(([profile, screen]) => ({
    id: profile, name: profile, command: process.execPath, args: ['-e', program, JSON.stringify(screen)],
    profile, icon: { kind: 'text', text: 'T' }, startupInput: '', submitStartupInput: false })) });
  const create = (id: string, profile: keyof typeof screens = 'claude') => call<TerminalRecord>('/api/terminals', {
    requestId: id, workspaceId: 'w', workspaceName: 'Fixture', name: id, profile, typeId: profile });
  const endpoint = (terminal: TerminalRecord, action: string) => `/api/terminals/${terminal.id}/${action}?workspaceId=w`;
  const terminals = [await create('idle'), await create('viewed', 'codex'), await create('agy', 'antigravity')];
  for (let i = 0; i < 50; i++) {
    const list = await call<SessionList>('/api/sessions?workspaceId=w');
    if (list.terminals.every(item => item.activity?.request?.canApprove)) break;
    await delay(100);
  }
  const before = await call<SessionList>('/api/sessions?workspaceId=w');
  assert.ok(before.terminals.every(item => item.activity?.request?.kind === 'approval'));
  const agy = terminals[2]!;
  await call(endpoint(agy, 'auto-approval'), { runtimeId: agy.runtimeId, choice: '30m' });
  const [idle, viewed] = terminals as [TerminalRecord, TerminalRecord];
  await assert.rejects(call(endpoint(idle, 'auto-approval'), { runtimeId: 'wrong', choice: 'always' }), /identity/);
  const configured = await call<TerminalRecord>(endpoint(idle, 'auto-approval'), { runtimeId: idle.runtimeId, choice: '30m' });
  assert.equal(configured.autoApproval?.mode, 'until');
  const deadline = configured.autoApproval?.mode === 'until' ? configured.autoApproval.until : 0;
  const extended = await call<TerminalRecord>(endpoint(idle, 'auto-approval'), { runtimeId: idle.runtimeId, choice: 'extend', minutes: 30, expectedUntil: deadline });
  assert.deepEqual(extended.autoApproval, { mode: 'until', until: deadline + 1800000 });
  await assert.rejects(call(endpoint(idle, 'auto-approval'), { runtimeId: idle.runtimeId, choice: 'extend', minutes: 30, expectedUntil: deadline }), /changed elsewhere/);
  // Keep a browser-style lease alive. Automatic approval must work through this channel too.
  await call(endpoint(viewed, 'read') + '&client=viewer&after=-1');
  await call(endpoint(viewed, 'auto-approval'), { runtimeId: viewed.runtimeId, choice: 'always' });
  let viewedApproved = false;
  for (let i = 0; i < 80; i++) {
    const update = await call<TerminalUpdate>(endpoint(viewed, 'read') + '&client=viewer&after=-1');
    if (update.snapshot?.includes('APPROVED:1')) { viewedApproved = true; break; }
    await delay(100);
  }
  assert.ok(viewedApproved, logs);
  await delay(2200);
  for (const terminal of terminals) {
    const update = await call<TerminalUpdate>(endpoint(terminal, 'read') + `&client=${terminal === viewed ? 'viewer' : 'check'}&after=-1`);
    assert.match(update.snapshot ?? '', /APPROVED:1/);
    assert.doesNotMatch(update.snapshot ?? '', /APPROVED:2/);
    await call(endpoint(terminal, 'auto-approval'), { runtimeId: terminal.runtimeId, choice: 'off' });
  }
  const after = await call<SessionList>('/api/sessions?workspaceId=w');
  assert.ok(after.terminals.every(item => !item.autoApproval));
});
