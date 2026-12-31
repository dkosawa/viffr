import { posix, win32 } from 'node:path';

export function distributionLayout(node: string, id: NodeJS.Platform = process.platform) {
  const path = id === 'win32' ? win32 : posix;
  const root = id === 'win32' ? path.dirname(node) : path.dirname(path.dirname(node));
  return { node: id === 'win32' ? 'bin/node.exe' : 'bin/node', license: path.join(root, 'LICENSE'),
    npm: path.join(root, ...(id === 'win32' ? [] : ['lib']), 'node_modules', 'npm', 'bin', 'npm-cli.js') };
}
export function releaseTarget(id: NodeJS.Platform, arch: string) {
  return id === 'win32' ? arch === 'x64' : ['linux', 'darwin'].includes(id) && ['x64', 'arm64'].includes(arch);
}
export function releaseInstaller(id: NodeJS.Platform = process.platform) {
  if (id === 'win32') return { name: 'install.ps1', content: `$ErrorActionPreference = 'Stop'\n$env:VIFFR_WINDOWS_PREVIEW = '1'\n& (Join-Path $PSScriptRoot 'bin\\node.exe') (Join-Path $PSScriptRoot 'viffr.mjs') setup @args\nexit $LASTEXITCODE\n` };
  return { name: 'install.sh', content: '#!/bin/sh\nset -eu\ncd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"\nexec ./bin/node ./viffr.mjs setup "$@"\n' };
}
