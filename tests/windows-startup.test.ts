import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installerStartupChoice, validateBootTask } from '../apps/host/platform/windows-startup.ts';
import { windowsServicePaths } from '../apps/host/platform/windows-service.ts';

test('only explicit installer choices request a startup mode change', () => {
  for (const mode of ['personal', 'always-on']) {
    assert.equal(installerStartupChoice('    StartupChoice    REG_SZ    ' + mode + '\r\n'), mode);
  }
  for (const value of ['', 'keep', 'system', 'always-on --arg', 'personal & exit', 'unknown']) {
    assert.equal(installerStartupChoice('    StartupChoice    REG_SZ    ' + value + '\r\n'), undefined);
  }
});

test('Windows setup explains both modes and treats existing installations and silent updates separately', () => {
  const source = readFileSync(new URL('../apps/desktop/installer/windows-startup.nsh', import.meta.url), 'utf8');
  assert.match(source, /Personal .*Start when I sign in/);
  assert.match(source, /Always On .*Start when Windows boots/);
  assert.match(source, /administrator approval and your Windows password/);
  assert.match(source, /Other local users may access your terminals/);
  assert.match(source, /No reboot needed/);
  assert.match(source, /Keep my current startup setting/);
  assert.match(source, /\$ViffrChoice != ""/);
  assert.doesNotMatch(source, /ExecShell|RunAs|schtasks/i);
});

test('native Windows Task Scheduler parses the boot task without registering it', {
  skip: process.platform !== 'win32' && 'Windows Task Scheduler COM API required',
}, async () => {
  const paths = windowsServicePaths('C:\\Users\\With spaces & punctuation', {});
  await validateBootTask(paths);
});
