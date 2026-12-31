// Viffr desktop shell. It shows the web UI of an independently managed Viffr service and
// never installs, starts, stops or upgrades that service or its terminals.
import { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, session, shell } from 'electron';
import { dirname, join, normalize, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundledPage, canNavigate, isBundled, isExternal, isService, serviceUrl, validatePort } from './policy.mjs';
import { check } from './probe.mjs';

// Package verification must work without a display or a running service.
if (process.argv.includes('--describe')) {
  process.stdout.write('{"application":"viffr-desktop","protocol":1}\n');
  process.exit(0);
}

const here = dirname(fileURLToPath(import.meta.url));
const ui = join(here, '..', 'ui');
const permitted = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
const csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'";
let selectedPort = 0;
let window;

protocol.registerSchemesAsPrivileged([{ scheme: 'viffr', privileges: { standard: true, secure: true } }]);

async function bundledAsset(request) {
  const url = new URL(request.url);
  const file = normalize(join(ui, decodeURIComponent(url.pathname)));
  const inside = relative(ui, file);
  if (request.method !== 'GET' || url.host !== 'desktop' || !inside || inside.startsWith('..') || isAbsolute(inside)) return new Response('Not found', { status: 404 });
  const response = await net.fetch(pathToFileURL(file).href);
  const headers = new Headers(response.headers);
  headers.set('content-security-policy', csp);
  return new Response(response.body, { status: response.status, headers });
}

function confirmUnsavedClose(event) {
  // The web app's beforeunload handler has already flushed drafts and layouts.
  const choice = dialog.showMessageBoxSync(window, {
    type: 'warning', buttons: ['Close anyway', 'Cancel'], defaultId: 1, cancelId: 1,
    message: 'Some changes have not been saved.',
    detail: 'Close the desktop anyway? Your terminal sessions will keep running.',
  });
  if (choice === 0) event.preventDefault();
}

function createWindow() {
  window = new BrowserWindow({
    width: 1440, height: 960, minWidth: 800, minHeight: 600,
    title: app.getName(), backgroundColor: '#080d15', autoHideMenuBar: true,
    icon: join(ui, 'brand.png'),
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  const contents = window.webContents;
  const guard = (event, url) => {
    if (canNavigate(url, selectedPort)) return;
    event.preventDefault();
    if (isExternal(url, selectedPort)) void shell.openExternal(url);
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', (event, url) => { if (!canNavigate(url, selectedPort)) event.preventDefault(); });
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (isExternal(url, selectedPort)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-prevent-unload', confirmUnsavedClose);
  if (!app.isPackaged) contents.on('before-input-event', (_, input) => {
    if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))) contents.toggleDevTools();
  });
  void window.loadURL(bundledPage);
}

function applicationMenu() {
  // macOS needs an application menu for standard shortcuts; other platforms get none.
  if (process.platform !== 'darwin') return null;
  return Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(() => {
    protocol.handle('viffr', bundledAsset);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
      callback(permitted.has(permission) && isService(details.requestingUrl ?? contents.getURL(), selectedPort)));
    session.defaultSession.setPermissionCheckHandler((_, permission, origin) => permitted.has(permission) && isService(origin, selectedPort));
    ipcMain.handle('viffr:connect', async (event, port) => {
      try {
        if (event.sender !== window?.webContents || !isBundled(event.senderFrame?.url)) throw new Error('Only the connection screen can select a service.');
        await check(validatePort(port));
        selectedPort = port;
        return { url: serviceUrl(port) };
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
    });
    Menu.setApplicationMenu(applicationMenu());
    createWindow();
  });
  // Closing the window exits the shell only; the service and terminals keep running.
  app.on('window-all-closed', () => app.quit());
}
