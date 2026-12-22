// The Mac app around index.html. The app files sit in ./web and are served to the window as cota://app/…, so nothing needs
// a server or the internet. Everything the page may do outside its window goes through this file.
const { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, session, shell } = require('electron');
const { pathToFileURL } = require('node:url');
const path = require('node:path'), fs = require('node:fs');

const HOME = 'cota://app/', WEB = path.join(__dirname, 'web');
protocol.registerSchemesAsPrivileged([{ scheme: 'cota', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

let win = null, waiting = [], openable = new Map(), token = 0;
const page = (code, gesture = false) => win?.webContents.executeJavaScript(code, gesture).catch(e => console.error(e.message));

/* ---------- files of the app, and projects opened from Finder ---------- */
const TYPES = { html: 'text/html', js: 'text/javascript', svg: 'image/svg+xml', wasm: 'application/wasm', json: 'application/json', webmanifest: 'application/manifest+json', css: 'text/css', png: 'image/png' };
// Only the app's own code runs, and nothing is sent anywhere. The CAD reader needs wasm and eval.
const RULES = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";
async function serve(request) {
  const url = new URL(request.url), name = decodeURIComponent(url.pathname);
  if (url.host !== 'app') return new Response('', { status: 404 });
  if (name.startsWith('/opened/')) {
    const file = openable.get(name.slice(8)); openable.delete(name.slice(8));
    return file ? net.fetch(pathToFileURL(file).href) : new Response('', { status: 404 });
  }
  const file = path.join(WEB, name === '/' ? 'index.html' : name);
  if (!file.startsWith(WEB + path.sep)) return new Response('', { status: 403 });
  try {
    return new Response(await fs.promises.readFile(file), { headers: { 'content-type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream', 'content-security-policy': RULES, 'cache-control': 'no-cache' } });
  } catch { return new Response('Not found', { status: 404 }); }
}
app.on('open-file', (e, file) => { e.preventDefault(); waiting.push(file); if (win) openWaiting(); else if (app.isReady()) createWindow(); });
app.on('second-instance', () => { win?.restore(); win?.focus(); });
let ready = false;
async function openWaiting() {
  if (!ready) return;
  while (waiting.length) {
    const file = waiting.shift(), id = String(++token);
    let changed; try { changed = fs.statSync(file).mtimeMs; } catch { continue; }
    openable.set(id, file); app.addRecentDocument(file); win.show();
    await page(`fetch('/opened/${id}').then(r=>r.blob()).then(b=>__app.openFile(new File([b],${JSON.stringify(path.basename(file))},{lastModified:${changed}})))`);
  }
}

/* ---------- window ---------- */
const memory = () => path.join(app.getPath('userData'), 'window.json');
function lastBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(memory(), 'utf8')), { workArea: w } = require('electron').screen.getDisplayMatching(b);
    if (b.x < w.x + w.width - 100 && b.x + b.width > w.x + 100 && b.y >= w.y - 5 && b.y < w.y + w.height - 100) return b;
  } catch {}
  return { width: 1440, height: 900 };
}
function createWindow() {
  ready = false;
  win = new BrowserWindow({ ...lastBounds(), minWidth: 940, minHeight: 600, title: 'Cota', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 19 }, backgroundColor: '#17242d', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false } });
  const web = win.webContents;
  win.once('ready-to-show', () => { win.show(); win.setBackgroundColor('#ffffff'); });   // dark only while starting: this colour also fills the margins of a PDF
  win.on('enter-full-screen', () => web.send('full-screen', true)); win.on('leave-full-screen', () => web.send('full-screen', false));

  // Closing waits until the last change is stored. If it can't be stored, the page objects and the user decides.
  let stored = false;
  win.on('close', e => {
    if (stored) return;
    e.preventDefault();
    try { fs.writeFileSync(memory(), JSON.stringify(win.getNormalBounds())); } catch {}
    Promise.race([page('__app.flush()'), new Promise(r => setTimeout(r, 5000))]).then(() => { stored = true; win?.close(); });
  });
  web.on('will-prevent-unload', e => {
    const leave = dialog.showMessageBoxSync(win, { type: 'warning', message: 'The last changes are not stored', detail: 'Go back and use Save to file, or close and lose them.', buttons: ['Go back', 'Close anyway'], defaultId: 0, cancelId: 0 });
    if (leave) e.preventDefault(); else stored = false;
  });
  win.on('closed', () => { win = null; });
  web.on('render-process-gone', (e, d) => {
    if (d.reason === 'clean-exit') return;
    dialog.showMessageBoxSync({ type: 'warning', message: 'Cota stopped and will start again', detail: 'Your project is stored as you work, so it opens where you were.', buttons: ['OK'] }); web.reload();
  });

  // The window only ever shows Cota. Web links open in the normal browser.
  const outside = url => { if (/^https?:/.test(url)) shell.openExternal(url); };
  web.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  web.on('will-navigate', e => { if (!e.url.startsWith(HOME)) { e.preventDefault(); outside(e.url); } });
  web.on('did-start-navigation', e => { if (e.isMainFrame && !e.isSameDocument) ready = false; });
  web.on('did-finish-load', async () => { await page('window.__app?.ready'); ready = true; openWaiting(); });

  // The list of lasers. The page shows it, see preload.js.
  let pick = null;
  web.on('select-bluetooth-device', (e, devices, callback) => { e.preventDefault(); pick = callback; web.send('lasers', devices.map(d => ({ id: d.deviceId, name: d.deviceName }))); });
  ipcMain.removeAllListeners('laser'); ipcMain.on('laser', (e, id) => { pick?.(String(id || '')); pick = null; });
  win.loadURL(HOME);
}

/* ---------- menu ---------- */
// The page handles its own shortcuts first. What it leaves (typing in a field) gets the normal Mac behaviour.
const key = (k, native, shift = false) => async (item, w, event) => {
  // From the keyboard, the page has already had its turn. Chosen with the mouse, it gets the same key now.
  const taken = !event.triggeredByAccelerator && await page(`!(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',metaKey:true,shiftKey:${shift},bubbles:true,cancelable:true}))`);
  if (!taken) win?.webContents[native]?.();
};
const act = code => () => page(`document.querySelector('dialog[open]:not(#projects)')||(${code})`, true);
const menu = () => Menu.buildFromTemplate([
  { role: 'appMenu' },
  { label: 'File', submenu: [
    { label: 'New Project', accelerator: 'Cmd+N', click: act('__app.newProject()') },
    { label: 'Open File…', accelerator: 'Cmd+O', click: act('__app.chooseFile()') },
    { label: 'Projects…', accelerator: 'Cmd+Shift+P', click: act('__app.showProjects()') },
    { type: 'separator' },
    { label: 'Save to File', accelerator: 'Cmd+S', click: act('__app.saveToFile()') },
    { label: 'Save as New File…', accelerator: 'Cmd+Shift+S', click: act('__app.saveToFile(true)') },
    { label: 'Save All Projects to One File…', click: act('__app.saveAll()') },
    { type: 'separator' },
    { label: 'Printout or PDF', accelerator: 'Cmd+P', click: act("document.body.classList.contains('sheeton')?print():document.getElementById('print').click()") },
    { type: 'separator' }, { role: 'close' }] },
  { label: 'Edit', submenu: [
    { label: 'Undo', accelerator: 'Cmd+Z', click: key('z', 'undo') }, { label: 'Redo', accelerator: 'Cmd+Shift+Z', click: key('z', 'redo', true) }, { type: 'separator' },
    { role: 'cut' }, { label: 'Copy', accelerator: 'Cmd+C', click: key('c', 'copy') }, { label: 'Paste', accelerator: 'Cmd+V', click: key('v', 'paste') },
    { label: 'Duplicate', accelerator: 'Cmd+D', click: key('d') }, { label: 'Select All', accelerator: 'Cmd+A', click: key('a', 'selectAll') }] },
  { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
  { role: 'windowMenu' },
  { role: 'help', submenu: [{ label: 'How Cota Works', click: act("document.getElementById('help').showModal()") }] }]);

app.setAboutPanelOptions({ applicationName: 'Cota', credits: 'Measured points, scans and 3D objects in one model.\nBuilt with Electron and three.js.' });
app.whenReady().then(() => {
  protocol.handle('cota', serve);
  const allowed = new Set(['fileSystem', 'clipboard-read', 'clipboard-sanitized-write', 'persistent-storage', 'bluetooth', 'fullscreen']), s = session.defaultSession;
  const own = url => String(url || '').startsWith('cota://app');
  s.setPermissionRequestHandler((web, what, done, d) => done(own(d.requestingUrl || web.getURL()) && allowed.has(what)));
  s.setPermissionCheckHandler((web, what, origin) => own(origin) && allowed.has(what));
  s.on('will-download', (e, item) => item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), item.getFilename()) }));
  Menu.setApplicationMenu(menu()); createWindow();
});
app.on('activate', () => { if (!win && app.isReady()) createWindow(); });
app.on('window-all-closed', () => app.quit());
