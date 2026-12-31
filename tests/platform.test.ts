import test from "node:test";
import assert from "node:assert/strict";
import { createHostPlatform } from "../apps/host/platform/index.ts";
import { availableProfiles, launchProfile } from "../apps/host/profiles.ts";

function fixture(id: NodeJS.Platform, env: NodeJS.ProcessEnv, paths: string[], home = "/home/test") {
  const visited: string[] = [];
  const platform = createHostPlatform(id, { env, home, executableExists: path => { visited.push(path); return paths.includes(path); } });
  return { platform, visited };
}
test("Linux and macOS select explicit interactive shells without parsing shell commands", () => {
  const linux = fixture("linux", {}, ["/bin/bash"]).platform;
  const mac = fixture("darwin", {}, ["/bin/zsh"]).platform;
  assert.deepEqual(linux.shell(), { command: "/bin/bash", args: ["-i"] });
  assert.deepEqual(mac.shell(), { command: "/bin/zsh", args: ["-i"] });
  assert.deepEqual(fixture("darwin", { SHELL: "/opt/custom shell" }, ["/opt/custom shell"]).platform.shell(), { command: "/opt/custom shell", args: ["-i"] });
  assert.equal(fixture("linux", { SHELL: "/bin/bash -c unsafe" }, ["/bin/bash"]).platform.shell(), undefined);
});
test("POSIX tool resolution preserves PATH ordering and local-bin fallback", () => {
  const platform = fixture("linux", { PATH: "/first:/second" }, ["/first/codex", "/second/codex", "/home/test/.local/bin/claude"]).platform;
  assert.deepEqual(launchProfile("codex", platform), { command: "/first/codex", args: [] });
  assert.deepEqual(launchProfile("claude", platform), { command: "/home/test/.local/bin/claude", args: [] });
  assert.equal(availableProfiles(platform).find(item => item.id === "shell")?.available, false);
});
test("Antigravity resolves agy in the user bin directory and on the Windows PATH", () => {
  for (const os of ["linux", "darwin"] as const) {
    const command = "/home/test/.local/bin/agy";
    const { platform } = fixture(os, {}, [command]);
    assert.deepEqual(launchProfile("antigravity", platform), { command, args: [] });
    assert.ok(availableProfiles(platform).find(item => item.id === "antigravity")?.available);
  }
  const command = "C:\\Tools\\agy.exe";
  const { platform } = fixture("win32", { Path: "C:\\Tools" }, [command], "C:\\Users\\test");
  assert.deepEqual(platform.tool("antigravity"), { command, args: [] });
  assert.equal(fixture("linux", {}, ["/home/test/.local/bin/antigravity"]).platform.tool("antigravity"), undefined);
});
test("Grok CLI resolves the native grok command from each host's search path", () => {
  for (const os of ["linux", "darwin"] as const) {
    const command = "/home/test/.local/bin/grok";
    const { platform } = fixture(os, {}, [command]);
    assert.deepEqual(launchProfile("grok", platform), { command, args: [] });
    assert.ok(availableProfiles(platform).find(item => item.id === "grok")?.available);
  }
  const command = "C:\\Tools\\grok.exe";
  const { platform } = fixture("win32", { Path: "C:\\Tools" }, [command], "C:\\Users\\test");
  assert.deepEqual(platform.tool("grok"), { command, args: [] });
  assert.equal(fixture("linux", {}, ["/home/test/.local/bin/agent"]).platform.tool("grok"), undefined);
});
test("relative or empty PATH entries never search the service working directory", () => {
  const { platform, visited } = fixture("linux", { PATH: ":.:relative:/safe:" }, ["codex", "relative/codex"]);
  assert.equal(platform.resolveExecutable("codex"), undefined);
  assert.equal(platform.resolveExecutable("./codex"), undefined);
  assert.equal(platform.resolveExecutable("../codex"), undefined);
  assert.deepEqual(visited, ["/safe/codex"]);
});
test("Windows launch policy understands case-insensitive environment keys and native executable extensions", () => {
  const platform = fixture("win32", { Path: '"C:\\Program Files\\PowerShell\\7";C:\\Tools', PATHEXT: ".EXE;.CMD;.BAT", ComSpec: "C:\\Windows\\System32\\cmd.exe" },
    ["C:\\Program Files\\PowerShell\\7\\pwsh.exe", "C:\\Tools\\codex.exe"], "C:\\Users\\test").platform;
  assert.deepEqual(platform.shell(), { command: "C:\\Program Files\\PowerShell\\7\\pwsh.exe", args: ["-NoLogo"] });
  assert.deepEqual(platform.tool("codex"), { command: "C:\\Tools\\codex.exe", args: [] });
  assert.equal(platform.resolveExecutable("codex.cmd"), undefined);
  assert.equal(platform.resolveExecutable("run.ps1"), undefined);
  assert.equal(platform.resolveExecutable("C:codex.exe"), undefined);
});
test("Windows command prompt fallback uses its own arguments, never POSIX shell flags", () => {
  const platform = fixture("win32", { COMSPEC: "C:\\Windows\\System32\\cmd.exe" }, ["C:\\Windows\\System32\\cmd.exe"]).platform;
  assert.deepEqual(platform.shell(), { command: "C:\\Windows\\System32\\cmd.exe", args: ["/D"] });
});
test("version-1 POSIX runtime endpoints remain compatible with running keepers", () => {
  for (const id of ["linux", "darwin"] as const) {
    const platform = fixture(id, {}, []).platform;
    assert.equal(platform.runtimeEndpoint("/private/work/runtimes/id"), "/private/work/runtimes/id/control.sock");
    assert.equal(platform.capabilities.terminalRuntime.available, true);
  }
});
test("unimplemented native hosts fail before spawning or modifying private runtime state", async () => {
  for (const id of ["win32", "freebsd"] as const) {
    const platform = fixture(id, {}, []).platform;
    assert.equal(platform.capabilities.host.available, false);
    assert.throws(() => platform.assertHostAvailable());
    assert.throws(() => platform.runtimeEndpoint("unused"));
    assert.throws(() => platform.protectRuntimeEndpoint("unused"));
    assert.throws(() => platform.launchKeeper({ configPath: "unused", cwd: "unused", logPath: "unused", onError: () => {} }));
    await assert.rejects(platform.verifyTerminalRuntime());
    assert.ok(availableProfiles(platform).every(profile => !profile.available && profile.reason === platform.capabilities.terminalRuntime.reason));
  }
});
test("macOS and Windows cleanup report a capability error before touching any workspace files", () => {
  for (const id of ["darwin", "win32"] as const) {
    const platform = fixture(id, {}, []).platform;
    assert.equal(platform.capabilities.runtimeCleanup.available, false);
    assert.throws(() => platform.prepareRuntimeCleanup("unused", "runtime-1"), /files were preserved/);
  }
  assert.equal(fixture("linux", {}, []).platform.capabilities.runtimeCleanup.available, true);
});


test('Windows preview endpoints are stable, local, bounded and independent of path length', () => {
  const platform = fixture('win32', { VIFFR_WINDOWS_PREVIEW: '1' }, []).platform;
  assert.equal(platform.capabilities.host.available, true);
  assert.equal(platform.capabilities.runtimeCleanup.available, true);
  const directory = 'C:\\Users\\test\\' + 'long'.repeat(100);
  const endpoint = platform.runtimeEndpoint(directory);
  assert.ok(endpoint.startsWith('\\\\.\\pipe\\viffr-runtime-'));
  assert.equal(endpoint, platform.runtimeEndpoint(directory));
  assert.notEqual(endpoint, platform.runtimeEndpoint(directory + 'other'));
  assert.ok(endpoint.length < 128);
  assert.throws(() => platform.launchKeeper({ configPath: 'unused', cwd: 'unused', logPath: 'unused', onError() {} }), /Rust runtime/);
  assert.throws(() => platform.protectRuntimeEndpoint(endpoint), /created privately/);
});

test('Rust tooling follows PATH and CARGO_HOME instead of assuming the user home layout', async () => {
  const { rustTool } = await import('../apps/host/platform/index.ts');
  const files = new Set(['/opt/homebrew/bin/cargo', '/custom/rust/bin/rustc', 'C:\\Rust\\bin\\cargo.exe']);
  const context = (env: NodeJS.ProcessEnv, home = '/home/test') => ({ env, home, executableExists: (path: string) => files.has(path) });
  assert.equal(rustTool('cargo', 'darwin', context({ PATH: '/opt/homebrew/bin' })), '/opt/homebrew/bin/cargo');
  assert.equal(rustTool('rustc', 'linux', context({ CARGO_HOME: '/custom/rust' })), '/custom/rust/bin/rustc');
  assert.equal(rustTool('cargo', 'win32', context({ CARGO_HOME: 'C:\\Rust' }, 'C:\\Users\\test')), 'C:\\Rust\\bin\\cargo.exe');
  assert.throws(() => rustTool('cargo', 'linux', context({ CARGO: './cargo', PATH: '/opt/homebrew/bin' })), /Cannot find cargo/);
});

test('protected directory entries remain visible without hiding unrelated filesystem failures', async () => {
  const { unavailableDirectoryEntry } = await import('../apps/host/platform/index.ts');
  for (const id of ['linux', 'darwin', 'win32'] as const) {
    assert.equal(unavailableDirectoryEntry({ code: 'EACCES' }, id), true);
    assert.equal(unavailableDirectoryEntry({ code: 'EPERM' }, id), true);
    assert.equal(unavailableDirectoryEntry({ code: 'EINVAL' }, id), id === 'win32');
    assert.equal(unavailableDirectoryEntry({ code: 'EIO' }, id), false);
  }
});

test('release layout follows the native Node distribution and keeps a Windows installer', async () => {
  const { distributionLayout, releaseTarget, releaseInstaller } = await import('../apps/host/platform/index.ts');
  assert.deepEqual(distributionLayout('C:\\Node\\node.exe', 'win32'), {
    node: 'bin/node.exe', license: 'C:\\Node\\LICENSE', npm: 'C:\\Node\\node_modules\\npm\\bin\\npm-cli.js',
  });
  assert.deepEqual(distributionLayout('/opt/node/bin/node', 'linux'), {
    node: 'bin/node', license: '/opt/node/LICENSE', npm: '/opt/node/lib/node_modules/npm/bin/npm-cli.js',
  });
  assert.equal(releaseTarget('win32', 'x64'), true);
  assert.equal(releaseTarget('win32', 'arm64'), false);
  assert.equal(releaseInstaller('win32').name, 'install.ps1');
  assert.match(releaseInstaller('win32').content, /setup @args/);
});
