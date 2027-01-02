// Only Windows Task Scheduler receives the password. No credentials, shell
// fragments or executable paths are accepted from a browser or the installer.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, win32 } from 'node:path';
import { promisify } from 'node:util';
import { createWindowsPrivateFile, windowsPrivatePath } from './windows.ts';
import type { windowsServicePaths } from './windows-service.ts';

const exec = promisify(execFile);
type Paths = ReturnType<typeof windowsServicePaths>;
export type WindowsStartup = 'personal' | 'always-on';

function systemTool(file: string) {
  const root = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  if (process.platform !== 'win32' || !root || !win32.isAbsolute(root)) throw new Error('Windows startup settings require Windows.');
  return win32.join(root, 'System32', file);
}

// NSIS writes only the requested mode. A running installation may have a
// pre-existing choice, so upgrades and silent installs can leave it alone.
export function installerStartupChoice(output: string): WindowsStartup | undefined {
  const choice = /\bREG_SZ\s+(personal|always-on|keep)\s*$/i.exec(output)?.[1];
  return choice === 'personal' || choice === 'always-on' ? choice : undefined;
}

export async function takeStartupChoice(): Promise<WindowsStartup | undefined> {
  const key = ['HKCU\\Software\\Viffr\\Desktop', '/v', 'StartupChoice'];
  const reg = systemTool('reg.exe');
  const options = { windowsHide: true, timeout: 5000 };
  const value = await exec(reg, ['query', ...key], options).catch(() => undefined);
  if (!value) return;
  const choice = installerStartupChoice(value.stdout);
  await exec(reg, ['delete', ...key, '/f'], options);
  return choice;
}

// The helper stays unelevated. Only the system schtasks.exe gets a UAC
// prompt, with a fixed action and a read-locked definition. The boot task
// runs the foreground host in its own logon session, never as SYSTEM.
const scheduler = String.raw`
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$sid = $identity.User.Value
$account = $identity.Name
$name = 'Viffr-AlwaysOn-' + $sid
$exe = $env:VIFFR_STARTUP_EXE
$mode = $env:VIFFR_STARTUP_ACTION
$scheduler = New-Object -ComObject Schedule.Service
$scheduler.Connect()
$folder = $scheduler.GetFolder('\')
function Get-ViffrTask {
  try { $task = $folder.GetTask($name) }
  catch {
    if ($_.Exception.GetBaseException().HResult -eq -2147024894) { return $null }
    throw
  }
  $def = $task.Definition
  $principal = $def.Principal
  if ($principal.UserId -ne $sid -and $principal.UserId -ne $account) {
    $owner = [Security.Principal.NTAccount]::new($principal.UserId)
    if ($owner.Translate([Security.Principal.SecurityIdentifier]).Value -ne $sid) { throw 'Task belongs to another account.' }
  }
  if ($def.RegistrationInfo.Description -ne 'Viffr Always On v1' -or
      $def.Actions.Count -ne 1 -or $def.Actions.Item(1).Type -ne 0 -or
      $def.Actions.Item(1).Path -ne $exe -or $def.Actions.Item(1).Arguments -ne 'run' -or
      $principal.LogonType -ne 1 -or $principal.RunLevel -ne 0 -or
      $def.Triggers.Count -ne 1 -or $def.Triggers.Item(1).Type -ne 8) {
    throw 'Unexpected Viffr task. Inspect it in Windows Task Scheduler before changing startup.'
  }
  return $task
}
function Invoke-ViffrRegistration([string] $arguments) {
  $tool = [IO.Path]::Combine([Environment]::SystemDirectory, 'schtasks.exe')
  $result = Start-Process -FilePath $tool -Verb RunAs -ArgumentList $arguments -WindowStyle Normal -Wait -PassThru
  if ($result.ExitCode -ne 0) { throw 'Windows declined the startup change. Check administrator approval, your account password and batch logon rights.' }
}
$task = Get-ViffrTask
if ($mode -eq 'validate' -or ($mode -eq 'always-on' -and !$task)) {
  if ($mode -ne 'validate' -and ($identity.IsSystem -or $sid -match '-500$' -or !(Get-ItemPropertyValue 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' EnableLUA))) {
    throw 'Always On requires a regular Windows user and User Account Control.'
  }
  $definition = $scheduler.NewTask(0)
  $definition.RegistrationInfo.Description = 'Viffr Always On v1'
  $definition.Principal.UserId = $sid
  $definition.Principal.LogonType = 1
  $definition.Principal.RunLevel = 0
  $definition.Settings.MultipleInstances = 2
  $definition.Settings.ExecutionTimeLimit = 'PT0S'
  $definition.Settings.StopIfGoingOnBatteries = $false
  $definition.Settings.DisallowStartIfOnBatteries = $false
  $definition.Settings.StartWhenAvailable = $true
  $definition.Settings.RestartInterval = 'PT1M'
  $definition.Settings.RestartCount = 3
  $null = $definition.Triggers.Create(8)
  $action = $definition.Actions.Create(0)
  $action.Path = $exe
  $action.Arguments = 'run'
  $xml = $definition.XmlText
  if ($mode -eq 'validate') {
    # Compile and re-parse the real definition without registering a task or prompting.
    $parsed = $scheduler.NewTask(0)
    $parsed.XmlText = $xml
    if ($parsed.Triggers.Item(1).Type -ne 8 -or $parsed.Actions.Item(1).Path -ne $exe -or
        $parsed.Actions.Item(1).Arguments -ne 'run' -or $parsed.Principal.LogonType -ne 1 -or
        $parsed.Principal.RunLevel -ne 0 -or $parsed.Settings.ExecutionTimeLimit -ne 'PT0S' -or
        $parsed.Settings.StopIfGoingOnBatteries -or $parsed.Settings.DisallowStartIfOnBatteries) {
      throw 'Invalid Viffr boot task definition.'
    }
    'validated'
    return
  }
  $file = Join-Path $env:VIFFR_STARTUP_DIR ([IO.Path]::GetRandomFileName() + '.xml')
  $stream = [IO.File]::Open($file, 'CreateNew', 'Write', 'None')
  try {
    $encoding = [Text.Encoding]::Unicode
    $bytes = $encoding.GetPreamble() + $encoding.GetBytes($xml)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Dispose()
    $stream = [IO.File]::Open($file, 'Open', 'Read', 'Read')
    if ([IO.File]::ReadAllText($file) -cne $xml) { throw 'Task definition changed.' }
    Invoke-ViffrRegistration ('/Create /TN "' + $name + '" /XML "' + $file + '" /RU "' + $account + '" /RP *')
  } finally {
    $stream.Dispose()
    [IO.File]::Delete($file)
  }
  $task = Get-ViffrTask
  if (!$task) { throw 'The new task could not be verified.' }
}
if ($mode -eq 'personal' -and $task) {
  Invoke-ViffrRegistration ('/Delete /TN "' + $name + '" /F')
  $task = Get-ViffrTask
  if ($task) { throw 'Windows did not remove the boot task.' }
}
if ($task) {
  if (!$task.Enabled -or !$task.Definition.Triggers.Item(1).Enabled) { throw 'The Viffr boot task is disabled in Windows Task Scheduler.' }
  if ($mode -eq 'active') {
    # A registered boot task may still be idle on an Alpha 6 upgrade.
    if ($task.State -ne 4) { 'idle'; return }
  }
  if ($mode -eq 'start') {
    # An authenticated host shutdown may finish before the previous task exits.
    for ($i = 0; $i -lt 50 -and $task.State -eq 4; $i++) { Start-Sleep -Milliseconds 100 }
    $null = $task.Run($null)
  }
  'always-on'
} else {
  'personal'
}
`;

// Pass only a fixed program to PowerShell. Its data comes through the local
// process environment. schtasks prompts in its own Windows console.
async function schedulerCommand(paths: Paths, action: WindowsStartup | 'status' | 'start' | 'active' | 'validate') {
  const tool = systemTool('WindowsPowerShell\\v1.0\\powershell.exe');
  const { stdout } = await exec(tool, ['-NoProfile', '-NonInteractive', '-Command', scheduler], {
    env: { ...process.env, VIFFR_STARTUP_DIR: dirname(paths.launcher), VIFFR_STARTUP_EXE: paths.command, VIFFR_STARTUP_ACTION: action },
    windowsHide: true, timeout: action === 'personal' || action === 'always-on' ? 300000 : 20000,
  }).catch((error: Error & { stderr?: string }) => {
    throw new Error(error.stderr?.trim().split(/\r?\n/)[0] || 'Windows Task Scheduler could not confirm the startup setting.');
  });
  return stdout.trim();
}

export async function bootTaskRunning(paths: Paths) {
  const state = await schedulerCommand(paths, 'active');
  if (state === 'idle' || state === 'personal') return false;
  if (state !== 'always-on') throw new Error('Unexpected Windows Task Scheduler response.');
  return true;
}

export async function validateBootTask(paths: Paths) {
  if (await schedulerCommand(paths, 'validate') !== 'validated') throw new Error('Task validation failed.');
}

export async function windowsStartup(paths: Paths, action: WindowsStartup | 'status' | 'start') {
  const mode = await schedulerCommand(paths, action);
  if (mode !== 'personal' && mode !== 'always-on') throw new Error('Unexpected Windows Task Scheduler response.');
  return mode;
}

// Alpha 5 and earlier keep the original launcher script on Desktop upgrades.
// Refresh only that private script so future restarts also use Task Scheduler.
// Never replace a running executable or change the registered data paths.
export function prepareBootLauncher(paths: Paths, source: string) {
  const launcher = paths.launcher;
  const registered = JSON.parse(readFileSync(join(dirname(launcher), 'installation.json'), 'utf8'));
  if (registered.version !== 1 || registered.launcher !== launcher || registered.configFile !== paths.config ||
      !registered.windowsPreview || !existsSync(paths.command)) throw new Error('A registered Windows release is required.');
  const next = readFileSync(join(source, 'viffr.mjs'), 'utf8');
  if (!next.includes('startup always-on')) throw new Error('Update the local Viffr service to a release with Always On first.');
  windowsPrivatePath(dirname(launcher), 'validate-private-directory', source);
  windowsPrivatePath(launcher, 'validate-private-file', source);
  if (readFileSync(launcher, 'utf8').includes('startup always-on')) return;
  const temporary = join(dirname(launcher), randomUUID() + '.tmp');
  createWindowsPrivateFile(temporary, '', source);
  try {
    writeFileSync(temporary, next);
    renameSync(temporary, launcher);
  }
  finally { rmSync(temporary, { force: true }); }
}

// Personal launches don't depend on PowerShell or an available Task Scheduler.
// The flag is only a hint for start/restart. Always verify the task itself.
const startupFlag = (paths: Paths) => join(dirname(paths.launcher), 'always-on');
export function usesBootTask(paths: Paths) {
  return existsSync(startupFlag(paths));
}

export async function configureStartup(paths: Paths, mode: WindowsStartup | 'status') {
  if (process.platform !== 'win32') throw new Error('Always On setup is available on Windows only.');
  if (mode === 'always-on') {
    const config = JSON.parse(readFileSync(paths.config, 'utf8'));
    if (config.mode !== 'release' || !win32.isAbsolute(config.release)) throw new Error('Always On requires an installed Viffr release.');
    prepareBootLauncher(paths, config.release);
  }
  const current = await windowsStartup(paths, mode);
  if (mode !== 'status' && current !== mode) throw new Error('Windows did not apply the requested startup mode.');
  if (current === 'always-on' && !usesBootTask(paths)) writeFileSync(startupFlag(paths), '1', { flag: 'wx' });
  if (current === 'personal') rmSync(startupFlag(paths), { force: true });
  return current;
}
