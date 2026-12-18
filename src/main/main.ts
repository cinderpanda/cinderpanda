import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, session, shell, utilityProcess, type UtilityProcess } from 'electron';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Permissions } from '../shared/permissions.ts';
import type { CoreEvent, RelayRequest } from '../shared/types.ts';
import { EmberBrowser } from './browser.ts';

if (process.env.EMBER_PROFILE) app.setPath('userData', process.env.EMBER_PROFILE);
app.setAppUserModelId('ember.desktop');

const root = app.getAppPath();
const page = join(root, 'dist', 'ui', 'index.html');
const pageUrl = pathToFileURL(page).href;
let win: BrowserWindow | undefined;

// ---- core process ----
// Conversations, models and tools run outside the window's process, so heavy work never freezes it.
let core: UtilityProcess | undefined;
let nextId = 0;
let quitting = false;
let ready: Promise<void>;
const calls = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();

function startCore() {
  const child = utilityProcess.fork(join(root, 'dist', 'core.cjs'), [], {
    serviceName: 'Ember core',
    env: { ...process.env, EMBER_DATA: app.getPath('userData'), EMBER_APP: root, EMBER_PROMPTS: join(root, 'prompts'), EMBER_SKILLS: join(root, 'skills') },
  });
  core = child;
  ready = new Promise((resolve) => {
    child.on('message', (m: any) => {
      if (m.ready) return resolve();
      if (m.event) return onCoreEvent(m.event);
      if (m.host) return void onHost(child, m.host);
      if (m.hostCancel) return hostCalls.get(m.hostCancel)?.abort();
      const c = calls.get(m.id);
      calls.delete(m.id);
      if (m.error !== undefined) c?.reject(new Error(m.error)); else c?.resolve(m.result);
    });
  });
  child.on('exit', () => {
    for (const c of calls.values()) c.reject(new Error('Ember\'s core stopped and was restarted. Please try again.'));
    calls.clear();
    relays.clear();
    if (quitting) return;
    startCore();
    void ready.then(() => toWindow({ type: 'core-restarted' }));
  });
}

async function callCore(method: string, params?: unknown): Promise<any> {
  await ready;
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    calls.set(id, { resolve, reject });
    core!.postMessage({ id, method, params });
  });
}

// ---- Ember's browser and the clipboard, for the core ----
let permissions: Permissions | undefined;
const browser = new EmberBrowser({
  window: () => win, mayCopy: () => permissions?.rules['browser.clipboard'] === 'allow',
  changed: (state, reveal) => toWindow({ type: 'browser', state, reveal }),
});
const hostCalls = new Map<number, AbortController>();
async function onHost(child: UtilityProcess, { id, kind, op, params }: { id: number; kind: string; op: string; params: any }) {
  const abort = new AbortController();
  hostCalls.set(id, abort);
  try {
    let result: unknown;
    if (kind === 'browser') result = await browser.run(op, params, abort.signal);
    else if (op === 'read') result = await clipboard.readText();
    else { lastSeen = String(params.text); await clipboard.writeText(lastSeen); }
    child.postMessage({ hostReply: id, result });
  } catch (e) { child.postMessage({ hostReply: id, error: e instanceof Error ? e.message : String(e) }); } finally { hostCalls.delete(id); }
}

const toWindow = (e: unknown) => { if (win && !win.isDestroyed()) win.webContents.send('ember:event', e); };

// ---- relay mode: clipboard ----
// The clipboard is read only while a relay message is waiting. Text without the one-time reply
// code is ignored here and never stored or passed on.
const relays = new Map<string, RelayRequest>();
let lastSeen = '';
let lastReply = '';
let watcher: NodeJS.Timeout | undefined;
let checking = false;

function onCoreEvent(e: CoreEvent) {
  if (e.type === 'permissions') permissions = e.permissions;
  if (e.type === 'relay') void onRelay(e.relay);
  if (e.type === 'relay-closed') relays.delete(e.taskId);
  if (e.type === 'approval') notify('Ember needs your approval', e.approval.title);
  if (e.type === 'message' && e.message.task?.state === 'COMPLETED') notify('Ember is done', e.message.content.slice(0, 120));
  if (!relays.size) { clearInterval(watcher); watcher = undefined; }
  toWindow(e);
}

async function onRelay(relay: RelayRequest) {
  relays.set(relay.taskId, relay);
  const now = await clipboard.readText();
  if (!watcher && relays.size) {
    lastSeen = now;
    watcher = setInterval(() => void checkClipboard(), 400);
  }
  // Put the next message on the clipboard right away, but only over the reply Ember just took.
  // Anything else the user copied in the meantime is left alone.
  if (!relay.fresh && lastReply && now === lastReply && relays.has(relay.taskId)) {
    await copyRelay(relay.taskId, false);
    notify(`Ready for ${relay.siteName}`, 'The next message is on your clipboard. Paste it into the same chat.');
  }
}

async function checkClipboard() {
  if (checking) return;
  checking = true;
  try {
    const text = await clipboard.readText();
    if (text === lastSeen) return;
    lastSeen = text;
    const match = [...relays.values()].find((r) => new RegExp(`ember:${r.code}:(done|continue)`, 'i').test(text));
    if (!match) return;
    lastReply = text;
    await callCore('relayReply', { taskId: match.taskId, text, manual: false });
  } catch { /* the interface still offers pasting by hand */ } finally { checking = false; }
}

async function copyRelay(taskId: string, fresh: boolean): Promise<string> {
  const { text, url } = await callCore('relayPrompt', { taskId, fresh });
  lastSeen = text;
  await clipboard.writeText(text);
  toWindow({ type: 'relay-copied', code: relays.get(taskId)?.code });
  return url;
}

function notify(title: string, body: string) {
  if (!win || win.isFocused() || !Notification.isSupported() || process.env.EMBER_PROFILE) return;
  const n = new Notification({ title, body, icon: join(root, 'assets', 'icon.png'), silent: true });
  n.on('click', () => { win?.show(); win?.focus(); });
  n.show();
}

// ---- requests from the window ----
function handle(channel: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.senderFrame?.url.split(/[?#]/)[0] !== pageUrl) throw new Error('Not allowed');
    // Returned rather than thrown, so the interface gets the plain message.
    try { return { ok: await fn(...args) }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  });
}
handle('ember:call', async (method: string, params) => {
  if (method === 'importFont') throw new Error('Not allowed'); // only through the file dialog
  const result = await callCore(method, params);
  if (method === 'bootstrap') permissions = result.permissions;
  if (method === 'saveSettings' || method === 'bootstrap') nativeTheme.themeSource = (method === 'bootstrap' ? result.settings : result).theme;
  return result;
});
handle('ember:copy-relay', async (taskId: string, open: boolean, fresh: boolean) => {
  const url = await copyRelay(taskId, fresh);
  if (open && !process.env.EMBER_PROFILE) await shell.openExternal(url); // url comes from Ember's fixed site list
});
// With `html`, programs like Word get the formatting and everything else gets the plain text.
handle('ember:copy-text', async (text: string, html?: string) => {
  lastSeen = String(text);
  if (html) await clipboard.write([new ClipboardItem({ 'text/plain': lastSeen, 'text/html': String(html) })]); else await clipboard.writeText(lastSeen);
});
handle('ember:copy-image', async (image: { id: string; mime: string }) => {
  const data: Uint8Array = await callCore('imageData', { image });
  const png = nativeImage.createFromBuffer(Buffer.from(data)).toPNG();
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
});
handle('ember:pick-folder', async () => (await dialog.showOpenDialog(win!, { title: 'Choose a folder', properties: ['openDirectory'] })).filePaths[0] ?? null);
handle('ember:browser', async (action: string, value?: any) => {
  switch (action) {
    case 'state': return browser.state();
    case 'layout': {
      const z = win?.webContents.getZoomFactor() ?? 1;
      return browser.layout(value ? { x: Math.round(value.x * z), y: Math.round(value.y * z), width: Math.max(1, Math.round(value.width * z)), height: Math.max(1, Math.round(value.height * z)) } : undefined);
    }
    case 'visit': return browser.visit(String(value));
    case 'go': return browser.go(String(value));
    case 'new': return browser.newTab();
    case 'select': return browser.select(Number(value));
    case 'close': return browser.close(value === undefined ? undefined : Number(value));
    case 'forget': return browser.forget();
    default: throw new Error('Not allowed');
  }
});
handle('ember:export', async (conversationId: string) => {
  const { name, text } = await callCore('exportMarkdown', { conversationId });
  const { filePath } = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('documents'), `${name}.md`), filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (!filePath) return false;
  await writeFile(filePath, text, 'utf8');
  return true;
});

handle('ember:import-font', async () => {
  const { filePaths } = await dialog.showOpenDialog(win!, { title: 'Choose a font', properties: ['openFile'], filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }] });
  return filePaths[0] ? callCore('importFont', { path: filePaths[0] }) : null;
});

// ---- window ----
function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 420, minHeight: 520, show: false, title: 'Ember',
    icon: join(root, 'assets', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1412' : '#fcfbfa',
    autoHideMenuBar: true,
    webPreferences: { preload: join(root, 'dist', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.once('ready-to-show', () => win?.show());
  // Right-click: the usual copy and paste, which Electron leaves out.
  win.webContents.on('context-menu', (_e, { editFlags: can, isEditable, selectionText }) => {
    const items = isEditable
      ? [{ role: 'cut' as const, enabled: can.canCut }, { role: 'copy' as const, enabled: can.canCopy }, { role: 'paste' as const, enabled: can.canPaste }, { type: 'separator' as const }, { role: 'selectAll' as const }]
      : selectionText.trim() ? [{ role: 'copy' as const }] : [];
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  const openOutside = (url: string) => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => { if (e.url.split(/[?#]/)[0] !== pageUrl) { e.preventDefault(); openOutside(e.url); } });
  void win.loadFile(page);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.show(); win?.focus(); });
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
    startCore();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (e) => {
    if (quitting || !core) return;
    // Let the core stop running scripts and save before the app closes.
    e.preventDefault();
    quitting = true;
    clearInterval(watcher);
    const force = setTimeout(() => core?.kill(), 4000);
    core.once('exit', () => { clearTimeout(force); app.quit(); });
    core.postMessage({ close: true });
  });
}
