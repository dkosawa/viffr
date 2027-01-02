// Installed builds can provision the independent service on first use.
import { existsSync } from 'node:fs';
import { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, session, shell, systemPreferences } from 'electron';
import { dirname, join, normalize, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundledPage, canNavigate, isBundled, isExternal, isService, microphoneRequest, serviceUrl, validatePort } from './policy.mjs';
import { check, connectLocal } from './probe.mjs';

// Package verification must work without a display or a running service.
if (process.argv.includes('--describe')) {
  process.stdout.write('{"application":"viffr-desktop","protocol":1}\n');
  process.exit(0);
}

const desktopVersion = app.getVersion() + (app.isPackaged ? '' : ' (development)');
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

const setupModule = join(process.resourcesPath, 'desktop-service.mjs');
const windowsInstaller = process.platform === 'win32' && app.isPackaged && existsSync(setupModule);
let startupBusy = false;
async function chooseStartup(progress) {
  if (!windowsInstaller || startupBusy || !selectedPort) return;
  startupBusy = true;
  try {
    const { servicePaths, takeStartupChoice, configureStartup, usesBootTask, bootTaskRunning, applyDesktopStartup } =
      await import(pathToFileURL(setupModule).href);
    const paths = servicePaths();
    const installer = !!progress;
    let requested = installer ? await takeStartupChoice() : undefined;
    if (installer && (!requested || (requested === 'personal' && !usesBootTask(paths)))) return;
    const current = await configureStartup(paths, 'status');
    if (requested === 'personal' && current === 'personal') return;
    // The installer already explained the choice. The menu needs its own
    // confirmation, including a way to activate an idle Alpha 6 boot task.
    if (!installer) {
      const boot = current === 'always-on';
      const idle = boot && !await bootTaskRunning(paths);
      const buttons = idle ? ['Start Always On now', 'Use Personal', 'Cancel'] :
        [boot ? 'Use Personal' : 'Set up Always On', 'Cancel'];
      const choice = await dialog.showMessageBox(window, {
        type: boot ? 'question' : 'warning',
        message: idle ? 'Always On is scheduled but inactive.' : boot ? 'Switch to Personal?' : 'Switch to Always On?',
        detail: [
          'Personal starts when you sign in. Always On also runs while signed out. Use it only on a trusted PC. Other local users may be able to access your terminals.',
          !boot ? 'Approve Windows startup and enter your Windows password in the Windows prompt. A PIN won’t work.' :
            'Switching to Personal requires Windows approval.',
          'Viffr reconnects automatically. No Windows restart is needed. Keep your PC awake for remote access.',
        ].join('\n\n'),
        buttons, defaultId: buttons.length - 1, cancelId: buttons.length - 1,
      });
      if (choice.response === buttons.length - 1) return;
      requested = boot && !(idle && choice.response === 0) ? 'personal' : 'always-on';
    }
    await applyDesktopStartup(selectedPort, requested, progress);
    if (!installer) await dialog.showMessageBox(window, {
      message: requested === 'always-on' ? 'Always On is running.' : 'Personal mode is running.',
      detail: 'Your dashboard is ready. No Windows restart is needed.',
    });
  } catch (error) {
    await dialog.showMessageBox(window, { type: 'warning', message: 'Couldn’t confirm Windows startup settings',
      detail: (error instanceof Error ? error.message : String(error)) + '\n\nPress Alt and choose Viffr → Windows startup to try again.' });
  } finally { startupBusy = false; }
}

async function openLocal(port, progress) {
  if (!app.isPackaged || !existsSync(setupModule)) return connectLocal(port);
  const { ensureService, upgradeService } = await import(pathToFileURL(setupModule).href);
  const start = async () => {
    await ensureService(process.resourcesPath, app.getVersion(), port, progress);
    progress('Waiting for the dashboard to respond…');
  };
  const upgrade = (localPort, running) => upgradeService(process.resourcesPath, app.getVersion(), localPort, running, progress);
  await connectLocal(port, start, undefined, upgrade);
}

let microphonePort;
async function allowMicrophone(contents, details) {
  const port = selectedPort;
  const trusted = () => contents === window?.webContents && !contents.isDestroyed() &&
    port === selectedPort && isService(contents.getURL(), port);
  if (!trusted() || !microphoneRequest(details, port)) return false;
  if (microphonePort === port) return true;
  const { response } = await dialog.showMessageBox(window, {
    type: 'question', message: 'Allow Viffr to use your microphone?',
    detail: 'Allow voice input in this dashboard until you quit Viffr.',
    buttons: ['Allow', 'Cancel'], defaultId: 1, cancelId: 1,
  });
  if (response !== 0 || !trusted()) return false;
  if (systemPreferences.askForMediaAccess && !await systemPreferences.askForMediaAccess('microphone')) return false;
  if (!trusted()) return false;
  microphonePort = port;
  return true;
}

function createWindow() {
  window = new BrowserWindow({
    width: 1440, height: 960, minWidth: 800, minHeight: 600,
    title: app.getName(), backgroundColor: '#080d15', autoHideMenuBar: true,
    icon: join(ui, 'brand.png'),
    webPreferences: { additionalArguments: [`--viffr-desktop-version=${desktopVersion}`], preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  const contents = window.webContents;
  // Older dashboards do not have About. Keep the shell version visible there too.
  window.on('page-title-updated', (event, title) => {
    event.preventDefault();
    window.setTitle(`${title} · Desktop ${desktopVersion}`);
  });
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
  // Changes originate only in the local installer or this native menu.
  if (windowsInstaller) return Menu.buildFromTemplate([{ label: '&Viffr', submenu: [
    { label: 'Windows startup…', click: () => void chooseStartup() },
    { type: 'separator' }, { role: 'quit' },
  ] }, { role: 'editMenu' }]);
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
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      if (permission === 'media') {
        void allowMicrophone(contents, details).then(callback, () => callback(false));
      } else callback(permitted.has(permission) && isService(details.requestingUrl ?? contents.getURL(), selectedPort));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) => {
      if (!isService(origin, selectedPort)) return false;
      if (permission !== 'media') return permitted.has(permission);
      return contents === window?.webContents && microphonePort === selectedPort && !details.embeddingOrigin &&
        details.mediaType === 'audio' && isService(details.securityOrigin ?? origin, selectedPort);
    });
    let connecting = false;
    ipcMain.handle('viffr:connect', async (event, port) => {
      if (connecting) return { error: 'Viffr is already starting.' };
      connecting = true;
      try {
        if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame || !isBundled(event.senderFrame?.url)) throw new Error('Only the connection screen can select a service.');
        const progress = message => {
          if (!event.sender.isDestroyed() && isBundled(event.sender.getURL())) event.sender.send('viffr:progress', message);
        };
        await openLocal(validatePort(port), progress);
        selectedPort = port;
        if (windowsInstaller) {
          await chooseStartup(progress);
          // A failed handoff must leave Retry available on the connection screen.
          await check(port);
        }
        return { url: serviceUrl(port) };
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
      finally { connecting = false; }
    });
    Menu.setApplicationMenu(applicationMenu());
    createWindow();
  });
  // Closing the window exits the shell only; the service and terminals keep running.
  app.on('window-all-closed', () => app.quit());
}
