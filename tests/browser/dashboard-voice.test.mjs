import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import WebSocket from 'ws';
import { proxyApi } from '../../apps/host/web/proxy.ts';

// Supply a native Chrome/Chromium executable explicitly. Speech and host APIs are mocked;
// the full WorkspaceDashboard and its resource components are production code.
const browserOptions = {
  timeout: process.env.VIFFR_TEST_VOICE_DATA_DIR ? 300000 : 180000, skip: !process.env.VIFFR_TEST_CHROME && 'Set VIFFR_TEST_CHROME to a Chrome/Chromium executable.',
};
async function withDashboard(run, microphone = process.env.VIFFR_TEST_VOICE_SAMPLE) {
  const root = mkdtempSync(join(tmpdir(), 'viffr-dashboard-voice-'));
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const fixture = fileURLToPath(new URL('./fixtures/dashboard-voice.tsx', import.meta.url)).replaceAll('\\', '/');
  writeFileSync(join(root, 'index.html'), `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"/></head><body><div id="root"></div><script type="module" src="/@fs/${fixture}"></script></body></html>`);
  const server = await createServer({ configFile: false, root, publicDir: join(source, 'apps/web/public'), cacheDir: join(root, 'cache'), optimizeDeps: { entries: ['index.html'] },
    server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/chrome/**'] }, fs: { allow: [root, source] } },
    plugins: [{ name: 'optional-local-transcription-test', configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url === '/api/files/transfer/' + 'a'.repeat(64) + '/download') {
          response.writeHead(200, { 'content-disposition': 'attachment; filename="viffr-cloudflare-dns.txt"', 'content-type': 'application/octet-stream' });
          response.end('DNS fixture'); return;
        }
        if (process.env.VIFFR_TEST_VOICE_DATA_DIR && request.url?.startsWith('/api/dictation/')) {
          proxyApi(request, response, { dataDirectory: process.env.VIFFR_TEST_VOICE_DATA_DIR, hostPort: Number(process.env.VIFFR_TEST_VOICE_HOST_PORT || 4317), webPort: server.httpServer.address().port }); return;
        }
        next();
      });
    } }] });
  let chrome, socket;
  try {
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    chrome = spawn(process.env.VIFFR_TEST_CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--remote-debugging-port=0', `--user-data-dir=${join(root, 'chrome')}`, ...(microphone ? [`--use-file-for-fake-audio-capture=${microphone}`] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let logs = ''; chrome.stderr.on('data', data => logs += data);
    let debugPort;
    for (let i = 0; i < 100; i++) { debugPort = logs.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]; if (debugPort) break; await delay(100); }
    assert.ok(debugPort, logs);
    const page = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
    socket = new WebSocket(page.webSocketDebuggerUrl); await new Promise(resolve => socket.once('open', resolve));
    let id = 0; const pending = new Map();
    socket.on('message', data => { const result = JSON.parse(data); if (result.id) { const operation = pending.get(result.id); pending.delete(result.id); result.error ? operation.reject(result.error) : operation.resolve(result.result); } });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, method, params })); });
    const evaluate = async expression => {
      const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
      assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value;
    };
    const until = async expression => { for (let i = 0; i < 300; i++) { if (await evaluate(expression)) return; await delay(100); } throw new Error(`Timed out: ${expression}\n${await evaluate('document.body.innerText')}\n${JSON.stringify(await evaluate('window.voiceTest?.errors'))}`); };
    const selector = '.voice-prompt-enabled .card-resource-item[title^=\"Stock Scout\"]';
    const position = () => evaluate(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    const mouse = (type, point) => cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
    const click = label => evaluate(`Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()===${JSON.stringify(label)}||x.getAttribute('aria-label')===${JSON.stringify(label)}).click()`);
    const tap = async point => { await mouse('mousePressed', point); await mouse('mouseReleased', point); };
    const hold = async () => { const point = await position(); await mouse('mousePressed', point); await delay(700); await mouse('mouseReleased', point); await until("!!document.querySelector('.terminal-dictate')"); };
    const load = async query => {
      await cdp('Page.navigate', { url: origin + '/' + query });
      await until(`!!document.querySelector('${selector}')`);
      await evaluate("document.querySelectorAll('details').forEach(x=>x.open=true)");
      await delay(150);
    };
    await cdp('Emulation.setDeviceMetricsOverride', {width: 1100, height: 960, deviceScaleFactor: 1, mobile: false});
    const openCard = async name => {
      await evaluate(`document.querySelector('.card-resource-item[title^="${name}"]').click()`);
      await until(`!!document.querySelector('.terminal-card[data-front=true] .desktop-window[aria-label="${name}"] .xterm')`);
    };
    const mode = name => evaluate(`Array.from(document.querySelectorAll('.terminal-card[data-front=true] .terminal-mode button')).find(b => b.textContent===${JSON.stringify(name)}).click()`);
    const frontChat = () => evaluate("document.querySelector('.terminal-card[data-front=true] .terminal-view').dataset.chat");
    await run({origin, cdp, evaluate, until, selector, position, mouse, tap, click, hold, load, openCard, mode, frontChat});
  } finally {
    socket?.close();
    if (chrome && chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; }
    await server.close(); rmSync(root, { recursive: true, force: true });
  }
}

test('Session Files on a phone shows only host-confirmed files and fails closed', browserOptions, () =>
  withDashboard(async ({ cdp, evaluate, until, load, openCard }) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await load('?multi');
    await evaluate(`{
      voiceTest.screen = 'www.viffr.com\\r\\nmissing.txt\\r\\nviffr.service\\r\\nAttachments/viffr-cloudflare.txt\\r\\nGPT-6.3-Astra\\r\\n';
      const original = window.fetch;
      window.fetch = (url, init) => {
        if (!String(url).startsWith('/api/files/session-files?')) return original(url, init);
        voiceTest.candidates = JSON.parse(init.body).paths;
        return new Promise(resolve => { voiceTest.verify = (result, status) => resolve(Response.json(result, { status })); });
      };
    }`);
    await openCard('Stock Scout');
    await until("document.querySelector('.xterm-rows')?.textContent.includes('GPT-6.3-Astra')");
    const openFiles = () => evaluate("document.querySelector('.session-files-button').click()");
    const listed = () => evaluate("[...document.querySelectorAll('.session-file-name strong')].map(el => el.textContent)");
    await openFiles();
    await until('!!voiceTest.verify');
    assert.deepEqual(await evaluate('voiceTest.candidates'),
      ['GPT-6.3-Astra', 'Attachments/viffr-cloudflare.txt', 'viffr.service', 'missing.txt', 'www.viffr.com']);
    assert.deepEqual(await listed(), []);
    await evaluate("voiceTest.verify({ paths: ['Attachments/viffr-cloudflare.txt'] }, 200)");
    await until("!!document.querySelector('.session-file-name')");
    assert.deepEqual(await listed(), ['viffr-cloudflare.txt']);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.session-transfers h3')].map(el => el.textContent)"),
      ['Add files to session', 'Download files from session']);
    assert.equal(await evaluate("document.querySelectorAll('.session-uploads .attachment-picker').length"), 3);
    assert.ok(await evaluate("document.querySelector('.session-uploads').getBoundingClientRect().bottom <= document.querySelector('.session-files').getBoundingClientRect().top"));
    assert.ok(await evaluate("document.querySelector('.transfer-dialog').scrollWidth <= document.querySelector('.transfer-dialog').clientWidth"));
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'session-files.png'),
      Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
    await evaluate("voiceTest.screen = 'Screen cleared'; voiceTest.verify = null; document.querySelector('.transfer-dialog header button').click()");
    await until("document.querySelector('.xterm-rows')?.textContent.includes('Screen cleared')");
    await openFiles();
    await until('!!voiceTest.verify');
    await evaluate("voiceTest.verify({ error: 'Host unavailable' }, 503)");
    await until("!!document.querySelector('.session-files [role=alert]')");
    assert.deepEqual(await listed(), []);
    assert.ok(await evaluate("!!document.querySelector('.session-files input[name=path]')"));
  }));

test('approved phone retains sound settings after losing local preferences and reports failed saves', browserOptions, () =>
  withDashboard(async ({ cdp, evaluate, until, load, click }) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    const openSounds = async () => {
      await load('?multi&stacks&feedback&phone-navigation&approvalDevice');
      await evaluate("Object.defineProperty(navigator, 'vibrate', {value:undefined})");
      await click('Dashboard settings'); await click('Sounds & vibration');
      await until("!!document.querySelector('.sound-settings')");
    };
    const controls = () => evaluate("Array.from(document.querySelectorAll('.sound-settings input'), i=>i.checked)");
    const saved = "document.querySelector('.sound-settings').innerText.includes('Saved for this device.')";
    await openSounds();
    await evaluate("document.querySelector('.sound-settings input').click(); document.querySelectorAll('.card-sound-settings input')[1].click()");
    await until(saved);
    assert.deepEqual(await evaluate("JSON.parse(sessionStorage.savedFeedback)"),
      {sounds:false, cardSounds:true, cardMedia:true, haptics:true});
    await evaluate("localStorage.removeItem('viffr.sounds'); localStorage.setItem('viffr.cardMedia','off')");
    await openSounds();
    assert.deepEqual(await controls(), [false, true, true], 'the host restores feedback before the panel opens');
    await evaluate("sessionStorage.rejectFeedback='yes'; document.querySelector('.sound-settings input').click()");
    await until("!!document.querySelector('.sound-settings [role=alert]')");
    assert.equal(await evaluate('voiceTest.providerSaves.length'), 0, 'sounds save apart from dictation');
    await evaluate("sessionStorage.removeItem('rejectFeedback'); document.querySelector('.sound-settings [role=alert] button').click()");
    await until(saved);
    await openSounds();
    assert.deepEqual(await controls(), [true, true, true]);
  }));

test('card feedback follows phone workspace and app changes with independent sound and vibration', browserOptions, () =>
  withDashboard(async ({ cdp, evaluate, until, load, click, openCard }) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
    const open = async () => {
      await load('?multi&stacks&feedback');
      await evaluate(`{
        window.clicks = 0; window.pulses = [];
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function(...args) { clicks++; return start.apply(this, args); };
        Object.defineProperty(navigator, 'vibrate', { configurable:true, value:ms => { pulses.push(ms); return true; } });
      }`);
    };
    const touch = (type, x = 180, y = 280) => cdp('Input.dispatchTouchEvent', {
      type, touchPoints:type === 'touchEnd' ? [] : [{ x, y }],
    });
    const swipe = async (x, y) => {
      await touch('touchStart');
      await touch('touchMove', x, y);
      await touch('touchEnd');
      await delay(150);
    };
    const cues = () => evaluate('[clicks, pulses]');
    await open();
    await swipe(178, 205);
    await swipe(164);
    assert.deepEqual(await cues(), [0, []], 'vertical scroll and short drags stay silent');
    await swipe(90);
    assert.deepEqual(await cues(), [1, [8]], 'quick workspace swipe');
    await click('Previous workspace');
    assert.deepEqual(await cues(), [2, [8, 8]]);
    await touch('touchStart'); await touch('touchMove', 150);
    await until("!!document.querySelector('.workspace-reel[open]')");
    await touch('touchMove'); await touch('touchEnd');
    await delay(250);
    assert.deepEqual(await cues(), [3, [8, 8, 8]], 'holding and settling on one card gives a single tick');
    await evaluate("document.querySelector('.workspace-reel .reel-back').click()");
    await evaluate("document.querySelector('.workspace-slot:not([hidden]) .card-resource-item[data-kind=browser]').click()");
    await until("!!document.querySelector('.terminal-card[data-front=true] [aria-label=Files]')");
    await click('Dashboard');
    await openCard('Stock Scout');
    await evaluate("Object.defineProperty(navigator, 'vibrate', { value:undefined })");
    await swipe(90);
    await until("!!document.querySelector('.terminal-card[data-front=true] [aria-label=Files]')");
    assert.deepEqual(await cues(), [4, [8, 8, 8]], 'app switching still ticks without vibration support');
    await load('?multi&stacks&feedback&phone-navigation');
    await evaluate("Object.defineProperty(navigator, 'vibrate', { value:undefined })");
    await click('Dashboard settings');
    await click('Voice');
    await until("!!document.querySelector('.voice-settings fieldset')");
    assert.doesNotMatch(await evaluate("document.querySelector('.settings-content').innerText"), /tick|vibrat|haptic|sound/i, 'Voice holds only dictation settings');
    await click('Sounds & vibration');
    await until("!!document.querySelector('.sound-settings small')");
    assert.match(await evaluate("document.querySelector('.sound-settings').innerText"), /support vibration/);
    await evaluate(`{
      window.mediaTicks = 0; window.previewTicks = 0; window.buffers = new Set();
      Object.defineProperty(navigator, 'audioSession', { configurable:true, value:undefined });
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = async function() {
        if (window.blockAudio) throw new DOMException('Gesture required', 'NotAllowedError');
        await play.call(this); mediaTicks++;
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(...args) {
        previewTicks++; buffers.add(this.buffer); return start.apply(this, args);
      };
    }`);
    await click('Test sound');
    await until("previewTicks === 1");
    await evaluate("Array.from(document.querySelectorAll('.card-sound-settings label')).find(label=>label.textContent.includes('as media')).click()");
    await evaluate('window.blockAudio = true');
    await click('Test sound');
    await until("document.querySelector('.card-sound-settings').innerText.includes('didn’t start')");
    await evaluate('window.blockAudio = false');
    await click('Test sound');
    await until("mediaTicks === 1");
    assert.equal(await evaluate("localStorage.getItem('viffr.cardMedia')"), 'on');
    assert.ok(await evaluate("document.querySelector('.card-sound-settings').scrollWidth <= document.querySelector('.card-sound-settings').clientWidth"));
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'card-sound.png'), Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await click('Close settings');
    await swipe(90);
    await until("mediaTicks === 2");
    await evaluate('window.blockAudio = true');
    await touch('touchStart'); await touch('touchMove', 150);
    await until("!!document.querySelector('.workspace-reel[open]')");
    await touch('touchMove');
    await evaluate('window.blockAudio = false');
    await touch('touchEnd');
    await until("mediaTicks === 3");
    assert.equal(await evaluate('previewTicks'), 1, 'retrying on release uses the selected playback mode');
    await evaluate("document.querySelector('.workspace-reel .reel-back').click()");
    await evaluate(`Object.defineProperty(navigator, 'audioSession', { value:{ type:'auto' } })`);
    await click('Next workspace');
    await click('Previous workspace');
    assert.deepEqual(await evaluate("[navigator.audioSession.type, previewTicks, mediaTicks, buffers.size]"),
      ['playback', 3, 3, 1], 'media routing reuses the decoded click without restarting the player');
    assert.ok(await evaluate("[...buffers][0].duration < .016"));
    await until("navigator.audioSession.type === 'auto'");
    await click('Dashboard settings'); await click('Sounds & vibration');
    await evaluate("Array.from(document.querySelectorAll('.card-sound-settings label')).find(label=>label.textContent.includes('as media')).click()");
    await evaluate("Array.from(document.querySelectorAll('.sound-settings label')).find(label=>label.textContent.includes('Soft tick')).click()");
    assert.equal(await evaluate("localStorage.getItem('viffr.cardSounds')"), 'off');
    await open();
    await click('Next workspace');
    assert.deepEqual(await cues(), [0, [8]], 'muting ticks keeps haptics');
    await evaluate("localStorage.setItem('viffr.cardSounds','on'); localStorage.setItem('viffr.sounds','off'); localStorage.setItem('viffr.haptics','off')");
    await open();
    await evaluate(`(async () => {
      const audio = window.testAudio = new AudioContext();
      await audio.suspend();
      const resume = audio.resume.bind(audio);
      window.wakeDelay = 220;
      audio.resume = async () => { await new Promise(resolve=>setTimeout(resolve, wakeDelay)); return resume(); };
      window.AudioContext = class { constructor() { return audio; } };
    })()`);
    await click('Next workspace');
    await click('Next workspace');
    await until('clicks === 1');
    await delay(100);
    assert.deepEqual(await cues(), [1, []], 'a slow audio start plays only the latest tick with dictation and haptics muted');
    await evaluate("wakeDelay = 500; testAudio.suspend()");
    await click('Previous workspace');
    await until("testAudio.state === 'running'");
    assert.deepEqual(await cues(), [1, []], 'a late audio start does not replay an old swipe');
    await click('Next workspace');
    assert.deepEqual(await cues(), [2, []], 'the next step plays immediately');
  }));

test('terminal dock actions, tap-to-dictate, touch scrolling and copying', browserOptions, () =>
  withDashboard(async ({origin, cdp, evaluate, until, selector, position, mouse, tap, click, hold, load, openCard, mode, frontChat}) => {
    await load('?multi');
    await click('Open workspace Stocks');
    assert.equal(await evaluate('voiceTest.workspaceOpens'), 1, 'wide screens still open the desktop');
    await openCard('Stock Scout');
    assert.equal(await frontChat(), 'true', 'AI terminals start in Chat');
    await mode('Terminal');
    await openCard('Shell');
    assert.equal(await frontChat(), 'false', 'shells stay in Terminal');
    assert.equal(await evaluate("document.querySelectorAll('.terminal-card:not([hidden]) .terminal-view').length"), 2);
    assert.equal(await evaluate("new Set([...document.querySelectorAll('.desktop-window')].map(x=>x.style.left)).size"), 2);
    await openCard('Stock Scout');
    assert.equal(await evaluate('voiceTest.clients.length'), 2, 'raising a preview keeps both original connections');
    await evaluate("document.querySelector('.terminal-tabs button:last-child').click()");
    await until("!!document.querySelector('.terminal-card[data-front=true] [aria-label=Shell]')");
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'terminal-windows.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await evaluate("document.querySelector('.terminal-card[data-front=true] [aria-label=\"Minimize view\"]').click()");
    await until("document.querySelectorAll('.terminal-card').length===1");
    await click('Dashboard'); await openCard('Tools session');
    assert.equal(await frontChat(), 'true', 'the same terminal ID in a different workspace has an independent view');
    await mode('Terminal');
    assert.equal(await evaluate("document.querySelectorAll('.terminal-card').length"), 2, 'terminal identities include the workspace');
    assert.deepEqual(await evaluate('voiceTest.exits'), []);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await cdp('Emulation.setTouchEmulationEnabled',{enabled:true});
    await load('?multi&scroll=history');
    await openCard('Stock Scout');
    assert.equal(await frontChat(), 'false', 'Terminal preference survived navigation');
    const tapDashboard = async () => {
      const point = await evaluate(`(() => {
        const button = document.querySelector('.terminal-switcher .terminal-dashboard');
        const r = button.getBoundingClientRect();
        if (r.height < 44 || r.right > innerWidth || r.bottom > visualViewport.height) return null;
        return {x:r.x+r.width/2, y:r.y+r.height/2};
      })()`);
      assert.ok(point, 'the Dashboard button fits above the bottom of the visible screen');
      await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
      await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    await tapDashboard();
    await until("!!document.querySelector('.terminal-previews.collapsed')");
    await click('Resume (1)');
    await until("!!document.querySelector('.terminal-card:not([hidden])')");
    for (const name of ['Shell', 'Claude Code']) {
      await click('Add terminal'); await until("!!document.querySelector('.terminal-previews.collapsed')");
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.terminal-windows')).display"), 'none');
      await openCard(name);
    }
    assert.equal(await frontChat(), 'true', 'another AI terminal in the same workspace defaults to Chat');
    await mode('Terminal');
    const front = () => evaluate("document.querySelector('.terminal-card:not([hidden]) .desktop-window').getAttribute('aria-label')");
    const dragCard = async (dx,dy,cancel=false) => {
      const point = {x:180,y:280};
      await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
      for(let i=1;i<=6;i++)await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:point.x+dx*i/6,y:point.y+dy*i/6}]});
      await cdp('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});
      await delay(240);
    };
    await delay(300);
    assert.equal(await evaluate("document.querySelectorAll('.terminal-card:not([hidden])').length"), 1);
    assert.equal(await evaluate("document.querySelectorAll('.terminal-card').length"), 3);
    await until("document.querySelector('.terminal-card:not([hidden]) .xterm-rows').textContent.includes('History line 120')");
    assert.equal(await evaluate(`(() => {
      const card = document.querySelector('.terminal-card:not([hidden])');
      const screen = card.querySelector('.xterm-screen').getBoundingClientRect(), output = card.querySelector('.terminal-screen').getBoundingClientRect();
      return screen.bottom <= output.bottom && screen.right <= output.right;
    })()`), true, 'the bottom row and rightmost column fit within the card');
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'terminal-stack.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await evaluate("Object.defineProperty(visualViewport,'height',{value:490,configurable:true}); visualViewport.dispatchEvent(new Event('resize'))");
    await until("document.querySelector('.terminal-switcher').getBoundingClientRect().bottom===490");
    await tapDashboard();
    await until("!!document.querySelector('.terminal-previews.collapsed')");
    await click('Resume (3)');
    await until("!!document.querySelector('.terminal-card:not([hidden])')");
    assert.equal(await front(), 'Claude Code');
    await evaluate("delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize'))");
    await until("document.querySelector('.terminal-switcher').getBoundingClientRect().bottom===844");
    await dragCard(-110,3); assert.equal(await front(), 'Stock Scout');
    await dragCard(-100,0); assert.equal(await front(), 'Shell');
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:180,y:280}]});
    await delay(650);
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await until("!!document.querySelector('.terminal-card:not([hidden]) .terminal-copy-view')");
    await dragCard(110,0); assert.equal(await front(), 'Shell', 'swiping selected text does not change terminals');
    await click('Done');
    await until("!document.querySelector('.terminal-card:not([hidden]) .terminal-copy-view')");
    await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    await dragCard(110,0); assert.equal(await front(), 'Stock Scout');
    await dragCard(100,0); assert.equal(await front(), 'Claude Code');
    await dragCard(90,0,true); await dragCard(20,0); await dragCard(3,100);
    assert.equal(await front(), 'Claude Code', 'canceled, short and vertical gestures stay on the same terminal');
    assert.deepEqual(await evaluate("voiceTest.writes.filter(x=>x.action==='write')"), []);
    assert.deepEqual(await evaluate('voiceTest.exits'), []);
    const feedback = () => evaluate(`window.ticks=[]; Object.defineProperty(navigator,'vibrate',{value:ms=>{ticks.push(ms);return true}})`);
    await feedback();
    const touchCard = (type, dx = 0) => cdp('Input.dispatchTouchEvent', {type,
      touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x: 180 + dx, y: 280 }]});
    const holdSwipe = async dx => {
      await touchCard('touchStart');
      await touchCard('touchMove', dx);
      await until("!!document.querySelector('.terminal-reel[open]')");
    };
    const chosen = () => evaluate("document.querySelector('.reel-caption strong').textContent");
    const previewType = () => evaluate("document.querySelector('.reel-card[data-selected=true] .reel-header strong')?.textContent");
    const visibleRows = await evaluate(`[...document.querySelectorAll('.terminal-card[data-front=true] .xterm-rows>div')].map(line=>line.textContent.trimEnd()).join('\\n').trimEnd()`);
    assert.equal(await evaluate("!!document.querySelector('.terminal-scrubber')"), false);
    await touchCard('touchStart'); await touchCard('touchMove', 80); await touchCard('touchMove', 5);
    await delay(400);
    assert.equal(await evaluate("!!document.querySelector('.terminal-reel[open]')"), false, 'returning before the hold cancels cycling');
    await touchCard('touchEnd');
    await holdSwipe(26);
    await touchCard('touchMove', 0);
    assert.equal(await chosen(), 'Shell');
    assert.equal(await previewType(), 'Shell');
    assert.equal(await evaluate("document.querySelectorAll('.reel-card pre')[2].textContent"), visibleRows);
    await delay(420); assert.equal(await chosen(), 'Shell');
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'terminal-reel.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    assert.deepEqual(await evaluate('ticks'), [8]);
    await touchCard('touchMove', 22); await delay(360);
    assert.deepEqual(await evaluate('ticks'), [8], 'a slight offset moves more slowly than a long swipe');
    await touchCard('touchMove', 70); await until('ticks.length>=2');
    await touchCard('touchMove', 0);
    assert.equal(await chosen(), 'Stock Scout');
    assert.equal(await front(), 'Claude Code', 'browsing does not switch the active terminal');
    await touchCard('touchMove', -70); await until('ticks.length>=5');
    await touchCard('touchCancel');
    const paused = await chosen();
    await evaluate("window.dispatchEvent(new Event('resize'))");
    await delay(350);
    assert.equal(await chosen(), paused, 'interrupted gestures and viewport changes leave the cards open');
    await cdp('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
    await cdp('Input.dispatchKeyEvent', {type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
    await until("!document.querySelector('.terminal-reel[open]')");
    assert.equal(await front(), 'Claude Code');
    await holdSwipe(-26); assert.equal(await chosen(), 'Stock Scout');
    await touchCard('touchEnd'); await delay(500);
    assert.equal(await chosen(), 'Stock Scout', 'lifting pauses the carousel without selecting');
    assert.equal(await front(), 'Claude Code');
    const flick = async dx => {
      await touchCard('touchStart');
      // Send the release with the move so slow compositor round trips don't simulate a hold.
      await Promise.all([touchCard('touchMove', dx), touchCard('touchEnd')]);
    };
    const stroke = async dx => { await flick(dx); await delay(240); };
    await stroke(-28); assert.equal(await chosen(), 'Shell', 'resume without another hold');
    await stroke(28); assert.equal(await chosen(), 'Stock Scout');
    // A fast release coasts across several cards. Catch it, then lift without selecting.
    const beforeFlick = await evaluate('ticks.length');
    await flick(-140);
    await until(`ticks.length >= ${beforeFlick + 2}`);
    await touchCard('touchStart');
    const caught = await chosen();
    await delay(320); assert.equal(await chosen(), caught);
    await touchCard('touchEnd'); await delay(350);
    assert.equal(await chosen(), caught);
    assert.equal(await front(), 'Claude Code');
    for (let i = 0; i < 2 && await chosen() !== 'Stock Scout'; i++) await stroke(-28);
    assert.equal(await chosen(), 'Stock Scout');
    const tapCurrentCard = async () => {
      await touchCard('touchStart'); await touchCard('touchEnd');
      await until("!document.querySelector('.terminal-reel[open]')");
      await delay(220);
    };
    await tapCurrentCard();
    assert.equal(await front(), 'Stock Scout');
    await holdSwipe(30); await touchCard('touchEnd');
    const outside = (type, x = 180) => cdp('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y:760}]});
    const tapOutside = async () => {
      await outside('touchStart'); await outside('touchEnd');
      await until("!document.querySelector('.terminal-reel[open]')");
    };
    await outside('touchStart'); await outside('touchMove', 150); await outside('touchEnd');
    await delay(400);
    assert.equal(await chosen(), 'Stock Scout', 'swiping below the cards also browses without exiting');
    await tapOutside();
    await until("!!document.querySelector('.terminal-previews.collapsed')");
    assert.deepEqual(await evaluate('voiceTest.exits'), []);
    await click('Resume (3)');
    await until("!!document.querySelector('.terminal-card:not([hidden])')");
    assert.equal(await front(), 'Stock Scout', 'returning to the dashboard keeps the original terminal');
    assert.deepEqual(await evaluate("voiceTest.writes.filter(x=>x.action==='write')"), []);
    await dragCard(110,3); assert.equal(await front(), 'Claude Code');
    await click('Next terminal'); assert.equal(await front(), 'Stock Scout');
    await click('Previous terminal'); assert.equal(await front(), 'Claude Code');
    await evaluate("document.querySelector('.terminal-card[data-front=true] [aria-label=\"Close terminal\"]').click()");
    await until("document.querySelectorAll('.terminal-card').length===2");
    assert.deepEqual(await evaluate('voiceTest.exits'), ['claude-r']);
    await cdp('Emulation.setDeviceMetricsOverride',{width:1100,height:960,deviceScaleFactor:1,mobile:false});
    await until("document.querySelectorAll('.terminal-card:not([hidden])').length===2");
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    const activeWorkspace = () => evaluate("document.querySelector('.workspace-stack .workspace-slot:not([hidden]) article').ariaLabel");
    await load('?multi&stacks&phone-navigation');
    assert.equal(await activeWorkspace(), 'Tools', 'a remembered desktop selects its card on phones');
    await evaluate("document.querySelector('.workspace-slot:not([hidden]) .card-name').click()");
    assert.equal(await evaluate("!!document.querySelector('.workspace-content, button.card-open, .card-enter-arrow')"), false);
    const launchFromCard = async selector => {
      const point = await evaluate(`(() => {
        const button = document.querySelector('[aria-label="Launch app in Tools"]');
        const r = button.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        return r.height >= 44 && button.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
      })()`);
      assert.ok(point, 'Launch app is reachable above the resume bar');
      await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await until("document.querySelector('.card-launch-sheet[open] h2')?.textContent === 'Tools'");
      await until(`!!document.querySelector('.app-launcher-entry${selector}[aria-disabled=false]')`);
      assert.equal(await evaluate("document.activeElement.matches('.app-launcher-search')"), false);
      if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'card-launcher.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
      await evaluate(`document.querySelector('.app-launcher-entry${selector}').click()`);
    };
    await launchFromCard('[data-app="file-browser"]');
    await until("!!document.querySelector('.terminal-card[data-front=true] .desktop-window[aria-label=Files]')");
    await tapDashboard();
    await until("!!document.querySelector('.terminal-previews.collapsed')");
    assert.equal(await activeWorkspace(), 'Tools');
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'phone-card.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await launchFromCard('[data-app="terminal"]');
    await until("!!document.querySelector('.create-dialog[open] .profile-option.chosen')");
    await until("!!document.querySelector('.profile-option:enabled .terminal-icon-grok svg')");
    await evaluate("document.querySelector('.profile-option .terminal-icon-grok').closest('button').click()");
    assert.equal(await evaluate("document.querySelector('.create-dialog #terminal-name').placeholder"), 'Grok CLI');
    await until("!!document.querySelector('.profile-option:enabled .terminal-icon-antigravity svg')");
    await evaluate("document.querySelector('.profile-option .terminal-icon-antigravity').closest('button').click()");
    assert.equal(await evaluate("document.querySelector('.create-dialog #terminal-name').placeholder"), 'Antigravity');
    await evaluate("document.querySelector('.profile-option .terminal-icon-shell').closest('button').click()");
    await click('Start terminal');
    await until(`!!document.querySelector('.terminal-card[data-front=true] [aria-label="Tools shell"] .xterm')`);
    assert.match(await evaluate("document.querySelector('.terminal-switcher .terminal-position').innerText"), /Tools\s*2 of 2/);
    await tapDashboard();
    await until("!!document.querySelector('.terminal-previews.collapsed')");
    await launchFromCard('[data-resource="web-app:/fixture/watchlist.vapp"]');
    await until("document.querySelector('.terminal-card[data-front=true] .vapp-title strong')?.textContent === 'My watchlist'");
    assert.match(await evaluate("document.querySelector('.terminal-switcher .terminal-position').innerText"), /Tools\s*3 of 3/);
    assert.equal(await evaluate("!!document.querySelector('.workspace-content')"), false);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await load('?multi&stacks');
    assert.equal(await activeWorkspace(), 'Stocks');
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'workspace-stack.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await click('Grid');
    await evaluate("document.querySelector('.workspace-card').click()");
    assert.equal(await evaluate('voiceTest.workspaceOpens'), 0);
    assert.equal(await evaluate("document.querySelectorAll('.workspace-slot:not([hidden])').length"), 2);
    await click('Stack');
    await stroke(-100);
    assert.equal(await activeWorkspace(), 'Tools');
    await holdSwipe(-30); await touchCard('touchEnd');
    assert.equal(await chosen(), 'Stocks');
    await until("!!document.querySelector('.reel-card[data-selected=true][data-kind=workspace] .reel-theme')");
    assert.match(await evaluate("document.querySelector('.reel-card[data-selected=true] .reel-resources').textContent"), /Stock Scout/);
    const checkWorkspaceShape = async () => {
      await until(`(() => {
        const reel = document.querySelector('.workspace-reel[open]');
        const card = reel.querySelector('[data-selected=true]').getBoundingClientRect();
        const caption = reel.querySelector('.reel-caption').getBoundingClientRect();
        return card.width >= innerWidth * .8 && card.height <= card.width * 1.25 &&
          card.bottom < caption.top && caption.bottom < innerHeight && card.left > 20 &&
          reel.querySelector('[data-selected=false]').getBoundingClientRect().right > 0;
      })()`);
    };
    await checkWorkspaceShape();
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'workspace-reel.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await cdp('Emulation.setDeviceMetricsOverride',{width:320,height:568,deviceScaleFactor:1,mobile:true});
    await checkWorkspaceShape();
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'workspace-reel-small.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await stroke(-28); assert.equal(await chosen(), 'Tools');
    await tapCurrentCard();
    assert.equal(await activeWorkspace(), 'Tools');
    await openCard('Tools session');
    await tapDashboard();
    await until("!!document.querySelector('.terminal-previews.collapsed')");
    assert.equal(await activeWorkspace(), 'Tools');
    await click('Browse workspaces');
    await until("!!document.querySelector('.terminal-reel[open]')");
    await stroke(28);
    await tapCurrentCard();
    assert.equal(await activeWorkspace(), 'Stocks');
    await evaluate("document.querySelector('.workspace-slot:not([hidden]) .card-resource-item[data-kind=browser]').click()");
    await until("!!document.querySelector('.terminal-card[data-front=true] .desktop-window[aria-label=\"Files\"]')");
    const localPosition = () => evaluate("document.querySelector('.terminal-switcher .terminal-position').innerText");
    const allOpen = async count => {
      assert.equal(await evaluate("document.querySelector('.reel-all span').textContent"), String(count));
      await evaluate("document.querySelector('.reel-all').click()");
      await until("!!document.querySelector('.terminal-reel[open]')");
    };
    assert.match(await localPosition(), /Stocks\s*1 of 1/);
    assert.equal(await evaluate("!!document.querySelector('.terminal-switcher .reel-trigger')"), false);
    await allOpen(2);
    await until("!!document.querySelector('.reel-card[data-selected=true][data-kind=app] .reel-theme')");
    assert.equal(await chosen(), 'Files');
    assert.equal(await previewType(), 'File browser');
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'app-reel.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await stroke(28);
    assert.equal(await chosen(), 'Tools session');
    assert.equal(await evaluate("!!document.querySelector('.reel-card[data-selected=true] .reel-theme')"), false);
    await tapCurrentCard();
    assert.equal(await front(), 'Tools session');
    assert.match(await localPosition(), /Tools\s*1 of 1/);
    await tapDashboard();
    await until("!!document.querySelector('.terminal-previews.collapsed')");
    await openCard('Stock Scout');
    await until("document.querySelector('.terminal-card[data-front=true] .xterm-rows').textContent.includes('Stock Scout ready.')");
    assert.match(await localPosition(), /Stocks\s*2 of 2/);
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'workspace-filter-bar.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await stroke(-100);
    assert.equal(await front(), 'Files', 'a normal swipe wraps inside Stocks even when Tools is open');
    const titleSwipe = (type, x) => cdp('Input.dispatchTouchEvent',{type, touchPoints: x ? [{x,y:45}] : []});
    await titleSwipe('touchStart', 140);
    await Promise.all([titleSwipe('touchMove', 230), titleSwipe('touchEnd')]);
    await until("!!document.querySelector('.terminal-card[data-front=true] .desktop-window[aria-label=\"Stock Scout\"]')");
    await click('Browse windows');
    await until("!!document.querySelector('.reel-card[data-selected=true][data-kind=terminal] .reel-theme')");
    assert.equal(await chosen(), 'Stock Scout');
    assert.equal(await previewType(), 'Codex', 'a renamed terminal still identifies its type');
    await until("document.querySelector('.reel-card[data-selected=true] pre').textContent.includes('Stock Scout ready')");
    assert.equal(await evaluate("!!document.querySelector('.reel-card[data-selected=true] .reel-window-footer .reel-theme')"), true);
    assert.equal(await evaluate("document.querySelectorAll('.reel-window-footer').length === 3 && [...document.querySelectorAll('.reel-window-footer')].every(node => node.textContent.includes('Stocks'))"), true);
    await delay(220);
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'codex-reel.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await evaluate("document.querySelector('.reel-scope').click()");
    await until("document.querySelector('.reel-scope').textContent.includes('Only Stocks')");
    assert.equal(await chosen(), 'Stock Scout');
    await stroke(-28);
    assert.equal(await chosen(), 'Tools session');
    await evaluate("document.querySelector('.reel-scope').click()");
    await until("document.querySelector('.reel-scope').textContent.includes('All open')");
    assert.equal(await chosen(), 'Stock Scout');
    await evaluate("document.querySelector('.terminal-reel[open] .reel-back').click()");
    await until("!!document.querySelector('.terminal-previews.collapsed')");
    assert.equal(await activeWorkspace(), 'Stocks');
    await evaluate("document.querySelector('.workspace-slot:not([hidden]) .card-resource-item[data-kind=tool]').click()");
    await until("!!document.querySelector('.terminal-card[data-front=true] .vapp-title strong')");
    await click('Browse windows');
    await until("!!document.querySelector('.reel-card[data-selected=true] .reel-app')");
    assert.equal(await previewType(), 'Viffr app');
    assert.equal(await chosen(), 'My watchlist');
    assert.equal(await evaluate("document.querySelector('.reel-app-body small').textContent"), 'Companies to follow');
    assert.equal(await evaluate("document.querySelectorAll('.terminal-reel iframe').length"), 0);
    await delay(220);
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'vapp-reel.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await stroke(28);
    assert.equal(await previewType(), 'Codex');
    await tapCurrentCard();
    assert.equal(await front(), 'Stock Scout');
    await allOpen(4);
    await stroke(28);
    assert.equal(await chosen(), 'Files');
    await stroke(28);
    assert.equal(await chosen(), 'Tools session');
    await tapCurrentCard();
    assert.match(await localPosition(), /Tools\s*1 of 1/);
    assert.deepEqual(await evaluate('voiceTest.exits'), []);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await cdp('Page.navigate', {url:origin+'/?desktop&multi'});
    await until("window.voiceTest?.errors.length || !!document.querySelector('.workspace-terminal-switcher .terminal-step')");
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await until("document.querySelectorAll('.desktop-window .xterm').length===3");
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'terminal-workspace.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    assert.equal(await evaluate(`[...document.querySelectorAll('.desktop-window')].at(-1).querySelectorAll('.terminal-voice-buttons button').length===2 &&
      [...document.querySelectorAll('.desktop-window')].at(-1).querySelector('.terminal-voice-buttons').getBoundingClientRect().bottom <
      document.querySelector('.workspace-terminal-switcher .app-launcher').getBoundingClientRect().top`),true);
    await holdSwipe(-28); assert.equal(await chosen(), 'Shell');
    assert.equal(await previewType(), 'Shell');
    assert.equal(await evaluate("document.querySelector('.reel-console[data-profile=claude] .reel-header strong').textContent"), 'Claude Code');
    await touchCard('touchEnd');
    await delay(250);
    assert.equal(await evaluate("document.querySelector('.workspace-terminal-switcher strong').textContent"),'Claude Code');
    await stroke(-28); assert.equal(await chosen(), 'Stock Scout');
    await stroke(28); assert.equal(await chosen(), 'Shell');
    await tapCurrentCard();
    assert.equal(await evaluate("document.querySelector('.workspace-terminal-switcher strong').textContent"),'Shell');
    await stroke(-100);
    assert.equal(await evaluate("!!document.querySelector('.terminal-reel[open]')"), false);
    assert.equal(await evaluate("document.querySelector('.workspace-terminal-switcher strong').textContent"),'Stock Scout');
    await holdSwipe(28); await touchCard('touchEnd');
    assert.equal(await chosen(), 'Shell');
    await tapOutside();
    assert.equal(await evaluate("document.querySelector('.workspace-terminal-switcher strong').textContent"),'Stock Scout');
    await tapDashboard();
    await until('voiceTest.dashboardOpens===1');
    assert.deepEqual(await evaluate("voiceTest.writes.filter(x=>x.action==='write')"), []);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await cdp('Emulation.setTouchEmulationEnabled',{enabled:false});
    await cdp('Emulation.setDeviceMetricsOverride',{width:1100,height:960,deviceScaleFactor:1,mobile:false});
    await until("!document.querySelector('.workspace-terminal-switcher')");
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    // Exit from a minimized workspace row without restoring the terminal.
    const dockMenu = async name => {
      await until(`!!document.querySelector('.taskbar-window.is-minimized[title^="Restore ${name}"]')`);
      await evaluate(`document.querySelector('.taskbar-window[title^="Restore ${name}"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:60,clientY:50}))`);
      await until("!!document.querySelector('.context-menu')");
    };
    await cdp('Page.navigate', { url: origin + '/?dock&blocked' });
    await dockMenu('Shell');
    assert.equal(await evaluate("document.querySelector('.context-menu-danger').disabled"), true);
    await cdp('Page.navigate', { url: origin + '/?dock' });
    await until("!document.querySelector('.context-menu')");
    await dockMenu('Stock Scout');
    assert.equal(await evaluate("document.body.innerText.includes('Auto-approve: Always')"), true);
    await click('Exit terminal…'); await until("!!document.querySelector('.terminal-kill-confirm')");
    assert.equal(await evaluate('document.activeElement.textContent'), 'Cancel');
    await click('Cancel'); assert.deepEqual(await evaluate('voiceTest.exits'), []);
    await dockMenu('Shell');
    await evaluate('voiceTest.exitError=true');
    await click('Exit terminal…'); await until("!!document.querySelector('.terminal-kill-confirm')");
    await click('Exit terminal');
    await until("document.querySelector('.terminal-kill-popover [role=alert]')?.textContent==='Cannot verify terminal exit'");
    await evaluate('voiceTest.exitError=false'); await click('Exit terminal');
    await until("document.querySelectorAll('.taskbar-window').length===1");
    assert.deepEqual(await evaluate('voiceTest.exits'), ['sh-r','sh-r']);
    assert.equal(await evaluate('voiceTest.opens'), 0);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    // The workspace retains snapped windows as open, including unavailable terminals.
    const offlineMenu = async selector => {
      await until(`!!document.querySelector('${selector}')`);
      await evaluate(`document.querySelector('${selector}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:60,clientY:50}))`);
      await until("document.querySelector('.context-menu-danger')?.textContent==='Exit terminal…' && !document.querySelector('.context-menu-danger').disabled");
      await click('Exit terminal…');
      await until("document.querySelector('.terminal-kill-heading')?.textContent.includes('Claude Code')");
      await click('Cancel');
      assert.deepEqual(await evaluate('voiceTest.exits'), []);
    };
    await cdp('Page.navigate', { url: origin + '/?dock&offline-claude' });
    await offlineMenu('.taskbar-window.is-open[title^="Show Claude Code"]');
    assert.equal(await evaluate('voiceTest.opens'), 0);
    await cdp('Page.navigate', { url: origin + '/?offline-claude' });
    await offlineMenu('.card-resource-item[title^="Claude Code"]');
    await evaluate(`document.querySelector('.card-resource-item[title^="Claude Code"]').click()`);
    await offlineMenu('.terminal-screen .xterm');
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await load('?feedback');
    await feedback();
    await evaluate(`window.sounds=[];
      for(const [name,proto] of [['tone',OscillatorNode.prototype],['whoosh',AudioBufferSourceNode.prototype]]) {
        const start=proto.start;proto.start=function(...args){sounds.push(name);return start.apply(this,args)}
      }`);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('${selector} strong')).userSelect`), 'none');
    const writes = () => evaluate("voiceTest.writes.filter(x=>x.action==='write')");
    const minimize = async () => { await evaluate("document.querySelector('[aria-label=\"Minimize view\"]').click()"); await until("!document.querySelector('.terminal-view')"); await delay(100); };
    // Ordinary tap exposes the permanent Dictate and Enter controls.
    let point = await position(); await mouse('mousePressed', point); await mouse('mouseReleased', point);
    await until("!!document.querySelector('.terminal-screen .xterm')");
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.preview-focus-backdrop')).display"), 'none', 'desktop previews keep the dashboard visible');
    assert.equal(await evaluate('voiceTest.opens'), 1); assert.equal(await evaluate("!!document.querySelector('.terminal-dictation')"), false);
    const approvalMenu = () => evaluate("document.querySelector('.terminal-auto-approval').click()");
    await approvalMenu(); await click('Auto-approve: Next 30 minutes');
    await until("document.querySelector('.terminal-auto-approval').textContent.includes('30m left')");
    await approvalMenu(); await click('+30 min');
    await until("document.querySelector('.terminal-auto-approval').textContent.includes('1h left')");
    await click('Auto-approve: Always');
    await until("document.querySelector('.terminal-auto-approval').textContent==='Auto-approve always'");
    await approvalMenu(); await click('Auto-approve: Off');
    await until("document.querySelector('.terminal-auto-approval').textContent==='Auto-approve off'");
    assert.deepEqual(await evaluate('voiceTest.autoApprovalRequests.map(x=>x.choice)'), ['30m','extend','always','off']);
    assert.equal(await evaluate("voiceTest.autoApprovalRequests.every(x=>x.id==='t'&&x.runtimeId==='r')"), true);
    await evaluate('voiceTest.autoApprovalError=true'); await approvalMenu(); await click('Auto-approve: Always');
    await until("document.querySelector('.context-menu [role=alert]')?.textContent==='Fixture auto-approval save failed'");
    assert.equal(await evaluate("document.querySelector('.terminal-auto-approval').textContent"), 'Auto-approve off', 'failed saves do not claim automatic approval is active');
    await evaluate('voiceTest.autoApprovalError=false'); await click('Auto-approve: Off');
    await until("!document.querySelector('.context-menu')");
    assert.equal(await evaluate("!!Array.from(document.querySelectorAll('button')).find(x=>x.textContent==='Timing')"), false);
    assert.equal(await evaluate("!!document.querySelector('.terminal-enter')"), true);
    await minimize();
    // Dashboard long press focuses Dictate; it does not start capture.
    await hold(); await until("!!document.querySelector('.terminal-screen .xterm-rows')");
    assert.equal(await evaluate('voiceTest.opens'), 2); assert.deepEqual(await writes(), []);
    assert.equal(await evaluate("!!document.querySelector('dialog')"), false);
    await until("document.activeElement?.matches('.terminal-dictate')");
    const clientsBefore = await evaluate('voiceTest.clients.length');
    await evaluate("document.querySelector('.terminal-screen').dataset.retained='yes'");
    assert.equal(await evaluate("!!document.querySelector('.terminal-dictation textarea')"), false);
    let recordingPoint;
    const start = async () => {
      await until("!!document.querySelector('.terminal-dictate:not(:disabled)')");
      recordingPoint = await evaluate("(()=>{const r=document.querySelector('.terminal-dictate').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      await tap(recordingPoint); await until("!!document.querySelector('.dictation-recording-indicator')");
      const heldPoint = await evaluate("(()=>{const r=document.querySelector('.terminal-dictate').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      assert.deepEqual(heldPoint,recordingPoint,'Dictate stays under the pointer when the recording strip expands');
    };
    const stop = async () => {
      await tap(recordingPoint);
      await until("!document.querySelector('.terminal-dictation')");
      const releasedPoint = await evaluate("(()=>{const r=document.querySelector('.terminal-dictate').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      assert.deepEqual(releasedPoint,recordingPoint,'Dictate stays anchored while transcription replaces the recording strip');
    };
    const submit = async () => {
      await stop(); await until("!!document.querySelector('.terminal-enter:not(:disabled)')"); await click('Enter ↵');
    };
    await evaluate("document.querySelector('.xterm-helper-textarea').focus()");
    await start();
    assert.equal(await evaluate("document.activeElement?.matches('.xterm-helper-textarea')"), false);
    await evaluate("window.dictationFocusCount=0;document.addEventListener('focusin',e=>{if(e.target.matches('.xterm-helper-textarea'))window.dictationFocusCount++})");
    await delay(1200);
    assert.equal(await evaluate("document.querySelector('.dictation-recording-indicator time').textContent"), '0:01');
    assert.deepEqual(await writes(), [], 'capturing never submits incomplete speech');
    assert.equal(await evaluate('voiceTest.transcriptionRequests.length'), 0);
    assert.deepEqual(await evaluate('sounds'), [], 'the microphone does not capture feedback tones');
    await stop(); await until("voiceTest.writes.filter(x=>x.action==='write').length===1");
    assert.deepEqual(await writes(), [{action:'write',data:'\x1b[200~Research Apple \x1b[201~',capturePrompt:false}]);
    assert.equal(await evaluate('voiceTest.released'), 1);
    await until("sounds.length===2");
    assert.deepEqual(await evaluate('ticks'), [50,35,32]);
    assert.deepEqual(await evaluate('sounds'), ['tone','tone']);
    // Repeat recordings; release inserts only, and Enter stays disabled until insertion completes.
    for (let run = 0; run < 4; run++) {
      await start(); await evaluate(`voiceTest.transcript='Repeat ${run}';voiceTest.transcriptionPending=true`);
      await stop(); await until("document.body.innerText.includes('Transcribing…')");
      assert.equal((await writes()).length, 1 + run * 2);
      assert.equal(await evaluate("document.querySelector('.terminal-enter').disabled"), true);
      assert.equal(await evaluate('voiceTest.released'), run + 2);
      await evaluate('voiceTest.transcriptionPending=false;voiceTest.finishTranscription()');
      await until(`voiceTest.writes.filter(x=>x.action==='write').length===${2 + run * 2}`);
      await until("!document.querySelector('.terminal-enter').disabled"); await click('Enter ↵');
      await until(`voiceTest.writes.filter(x=>x.action==='write').length===${3 + run * 2}`);
      assert.deepEqual((await writes()).slice(-2).map(x=>x.data.replace(/\x1b\[20[01]~/g,'')), [`Repeat ${run} `,'\r']);
    }
    await until("sounds.length===14");
    assert.deepEqual(await evaluate("sounds.slice(-2)"), ['tone','whoosh']);
    assert.equal(await evaluate('window.dictationFocusCount'), 0, 'recording and Enter never summon the keyboard');
    assert.equal(await evaluate('voiceTest.clients.length'), clientsBefore);
    assert.equal(await evaluate("document.querySelector('.terminal-screen').dataset.retained"), 'yes');
    // Failed upload retains the exact recording identity, never sends Enter, and supports retry.
    await start(); await evaluate("voiceTest.transcriptionError=true;voiceTest.transcript='Recovered prompt'");
    await stop(); await until("!!document.querySelector('.dictation-error')");
    assert.equal((await writes()).length, 9);
    assert.equal(await evaluate("sounds.length"),15,'failed transcription plays only the recording-stop tone');
    const failedId = await evaluate('voiceTest.transcriptionRequests.at(-1).id');
    await evaluate('voiceTest.transcriptionError=false'); await click('Retry');
    await until("voiceTest.writes.filter(x=>x.action==='write').length===10");
    assert.equal(await evaluate('voiceTest.transcriptionRequests.at(-1).id'), failedId);
    // Minimizing while recording releases the microphone and keeps audio for reopening.
    await start(); await minimize();
    assert.equal(await evaluate('voiceTest.released'), 7);
    await hold(); await until("document.body.innerText.includes('Transcribe')");
    await click('Transcribe'); await until("voiceTest.writes.filter(x=>x.action==='write').length===11");
    // Cancellation retains audio and never submits the prompt later.
    await start(); await evaluate('voiceTest.transcriptionPending=true'); await stop();
    await until("document.body.innerText.includes('Transcribing…')"); await click('Cancel');
    await until("document.body.innerText.includes('Transcription cancelled')");
    assert.equal((await writes()).length, 11); await evaluate('voiceTest.transcriptionPending=false'); await click('Discard recording');
    await evaluate("voiceTest.screen='Valuation analysis\\r\\nRevenue grew 14% year over year.'");
    await until("document.querySelector('.xterm-rows').textContent.includes('Revenue grew 14%')");
    assert.equal(await evaluate("!!document.querySelector('.voice-response')"), false);
    assert.equal(await evaluate("!!document.querySelector('.dictation-approve')"), false);
    await click('Enter ↵'); await until("voiceTest.writes.filter(x=>x.action==='write').length===12");
    await evaluate('voiceTest.control=false'); await until("Array.from(document.querySelectorAll('button')).find(x=>x.textContent==='Enter ↵').disabled");
    await evaluate('voiceTest.control=true'); await until("!Array.from(document.querySelectorAll('button')).find(x=>x.textContent==='Enter ↵').disabled");
    assert.deepEqual(await evaluate('voiceTest.errors'), []); await minimize();
    // Hiding during the final recorder event must retain audio without starting an upload.
    await hold(); await start();
    const uploadsBeforeHide = await evaluate('voiceTest.transcriptionRequests.length');
    await evaluate("document.querySelector('.terminal-dictate').click();Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))");
    await delay(150);
    assert.equal(await evaluate('voiceTest.transcriptionRequests.length'), uploadsBeforeHide);
    assert.equal((await writes()).length, 12);
    await evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))");
    await until("document.body.innerText.includes('Transcribe')"); await click('Discard recording');
    // Minimizing during an upload cannot submit later; reopening retains the recording.
    await start(); await evaluate('voiceTest.transcriptionPending=true'); await stop();
    await until("document.body.innerText.includes('Transcribing…')"); await minimize();
    await evaluate('voiceTest.transcriptionPending=false;voiceTest.finishTranscription()'); await hold();
    await until("document.body.innerText.includes('Transcribe')");
    assert.equal((await writes()).length, 12); await click('Discard recording'); await minimize();
    // Grouped custom AI sessions and regular shells use the same interaction.
    for (const query of ['?grouped', '?grouped&custom', '?unbracketed', '?stream']) {
      await load(query);
      if (query.includes('grouped')) assert.equal(await evaluate(`!!document.querySelector('${selector}').closest('details')`), true);
      await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
      point = await position(); await cdp('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[point]});
      assert.equal(await evaluate(`document.querySelector('${selector} strong').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`), false);
      await delay(750); await cdp('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
      await until("!!document.querySelector('.terminal-dictate')"); assert.equal(await evaluate('voiceTest.opens'), 1);
      assert.equal(await evaluate('getSelection().toString()'), '');
      await minimize(); await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});
      await evaluate(`document.querySelector('${selector}').focus()`);
      await cdp('Input.dispatchKeyEvent', {type:'keyDown',key:'F10',code:'F10',modifiers:8,windowsVirtualKeyCode:121});
      await until("Array.from(document.querySelectorAll('[role=menuitem]')).some(x=>x.textContent==='Open with dictation…')");
      await click('Open with dictation…'); await until("!!document.querySelector('.terminal-dictate')"); await minimize();
      // Plain shell, regardless of AI configuration.
      await evaluate("Array.from(document.querySelectorAll('.card-resource-item')).find(x=>x.title.startsWith('Shell')).click()");
      await until("!!document.querySelector('.terminal-screen .xterm')");
      assert.equal(await evaluate("!!document.querySelector('.terminal-auto-approval')"), false, 'shell profiles do not offer unsupported automatic approval');
      await start();
      await until("!!document.querySelector('.dictation-recording-indicator')"); await evaluate("voiceTest.transcript='echo hello\\nworld'"); await stop();
      await until("voiceTest.writes.filter(x=>x.action==='write').length===1");
      assert.deepEqual(await writes(), [{action:'write',data:query.includes('unbracketed')?'echo hello world ':'\x1b[200~echo hello world \x1b[201~',capturePrompt:false}]);
      await click('Enter ↵'); await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
      assert.deepEqual((await writes())[1], {action:'write',data:'\r',capturePrompt:true});
      assert.equal(await evaluate("!!document.querySelector('.terminal-screen .xterm')"), true);
      assert.deepEqual(await evaluate('voiceTest.errors'), []); await minimize();
    }
    await load('?unsupported'); await hold();
    assert.match(await evaluate('document.body.innerText'), /Audio recording is unavailable/); await minimize();
    await load('?unconfigured'); await hold();
    await until("document.body.innerText.includes('Set up voice transcription')");
    assert.equal(await evaluate("!!document.querySelector('.dictation-setup')"), true);
    await click('Voice settings'); await until("!!document.querySelector('.voice-settings input[type=password]')");
    assert.match(await evaluate("document.querySelector('.voice-settings').textContent"), /usage charges/);
    await click('Add provider');
    await until("document.querySelector('.voice-provider input').value==='Local Whisper'");
    await evaluate("(()=>{const label=Array.from(document.querySelectorAll('.voice-settings label')).find(x=>x.firstChild.textContent==='Active provider'),select=label.querySelector('select');select.value=Array.from(select.options).find(x=>x.text==='Local Whisper').value;select.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('.voice-settings fieldset .voice-enable input').click()})()");
    await click('Save voice settings'); await until("document.body.innerText.includes('Voice settings saved')");
    assert.equal(await evaluate('voiceTest.providerSaves.length'),1);
    assert.equal(await evaluate("voiceTest.providerSaves[0].providers.find(x=>x.id===voiceTest.providerSaves[0].activeProviderId).adapter"), 'whisper-cpp');
    assert.equal(await evaluate("(()=>{const content=document.querySelector('.settings-content'),checkbox=document.querySelector('.voice-settings fieldset .voice-enable input');return content.scrollWidth<=content.clientWidth && checkbox.getBoundingClientRect().width<=20})()"), true, 'provider controls fit the settings pane');
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'voice-provider-settings.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true}); await delay(150);
    assert.equal(await evaluate("(()=>{const content=document.querySelector('.settings-content');return content.scrollWidth<=content.clientWidth})()"), true, 'provider controls fit a phone');
    await evaluate("document.querySelector('.voice-actions').scrollIntoView({block:'end'})");
    assert.equal(await evaluate("(()=>{const [a,b]=[...document.querySelectorAll('.voice-actions button')].map(x=>x.getBoundingClientRect());return a.top===b.top&&a.height===b.height&&a.right<b.left&&new Set([...document.querySelectorAll('.voice-actions button')].map(x=>getComputedStyle(x).fontSize)).size===1})()"), true, 'Remove and Save share one row');
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'voice-provider-settings-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await cdp('Emulation.setDeviceMetricsOverride', {width:1100,height:960,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelector('[aria-label=\"Close settings\"]').click()");
    await until("!!document.querySelector('.terminal-dictate:not(:disabled)')"); await minimize();
    // Phone previews dim the cards and intercept background taps without killing the session.
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await load('');
    point = await position(); await mouse('mousePressed', point); await mouse('mouseReleased', point);
    await until("!!document.querySelector('.terminal-screen .xterm')");
    await delay(200);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.preview-focus-backdrop')).display"), 'block');
    assert.equal(await evaluate("document.elementFromPoint(2,2).matches('.preview-focus-backdrop')"), true, 'background taps cannot activate dashboard cards');
    assert.equal(await evaluate("(()=>{const r=document.querySelector('.desktop-window').getBoundingClientRect();return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).closest('.desktop-window')})()"), true, 'terminal stays above the backdrop');
    await mouse('mousePressed', {x:2,y:2}); await mouse('mouseReleased', {x:2,y:2});
    await until("!document.querySelector('.terminal-view')");
    assert.equal(await evaluate("!!document.querySelector('.preview-focus-backdrop')"), false);
    assert.equal(await evaluate('voiceTest.workspaceOpens'), 0);
    assert.deepEqual(await evaluate("voiceTest.writes.filter(x=>x.action==='kill')"), []);

    for (const query of ['?handoff', '?handoff&stream&canvas']) {
      await load(query);
      await evaluate('voiceTest.control=false');
      await openCard('Stock Scout');
      await until("!!document.querySelector('.terminal-take-control')");
      assert.equal(await evaluate("document.querySelector('.terminal-enter').disabled"), true);
      const target = await evaluate(`(() => {
        const button = document.querySelector('.terminal-take-control');
        const r = button.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        return r.height >= 44 && document.elementFromPoint(x, y) === button ? { x, y } : null;
      })()`);
      assert.ok(target, 'Take control is visible and reachable on a phone');
      if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'phone-control.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
      await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
      await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[target]});
      await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await until("!document.querySelector('.terminal-take-control') && !document.querySelector('.terminal-enter').disabled");
      assert.equal(await evaluate('voiceTest.handoffs'), 1);
      assert.deepEqual(await writes(), [], 'taking control sends no keystrokes');
      if (query.includes('canvas')) await until("!!document.querySelector('.terminal-screen[data-renderer=canvas] canvas')");
      await tapDashboard();
      await until("!!document.querySelector('.terminal-previews.collapsed') && document.querySelector('.terminal-enter').disabled");
      await delay(1600); // Longer than the ordinary hidden terminal parking delay.
      assert.equal(await evaluate("document.querySelectorAll('.terminal-screen canvas').length"), 0, 'hidden terminals release drawing surfaces');
      assert.equal(await evaluate("voiceTest.writes.some(x=>x.action==='release')"), false, 'Dashboard preserves explicit phone control');
      await click('Resume (1)');
      await until("!!document.querySelector('.terminal-card:not([hidden])') && !document.querySelector('.terminal-enter').disabled");
      if (query.includes('canvas')) await until("!!document.querySelector('.terminal-screen[data-renderer=canvas] canvas')");
      assert.equal(await evaluate('voiceTest.handoffs'), 1);
      assert.deepEqual(await writes(), [], 'resuming sends no keystrokes');
      await click('Enter ↵');
      await until("voiceTest.writes.some(x=>x.action==='write')");
      await tapDashboard();
      await until("!!document.querySelector('.terminal-previews.collapsed')");
      await evaluate('voiceTest.control=false');
      await until("voiceTest.writes.some(x=>x.action==='release')");
      await openCard('Stock Scout');
      // Reconnect now briefly uses the same button style.
      await until("document.querySelector('.terminal-take-control')?.textContent==='Take control' && document.querySelector('.terminal-enter').disabled");
      assert.equal(await evaluate('voiceTest.handoffs'), 1, 'resuming respects a takeover on the desktop');
      assert.equal(await evaluate('voiceTest.clients.length'), 1);
      await click('Take control');
      await until("!document.querySelector('.terminal-enter').disabled");
      await minimize();
      assert.equal(await evaluate('voiceTest.control'), false, 'dismissing the preview releases explicit control');
      // xterm's canvas add-on resizes its canvas inside its own observer. The browser finishes one frame later.
      const notice = 'ResizeObserver loop completed with undelivered notifications.';
      assert.deepEqual((await evaluate('voiceTest.errors')).filter(error => !query.includes('canvas') || error !== notice), []);
      await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});
    }
    // Native Linux Chrome MediaRecorder, with a synthetic microphone source (no speech API).
    await load('?native'); await hold();
    for (let run = 0; run < 3; run++) {
      await start();
      await until("Number(document.querySelector('[role=meter]').getAttribute('aria-valuenow'))>0");
      await delay(800);
      if (process.env.VIFFR_TEST_SCREENSHOTS && run === 0) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'terminal-recording-mobile.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
      await submit(); await until(`voiceTest.writes.filter(x=>x.action==='write').length===${(run+1)*2}`);
      assert.equal(await evaluate('voiceTest.transcriptionRequests.at(-1).bytes>100'), true);
      assert.match(await evaluate('voiceTest.transcriptionRequests.at(-1).mime'), /audio\/webm/);
      assert.equal(await evaluate("document.activeElement?.matches('.xterm-helper-textarea')"), false);
      if (run === 1) { await minimize(); await hold(); }
    }
    await start(); await delay(500); await evaluate('voiceTest.transcriptionError=true'); await stop();
    await until("!!document.querySelector('.dictation-error')");
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'terminal-recording-error-mobile.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
    assert.equal(await evaluate("(()=>{const panel=document.querySelector('.terminal-dictation-feedback'),row=panel.querySelector('.dictation-recovery'),error=row.querySelector('.dictation-error').getBoundingClientRect(),dismiss=row.querySelector('.dictation-dismiss').getBoundingClientRect();return row.querySelectorAll('button').length===2 && error.right<=dismiss.left && panel.scrollWidth<=panel.clientWidth})()"), true);
    await click('Discard recording');
    // An uncertain terminal acknowledgement must not offer a duplicate insertion.
    await evaluate('voiceTest.transcriptionError=false;voiceTest.writeError=true'); await start(); await delay(500); await stop();
    await until("!!document.querySelector('.dictation-error')");
    assert.equal(await evaluate("!document.querySelector('.dictation-retry')||document.querySelector('.dictation-retry').textContent==='Copy text'"), true);
    assert.equal((await writes()).length, 7, 'uncertain paste is never followed by Enter');
    await minimize(); await hold();
    await until("document.body.innerText.includes('Copy text')");
    assert.equal(await evaluate("!document.querySelector('.dictation-retry')||document.querySelector('.dictation-retry').textContent==='Copy text'"), true);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);

    // Touch capture survives a drag off-button; keyboard repeats and interrupted gestures never submit.
    await load(''); await hold();
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
    await until("!document.querySelector('.terminal-dictate').disabled");
    const thumbPoint = await evaluate("(()=>{const r=document.querySelector('.terminal-dictate').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
    assert.equal(await evaluate("(()=>{const d=document.querySelector('.terminal-dictate').getBoundingClientRect(),e=document.querySelector('.terminal-enter').getBoundingClientRect(),a=document.querySelector('.terminal-auto-approval').getBoundingClientRect(),f=document.querySelector('.terminal-view footer').getBoundingClientRect();return d.left===f.left+12 && e.left>d.right && a.left>e.right && d.top===e.top && e.top===a.top})()"), true, 'Dictate and Enter sit at the left, Auto-approve at the right');
    const thumb = async () => { await cdp('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[thumbPoint]}); await cdp('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]}); };
    await thumb(); await until("!!document.querySelector('.dictation-recording-indicator')");
    await delay(200); assert.equal(await evaluate('voiceTest.stops'),0);
    await thumb(); await until("voiceTest.writes.filter(x=>x.action==='write').length===1");
    assert.equal(await evaluate("!!document.querySelector('.terminal-dictation')"),false);
    await until("!document.querySelector('.terminal-dictate').disabled");
    // Cancel drops the recording without transcribing it.
    await thumb(); await until("!!document.querySelector('.dictation-recording-indicator')");
    await click('Cancel'); await until("!document.querySelector('.terminal-dictation') && !document.querySelector('.terminal-dictate').disabled");
    assert.equal(await evaluate('voiceTest.transcriptionRequests.length'),1);
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});
    await evaluate("document.querySelector('.terminal-dictate').focus()");
    const key = (type, repeat=false) => cdp('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32,autoRepeat:repeat});
    await key('keyDown'); await key('keyDown',true); await key('keyUp'); await until("!!document.querySelector('.dictation-recording-indicator')");
    assert.equal(await evaluate('voiceTest.starts'),3);
    await key('keyDown'); await key('keyUp'); await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
    await until("!document.querySelector('.terminal-dictate').disabled");
    await start(); await evaluate("window.dispatchEvent(new Event('blur'))");
    await until("document.body.innerText.includes('Transcribe')");
    assert.equal(await evaluate('voiceTest.transcriptionRequests.length'),2);
    await click('Discard recording');
    // A microphone permission result arriving after cancelling cannot start recording.
    await evaluate("window.restoreMic=navigator.mediaDevices.getUserMedia;navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>window.allowMic=()=>window.restoreMic().then(resolve))");
    recordingPoint=await evaluate("(()=>{const r=document.querySelector('.terminal-dictate').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
    await tap(recordingPoint); await until("document.body.innerText.includes('Initializing, please wait')");
    await stop(); await evaluate('window.allowMic()'); await delay(150);
    assert.equal(await evaluate('voiceTest.starts'),4);
    assert.equal(await evaluate('voiceTest.transcriptionRequests.length'),2);
    assert.equal(await evaluate("!!document.querySelector('.terminal-dictation')"),false);
    assert.deepEqual(await evaluate('voiceTest.errors'),[]);

    // Phone swipes scroll ordinary history locally, and mouse-aware AI apps through wheel reports.
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
    const swipe = async (direction, {cancel=false, horizontal=false}={}) => {
      const area=await evaluate("(()=>{const r=document.querySelector('.xterm-screen').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[area]});
      for(let step=1;step<=6;step++) {
        await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:area.x+(horizontal?step*18:0),y:area.y+(horizontal?0:direction*step*18)}]});
        await delay(25);
      }
      await cdp('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});
      await delay(200);
    };
    await load('?scroll=history'); await hold();
    await until("document.querySelector('.xterm-rows').textContent.includes('History line 120')");
    const historyBottom=await evaluate("document.querySelector('.xterm-viewport').scrollTop");
    assert.ok(historyBottom>0,'fixture has actual terminal scrollback');
    await swipe(1);
    const historyEarlier=await evaluate("document.querySelector('.xterm-viewport').scrollTop");
    assert.ok(historyEarlier<historyBottom,'downward finger swipe reveals earlier output');
    await swipe(-1);
    assert.ok(await evaluate("document.querySelector('.xterm-viewport').scrollTop")>historyEarlier,'upward swipe returns toward newer output');
    const beforeHorizontal=await evaluate("document.querySelector('.xterm-viewport').scrollTop");
    await swipe(1,{horizontal:true});
    assert.equal(await evaluate("document.querySelector('.xterm-viewport').scrollTop"),beforeHorizontal,'horizontal history gesture does not fall through to xterm with stale touch coordinates');
    assert.deepEqual(await writes(),[],'history scroll never sends terminal keys');
    assert.equal(await evaluate("document.activeElement?.matches('.xterm-helper-textarea')"),false,'scrolling does not open the keyboard');
    assert.equal(await evaluate("!!document.querySelector('.preview-focus-backdrop')"),true,'scrolling stays inside the terminal preview');
    await load('?scroll=mouse'); await hold();
    await until("!!document.querySelector('.xterm.enable-mouse-events')");
    await swipe(1);
    await until("voiceTest.writes.some(x=>x.action==='write')");
    assert.ok((await writes()).every(x=>/^(?:\x1b\[<64;\d+;\d+M)+$/.test(x.data)),'AI scroll-up uses the negotiated mouse protocol, without typing arrow keys or clicking');
    const upCount=(await writes()).length; await swipe(-1);
    assert.ok((await writes()).slice(upCount).every(x=>/^(?:\x1b\[<65;\d+;\d+M)+$/.test(x.data)));
    assert.ok((await writes()).length>upCount,'AI scroll-down reaches the terminal');
    assert.equal(await evaluate("document.activeElement?.matches('.xterm-helper-textarea')"),false);
    let count=(await writes()).length;
    await swipe(1,{horizontal:true}); assert.equal((await writes()).length,count,'horizontal swipes do not scroll or send clicks');
    await evaluate('voiceTest.control=false'); await until("document.querySelector('.terminal-enter').disabled");
    await swipe(1); assert.equal((await writes()).length,count,'read-only views cannot send application scroll reports');
    await evaluate('voiceTest.control=true'); await until("!document.querySelector('.terminal-enter').disabled");
    await swipe(1,{cancel:true}); count=(await writes()).length;
    await delay(250); assert.equal((await writes()).length,count,'cancelled gestures do not keep scrolling');
    assert.deepEqual(await evaluate('voiceTest.errors'),[]);
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});

    // Long press opens a native selectable surface, without sending clicks to the AI.
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
    const selectOutput = async () => {
      const area=await evaluate("(()=>{const r=document.querySelector('.xterm-screen').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[area]});
      await delay(650);
      await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await until("!!document.querySelector('.terminal-copy-view')");
    };
    for (const buffer of ['history','mouse']) {
      await load('?scroll='+buffer); await hold();
      await until("document.querySelector('.xterm-rows').textContent.includes("+JSON.stringify(buffer==='history'?'History line 120':'AI response')+")");
      const beforeCopy=await writes();
      await selectOutput();
      const copyText=await evaluate("document.querySelector('.terminal-copy-scroll pre').textContent");
      assert.match(copyText,buffer==='history'?/History line 1\n/:/AI response/);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.terminal-copy-scroll pre')).userSelect"),'text');
      assert.equal(await evaluate("document.activeElement?.matches('.xterm-helper-textarea')"),false);
      assert.deepEqual(await writes(),beforeCopy,'long press never sends an application click');
      assert.equal(await evaluate("document.querySelector('.terminal-enter').disabled"),true);
      await click('Copy all'); await until('voiceTest.clipboardWrites.length===1');
      assert.equal(await evaluate('voiceTest.clipboardWrites[0]'),copyText);
      await evaluate("(()=>{const text=document.querySelector('.terminal-copy-scroll pre').firstChild,range=document.createRange();range.setStart(text,0);range.setEnd(text,7);getSelection().removeAllRanges();getSelection().addRange(range)})()");
      await until("document.body.innerText.includes('Copy selection')");
      await click('Copy selection'); await until('voiceTest.clipboardWrites.length===2');
      assert.equal(await evaluate('voiceTest.clipboardWrites[1]'),copyText.slice(0,7));
      await evaluate("voiceTest.screen='Updated output while selecting'"); await delay(300);
      assert.equal(await evaluate("document.querySelector('.terminal-copy-scroll pre').textContent"),copyText,'incoming output does not move the selected text');
      await evaluate('voiceTest.clipboardError=true'); await click('Copy selection');
      await until("document.body.innerText.includes('Use Copy in the text selection menu')");
      if(process.env.VIFFR_TEST_SCREENSHOTS&&buffer==='history')writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'terminal-copy-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
      await click('Done'); await until("!document.querySelector('.terminal-copy-view')");
      await until("document.querySelector('.xterm-rows').textContent.includes('Updated output')");
      assert.deepEqual(await writes(),beforeCopy,'selecting, copying, and returning do not write to the terminal');
      assert.deepEqual(await evaluate('voiceTest.errors'),[]);
    }
    await load('?scroll=history'); await hold();
    await swipe(1); await delay(600);
    assert.equal(await evaluate("!!document.querySelector('.terminal-copy-view')"),false,'scrolling cancels the selection hold');
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});

    // One live terminal and one input lease, even when switching mid-turn.
    await load('?multi');
    const paint = text => evaluate(`voiceTest.screen=${JSON.stringify(text.replaceAll('\n','\r\n'))}`);
    const footer = '\n\n› Ask Codex to do anything\n\n  83% context left\x1b[2A\r\x1b[2C';
    const question = '› What changed in my watchlist?\n\n• Checking files…\n    ▸ Ran 3 tools\n\n';
    await paint(question + '• Working (9s • esc to interrupt)' + footer);
    await openCard('Stock Scout');
    await mode('Chat');
    await until("!!document.querySelector('.chat-busy')");
    await delay(1100);
    assert.equal(await evaluate("document.querySelector('.terminal-chat').innerText.includes('Checking files')"), false);
    await paint(question + '• Planning chat-draft state' + footer);
    await delay(1800);
    assert.equal(await evaluate("!!document.querySelector('.chat-busy') && !document.querySelector('.chat-reply')"), true);
    await paint(question + '• Checking the next step (1m 04s • esc…' + footer);
    await delay(1600);
    assert.equal(await evaluate("!!document.querySelector('.chat-busy')"), true);
    await paint('› What changed in my watchlist?\n\n• Ran 3 tools' + footer);
    await until("!!document.querySelector('.chat-busy[aria-label=\"Waiting for reply\"]')");
    assert.equal(await evaluate("!!document.querySelector('.chat-hint, .chat-review, .chat-reply')"), false);
    const clipped = '                                    ‹\n› What changed in my…\n  The daily summary is ready.' + footer;
    await paint(clipped);
    await until("document.querySelector('.chat-reply')?.innerText==='… The daily summary is ready.'");
    await paint(question + '• I added BYD to your watchlist.\n\n  The daily summary is ready.' + footer);
    await until("document.querySelector('.chat-current .chat-reply')?.innerText.includes('added BYD')");
    await paint(clipped);
    await delay(1900);
    assert.equal(await evaluate("document.querySelectorAll('.chat-reply').length"), 1);
    assert.equal(await evaluate("document.querySelector('.chat-current .chat-reply')?.innerText.includes('added BYD')"), true);
    assert.equal(await evaluate("document.querySelector('.terminal-chat').innerText.includes('Ran 3 tools')"), false);
    assert.equal(await evaluate("document.querySelectorAll('.chat-draft').length"), 1, 'screen updates keep one draft field');
    await evaluate("voiceTest.transcript='Include a weekly chart'");
    await start(); await stop();
    await until("document.querySelector('.chat-draft').value==='Include a weekly chart'");
    await evaluate("voiceTest.transcript='Show volume too. Actually, skip that!'");
    await start(); await stop();
    await until("document.querySelector('.chat-draft').value.endsWith('skip that!') && !document.querySelector('.chat-sentence-actions button').disabled");
    const draftHeight = () => evaluate("document.querySelector('.chat-draft').offsetHeight");
    const compact = await draftHeight();
    const handlePoint = () => evaluate("(()=>{const r=document.querySelector('.chat-draft-handle').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await evaluate("document.querySelector('.chat-draft').focus();document.querySelector('.chat-draft').setSelectionRange(5,5)");
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
    const grip = await handlePoint();
    const resizes = await evaluate("voiceTest.writes.filter(x=>x.action==='resize').length");
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[grip]});
    await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:grip.x,y:grip.y-215}]});
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await delay(350);
    assert.ok(await draftHeight() > compact+180, 'a touch drag expands the draft');
    assert.equal(await evaluate("document.activeElement.matches('.chat-draft') && document.activeElement.selectionStart===5"), true);
    assert.equal(await evaluate("voiceTest.writes.filter(x=>x.action==='resize').length"), resizes, 'dragging leaves the underlying terminal stable');
    const chatApproval = () => evaluate("document.querySelector('.terminal-mode .terminal-auto-approval').click()");
    await chatApproval(); await click('Auto-approve: Next 30 minutes');
    await until("document.querySelector('.terminal-mode .terminal-auto-approval')?.textContent.includes('30m left')");
    await cdp('Emulation.setDeviceMetricsOverride',{width:375,height:490,deviceScaleFactor:1,mobile:true});
    await delay(350);
    assert.ok(await draftHeight() < compact+180, 'an expanded draft fits above the keyboard');
    assert.equal(await evaluate("['.chat-draft-handle','.terminal-enter','.terminal-auto-approval'].every(selector=>{const e=document.querySelector(selector),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})"), true);
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'chat-expanded.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await delay(350);
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[await handlePoint()]});
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await delay(250);
    assert.ok(await draftHeight() > compact+215, 'tap expands the draft to its limit');
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[await handlePoint()]});
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await delay(250);
    assert.equal(await draftHeight(), compact, 'tap again restores automatic sizing');
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});
    await chatApproval(); await click('+30 min');
    await until("document.querySelector('.terminal-auto-approval')?.textContent.includes('1h left')");
    assert.equal(await evaluate("document.querySelector('.chat-draft').value"),'Include a weekly chart Show volume too. Actually, skip that!');
    await click('Delete last sentence');
    await until("document.querySelector('.chat-draft').value==='Include a weekly chart Show volume too.'");
    await click('Delete last sentence');
    await until("document.querySelector('.chat-draft').value==='Include a weekly chart'");
    await click('Delete last sentence');
    await until("!document.querySelector('.chat-draft').value && document.querySelector('.terminal-enter').disabled");
    await click('Undo');
    await until("document.querySelector('.chat-draft').value==='Include a weekly chart'");
    await mode('Terminal');
    await until("!document.querySelector('.terminal-screen').inert");
    assert.equal(await evaluate("document.querySelector('footer .terminal-auto-approval').textContent.includes('1h left')"), true);
    await mode('Chat');
    await chatApproval(); await click('Auto-approve: Off');
    await until("document.querySelector('.terminal-mode .terminal-auto-approval')?.textContent==='Auto-approve off'");
    assert.deepEqual(await evaluate('voiceTest.autoApprovalRequests.map(x=>x.choice)'), ['30m','extend','off']);
    await until("document.querySelector('.chat-draft').value==='Include a weekly chart' && !document.querySelector('.terminal-enter').disabled");
    assert.deepEqual(await writes(), [], 'dictation stays editable until Send');
    await paint(question + '• Working (3s • esc to interrupt)' + footer);
    await until("!!document.querySelector('.chat-busy') && !document.querySelector('.terminal-enter').disabled");
    await evaluate("document.querySelector('.chat-draft').focus()");
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
    assert.deepEqual((await writes()).map(write=>write.data), ['\x1b[200~Include a weekly chart\x1b[201~','\r']);
    await until("!document.querySelector('.chat-sentence-actions')");
    await paint('› Include a weekly chart\n\n• Working (8s • esc to interrupt)' + footer);
    await until("!!document.querySelector('.chat-busy')");
    await mode('Terminal'); await mode('Chat');
    await paint('› Include a weekly chart\n\n• The chart is ready.' + footer);
    await until("document.querySelector('.chat-current .chat-reply')?.innerText==='The chart is ready.'");
    assert.equal(await evaluate("document.querySelectorAll('.chat-reply').length"), 2);
    await mode('Terminal');
    await paint('› ');
    await evaluate("voiceTest.transcript='Add dividends'");
    await start(); await submit();
    await until("voiceTest.writes.filter(x=>x.action==='write').length===4 && !document.querySelector('.terminal-enter').disabled");
    await paint('• Working (7s • esc to interrupt)' + footer);
    await mode('Chat');
    await until("document.querySelector('.chat-current .chat-question')?.textContent==='Add dividends'");
    await paint('› Add dividends\n\n• Dividends added.' + footer);
    await until("document.querySelector('.chat-current .chat-reply')?.innerText==='Dividends added.'");
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.chat-question'), q=>q.textContent)"),
      ['What changed in my watchlist?', 'Include a weekly chart', 'Add dividends']);
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:600,deviceScaleFactor:1,mobile:true});
    await delay(250);
    await evaluate("document.querySelector('.terminal-chat').scrollTop=10000");
    await delay(100);
    await evaluate("document.querySelector('.terminal-chat').scrollTop=0");
    await until("!!document.querySelector('.chat-latest')");
    await click('Latest ↓');
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await paint('Would you like to run the following command?\n› 1. Yes, proceed (y)\n  2. No');
    await until("!!document.querySelector('.chat-review button') && document.querySelector('.terminal-enter').disabled");
    await click('Review in Terminal →');
    await until("!document.querySelector('.terminal-screen').inert");
    await paint('Would you like to run the following command?\n  1. Yes, proceed (y)\n› 2. No');
    await delay(800);
    assert.equal(await frontChat(), 'false', 'navigation inside the approval stays in Terminal');
    await click('Enter ↵');
    await until("voiceTest.writes.filter(x=>x.action==='write').length===5");
    await paint('• Working (3s • esc to interrupt)' + footer);
    await until("!!document.querySelector('.chat-busy')");
    assert.equal(await evaluate('voiceTest.clients.length'), 1);
    assert.equal(await evaluate("voiceTest.writes.some(x=>x.action==='release')"), false);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await load('?multi');
    await openCard('Stock Scout');
    assert.equal(await frontChat(), 'true', 'explicit Chat preference survived navigation');
    await paint('› ');
    const pickFile = (selector, name) => evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      const files = new DataTransfer();
      files.items.add(new File(['example'], ${JSON.stringify(name)}, {type:'text/plain'}));
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const openAttachments = async () => {
      assert.equal(await evaluate("document.querySelectorAll('.terminal-view footer .session-files-button, .terminal-view footer .attachment-picker').length"), 1);
      assert.ok(await evaluate("!!document.querySelector('.session-files-button svg')"));
      await click('Files');
      await until("!!document.querySelector('.attachment-sources input[capture=environment]')");
    };
    const picker = '.attachment-sources input[type=file]:not([accept])';
    await openAttachments();
    await pickFile(picker, 'remove.txt');
    await click('Remove remove.txt');
    await openAttachments();
    await pickFile(picker, 'notes.txt');
    await evaluate("voiceTest.transcript='Review these notes'");
    await start(); await stop();
    await until("document.querySelector('.chat-draft').value==='Review these notes' && !document.querySelector('.terminal-enter').disabled");
    assert.deepEqual(await evaluate('voiceTest.uploads'), [], 'selection and removal stay on the phone until Send');
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'chat-attachment.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    await evaluate("voiceTest.uploadError=true;document.querySelector('.terminal-enter').click()");
    await until("document.body.innerText.includes('Upload unavailable')");
    assert.deepEqual(await writes(), []);
    assert.equal(await evaluate("document.querySelector('.chat-draft').value"), 'Review these notes');
    await evaluate("voiceTest.uploadError=false;document.querySelector('.terminal-enter').click()");
    await until("voiceTest.writes.filter(x=>x.action==='write').length===2 && !document.querySelector('.attachment-tray')");
    assert.match((await writes())[0].data, /Review these notes.*\/fixture\/Attachments\/notes.txt/);
    assert.equal((await writes())[1].data, '\r');
    await mode('Terminal');
    await paint('› ');
    await openAttachments();
    await pickFile('.attachment-sources input[accept="image/*"][multiple]', 'photo.jpg');
    await until("voiceTest.writes.filter(x=>x.action==='write').length===3 && !document.querySelector('.attachment-tray')");
    assert.match((await writes())[2].data, /\/fixture\/Attachments\/photo.jpg/);
    await evaluate('voiceTest.uploadError=true');
    await openAttachments();
    await pickFile(picker, 'retry.txt');
    await until("document.querySelector('.attachment-tray')?.innerText.includes('Upload unavailable')");
    assert.equal((await writes()).length, 3, 'a failed upload types nothing and keeps the file');
    await evaluate('voiceTest.uploadError=false');
    await click('Insert paths');
    await until("voiceTest.writes.filter(x=>x.action==='write').length===4 && !document.querySelector('.attachment-tray')");
    assert.match((await writes())[3].data, /\/fixture\/Attachments\/retry.txt/);
    assert.deepEqual(await evaluate('voiceTest.uploads'), ['notes.txt','notes.txt','photo.jpg','retry.txt','retry.txt']);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);

    // A phone tap sends the same byte as a hardware Escape, even while Chat is busy.
    await cdp('Emulation.setDeviceMetricsOverride', {width:375,height:812,deviceScaleFactor:1,mobile:true});
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
    await load('?multi');
    await openCard('Stock Scout');
    await mode('Chat');
    await paint('• Working (3s • esc to interrupt)' + footer);
    await until("!!document.querySelector('.chat-busy') && !!document.querySelector('.terminal-escape:enabled')");
    await evaluate("document.querySelector('.chat-draft').focus()");
    await cdp('Input.insertText', {text:'Keep this draft'});
    const tapEscape = async () => {
      const target = await evaluate(`(() => {
        const button = document.querySelector('.terminal-card[data-front=true] .terminal-escape');
        const r = button.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return r.width >= 44 && r.height >= 44 && document.elementFromPoint(x,y) === button ? {x,y} : null;
      })()`);
      assert.ok(target, 'Esc is a reachable phone touch target');
      await cdp('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[target]});
      await cdp('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    };
    await tapEscape();
    await until("voiceTest.writes.some(x=>x.action==='write')");
    assert.equal(await evaluate("document.querySelector('.chat-draft').value"), 'Keep this draft');
    await mode('Terminal');
    for (const width of [375, 360, 320]) {
      await cdp('Emulation.setDeviceMetricsOverride', {width,height:680,deviceScaleFactor:1,mobile:true});
      await until("['.terminal-escape','.session-files-button'].every(s => document.querySelector(s).offsetTop === document.querySelector('footer .terminal-auto-approval').offsetTop)");
    }
    await tapEscape();
    await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
    await evaluate('voiceTest.control=false');
    await until("document.querySelector('.terminal-escape').disabled");
    await click('Esc');
    assert.deepEqual((await writes()).map(({data,capturePrompt})=>[data,capturePrompt]), [['\x1b',false],['\x1b',false]]);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});

    // A touch on a file belongs to this browser even when Codex requests every mouse event.
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
    await load('?multi');
    const videoUrl = origin + '/?file=w#Demo/Phone.mp4';
    await paint('\x1b[?1049h\x1b[?1003h\x1b[?1006hOrdinary text\nDemo/Phone.mp4\n' +
      '\x1b]8;;' + videoUrl + '\x1b\\Watch.mp4\x1b]8;;\x1b\\\n' + videoUrl);
    await openCard('Stock Scout');
    await mode('Terminal');
    await until("!!document.querySelector('.terminal-escape:enabled') && voiceTest.writes.some(x=>x.action==='resize')");
    const tapRow = async row => {
      const point = await evaluate(`(() => {
        const r = document.querySelector('.terminal-card[data-front=true] .xterm-screen').getBoundingClientRect();
        const {cols,rows} = voiceTest.writes.filter(x=>x.action==='resize').at(-1);
        return {x:r.left+r.width*4.5/cols, y:r.top+r.height*(${row}+0.5)/rows};
      })()`);
      await cdp('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[point]});
      await cdp('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    };
    for (const row of [1,2,3]) {
      await tapRow(row);
      await until("document.querySelector('.transfer-dialog[open] small')?.textContent==='Demo/Phone.mp4'");
      await evaluate("document.querySelector('.transfer-dialog header button:last-child').click()");
      await until("!document.querySelector('.transfer-dialog')");
      assert.deepEqual(await writes(), [], 'a local preview must not click the link on the host');
    }
    await tapRow(0);
    await until("voiceTest.writes.some(x=>x.action==='write' && x.data.includes('[<0;5;1M'))");
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});

    // Optional hardware acceptance: real browser recording -> real Viffr jobs -> local model -> terminal fixture.
    if (process.env.VIFFR_TEST_VOICE_DATA_DIR) {
      assert.ok(process.env.VIFFR_TEST_VOICE_SAMPLE, 'Supply a WAV recording for the synthetic browser microphone.');
      await load('?native&live-transcription'); await hold();
      const configuration = await evaluate("fetch('/api/dictation/settings',{headers:{'x-workspace-client':'1'}}).then(r=>r.json())");
      const active = configuration.providers.find(x=>x.id===configuration.activeProviderId);
      assert.equal(active?.adapter,'whisper-cpp');
      assert.equal(new URL(active.endpoint).hostname,'127.0.0.1','hardware acceptance never uploads audio to a cloud provider');
      assert.equal(configuration.ready,true);
      for(let run=0;run<2;run++) {
        await start(); await delay(Number(process.env.VIFFR_TEST_VOICE_SAMPLE_MS || 10000));
        await submit(); await until(`voiceTest.writes.filter(x=>x.action==='write').length===${(run+1)*2}`);
        const latest=(await writes()).slice(-2);
        for (const word of ['Apple','Microsoft','revenue','cash','risk','years']) assert.match(latest[0].data,new RegExp(word,'i'));
        assert.equal(latest[1].data,'\r');
        assert.equal(await evaluate("document.activeElement?.matches('.xterm-helper-textarea')"),false);
      }
      assert.deepEqual(await evaluate('voiceTest.errors'),[]);
      if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,'terminal-local-transcription-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
      console.log('Local hardware acceptance passed: two real browser recordings transcribed through Viffr jobs.');
    }

  }));

test('Built-in Whisper decodes phone MP4 and Chrome WebM dictation and recognizes speech offline', browserOptions, async t => {
  const recordings = [];
  await withDashboard(async ({cdp, evaluate, until, mouse, tap, load, openCard}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    for (const native of [false, true]) {
      await load('?builtin-whisper&chatProfile=codex' + (native ? '&native' : ''));
      const sample = readFileSync(new URL('../fixtures/whisper-speech.m4a', import.meta.url)).toString('base64');
      await evaluate('voiceTest.recording='+JSON.stringify(sample)+';voiceTest.screen="› "');
      await openCard('Stock Scout');
      await until("!!document.querySelector('.terminal-dictate:enabled')");
      const point = await evaluate("(()=>{const r=document.querySelector('.terminal-dictate').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      await tap(point);
      await until("!!document.querySelector('.dictation-recording-indicator')");
      if (native) await delay(2800);
      await tap(point);
      await until("!!voiceTest.pcm || !!document.querySelector('.dictation-error')");
      assert.equal(await evaluate('voiceTest.transcriptionRequests[0]?.mime'), 'audio/x-viffr-pcm16');
      recordings.push(await evaluate('voiceTest.pcm'));
    }
  }, fileURLToPath(new URL('../fixtures/whisper-speech.wav', import.meta.url)));
  const { DictationService } = await import('../../apps/host/dictation.ts');
  const root = mkdtempSync(join(tmpdir(), 'viffr-browser-whisper-'));
  const service = new DictationService(root, async () => assert.fail('Unexpected network request'));
  t.after(() => { service.close(); rmSync(root, { recursive: true, force: true }); });
  for (const [index, audio] of recordings.entries()) {
    const result = await service.transcribe({ requestId:'phone-audio-test-'+index, mime:'audio/x-viffr-pcm16', audio });
    assert.match(result.text, /science museum/i);
  }
});

test('Codex phone dictation sends at an exact wrap and keeps manual Enter available after a paused send', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, mouse, tap, load, openCard}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:430,height:932,deviceScaleFactor:1,mobile:true});
    const sentence = 'Okay, just commit everything and push, please.';
    const wrapped = '› ' + sentence + '\r\n\x1b[2C\x1b7\r\n\r\n  83% context left\x1b8';
    const paste = '\x1b[200~' + sentence + '\x1b[201~';
    const writes = () => evaluate("voiceTest.writes.filter(x=>x.action==='write').map(x=>x.data)");
    const press = () => evaluate("document.querySelector('.terminal-enter').click()");
    for (const interrupted of [false, true]) {
      await load('?chatProfile=codex&phoneWrap');
      await evaluate('Object.assign(voiceTest,' + JSON.stringify({screen:'› ', transcript:sentence,
        pasteScreen:interrupted ? 'Redrawing…' : wrapped}) + ');true');
      await openCard('Stock Scout');
      await until("!!document.querySelector('.terminal-dictate:enabled')");
      const point = await evaluate("(()=>{const r=document.querySelector('.terminal-dictate').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      await tap(point);
      await until("!!document.querySelector('.dictation-recording-indicator')");
      await tap(point);
      await until("document.querySelector('.chat-draft')?.value===voiceTest.transcript && !!document.querySelector('.terminal-enter:enabled')");
      await press();
      if (interrupted) {
        await until("document.querySelector('.terminal-view').dataset.chat==='false' && document.querySelector('.dictation-error')?.innerText.includes('Enter was not sent') && !!document.querySelector('.terminal-enter:enabled')");
        assert.deepEqual(await writes(),[paste]);
        await evaluate('voiceTest.screen='+JSON.stringify(wrapped));
        await delay(500);
        assert.deepEqual(await writes(),[paste], 'recognizing the prompt later cannot retry a write');
        await press();
      }
      await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
      await evaluate('voiceTest.screen='+JSON.stringify('› '+sentence+'\r\n• Done.\r\n› '));
      await until("document.querySelector('.chat-draft')?.value==='' && document.querySelector('.chat-current .chat-reply')?.innerText==='Done.'");
      assert.deepEqual(await writes(),[paste,'\r']);
      assert.equal(await evaluate('voiceTest.clients.length'),1);
      assert.deepEqual(await evaluate('voiceTest.errors'),[]);
    }
  }));

test('AI Chat profiles handle phone dictation, theme changes, approvals and completed replies', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, mouse, tap, click, load, openCard, mode, frontChat}) => {
    const profiles = [
      ['codex','› ','Mint','• Working (2s • esc to interrupt)','• Report complete.','Would you like to run the following command?\n› 1. Yes, proceed (y)\n  2. No'],
      ['claude','❯\u00a0','Apricot','✻ Thinking… (esc to interrupt)','● Report complete.\n✻ Brewed for 1s · done','Do you want to proceed?\n❯ 1. Yes\n  2. No'],
      ['grok','  ❯ ','Sky','  ⠸ Responding… 1.2s','  ◆ Read notes.md\n  Report complete.\n  Worked for 2s','Choose a sign-in method\n▶ Sign in with Grok'],
      ['antigravity','> ','Iris','Thinking... (Enter/Esc to cancel)','  Report complete.','Run this command?\n> 1. Yes, approve\n  2. No\n↑/↓ Navigate · enter Select'],
    ];
    const resize = width => cdp('Emulation.setDeviceMetricsOverride', {width,height:844,deviceScaleFactor:1,mobile:width<700});
    const lines = Array.from({length:14}, (_, i) => 'Compare the findings for case ' + (i+1) + '.');
    const message = lines.join(' ');
    const paintScreen = screen => evaluate('voiceTest.screen=' + JSON.stringify(screen.replaceAll('\n','\r\n')));
    const color = () => evaluate("(()=>{const row=document.querySelector('.terminal-colors [data-profile='+new URLSearchParams(location.search).get('chatProfile')+']'); const on=row.querySelector('[aria-pressed=true]'); const probe=document.createElement('i'); probe.style.color=getComputedStyle(document.querySelector('.terminal-view')).getPropertyValue('--session-accent'); return probe.style.color===on.querySelector('span').style.backgroundColor && on.title})()");
    const screenshot = async name => {
      if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS,name+'.png'),
        Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
    };
    const writes = () => evaluate("voiceTest.writes.filter(x=>x.action==='write').map(x=>x.data)");
    const choose = async name => {
      await evaluate(`document.querySelector('.terminal-colors [data-profile=${await evaluate("new URLSearchParams(location.search).get('chatProfile')")}] [title=${name}]').click()`);
      assert.equal(await color(),name);
    };
    for (const [profile,marker,theme,busy,answer,question] of profiles) {
      await resize(390);
      const query = '?chatProfile='+profile+(profile==='claude'?'&special':'');
      await load(query);
      const footer = profile==='codex' ? '\n\n  model · project\n  folder\n  files\n  83% context left' : '\n────────────────\n  ? for shortcuts';
      const input = draft => profile === 'grok'
        ? '  ╭──────────────────────────────────╮\n  │ ❯ ' + draft.replaceAll('\n  ', ' │\n  │   ') + '\x1b7 │\n  ╰────── Auto · auto-review ─╯\x1b8'
        : marker + draft + '\x1b7' + footer + '\x1b8';
      await paintScreen(input(''));
      await openCard('Stock Scout');
      assert.equal(await frontChat(), 'true', profile);
      assert.equal(await color(),theme);
      await until("!!document.querySelector('.terminal-dictate:enabled')");
      await evaluate('voiceTest.transcript='+JSON.stringify(message));
      await evaluate('voiceTest.pasteScreen='+JSON.stringify(((profile === 'grok' ? '  ⠼ Starting session… 0.2s\n' : '') + input(lines.join('\n  '))).replaceAll('\n','\r\n')));
      const point = await evaluate("(()=>{const r=document.querySelector('.terminal-dictate').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      await tap(point);
      await until("!!document.querySelector('.dictation-recording-indicator')");
      await tap(point);
      await until("document.querySelector('.chat-draft').value===voiceTest.transcript && !!document.querySelector('.terminal-enter:enabled')");
      await choose('Sky');
      await mode('Terminal');
      assert.equal(await color(),'Sky');
      await mode('Chat');
      assert.equal(await evaluate("document.querySelector('.chat-draft').value"),message);
      await choose(theme);
      assert.deepEqual(await writes(),[]);
      await until("!document.querySelector('.terminal-enter').disabled");
      await evaluate("document.querySelector('.terminal-enter').click()");
      await until("voiceTest.writes.filter(x=>x.action==='write').length===2 && !document.querySelector('.chat-draft').value");
      assert.deepEqual(await writes(),['\x1b[200~'+message+'\x1b[201~','\r']);
      await paintScreen(marker+'Compare the findings\n\n'+busy+'\n'+input(''));
      await until("!!document.querySelector('.chat-busy')");
      await paintScreen(question);
      await until("!!document.querySelector('.chat-review button') && document.querySelector('.terminal-enter').disabled");
      await click('Review in Terminal →');
      await until("!document.querySelector('.terminal-screen').inert");
      await paintScreen(marker+'Compare the findings\n\n'+answer+'\n\n'+input(''));
      await until("document.querySelector('.terminal-view').dataset.chat==='true' && document.querySelector('.chat-current .chat-reply')?.innerText==='Report complete.'");
      if (profile==='claude') assert.equal(await evaluate("document.querySelector('.chat-current .chat-speaker strong').textContent"),'Analyst');
      assert.deepEqual(await writes(),['\x1b[200~'+message+'\x1b[201~','\r']);
      await screenshot('chat-'+profile);
      for (const width of [320,1100]) {
        await resize(width); await delay(260);
        assert.equal(await evaluate("Array.from(document.querySelectorAll('.terminal-mode, .terminal-view footer')).every(el=>el.scrollWidth<=el.clientWidth+1)"),true,profile+' layout at '+width);
      }
      await choose('Rose');
      await load(query); await openCard('Stock Scout');
      assert.equal(await color(),'Rose','the color survives reload');
      assert.deepEqual(await evaluate('voiceTest.errors'),[]);
      // A custom console can use the same activity profile. It shares that
      // CLI's color, but its view preference belongs to its own terminal.
      await mode('Terminal');
      await load('?chatProfile='+profile+'&custom');
      await paintScreen(marker+'How did it go?\n\n'+answer+'\n\n'+input(''));
      await openCard('Stock Scout');
      assert.equal(await frontChat(),'true');
      assert.equal(await color(),'Rose');
      await until("document.querySelector('.chat-current .chat-reply')?.innerText==='Report complete.'");
      assert.deepEqual(await evaluate('voiceTest.errors'),[]);
    }
  }));

test('terminal colors are chosen in Settings and fit a phone', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, load, click}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:320,height:844,deviceScaleFactor:1,mobile:true});
    await load('?multi&stacks&phone-navigation');
    await click('Dashboard settings');
    await until("!!document.querySelector('.settings-dialog .terminal-colors')");
    const pressed = "document.querySelector('.terminal-colors [data-profile=claude] [aria-pressed=true]').title";
    assert.equal(await evaluate("document.querySelectorAll('.terminal-colors fieldset').length"), 4);
    assert.equal(await evaluate(pressed), 'Apricot');
    await evaluate("document.querySelector('.terminal-colors [data-profile=claude] [title=Honey]').click()");
    await until(pressed + "==='Honey'");
    assert.equal(await evaluate("localStorage.getItem('viffr.terminalColor.claude')"), 'Honey');
    await evaluate("document.querySelector('.terminal-colors').scrollIntoView()");
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.terminal-colors fieldset')).every(el=>el.scrollWidth<=el.clientWidth+1)"), true);
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'terminal-colors.png'),
      Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
    await evaluate("document.querySelector('.terminal-colors [data-profile=claude] [title=Apricot]').click()");
    await until(pressed + "==='Apricot'");
    assert.equal(await evaluate("localStorage.getItem('viffr.terminalColor.claude')"), null, 'the default needs no saved choice');
  }));

test('MCP settings list every tool by group and follow the chosen access', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, load, click}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await load('?multi&stacks&phone-navigation');
    const shot = async name => { if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, name), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64')); };
    const heading = "document.querySelector('.mcp-settings h4').innerText", rows = "document.querySelectorAll('.mcp-tools li').length";
    await click('Dashboard settings'); await click('MCP');
    await until("!!document.querySelector('.mcp-tools')");
    assert.equal(await evaluate(heading), 'Available tools (50)'); assert.equal(await evaluate(rows), 50);
    await evaluate("(()=>{const group=document.querySelectorAll('.mcp-tools')[1];group.querySelector('summary').click();group.scrollIntoView();})()");
    await until("document.querySelectorAll('.mcp-tools')[1].open"); await shot('mcp-tools.png');
    assert.equal(await evaluate("document.querySelector('.settings-content').scrollWidth<=document.querySelector('.settings-content').clientWidth"), true);
    await evaluate("(()=>{const el=document.querySelector('.mcp-settings select');el.value='read-only';el.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await until(rows + '<50');
    assert.equal(await evaluate("document.querySelectorAll('.mcp-tools li span').length"), 0);
    assert.equal(await evaluate(heading), `Available tools (${await evaluate(rows)})`);
  }));

test('Remote access lists Tailscale, and a first setup can be completed with device approval on', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, load, click}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await load('?multi&stacks&phone-navigation');
    const press = text => evaluate(`Array.from(document.querySelectorAll('.settings-dialog button, .settings-dialog label')).find(el=>el.innerText.trim().startsWith(${JSON.stringify(text)})).click()`);
    const fill = (id, value) => evaluate(`(()=>{const el=document.getElementById(${JSON.stringify(id)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const shot = async name => { if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, name), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64')); };
    const state = "document.querySelector('.apps-settings-state')?.innerText";
    await click('Dashboard settings'); await press('Remote access');
    await until(state + "==='Not set up'"); await shot('remote-list.png');
    assert.equal(await evaluate("document.querySelectorAll('.apps-settings-app').length"), 1);
    await press('Tailscale'); await until("!!document.getElementById('tailscale-login')");
    assert.equal(await evaluate("document.querySelector('.tailscale-setup').open"), true);
    await press('Allow access through Tailscale'); await until("!document.getElementById('tailscale-login').disabled");
    await fill('tailscale-origin', 'https://computer.tail123.ts.net'); await fill('tailscale-login', 'owner@example.com');
    await shot('remote-setup.png');
    await press('Save'); await until("document.querySelector('.tailscale-status').innerText.startsWith('On.')");
    assert.equal(await evaluate("document.querySelector('.tailscale-setup').open"), true, 'the remaining steps stay open after a first save');
    await press('‹ All connections'); await until(state + "==='On'");
    await press('Tailscale'); await until("!!document.querySelector('.tailscale-status .online')");
    assert.equal(await evaluate("document.querySelector('.tailscale-setup').open"), false);
    assert.equal(await evaluate("!!document.getElementById('tailscale-login')"), false);
    assert.equal(await evaluate("document.querySelector('.settings-content').scrollWidth<=document.querySelector('.settings-content').clientWidth"), true);
    await shot('remote-on.png');
  }));

test('another Viffr computer shows its approval code and a limited device card on a phone', browserOptions, () =>
  withDashboard(async ({origin, cdp, evaluate, until, click}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    const shot = async name => { if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, name), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64')); };
    const fits = () => evaluate("document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('dialog')].every(x=>x.scrollWidth<=x.clientWidth)");
    await cdp('Page.navigate', {url: origin + '/?hostApproval'});
    await until("document.querySelector('.approval-code')?.innerText==='48213907'");
    assert.match(await evaluate("document.querySelector('.ssh-prompt').innerText"), /Approve this computer on Home server/);
    assert.equal(await fits(), true); await shot('host-approval.png');
    // The same form offers Tailscale, and asks only for what it needs.
    const fields = () => evaluate("[...document.querySelectorAll('.connect-machine-form label')].map(x=>x.innerText.split('\\n')[0].trim()).join('|')");
    assert.match(await fields(), /Connect through.*IP address.*SSH username/);
    await evaluate("(()=>{const el=document.querySelector('.connect-machine-form select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,'tailscale');el.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await until("document.querySelector('.connect-machine-form').innerText.includes('Tailscale address')");
    assert.equal(await fields(), 'Save as|Connect through|Tailscale address');
    await evaluate("document.querySelector('.connect-machine-form').scrollIntoView()");
    assert.equal(await fits(), true); await shot('host-tailscale.png');
    await cdp('Page.navigate', {url: origin + '/?hostApproval&status'});
    await until("document.body.innerText.includes('Waiting for approval on Home server…')");
    assert.equal(await evaluate("document.body.innerText.includes('Retrying automatically')"), false);
    await cdp('Page.navigate', {url: origin + '/?hostDevices'});
    await until("document.querySelectorAll('.device-card').length===2");
    const [self, peer] = await evaluate("[...document.querySelectorAll('.device-card')].map(x=>x.innerText)");
    assert.match(self, /Admin:/); assert.match(self, /Chrome on Linux/);
    assert.match(peer, /Another Viffr computer/); assert.doesNotMatch(peer, /Admin:|Shows|Created/); assert.match(peer, /needs approval/);
    assert.equal(await fits(), true); await shot('host-device.png');
    await evaluate("(()=>{const el=document.querySelector('input[pattern]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'48213907');el.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await click('Approve device'); await until("document.body.innerText.includes('That computer connects by itself')");
  }));

test('Settings lists every app, and each app page groups or flattens its dashboard items', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, load, click}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:320,height:844,deviceScaleFactor:1,mobile:true});
    await load('?multi&stacks&phone-navigation');
    const content = "document.querySelector('.settings-content')";
    const press = text => evaluate(`Array.from(document.querySelectorAll('.settings-dialog button, .settings-dialog label')).find(el=>el.innerText.trim().startsWith(${JSON.stringify(text)})).click()`);
    const shot = async name => { if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, name), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64')); };
    await click('Dashboard settings');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.settings-layout nav button')).map(el=>el.innerText)"), ['Appearance','Apps','Special agents','Voice','Sounds & vibration','MCP','Remote access']);
    await press('Apps');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.apps-settings-app strong')).map(el=>el.innerText)"),
      ['Terminal','File browser','Text editor','Markdown editor','Hex viewer','Note editor','Viff editor','Git graph','Web apps']);
    await shot('apps-list.png');
    await press('Terminal');
    await until(content + ".querySelectorAll('.terminal-type-list li').length>0");
    assert.equal(await evaluate("document.querySelector('.apps-settings-choice input:checked').parentElement.innerText.startsWith('Flat')"), true);
    assert.equal(await evaluate("!!document.querySelector('details.resource-terminal')"), false);
    await press('Grouped');
    await until("!!document.querySelector('details.resource-terminal')");
    assert.equal(await evaluate("document.querySelector('details.resource-terminal summary').innerText.includes('Terminal')"), true);
    assert.deepEqual(await evaluate("(()=>{const dialog=document.querySelector('.settings-dialog'),right=dialog.getBoundingClientRect().right;return [dialog.scrollWidth<=dialog.clientWidth,Array.from(dialog.querySelectorAll('.settings-content *')).filter(el=>el.getBoundingClientRect().right>right).map(el=>el.className||el.tagName)]})()"), [true, []], 'an app page fits a phone');
    await shot('app-page.png');
    await evaluate("document.querySelector('.apps-settings-extra').scrollIntoView()"); await shot('app-options.png');
    await press('Flat');
    await until("!document.querySelector('details.resource-terminal')");
    await press('‹ All apps');
    await until("document.querySelectorAll('.apps-settings-app').length===9");
  }));

test('Terminal settings choose which buttons AI sessions show, and Chat keeps Send', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, load, click, openCard, mode, frontChat}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:320,height:844,deviceScaleFactor:1,mobile:true});
    const front = '.terminal-card[data-front=true] ';
    const buttons = () => evaluate(`Object.entries({chat:'.terminal-mode [role=group]',model:'.terminal-model',approve:'.terminal-auto-approval',dictate:'.terminal-dictate',enter:'.terminal-enter',escape:'.terminal-escape',files:'.session-files-button',commit:'.terminal-commit'}).filter(([,s])=>document.querySelector('${front}'+s)).map(([id])=>id)`);
    const shot = async name => { if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, name), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64')); };
    const all = ['chat','model','approve','dictate','enter','escape','files'];
    const choose = async (titles, on) => {
      await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.getAttribute('aria-label')==='Dashboard settings'||b.textContent.trim()==='Dashboard settings').click()");
      await click('Apps');
      await evaluate("Array.from(document.querySelectorAll('.apps-settings-app')).find(b=>b.innerText.trim().startsWith('Terminal')).click()");
      for (const title of titles) {
        const box = `document.querySelector('.terminal-buttons-settings input[aria-label="${title}, AI sessions"]')`;
        await until(`${box} && !${box}.disabled`);
        assert.equal(await evaluate(box + '.checked'), !on);
        await evaluate(box + '.click()');
        await until(`${box}.checked===${on} && !${box}.disabled`);
      }
    };
    await load('?multi&stacks&phone-navigation');
    await openCard('Stock Scout');
    assert.deepEqual(await buttons(), all, 'every button shows by default');
    await mode('Chat');
    assert.equal(await frontChat(), 'true');
    await load('?multi&stacks&phone-navigation');
    await choose(['Terminal / Chat switch','Model','Auto-approve','Dictate','Enter','Esc','Files'], false);
    assert.equal(await evaluate("document.querySelectorAll('.terminal-buttons-settings input').length"), 17);
    assert.equal(await evaluate("(()=>{const c=document.querySelector('.settings-content');return c.scrollWidth<=c.clientWidth})()"), true);
    await evaluate("document.querySelector('.terminal-buttons-settings').scrollIntoView()"); await shot('terminal-buttons.png');
    await click('Close settings');
    await openCard('Stock Scout');
    await until(`document.querySelector('${front}.terminal-view').dataset.chat==='false'`);
    assert.deepEqual(await buttons(), [], 'a saved Chat view opens in Terminal without its switch');
    await shot('terminal-no-buttons.png');
    await evaluate("document.querySelector('.preview-focus-backdrop')?.click()");
    await until("!document.querySelector('.terminal-view')");
    await choose(['Terminal / Chat switch'], true);
    await click('Close settings');
    await openCard('Stock Scout');
    await until(`document.querySelector('${front}.terminal-view').dataset.chat==='true'`);
    assert.deepEqual(await buttons(), ['chat','enter'], 'Chat keeps Send');

    // Commit & push is off until chosen, and only types into an empty prompt.
    const paint = text => evaluate('voiceTest.screen=' + JSON.stringify(text.replaceAll('\n', '\r\n')));
    const writes = () => evaluate("voiceTest.writes.filter(x=>x.action==='write').map(x=>x.data)");
    const footer = '\n\n› Ask Codex to do anything\n\n  83% context left\x1b[2A\r\x1b[2C', commit = front + '.terminal-commit';
    await load('?multi&stacks&phone-navigation');
    await choose(['Commit & push'], true);
    await click('Close settings');
    await paint('• Working (3s • esc to interrupt)');
    await openCard('Stock Scout');
    await until(`!!document.querySelector('${commit}')`);
    await mode('Terminal');
    assert.equal(await evaluate(`document.querySelector('${commit}').disabled`), true, 'no recognizable prompt yet');
    await paint('• Done.' + footer);
    await until(`!document.querySelector('${commit}').disabled`);
    assert.equal(await evaluate(`(()=>{const f=document.querySelector('${front}.terminal-view>footer');return f.scrollWidth<=f.clientWidth})()`), true);
    await shot('commit-button.png');
    assert.deepEqual(await writes(), []);
    await evaluate(`document.querySelector('${commit}').click()`);
    await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
    const [pasted, enter] = await writes();
    assert.match(pasted, /Commit and push/); assert.equal(enter, '\r');

    // Without Enter it waits in the prompt; dictation can submit itself.
    await load('?multi&stacks&phone-navigation');
    await choose(['Commit & push', 'Dictate: press Enter after'], true);
    await evaluate("document.querySelector('.terminal-buttons-settings tbody tr:last-child').scrollIntoView({block:'end'})"); await shot('terminal-enter-options.png');
    await click('Close settings');
    await choose(['Commit & push: press Enter after'], false);
    await click('Close settings');
    await paint('• Done.' + footer);
    await openCard('Stock Scout');
    await mode('Terminal');
    await until(`!!document.querySelector('${commit}') && !document.querySelector('${commit}').disabled`);
    await evaluate(`document.querySelector('${commit}').click()`);
    await until("voiceTest.writes.some(x=>x.action==='write')");
    await delay(600);
    assert.equal((await writes()).length, 1); assert.match((await writes())[0], /Commit and push/);
    const speak = async () => {
      const press = () => evaluate(`document.querySelector('${front}.terminal-dictate').click()`);
      await until(`!document.querySelector('${front}.terminal-dictate').disabled`);
      await press(); await until("!!document.querySelector('.dictation-recording-indicator')"); await delay(400); await press();
    };
    await speak();
    await until("voiceTest.writes.filter(x=>x.action==='write').length===3");
    assert.match((await writes())[1], /Research Apple/); assert.equal((await writes())[2], '\r');
    await mode('Chat');
    await until(`!document.querySelector('${front}.terminal-dictate').disabled`);
    await until("document.querySelector('.chat-current').innerText.includes('already text in the terminal prompt')");
    await speak();
    await until(`document.querySelector('${front}footer').innerText.includes('Not sent yet')`);
    assert.equal(await evaluate("document.querySelector('.chat-draft').value"), 'Research Apple', 'an occupied prompt keeps the words in the draft');
    assert.equal((await writes()).length, 3);
    await paint('• Ready.' + footer);
    await until("!document.querySelector('.terminal-enter').disabled");
    await speak();
    await until("voiceTest.writes.filter(x=>x.action==='write').length===5");
    assert.match((await writes())[3], /Research Apple Research Apple/); assert.equal((await writes())[4], '\r');
    assert.equal(await evaluate("document.querySelector('.chat-draft').value"), '');
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
  }));

test('holding a terminal button moves it by touch, and its place is saved', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, load, click, openCard, mode}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await cdp('Emulation.setTouchEmulationEnabled', {enabled:true});
    const front = '.terminal-card[data-front=true] ', view = `document.querySelector('${front}.terminal-view')`;
    const names = {'terminal-dictate':'Dictate','terminal-enter':'Enter','terminal-escape':'Esc','session-files-button':'Files','terminal-auto-approval':'Approve'};
    const shown = async () => {
      await until(`!${view}.getAnimations({subtree:true}).some(animation=>animation.id==='button-slide')`);
      return evaluate(`Object.entries(${JSON.stringify(names)}).map(([c,n])=>[n,document.querySelector('${front}footer .'+c)?.getBoundingClientRect()]).filter(([,r])=>r?.width).sort(([,a],[,b])=>Math.abs(a.y-b.y)>20?a.y-b.y:a.x-b.x).map(([n])=>n)`);
    };
    const at = async (selector, side = .5) => evaluate(`(()=>{const r=document.querySelector('${front}${selector}').getBoundingClientRect();return {x:r.x+r.width*${side},y:r.y+r.height/2}})()`);
    const touch = (type, point) => cdp('Input.dispatchTouchEvent', {type, touchPoints:point ? [point] : []});
    // Both events go out together: waiting between them can turn a tap into a hold on a busy machine.
    const tapAt = async selector => { const point = await at(selector); await Promise.all([touch('touchStart', point), touch('touchEnd')]); };
    const drag = async (from, to) => {
      for (let step = 1; step <= 5; step++) await touch('touchMove', {x:from.x+(to.x-from.x)*step/5, y:from.y+(to.y-from.y)*step/5});
      await touch('touchEnd');
    };
    const query = '?multi&stacks&phone-navigation&savedApps';
    const saved = () => evaluate("JSON.parse(sessionStorage.getItem('savedApps')||'{}').apps?.terminal?.order");
    await load(query); await openCard('Stock Scout'); await mode('Terminal');
    await until("!!document.querySelector('.terminal-dictate:enabled')");
    assert.deepEqual(await shown(), ['Dictate','Enter','Esc','Files','Approve']);
    const height = await evaluate(`${view}.querySelector('.terminal-screen').clientHeight`);

    // Holding Dictate moves buttons instead of recording; the same touch can keep dragging.
    const dictate = await at('.terminal-dictate');
    await touch('touchStart', dictate); await until(`${view}.dataset.moving==='true'`);
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'buttons-moving.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
    // The button stays under the finger, whichever place it is over, and never flips back while the finger rests.
    const end = await at('.terminal-escape', .9), centers = [];
    for (let step = 1; step <= 12; step++) {
      const x = dictate.x + (end.x - dictate.x) * step / 12;
      await touch('touchMove', {x, y:dictate.y});
      centers.push(Math.abs((await at('.terminal-dictate')).x - x));
    }
    assert.ok(Math.max(...centers) <= 2, 'the button follows the finger: ' + centers.map(Math.round));
    const resting = await shown();
    for (const jitter of [1,-1,2,-2,0]) await touch('touchMove', {x:end.x+jitter, y:dictate.y});
    assert.deepEqual(await shown(), resting);
    await touch('touchEnd'); await delay(300);
    assert.equal(await evaluate("document.querySelector('.terminal-dictate').style.transform"), '');
    assert.deepEqual((await shown()).slice(0, 3), ['Enter','Esc','Dictate']);
    await until("!!JSON.parse(sessionStorage.getItem('savedApps')||'{}').apps?.terminal?.order");
    assert.deepEqual((await saved()).terminal, ['model','chat','enter','escape','dictate','files','commit','approve']);
    assert.equal(await evaluate('voiceTest.starts'), 0);
    assert.equal(await evaluate(`${view}.querySelector('.terminal-screen').clientHeight`), height, 'moving never resizes the terminal');

    // In this mode a tap presses nothing, and a drag starts at once.
    await tapAt('.terminal-escape'); await delay(200);
    const files = await at('.session-files-button');
    await touch('touchStart', files); await drag(files, await at('.terminal-enter', .1));
    await until("JSON.parse(sessionStorage.savedApps).apps.terminal.order.terminal[2]==='files'");
    await delay(300);
    assert.deepEqual((await shown()).slice(0, 4), ['Files','Enter','Esc','Dictate']);
    assert.deepEqual(await evaluate("voiceTest.writes.filter(x=>x.action==='write')"), []);
    assert.equal(await evaluate("!!document.querySelector('.transfer-dialog')"), false);
    await click('Done'); await until(`${view}.dataset.moving==='false'`);

    // It survives a reload, normal taps work again, and other views keep their own order.
    await load(query); await openCard('Stock Scout'); await until("!!document.querySelector('.terminal-escape:enabled')");
    assert.deepEqual((await shown()).slice(0, 4), ['Files','Enter','Esc','Dictate']);
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'buttons-moved.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
    await tapAt('.terminal-escape');
    await until("voiceTest.writes.some(x=>x.data==='\\x1b')");
    await mode('Chat'); assert.equal(await evaluate(`${view}.dataset.moved`), 'false');
    await mode('Terminal');

    // The keyboard can move buttons too, and Reset restores the built-in order.
    await evaluate(`document.querySelector('${front}.session-files-button').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await until(`${view}.dataset.moving==='true'`);
    await evaluate(`{const b=document.querySelector('${front}.session-files-button');b.focus();b.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))}`);
    await until("JSON.parse(sessionStorage.savedApps).apps.terminal.order.terminal[2]==='enter'");
    await click('Reset'); await until("!JSON.parse(sessionStorage.savedApps).apps.terminal?.order");
    await click('Done'); await delay(300);
    assert.deepEqual(await shown(), ['Dictate','Enter','Esc','Files','Approve']);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
  }));

test('the workspace sidebar lists terminals flat, or under one heading while something is docked', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, origin}) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:1100,height:800,deviceScaleFactor:1,mobile:false});
    const open = async query => {
      await cdp('Page.navigate', {url:origin+'/'+query});
      await until("!!document.querySelector('.workspace-sidebar-toggle')");
      await evaluate("document.querySelector('.workspace-sidebar-toggle[aria-expanded=false]')?.click()");
    };
    await open('?desktop');
    await until("document.querySelectorAll('.resources .standalone-sidebar-item').length>=2");
    assert.equal(await evaluate("document.querySelectorAll('.workspace-resource-section').length"), 0);
    assert.equal(await evaluate("document.querySelectorAll('.resources [role=tablist]').length"), 0);
    const flat = await evaluate("document.querySelectorAll('.resources .standalone-sidebar-item').length");
    await open('?desktop&grouped');
    await until("document.querySelectorAll('.desktop-window').length>=2");
    assert.equal(await evaluate("document.querySelectorAll('.workspace-resource-section').length"), 0, 'every terminal is open on the desktop');
    await evaluate("Array.from(document.querySelectorAll('.desktop-window button')).find(el=>/minimize/i.test(el.getAttribute('aria-label')??el.title)).click()");
    await until("!!document.querySelector('.workspace-resource-section.resource-terminal')");
    assert.equal(await evaluate("document.querySelector('.resource-terminal h3').innerText.trim()"), 'Terminal');
    assert.equal(await evaluate("document.querySelectorAll('.resource-terminal .app-group-item').length"), flat);
    assert.equal(await evaluate("document.querySelectorAll('.resources .standalone-sidebar-item').length"), 0);
    if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'sidebar-grouped.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
  }));

test('a phone opens each CLI model list from Chat, checks the command and returns', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, click, load, openCard, mode, frontChat}) => {
    const resize = width => cdp('Emulation.setDeviceMetricsOverride', {width,height:844,deviceScaleFactor:1,mobile:true});
    const paint = screen => evaluate('voiceTest.screen=' + JSON.stringify(screen.replaceAll('\n','\r\n')));
    const writes = () => evaluate("voiceTest.writes.filter(x=>x.action==='write').map(x=>x.data)");
    const prompts = () => evaluate("voiceTest.writes.filter(x=>x.capturePrompt).length");
    const keys = "!!document.querySelector('.model-select:enabled')";
    const rule = '────────────────';
    const profiles = [
      ['codex', '› \x1b7\n\n  model · project\x1b8', '  Select Model and Effort\n\n› 1. GPT-A (current)\n  2. GPT-B\n\n  enter select · esc back'],
      ['claude', `${rule}\n❯ \x1b7\n${rule}\n  ? for shortcuts\x1b8`, '  Select model\n  ❯ 1.  Opus ✔\n    2.  Sonnet\n\n  s to use this session only · enter to save\n  · esc to cancel'],
      ['antigravity', `${rule}\n> \x1b7\n${rule}\n? for shortcuts\x1b8`, `${rule}\n>\n${rule}\nSwitch Model\n\n> Gemini A  (current)\n  Gemini B\n\nKeyboard: ↑/↓ Navigate  ←/→ Effort\n  enter Select  esc Go Back`],
      ['grok', '  ╭──────────────────────────╮\n  │ ❯ \x1b7                       │\n  ╰──────── Grok · auto ─╯\x1b8', '   ❯ Grok A (current)\n  ╭────────────────────────────────────╮\n  │ ❯ /model \x1b7<model> [effort]          │\n  ╰──────── Grok · auto ─╯\x1b8'],
    ];
    for (const [profile, composer, list] of profiles) {
      await resize(390);
      await load('?chatProfile=' + profile);
      await paint(composer);
      await openCard('Stock Scout');
      await until("!!document.querySelector('.terminal-model:enabled') && !document.querySelector('.chat-busy')");
      await evaluate("document.querySelector('.terminal-model').click()");
      await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
      assert.deepEqual(await writes(), ['/model', '\r'], profile);
      await paint(list);
      await until(keys + (profile === 'claude' ? " && !!document.querySelector('.model-session')" : ''));
      assert.equal(await frontChat(), 'false');
      for (const width of [320, 390]) {
        await resize(width); await delay(260);
        assert.equal(await evaluate("Array.from(document.querySelectorAll('.terminal-mode, .terminal-view footer')).every(el=>el.scrollWidth<=el.clientWidth+1)"), true, `${profile} keys at ${width}`);
      }
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.terminal-voice-buttons')).display"), 'none');
      if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, `model-${profile}.png`),
        Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
      await click('Down');
      await until("voiceTest.writes.filter(x=>x.action==='write').length===3");
      await paint(list);
      assert.equal(await evaluate("document.querySelector('.model-select').textContent"), profile === 'claude' ? 'Save as default' : 'Select');
      await evaluate("document.querySelector('.model-select').click()");
      await until("voiceTest.writes.filter(x=>x.action==='write').length===4");
      await paint(composer);
      await until("document.querySelector('.terminal-view').dataset.chat==='true' && !document.querySelector('.model-keys')");
      assert.deepEqual(await writes(), ['/model', '\r', '\x1b[B', '\r'], profile);
      assert.equal(await prompts(), 0, 'menu keys are not prompts');
      for (const width of [320, 390]) {
        await resize(width); await delay(260);
        assert.equal(await evaluate("Array.from(document.querySelectorAll('.terminal-mode, .terminal-view footer')).every(el=>el.scrollWidth<=el.clientWidth+1)"), true, `${profile} bar at ${width}`);
        assert.ok(await evaluate("document.querySelector('.terminal-model span').getBoundingClientRect().width>20"), 'the Model label stays visible on a phone');
        if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, `model-bar-${profile}-${width}.png`),
          Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
      }
      assert.deepEqual(await evaluate('voiceTest.errors'), []);
    }
    // A question on screen must never receive the command or its Enter.
    await load('?chatProfile=claude');
    await paint('Do you want to proceed?\n❯ 1. Yes\n  2. No');
    await openCard('Stock Scout');
    await until("!!document.querySelector('.terminal-model:enabled')");
    await evaluate("document.querySelector('.terminal-model').click()");
    await until("document.body.innerText.includes('Answer the current question first.')");
    assert.deepEqual(await writes(), []);
    // Terminal view keeps the user's choice when the list closes.
    await load('?chatProfile=codex');
    await paint(profiles[0][2]);
    await openCard('Stock Scout');
    await mode('Terminal');
    await until("!!document.querySelector('.terminal-model:enabled') && document.querySelector('.xterm-rows').textContent.includes('Select Model')");
    await evaluate("document.querySelector('.terminal-model').click()");
    await until(keys);
    assert.deepEqual(await writes(), [], 'an open list is reused');
    await paint(profiles[0][1]);
    await until("!document.querySelector('.model-keys')");
    assert.equal(await frontChat(), 'false');
    await load('?chatProfile=codex&approvalDevice&stream');
    await paint(profiles[0][1]);
    await openCard('Stock Scout');
    assert.equal(await evaluate("!!document.querySelector('.terminal-mode') && !document.querySelector('.terminal-model')"), true);
  }));

test('terminal recovers in place after silent streams, stalled HTTP and uncertain writes', browserOptions, () =>
  withDashboard(async ({ cdp, evaluate, until, click, load, openCard, mode }) => {
    await cdp('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:1, mobile:true});
    const ready = "!!document.querySelector('.terminal-enter:not(:disabled)')";
    const writes = () => evaluate("voiceTest.writes.filter(x => x.action === 'write').map(x => x.data)");
    for (const query of ['?stream', '?polling']) {
      await load(query);
      await openCard('Stock Scout');
      await mode('Terminal');
      await until(ready);
      await evaluate("window.originalScreen=document.querySelector('.xterm'); voiceTest.screen='New snapshot'; " +
        (query === '?stream' ? "voiceTest.silentStream=true" : "voiceTest.stallHttp=true"));
      await until("document.body.innerText.includes('Reconnect now')");
      await evaluate('voiceTest.silentStream=false; voiceTest.stallHttp=false');
      await until(ready + " && voiceTest.clients.length>=2 && document.querySelector('.xterm-rows').textContent.includes('New snapshot')");
      assert.equal(await evaluate("document.querySelector('.xterm')===originalScreen"), true);
      assert.deepEqual(await writes(), []);
      await evaluate('voiceTest.writeError=true');
      await click('Enter ↵');
      await until("document.body.innerText.includes('Resume typing')");
      assert.equal(await evaluate(ready), false);
      await evaluate('voiceTest.writeError=false');
      await click('Resume typing');
      await until(ready);
      assert.deepEqual(await writes(), ['\r'], 'an unconfirmed Enter is never replayed');
      await click('Enter ↵');
      await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
      await evaluate('voiceTest.readError=true');
      await until("document.body.innerText.includes('Reconnect now')");
      await evaluate('voiceTest.readError=false');
      await click('Reconnect now');
      await until(ready);
      assert.deepEqual(await writes(), ['\r', '\r']);
      assert.deepEqual(await evaluate('voiceTest.errors'), []);
    }
    await load('?handoff&stream');
    await openCard('Stock Scout');
    await mode('Terminal');
    await until(ready);
    await evaluate("voiceTest.silentStream=true; voiceTest.control=false; window.dispatchEvent(new Event('online'))");
    await until("document.body.innerText.includes('Reconnect now')");
    assert.equal(await evaluate(ready), false);
    await evaluate('voiceTest.silentStream=false');
    await until("document.body.innerText.includes('Take control') && voiceTest.clients.length===2");
    assert.equal(await evaluate(ready), false, 'the other device keeps control after a network change');
    assert.equal(await evaluate('voiceTest.handoffs'), 0);
    assert.deepEqual(await writes(), []);

    await load('?approvalDevice&stream');
    await evaluate('voiceTest.silentStream=true');
    await openCard('Stock Scout');
    await mode('Terminal');
    await until("document.body.innerText.includes('Reconnect now')");
    assert.equal(await evaluate('voiceTest.reads'), 0, 'approval devices wait for the gated socket');
    await evaluate("voiceTest.silentStream=false; window.dispatchEvent(new Event('pageshow'))");
    await until(ready);
    assert.deepEqual(await writes(), []);
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
  }));

test('workspace debate progress and final Viff open in the built-in viewer from chat and terminal', browserOptions, () =>
  withDashboard(async ({ cdp, load, openCard, mode, evaluate, until }) => {
    for (const profile of ['codex', 'claude']) {
      await cdp('Emulation.setDeviceMetricsOverride', { width: profile === 'codex' ? 1080 : 390, height: 840, deviceScaleFactor: 1, mobile: profile === 'claude' });
      await load('?chatProfile=' + profile + '&debateFixture');
      const marker = profile === 'codex' ? '› ' : '❯\u00a0';
      // Reconnected Codex paints an underlined label. There is no Markdown or OSC 8 target.
      const response = profile === 'codex' ? '• Saved.\r\n\r\n  \x1b[38;2;137;180;250;4mDebate - Test (2).viff\x1b[m'
        : '● [Debate - Test (2).viff](./Debate%20-%20Test%20%282%29.viff)';
      const screen = marker + 'Compare the options\r\n\r\n' + response + '\r\n\r\n' + marker + '\x1b7\r\n' +
        (profile === 'codex' ? '  80% context left' : '────────────────\r\n  ? for shortcuts') + '\x1b8';
      await evaluate('voiceTest.screen=' + JSON.stringify(screen));
      await evaluate("sessionStorage.setItem('debateFixture', JSON.stringify([{id:'d',status:'running',viff:'Debate - Test (2).viff',progress:'Round 1 of 2 · Independent openings · Claude Code'}]))");
      await evaluate("(()=>{const original=window.fetch; window.fetch=(url,init)=>{if(!String(url).startsWith('/api/viffs/'))return original(url,init); const q=new URL(url,location.href).searchParams; const name='Debate - Test (2).viff',path='/fixture/'+name; if(q.get('workspaceId')!=='w'||![name,path].includes(q.get('path')))throw Error('wrong workspace or path'); const entry={name:'Final result',hasDescription:true,meta:{summary:'Final result: agreed',created:new Date().toISOString(),author:{name:'Claude',kind:'ai'}}};return Response.json(q.has('entry')?{...entry,description:{text:'Verdict is ready',revision:'r'},data:[]}:{name,path,entries:[entry]})}})()");
      await openCard('Stock Scout');
      await until("document.querySelector('.debate-update')?.innerText.includes('Round 1 of 2')");
      assert.equal(await evaluate("!!document.querySelector('.debate-update .debate-link')"), false);
      if (profile === 'claude') await mode('Terminal');
      await evaluate("sessionStorage.setItem('debateFixture', JSON.stringify([{id:'d',status:'complete',viff:'Debate - Test (2).viff',progress:'Debate complete',summary:'Both agreed'}]))");
      await until("!!document.querySelector('.debate-update .debate-link')");
      if (profile === 'codex') {
        await evaluate("document.querySelector('.debate-update>button').click()");
        await until("!!document.querySelector('.chat-reply a.debate-link')");
        assert.equal(await evaluate("document.querySelector('.chat-reply .debate-link').getAttribute('href')"), '/?file=w#Debate%20-%20Test%20(2).viff');
        const point = await evaluate("(()=>{const r=document.querySelector('.chat-reply .debate-link').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
        for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...point, button:'left', clickCount:1 });
      } else await evaluate("document.querySelector('.debate-update .debate-link').click()");
      await until("document.querySelector('.viff-viewer .viff-pane')?.innerText.includes('Verdict is ready')");
      assert.equal(await evaluate("!!document.querySelector('.file-transfer')"), false);
      assert.deepEqual(await evaluate('voiceTest.errors'), []);
    }
  }));

test('an AI task header and dashboard line follow the prompt without resizing the terminal', browserOptions, () =>
  withDashboard(async ({ cdp, load, openCard, evaluate, until }) => {
    const set = (id, state, rest = {}) => evaluate('sessionStorage.setItem("taskFixture", ' + JSON.stringify(JSON.stringify({
      activity: { state: state === 'finished' ? 'quiet' : state, source: 'screen', observedAt: 0 },
      task: { id, title: 'Fix the login bug on Safari', text: 'Okay, fix the login bug on Safari.\nThen run the tests.', state, startedAt: Date.now() - 140000, ...rest } })) + ')');
    const row = "document.querySelector('.card-resource-item[title^=\"Stock Scout\"] .card-resource-copy')?.innerText";
    for (const width of [1080, 390]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 840, deviceScaleFactor: 1, mobile: width === 390 });
      await load('?taskFixture'); await set('one' + width, 'working');
      await until(row + "?.includes('Working 2m · Fix the login bug')");
      await openCard('Stock Scout');
      await until("document.querySelector('.session-task')?.innerText.includes('Working')");
      const height = () => evaluate("document.querySelector('.terminal-screen').getBoundingClientRect().height");
      const before = await height();
      await evaluate("document.querySelector('.task-line').click()");
      await until("document.querySelector('.task-details')?.innerText.includes('Then run the tests')");
      assert.equal(await height(), before);
      if (process.env.VIFFR_TEST_SHOTS) for (const name of ['open', 'closed']) {
        if (name === 'closed') await evaluate("document.querySelector('.task-line').click()");
        writeFileSync(join(process.env.VIFFR_TEST_SHOTS, `task-${width}-${name}.png`), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
      }
      await set('one' + width, 'attention');
      await until("document.querySelector('.session-task')?.innerText.includes('Needs you')");
      assert.equal(await height(), before);
      await set('one' + width, 'finished', { finishedAt: Date.now() - 5000 });
      await until("/Finished\\s+in 2m/.test(document.querySelector('.session-task')?.innerText)");
      await evaluate("document.querySelector('.task-close').click()");
      await until("!document.querySelector('.session-task')");
      await load('?taskFixture'); await openCard('Stock Scout'); await delay(1500);
      assert.equal(await evaluate("!!document.querySelector('.session-task')"), false, 'it stays closed after a reload');
      await set('two' + width, 'working');
      await until("!!document.querySelector('.session-task')");
      assert.deepEqual(await evaluate('voiceTest.errors'), []);
    }
  }));

test('dashboard terminals offer the last prompt and rename', browserOptions, () =>
  withDashboard(async ({ load, evaluate, click, until }) => {
    await load('');
    const menu = async item => {
      await evaluate("document.querySelector('.card-resource-item[title^=\"Stock Scout\"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }))");
      await until("!!document.querySelector('[role=menu]')"); await click(item);
    };
    await menu('View last prompt');
    await until("document.querySelector('.last-prompt-text')?.textContent==='Compare the options'");
    await click('Close last prompt'); await until("!document.querySelector('.last-prompt-dialog')");
    await menu('Rename…');
    await until("!!document.querySelector('dialog input')");
    await evaluate("(()=>{const i=document.querySelector('dialog input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Market watch');i.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await evaluate("document.querySelector('dialog form').requestSubmit()");
    await until("!document.querySelector('dialog') && !!document.querySelector('.card-resource-item[title^=\"Market watch\"]')");
    assert.equal(await evaluate('voiceTest.opens'), 0, 'the menu never opens the terminal');
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
  }));

test('a desktop click on a live Codex OSC 8 debate opens the workspace verdict', browserOptions, () =>
  withDashboard(async ({ cdp, load, openCard, mode, evaluate, until, mouse }) => {
    const names = ['Debate - Viffr debate tool improvements.viff', 'Debate - Example investment debate.viff'];
    // Live output includes a hostname and absolute path. A restored snapshot can drop OSC 8 entirely.
    const screen = '\x1b[?1049h\x1b[?1003h\x1b[?1006h\x1b[4m\x1b[38;2;137;180;250;49m' +
      names.map((name, i) => '\x1b[' + (4 + i) + ';5H\x1b]8;;file://machine/home/user/stocks/' +
        encodeURIComponent(name) + '\x07' + name + '\x1b]8;;\x07').join('') + '\x1b[m';
    for (const index of [1, 0]) {
      await load('?chatProfile=codex&scroll=application');
      await evaluate('voiceTest.screen=' + JSON.stringify(screen));
      await evaluate('(' + ((names) => {
        const fetch = window.fetch;
        window.fetch = (url, init) => {
          if (!String(url).startsWith('/api/viffs/')) return fetch(url, init);
          const q = new URL(url, location.href).searchParams;
          const name = names.find(value => [value, '/workspace/' + value].includes(q.get('path')));
          if (!name || q.get('workspaceId') !== 'w') throw Error('unexpected host path or workspace');
          const entry = {name: 'Final result', hasDescription: true, meta: {summary: 'Final result: agreed', created: new Date().toISOString(), author: {name: 'Claude', kind: 'ai'}}};
          return Response.json(q.has('entry') ? {...entry, description: {text: 'Verdict for ' + name, revision: 'r'}, data: []}
            : {name, path: '/workspace/' + name, entries: [entry]});
        };
      }).toString() + ')(' + JSON.stringify(names) + ')');
      await openCard('Stock Scout');
      await mode('Terminal');
      await until("voiceTest.reads>=3 && voiceTest.writes.some(x=>x.action==='resize')");
      const point = await evaluate("((index)=>{const r=document.querySelector('.xterm-screen').getBoundingClientRect();const {cols,rows}=voiceTest.writes.filter(x=>x.action==='resize').at(-1);return {x:r.x+r.width*18.5/cols,y:r.y+r.height*(3.5+index)/rows}})(" + index + ")");
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.ok(await evaluate("!!document.querySelector('.xterm-screen.xterm-cursor-pointer')"), 'xterm captured the OSC 8 hover');
      await mouse('mousePressed', point);
      await mouse('mouseReleased', point);
      await until("document.querySelector('.viff-viewer .viff-pane')?.innerText.includes('Verdict for " + names[index] + "')");
      assert.equal(await evaluate("!!document.querySelector('.file-transfer') || voiceTest.writes.some(x=>x.action==='write' && x.data.includes('[<0;'))"), false);
      assert.deepEqual(await evaluate('voiceTest.errors'), []);
    }
  }));

test('a queued model picker waits for the task and a clear prompt, preserves drafts and cancels locally', browserOptions, () =>
  withDashboard(async ({cdp, evaluate, until, load, openCard, mode, frontChat}) => {
    const paint = text => evaluate('voiceTest.screen=' + JSON.stringify(text.replaceAll('\n', '\r\n')));
    const busy = '› Investigate\n\n• Working (3s • esc to interrupt)\n\n› \x1b7\n  tab to queue\x1b8';
    const done = '› Investigate\n\n• Finished the report.\n\n› \x1b7\n  model · project\x1b8';
    const writes = () => evaluate("voiceTest.writes.filter(x=>x.action==='write').map(x=>x.data)");
    const queue = async () => {
      await until("!!document.querySelector('.terminal-model:enabled') && !!document.querySelector('.chat-busy')");
      await evaluate("document.querySelector('.terminal-model').click()");
      await until("!!document.querySelector('.model-queue button')");
    };
    await cdp('Emulation.setDeviceMetricsOverride', {width:320,height:740,deviceScaleFactor:1,mobile:true});
    await load('?chatProfile=codex');
    await paint(busy);
    await openCard('Stock Scout');
    await queue();
    assert.equal(await frontChat(), 'true');
    assert.ok(await evaluate("document.querySelector('.model-queue').scrollWidth<=document.querySelector('.model-queue').clientWidth"));
    await evaluate("document.querySelector('.model-queue button').click()");
    await paint(done);
    await delay(2500);
    assert.deepEqual(await writes(), [], 'cancelling does not interrupt the task or type later');
    await paint(busy);
    await queue();
    await evaluate("document.querySelector('.chat-draft').focus()");
    await cdp('Input.insertText', {text:'Keep this draft'});
    await mode('Terminal');
    await paint('Do you want to proceed?\n› 1. Yes\n  2. No');
    await until("document.querySelector('.model-queue')?.textContent.includes('question')");
    await paint('› my other prompt\x1b7\x1b8');
    await until("document.querySelector('.model-queue')?.textContent.includes('empty terminal prompt')");
    await paint(done);
    await delay(500);
    await paint(busy);
    await until("document.querySelector('.model-queue')?.textContent.includes('task finishes')");
    await mode('Chat');
    assert.deepEqual(await writes(), [], 'approval, terminal draft and transient ready screen held the request');
    await paint(done);
    await until("voiceTest.writes.filter(x=>x.action==='write').length===2");
    assert.deepEqual(await writes(), ['/model','\r']);
    await paint('  Select Model and Effort\n\n› 1. GPT-A (current)\n  2. GPT-B\n\n  enter select · esc back');
    await until("!!document.querySelector('.model-select:enabled') && !document.querySelector('.model-queue')");
    await evaluate("document.querySelector('.model-cancel').click()");
    await until("voiceTest.writes.filter(x=>x.action==='write').length===3");
    await paint(done);
    await until("document.querySelector('.chat-draft')?.value==='Keep this draft'");
    await paint(busy);
    await queue();
    await evaluate('voiceTest.control=false');
    await until("!document.querySelector('.model-queue') && !!document.querySelector('.terminal-model:disabled')");
    await paint(done);
    await evaluate('voiceTest.control=true');
    await delay(2500);
    assert.deepEqual(await writes(), ['/model','\r','\x1b'], 'no delayed command after losing input control');
    assert.deepEqual(await evaluate('voiceTest.errors'), []);
  }));

test('Session Files finds a recent workspace file behind a truncated tab and downloads in one tap', browserOptions, () =>
  withDashboard(async ({ cdp, evaluate, until, load, openCard, click }) => {
    const folder = mkdtempSync(join(tmpdir(), 'viffr-download-'));
    try {
      await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder });
      await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await load('?multi');
      await evaluate(`{
        voiceTest.screen = '\\x1b[?1049hviff…s.txt\\r\\n1 viffr.com. 300 IN A 162.159.143.30';
        const original = window.fetch;
        voiceTest.prepared = [];
        window.fetch = (url, init) => {
          const path = String(url);
          if (path === '/api/files/list?workspaceId=w') {
            return Response.json({root:'/fixture',path:'/fixture',entries:[
              {name:'.env',kind:'file',modifiedAt:'2026-05-03'}, {name:'source',kind:'directory'},
              {name:'viffr-cloudflare-dns.txt',kind:'file',modifiedAt:'2026-05-02'}
            ]});
          }
          if (path === '/api/files/session-files?workspaceId=w') {
            voiceTest.candidates = JSON.parse(init.body).paths;
            return Response.json({paths:['viffr-cloudflare-dns.txt','unrequested.txt']});
          }
          if (path === '/api/files/prepare?workspaceId=w') {
            voiceTest.prepared.push(JSON.parse(init.body).path);
            return Response.json({name:'viffr-cloudflare-dns.txt',token:'a'.repeat(64),size:11,path:'/fixture/viffr-cloudflare-dns.txt'});
          }
          return original(url,init);
        };
      }`);
      await openCard('Stock Scout');
      await until("document.querySelector('.xterm-rows')?.textContent.includes('viff…s.txt')");
      await evaluate("document.querySelector('.session-files-button').click()");
      await until("!!document.querySelector('.session-download')");
      assert.ok(await evaluate("voiceTest.candidates.includes('viffr-cloudflare-dns.txt')"));
      assert.deepEqual(await evaluate("voiceTest.prepared"), []);
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.session-file-name strong')].map(el=>el.textContent)"), ['viffr-cloudflare-dns.txt']);
      assert.ok(await evaluate("document.querySelector('.session-files').innerText.includes('Recent workspace files')"));
      assert.ok(await evaluate("document.querySelector('.session-download').getBoundingClientRect().bottom < innerHeight"));
      assert.ok(await evaluate("document.querySelector('.transfer-dialog').scrollWidth <= document.querySelector('.transfer-dialog').clientWidth"));
      if (process.env.VIFFR_TEST_SCREENSHOTS) writeFileSync(join(process.env.VIFFR_TEST_SCREENSHOTS, 'session-download.png'),
        Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
      await click('Download viffr-cloudflare-dns.txt');
      const saved = join(folder, 'viffr-cloudflare-dns.txt');
      for (let i = 0; i < 80 && !existsSync(saved); i++) await delay(100);
      assert.equal(readFileSync(saved, 'utf8'), 'DNS fixture');
      assert.deepEqual(await evaluate("voiceTest.prepared"), ['viffr-cloudflare-dns.txt']);
      await click('Open viffr-cloudflare-dns.txt');
      await until("!!document.querySelector('.file-transfer a[download]')");
    } finally { rmSync(folder, { recursive: true, force: true }); }
  }));
