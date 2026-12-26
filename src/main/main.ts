import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, session, shell, utilityProcess, type UtilityProcess } from 'electron';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Permissions } from '../shared/permissions.ts';
import type { CoreEvent, RelayRequest } from '../shared/types.ts';
import { randomUUID } from 'node:crypto';
import type { CloudConnection, NewConnection } from '../shared/cloud.ts';
import { RAW } from '../shared/official.ts';
import { TERMS_SITE } from '../shared/terms.ts';
import { withoutSecrets } from '../core/redact.ts';
import { paint, type Sheet } from '../shared/sheet.ts';
import { CinderpandaBrowser } from './browser.ts';
import { Sites } from './sites.ts';
import { cleanPicked, cleanSite, NEW_SITE, PICK_WORDS, type Site, type SiteInfo } from '../shared/website.ts';
import { Vault } from './vault.ts';
import { Background } from './background.ts';
import { dress, iconOf, introduce, mendShortcut } from './identity.ts';
import { print } from './print.ts';
import { GuideView } from './guide.ts';
import { RemoteView } from './remote.ts';
import { bringOver } from './move.ts';
import { FIRST_NAME } from '../shared/first-name.ts';

// Both are only for tests: a throwaway profile, or a whole folder in place of AppData.
if (process.env.CINDERPANDA_PROFILE) app.setPath('userData', process.env.CINDERPANDA_PROFILE);
else if (process.env.CINDERPANDA_APPDATA) { app.setPath('appData', process.env.CINDERPANDA_APPDATA); app.setPath('userData', join(process.env.CINDERPANDA_APPDATA, 'Cinderpanda')); }
const testing = !!(process.env.CINDERPANDA_PROFILE || process.env.CINDERPANDA_APPDATA);
introduce();

const root = app.getAppPath();
const page = join(root, 'dist', 'ui', 'index.html');
const pageUrl = pathToFileURL(page).href;
let win: BrowserWindow | undefined;

// Before anything reads the data folder. Starting empty would look as if all chats were lost, so it rather doesn't start.
function comeOver() {
  let problem = '';
  try { if (bringOver(join(app.getPath('appData'), FIRST_NAME), app.getPath('userData')) === 'open') problem = 'Ember is now called Cinderpanda. Close Ember first, then start Cinderpanda again. It brings your chats, keys and settings with it.'; }
  catch (e) { console.error(e); problem = 'Your chats, keys and settings could not be copied from the Ember folder. Nothing was deleted or changed there. Make sure there is free space on the drive and start Cinderpanda again.'; }
  if (!problem) return;
  if (testing) console.error(problem); else dialog.showErrorBox('Cinderpanda', said(problem));
  app.exit(1);
  process.exit(1);
}
// The window isn't there yet, so its language files are read directly. Without one it stays English.
function said(text: string): string {
  try { return JSON.parse(readFileSync(join(app.getAppPath(), 'src', 'ui', 'i18n', `${Intl.DateTimeFormat().resolvedOptions().locale.slice(0, 2)}.json`), 'utf8'))[text] ?? text; } catch { return text; }
}

// ---- core process ----
// Conversations, models and tools run outside the window's process, so heavy work never freezes it.
let core: UtilityProcess | undefined;
let nextId = 0;
let quitting = false;
let ready: Promise<void>;
const calls = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();

function startCore() {
  const child = utilityProcess.fork(join(root, 'dist', 'core.cjs'), [], {
    serviceName: 'Cinderpanda core',
    // More threads for files, or measuring a whole drive takes minutes.
    env: { UV_THREADPOOL_SIZE: '16', ...withoutSecrets(process.env), CINDERPANDA_VOICE: testing ? process.env.CINDERPANDA_VOICE ?? '' : '', CINDERPANDA_DATA: app.getPath('userData'), CINDERPANDA_TERMS: testing ? process.env.CINDERPANDA_TERMS ?? '' : TERMS_SITE, CINDERPANDA_VERIFIED: testing ? process.env.CINDERPANDA_VERIFIED ?? '' : RAW, CINDERPANDA_APP: root, CINDERPANDA_PROMPTS: join(root, 'prompts'), CINDERPANDA_SKILLS: join(root, 'skills'), CINDERPANDA_MARKET: (process.env.CINDERPANDA_PROFILE && process.env.CINDERPANDA_MARKET) || join(root, 'market'), CINDERPANDA_GITHUB: (process.env.CINDERPANDA_PROFILE && process.env.CINDERPANDA_GITHUB) || '' },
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
    for (const c of calls.values()) c.reject(new Error('Cinderpanda\'s core stopped and was restarted. Please try again.'));
    calls.clear();
    relays.clear();
    if (quitting) return;
    background.now({ tasks: [], jobs: [] });
    remote.end();
    guide.end();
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

// ---- Cinderpanda's browser and the clipboard, for the core ----
let permissions: Permissions | undefined;
const browser = new CinderpandaBrowser({
  window: () => win, mayCopy: () => permissions?.rules['browser.clipboard'] === 'allow',
  changed: (state, reveal) => toWindow({ type: 'browser', state, reveal }),
});
const sites = new Sites({ window: () => win, data: app.getPath('userData'), changed: (state) => toWindow({ type: 'website', state }), note: (id, what) => { callCore('noteSite', { id, ...what }).catch(console.error); } });
const vault = new Vault(join(app.getPath('userData'), 'keys.json'));
const hostCalls = new Map<number, AbortController>();
// Only the main process can read and write picture files. What goes where is worked out in shared/sheet.ts.
function combine(pictures: Uint8Array[], sheet: Sheet): Uint8Array {
  const bits = pictures.map((p, i) => {
    const { width, height } = sheet.cells[i];
    const small = nativeImage.createFromBuffer(Buffer.from(p)).resize({ width, height, quality: 'best' });
    return { bits: small.toBitmap(), ...small.getSize() };
  });
  const whole = nativeImage.createFromBitmap(Buffer.from(paint(sheet, bits)), { width: sheet.width, height: sheet.height });
  const png = whole.toPNG();
  return png.length > 4_000_000 ? whole.toJPEG(90) : png;
}

async function onHost(child: UtilityProcess, { id, kind, op, params }: { id: number; kind: string; op: string; params: any }) {
  const abort = new AbortController();
  hostCalls.set(id, abort);
  try {
    let result: unknown;
    if (kind === 'browser') result = await browser.run(op, params, abort.signal);
    else if (kind === 'website') result = await sites.run(op, params, abort.signal);
    else if (kind === 'key') result = await vault.open(String(params.id));
    else if (kind === 'remote' && op.startsWith('guide')) result = await guide.run(op, params);
    else if (kind === 'remote') { if (op === 'start') guide.end(); result = await remote.run(op, params); }
    else if (kind === 'print') result = await print(String(params.html), { landscape: !!params.options?.landscape }, abort.signal);
    else if (kind === 'picture') result = combine(params.pictures, params.sheet);
    else if (kind === 'clipboard' && op === 'read') result = await clipboard.readText();
    else if (kind !== 'clipboard') throw new Error('Not allowed');
    else { lastSeen = String(params.text); await clipboard.writeText(lastSeen); }
    child.postMessage({ hostReply: id, result });
  } catch (e) { child.postMessage({ hostReply: id, error: e instanceof Error ? e.message : String(e) }); } finally { hostCalls.delete(id); }
}

const toWindow = (e: unknown) => { if (win && !win.isDestroyed()) win.webContents.send('cinderpanda:event', e); };

// ---- relay mode: clipboard ----
// The clipboard is read only while a relay message is waiting. Text without the one-time reply
// code is ignored here and never stored or passed on.
const relays = new Map<string, RelayRequest>();
let lastSeen = '';
let lastReply = '';
let watcher: NodeJS.Timeout | undefined;
let checking = false;

function onCoreEvent(e: CoreEvent) {
  if (e.type === 'working') background.now(e.working);
  if (e.type === 'permissions') permissions = e.permissions;
  if (e.type === 'sites') sites.configure(e.sites);
  if (e.type === 'relay') void onRelay(e.relay);
  if (e.type === 'relay-closed') relays.delete(e.taskId);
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
  // Put the next message on the clipboard right away, but only over the reply Cinderpanda just took.
  // Anything else the user copied in the meantime is left alone.
  if (!relay.fresh && lastReply && now === lastReply && relays.has(relay.taskId)) {
    await copyRelay(relay.taskId, false);
    notify(words.ready.replace('{0}', relay.siteName), words.readyBody);
  }
}

async function checkClipboard() {
  if (checking) return;
  checking = true;
  try {
    const text = await clipboard.readText();
    if (text === lastSeen) return;
    lastSeen = text;
    const match = [...relays.values()].find((r) => new RegExp(`cinderpanda:${r.code}:(done|continue)`, 'i').test(text));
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

// The few texts this process shows itself. The interface sends them in the chosen language.
const words = { ready: 'Ready for {0}', readyBody: 'The next message is on your clipboard. Paste it into the same chat.', folder: 'Choose a folder', font: 'Choose a font', fonts: 'Fonts', cut: 'Cut', copy: 'Copy', paste: 'Paste', all: 'Select all',
  trayOpen: 'Open Cinderpanda', trayBusy: 'Working', trayIdle: 'Nothing is running', trayStop: 'Stop all work', trayQuit: 'Quit', trayQuitBusy: 'Stop all work and quit',
  trayHidden: 'Cinderpanda goes on here', trayHiddenBody: 'You find it next to the clock. Click the panda to open the window again.',
  remoteBar: '{0} is controlling this PC', remoteStep: 'Step {0} of {1}', remoteStop: 'Stop',
  guideBy: '{0} shows you the next step', guideNext: 'Next', guideStop: 'Stop', guideWait: 'Looking for the next step' };
export type Words = typeof words;

const background = new Background({
  icon: iconOf(root), words, window: () => win, quitting: () => quitting, notify,
  stop: () => { callCore('stopWork').catch(console.error); }, quit: () => app.quit(),
});
const remote = new RemoteView({ words, stop: (taskId) => { callCore('cancel', { taskId }).catch(console.error); } });
const guide = new GuideView({ words, stop: (taskId) => { callCore('cancel', { taskId }).catch(console.error); } });
if (testing) Object.assign(globalThis, { cinderpandaBackground: background, cinderpandaRemote: remote, cinderpandaGuide: guide });

function notify(title: string, body: string) {
  if (!win || win.isFocused() || !Notification.isSupported() || testing) return;
  const n = new Notification({ title, body, icon: join(root, 'assets', 'icon.png'), silent: true });
  n.on('click', () => background.open());
  n.on('show', () => { setTimeout(() => mendShortcut(root), 1000); }); // Electron has just written its own again
  n.show();
}

// ---- requests from the window ----
let mayHear = false; // voice input is switched on, so Cinderpanda's own window may use the microphone
function handle(channel: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.senderFrame?.url.split(/[?#]/)[0] !== pageUrl) throw new Error('Not allowed');
    // Returned rather than thrown, so the interface gets the plain message.
    try { return { ok: await fn(...args) }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  });
}
handle('cinderpanda:call', async (method: string, params) => {
  if (['importFont', 'connectCloud', 'removeCloud', 'removeSite', 'noteSite', 'setExperimental'].includes(method)) throw new Error('Not allowed'); // these have their own way in, below
  const result = await callCore(method, params);
  if (method === 'bootstrap') { permissions = result.permissions; background.now(result.working); sites.configure(result.sites); }
  if (method === 'saveSettings' || method === 'bootstrap') background.settings(method === 'bootstrap' ? result.settings : result);
  if (method === 'removeVoice' && !result.voice.installed.length) mayHear = false;
  if (method === 'saveSettings' || method === 'bootstrap') mayHear = (method === 'bootstrap' ? result.settings : result).voice.on;
  if (method === 'saveSettings' || method === 'bootstrap') nativeTheme.themeSource = (method === 'bootstrap' ? result.settings : result).theme;
  return result;
});
// A key comes in here and never goes back to the window. It is tried out under another name first,
// so a key that works is only replaced by one that works too.
handle('cinderpanda:save-key', async (p: NewConnection & { id?: string; key: string }): Promise<CloudConnection> => {
  const id = p.id ?? `cloud-${randomUUID()}`;
  if (!/^cloud-[\w-]{8,60}$/.test(id)) throw new Error('Not allowed');
  const key = String(p.key ?? '').trim();
  const { provider, label, base, protocol, local } = p;
  if (!key && !(provider === 'custom' && local)) throw new Error('Enter a key first.');
  const slot = key ? `${id}--new` : undefined;
  try {
    if (slot) await vault.save(slot, key);
    const done = await callCore('connectCloud', { id, slot, ending: key.slice(-4), provider, label, base, protocol, local });
    if (key) await vault.save(id, key); else await vault.remove(id);
    return done;
  } finally { if (slot) await vault.remove(slot).catch(() => {}); }
});
handle('cinderpanda:remove-key', async (id: string) => {
  await vault.remove(String(id)); // the key first: whatever happens next, it is gone
  await callCore('removeCloud', { id });
});
handle('cinderpanda:copy-relay', async (taskId: string, open: boolean, fresh: boolean) => {
  const url = await copyRelay(taskId, fresh);
  if (open && !testing) await shell.openExternal(url); // url comes from Cinderpanda's fixed site list
});
// With `html`, programs like Word get the formatting and everything else gets the plain text.
handle('cinderpanda:copy-text', async (text: string, html?: string) => {
  lastSeen = String(text);
  if (html) await clipboard.write([new ClipboardItem({ 'text/plain': lastSeen, 'text/html': String(html) })]); else await clipboard.writeText(lastSeen);
});
handle('cinderpanda:copy-image', async (image: { id: string; mime: string }) => {
  const data: Uint8Array = await callCore('imageData', { image });
  const png = nativeImage.createFromBuffer(Buffer.from(data)).toPNG();
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
});
handle('cinderpanda:notify', (title: string, body: string) => notify(String(title).slice(0, 100), String(body).slice(0, 200)));
handle('cinderpanda:words', (next: Partial<Words>) => { for (const k of Object.keys(words) as (keyof Words)[]) if (typeof next?.[k] === 'string') words[k] = next[k].slice(0, 200); background.update(); });
handle('cinderpanda:pick-folder', async () => (await dialog.showOpenDialog(win!, { title: words.folder, properties: ['openDirectory'] })).filePaths[0] ?? null);
// An area of the window, as the page measures it, in the pixels of the window.
function area(v?: any): Electron.Rectangle | undefined {
  const z = win?.webContents.getZoomFactor() ?? 1;
  return v ? { x: Math.round(v.x * z), y: Math.round(v.y * z), width: Math.max(1, Math.round(v.width * z)), height: Math.max(1, Math.round(v.height * z)) } : undefined;
}
handle('cinderpanda:browser', async (action: string, value?: any) => {
  switch (action) {
    case 'state': return browser.state();
    case 'layout': return browser.layout(area(value));
    case 'visit': return browser.visit(String(value));
    case 'go': return browser.go(String(value));
    case 'new': return browser.newTab();
    case 'select': return browser.select(Number(value));
    case 'close': return browser.close(value === undefined ? undefined : Number(value));
    case 'forget': return browser.forget();
    default: throw new Error('Not allowed');
  }
});
// Switches the unfinished features on or off. They are put together when the app starts, so it starts again.
handle('cinderpanda:experimental', async (on: boolean, anyway: boolean) => {
  const result = await callCore('setExperimental', { on: on === true, anyway: anyway === true });
  if (!result.busy) { app.relaunch(); setTimeout(() => app.quit(), 700); } // time to read what happens
  return result;
});
// The pages of the AI websites. Only the window can ask for these, never a model.
handle('cinderpanda:website', async (action: string, id?: string, value?: any) => {
  if (action === 'states') return sites.states();
  if (action === 'layout') return sites.layout(id, area(value));
  const site = sites.get(id);
  const draft = (): Partial<Site> | undefined => { if (!value?.draft) return undefined; const { actions, off, custom, reading } = cleanSite({ ...NEW_SITE, id: 'draft', name: 'draft', url: '' }, value.draft); return { actions, off, custom, reading }; };
  const free = () => { if (site.state.working) throw new Error('A task is using this website right now.'); };
  switch (action) {
    case 'start': await site.start(); return site.state;
    case 'restart': await site.restart(); return site.state;
    case 'go': return site.go(String(value));
    case 'close': return site.close();
    case 'check': return site.check(draft());
    case 'flip': return site.flip(String(value?.id), !!value?.on);
    case 'test': free(); return site.test(String(value?.id), draft(), value?.choice === undefined ? undefined : String(value.choice));
    case 'perform': return site.perform(String(value?.id), value?.choice === undefined ? undefined : String(value.choice));
    case 'record': free(); return site.record(String(value?.name));
    case 'recorded': return site.recorded(!!value?.keep);
    case 'choices': { free(); const target = cleanPicked(value?.target); if (!target) throw new Error('Not allowed'); return site.choices(target); }
    case 'catchStop': return site.catchStop();
    case 'pick': return site.pick(String(value?.what), String(value?.name), Object.fromEntries(PICK_WORDS.map((w) => [w, String(value?.words?.[w] ?? w).slice(0, 300)])));
    case 'unpick': return site.unpick();
    case 'signOut': return site.clear(false);
    case 'clear': return site.clear(true);
    // The core first: it refuses while a task still uses the website.
    case 'remove': await callCore('removeSite', { id }); await site.clear(true); return sites.configure((await callCore('sites')) as SiteInfo[]);
    default: throw new Error('Not allowed');
  }
});
handle('cinderpanda:export', async (conversationId: string) => {
  const { name, text } = await callCore('exportMarkdown', { conversationId });
  const { filePath } = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('documents'), `${name}.md`), filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (!filePath) return false;
  await writeFile(filePath, text, 'utf8');
  return true;
});

// A file from the code workspace, to the place the user picks in the dialog.
handle('cinderpanda:save-as', async (name: string, text: string) => {
  const file = basename(String(name)).slice(0, 120);
  const { filePath } = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('documents'), file), ...(file.endsWith('.json') ? { filters: [{ name: 'JSON', extensions: ['json'] }] } : {}) });
  if (!filePath) return false;
  await writeFile(filePath, String(text), 'utf8');
  return true;
});

handle('cinderpanda:import-font', async () => {
  const { filePaths } = await dialog.showOpenDialog(win!, { title: words.font, properties: ['openFile'], filters: [{ name: words.fonts, extensions: ['ttf', 'otf', 'woff', 'woff2'] }] });
  return filePaths[0] ? callCore('importFont', { path: filePaths[0] }) : null;
});

// ---- window ----
function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 420, minHeight: 520, show: false, title: 'Cinderpanda',
    icon: iconOf(root),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1412' : '#fcfbfa',
    autoHideMenuBar: true,
    webPreferences: { preload: join(root, 'dist', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.removeMenu();
  dress(win, root);
  background.attach(win);
  win.on('closed', () => { remote.end(); guide.end(); sites.closeAll(); });
  win.once('ready-to-show', () => win?.show());
  for (const event of ['restore', 'maximize', 'show'] as const) win.on(event as 'restore', () => sites.restored());
  // Right-click: the usual copy and paste, which Electron leaves out.
  win.webContents.on('context-menu', (_e, { editFlags: can, isEditable, selectionText }) => {
    const items = isEditable
      ? [{ role: 'cut' as const, label: words.cut, enabled: can.canCut }, { role: 'copy' as const, label: words.copy, enabled: can.canCopy }, { role: 'paste' as const, label: words.paste, enabled: can.canPaste }, { type: 'separator' as const }, { role: 'selectAll' as const, label: words.all }]
      : selectionText.trim() ? [{ role: 'copy' as const, label: words.copy }] : [];
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  const openOutside = (url: string) => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => { if (e.url.split(/[?#]/)[0] !== pageUrl) { e.preventDefault(); openOutside(e.url); } });
  void win.loadFile(page);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  if (!process.env.CINDERPANDA_PROFILE) comeOver(); // now, because Electron opens its own files in the folder right after this script
  app.on('second-instance', () => background.open());
  void app.whenReady().then(() => {
    // Nothing may be asked for, except the microphone (never the camera or the screen) by Cinderpanda's own page.
    const own = (w: Electron.WebContents | null) => !!w && w === win?.webContents && w.getURL().split(/[?#]/)[0] === pageUrl;
    session.defaultSession.setPermissionRequestHandler((w, p, done, details) => {
      const types = (details as Electron.MediaAccessPermissionRequest).mediaTypes ?? [];
      done(p === 'media' && mayHear && own(w) && types.length === 1 && types[0] === 'audio');
    });
    session.defaultSession.setPermissionCheckHandler((w, p, _from, details) => p === 'media' && mayHear && own(w) && details.mediaType === 'audio');
    if (!testing) mendShortcut(root);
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
    const force = setTimeout(() => core?.kill(), 9000); // ending a script and all it started takes a moment
    core.once('exit', () => { clearTimeout(force); app.quit(); });
    core.postMessage({ close: true });
  });
}
