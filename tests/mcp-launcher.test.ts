import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { mcpLaunch, managedMcpCommand } from '../apps/host/service/mcp.ts';
import { writeConfig } from '../apps/host/service/config.ts';
import type { ServiceConfig } from '../apps/host/service/config.ts';
import { servicePaths, serviceCommandScript } from '../apps/host/platform/service.ts';
import { viffrMcpConfiguration } from '../apps/host/mcp/config.ts';

function fixture(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), 'viffr-mcp-launch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = servicePaths(root, {});
  const config: ServiceConfig = { version: 1, mode: 'development', checkout: join(root, 'source with spaces'), release: join(root, 'release'),
    dataDirectory: join(root, 'data'), runtimeSources: [], hostPort: 4317, webPort: 5173 };
  mkdirSync(config.dataDirectory);
  for (const source of [config.checkout, config.release!]) {
    const entry = join(source, 'apps/host/mcp/stdio.ts');
    mkdirSync(dirname(entry), { recursive: true }); writeFileSync(entry, '// test fixture');
  }
  writeConfig(paths.config, config);
  mkdirSync(dirname(paths.command), { recursive: true }); writeFileSync(paths.command, '#!/bin/sh\n', { mode: 0o700 });
  mkdirSync(dirname(paths.launcher), { recursive: true });
  const registration = join(dirname(paths.launcher), 'installation.json');
  return { root, paths, config, registration };
}

test('MCP launch follows development/release selection and current data/port without loading the host', t => {
  const { config } = fixture(t);
  const launch = mcpLaunch(config);
  assert.equal(launch.entry, join(config.checkout, 'apps/host/mcp/stdio.ts'));
  assert.equal(launch.env.WORKSPACE_DATA_DIR, config.dataDirectory);
  assert.equal(launch.env.WORKSPACE_HOST_PORT, '4317');
  const release = mcpLaunch({ ...config, mode: 'release', hostPort: 4321 }, { access: 'read-only', workspaceId: 'w1' });
  assert.equal(release.entry, join(config.release!, 'apps/host/mcp/stdio.ts'));
  assert.equal(release.env.WORKSPACE_HOST_PORT, '4321');
  assert.equal(release.env.WORKSPACE_MCP_ACCESS, 'read-only');
  assert.equal(release.env.WORKSPACE_MCP_WORKSPACE_ID, 'w1');
  assert.throws(() => mcpLaunch(config, { access: 'typo' }), /access/);
  assert.throws(() => mcpLaunch(config, { workspaceId: '../w1' }), /resource/);
  rmSync(release.entry);
  assert.throws(() => mcpLaunch({ ...config, mode: 'release' }), /no MCP bridge/);
});

test('settings use only the upgraded launcher registered for this host data and port', t => {
  const { paths, config, registration, root } = fixture(t);
  const command = () => managedMcpCommand(config.dataDirectory, '4317', paths.config, paths);
  assert.equal(command(), undefined);
  writeFileSync(registration, JSON.stringify({ configFile: paths.config }));
  assert.equal(command(), undefined, 'An older installed launcher cannot run mcp.');
  writeFileSync(registration, JSON.stringify({ configFile: paths.config, mcp: 1 }));
  assert.equal(command(), paths.command);
  assert.equal(managedMcpCommand(root, '4317', paths.config, paths), undefined);
  assert.equal(managedMcpCommand(config.dataDirectory, '4321', paths.config, paths), undefined);
  const other = join(root, 'other.json'); writeConfig(other, config);
  assert.equal(managedMcpCommand(config.dataDirectory, '4317', other, paths), undefined);
  const setup = viffrMcpConfiguration(config.dataDirectory, { access: 'notes', workspaceId: 'w1' }, '4317', command());
  assert.equal(setup.mcpServers.viffr.command, paths.command);
  assert.deepEqual(setup.mcpServers.viffr.args, ['mcp', '--access', 'notes', '--workspace', 'w1']);
  assert.equal(setup.mcpServers.viffr.env, undefined);
});

test('stable commands quote POSIX paths and require the native Windows launcher', () => {
  for (const platform of ['linux', 'darwin'] as const) {
    const script = serviceCommandScript('/node path/node', "/user's app/launcher.mjs", '/config/service.json', platform);
    assert.match(script, /^#!\/bin\/sh\nexec '\/node path\/node'/);
    assert.ok(script.includes("'/user'\\''s app/launcher.mjs'"));
    assert.ok(script.endsWith('"$@" --config \'/config/service.json\'\n'));
    assert.throws(() => serviceCommandScript('/node\n', '/app', '/config', platform), /control/);
  }
  assert.throws(() => serviceCommandScript('node.exe', 'launcher.mjs', 'config.json', 'win32'), /native executable launcher/);
});
