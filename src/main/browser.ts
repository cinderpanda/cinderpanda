// Cinderpanda's own browser: real web pages in a panel, driven through Chromium's debugging protocol.
//
// It has its own profile, so it shares no cookies, logins or history with Firefox. This file only
// carries out single, already permitted steps. What may be done is decided in the core, and each
// step names the site it was decided for: if the page moved somewhere else since, nothing happens.
import { isIP } from 'node:net';
import { session, WebContentsView, type BrowserWindow, type Debugger, type Rectangle, type Session, type WebContents } from 'electron';
import { isLocalHost, type BrowserFacts, type BrowserState } from '../shared/browser.ts';
import { isPrivateIp } from '../shared/network.ts';
import { CURSOR } from './cursor.ts';
import { outline } from './outline.ts';
import { cover, DIAGNOSE, SIGNATURE, SURVEY, type Survey } from './survey.ts';

const PROFILE = 'persist:cinderpanda-browser';
const PARKED = { x: -20_000, y: 0, width: 1000, height: 760 }; // pages keep working while the panel is closed
const TABS = 8;
const WORLD = 'cinderpanda';
const CDP_MS = 8000;

interface Entry { level: string; text: string }
interface Tab { id: number; view: WebContentsView; wc: WebContents; console: Entry[]; refs: Set<number>; mouse: { x: number; y: number }; notices: string[]; ready: Promise<void> }
export interface BrowserHooks {
  window(): BrowserWindow | undefined;
  changed(state: BrowserState, reveal: boolean): void;
  mayCopy(): boolean; // the user lets pages write to the clipboard
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new Error('Cancelled'));
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  const stop = () => { clearTimeout(t); reject(new Error('Cancelled')); };
  signal?.addEventListener('abort', stop, { once: true });
});
const isWeb = (url: string) => /^(https?:|about:blank$|file:)/i.test(url);
const originOf = (url: string) => { try { const u = new URL(url); return u.protocol === 'file:' ? u.href.split(/[?#]/)[0] : u.origin; } catch { return url; } };

export class CinderpandaBrowser {
  private tabs: Tab[] = [];
  private active?: Tab;
  private nextId = 1;
  private bounds?: Rectangle;
  private working = false;
  private queue: Promise<unknown> = Promise.resolve();
  private hooks: BrowserHooks;
  private made?: Session;
  private inside = new Set<string>(); // addresses in the home network that the user typed or approved

  constructor(hooks: BrowserHooks) { this.hooks = hooks; }

  // ---- what the core can ask for ----

  // One step at a time, in the order they were asked for.
  run(op: string, p: any, signal: AbortSignal): Promise<unknown> {
    const job = this.queue.then(async () => {
      signal.throwIfAborted();
      const steps: Record<string, () => unknown> = {
        state: () => this.state(), open: () => this.open(p.url, !!p.tab, signal), read: () => this.read(p.url), facts: () => this.facts(p.ref),
        click: () => this.click(p, signal), type: () => this.type(p, signal), key: () => this.key(p, signal), scroll: () => this.scroll(p, signal), mark: () => this.mark(p),
        screenshot: () => this.screenshot(p), survey: () => this.survey(this.tab()), diagnose: () => this.own(this.tab(), DIAGNOSE()).then((l) => l ?? []), console: () => { if (p.url) this.still(this.tab(), p.url); return this.tab().console.slice(-80); }, history: () => this.history(p.go, signal), script: () => this.script(p), tabs: () => this.switchTab(p.go, p.id),
      };
      if (!Object.hasOwn(steps, op)) throw new Error(`Unknown browser step: ${op}`);
      // A page that was never on screen is not drawn and has no size, so clicks would miss. While the
      // panel is closed, one pixel of it peeks into the corner of the window for as long as a step runs.
      this.working = true;
      this.place();
      try {
        if (this.active && !['state', 'open', 'tabs', 'console'].includes(op)) { await this.active.ready; await this.drawn(this.active); }
        return await steps[op]();
      } finally { this.working = false; this.place(); }
    });
    this.queue = job.catch(() => {});
    return job;
  }

  state(): BrowserState {
    const a = this.active;
    return {
      open: !!a, url: a?.wc.getURL() ?? '', title: a?.wc.getTitle() ?? '', loading: !!a?.wc.isLoadingMainFrame(), back: !!a?.wc.navigationHistory.canGoBack(), forward: !!a?.wc.navigationHistory.canGoForward(),
      tabs: this.tabs.map((t) => ({ id: t.id, title: t.wc.getTitle() || t.wc.getURL() || 'New tab', url: t.wc.getURL(), active: t === a })),
    };
  }

  // ---- what the user can do in the panel ----

  // Where the panel is on screen. Without it, the page is moved out of sight and keeps running.
  layout(bounds?: Rectangle) { this.bounds = bounds; this.place(); }
  async visit(text: string) {
    const url = text.trim();
    if (!url) return;
    const full = /^https?:\/\//i.test(url) ? url : /^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?([/?#]|$)/i.test(url) ? `${/^(localhost|127\.|192\.168\.|10\.)/.test(url) ? 'http' : 'https'}://${url}` : `https://duckduckgo.com/?q=${encodeURIComponent(url)}`;
    let u: URL;
    try { u = new URL(full); } catch { return; }
    if (await this.atHome(u.hostname)) this.inside.add(u.host); // typed by the user, who may go there
    const t = this.active ?? this.create();
    await t.ready;
    await t.wc.loadURL(full).catch(() => {}); // the page itself shows what went wrong
  }
  go(where: string) {
    const h = this.active?.wc.navigationHistory;
    if (where === 'back') h?.goBack();
    if (where === 'forward') h?.goForward();
    if (where === 'reload') this.active?.wc.reload();
  }
  newTab() { this.create(); }
  select(id: number) { const t = this.tabs.find((x) => x.id === id); if (t) { this.active = t; this.place(); this.tell(); } }
  close(id?: number) {
    for (const t of id === undefined ? [...this.tabs] : this.tabs.filter((x) => x.id === id)) this.drop(t);
    this.place();
    this.tell();
  }
  // Signs out everywhere and forgets everything in Cinderpanda's browser.
  async forget() { this.close(); this.inside.clear(); await this.profile().clearStorageData(); await this.profile().clearCache(); }

  // ---- tabs ----

  private profile(): Session {
    if (this.made) return this.made;
    const s = this.made = session.fromPartition(PROFILE);
    s.setPermissionRequestHandler((wc, permission, done) => done(this.permit(wc, permission)));
    s.setPermissionCheckHandler((wc, permission) => this.permit(wc, permission));
    s.webRequest.onBeforeRequest((d, done) => {
      if (!/^(https?|wss?):/i.test(d.url)) return done({});
      void this.allowed(d.url, d.resourceType === 'mainFrame', d.webContents?.getURL()).then((ok) => {
        if (!ok && d.webContents) this.notice(d.webContents, `Cinderpanda stopped the way to ${new URL(d.url).host}. It leads into your own network, and nobody approved that.`);
        done({ cancel: !ok });
      });
    });
    s.on('will-download', (e, item, wc) => { e.preventDefault(); this.notice(wc, `The page tried to download "${item.getFilename()}". Cinderpanda's browser does not download files.`); });
    return s;
  }
  // A public page, a redirect, or a public name that points to a device at home must not get Cinderpanda's
  // browser to open something in the home network. What was approved there may load its own parts.
  private async atHome(hostname: string): Promise<boolean> {
    if (isLocalHost(hostname) || (isIP(hostname) && isPrivateIp(hostname))) return true;
    return (await this.profile().resolveHost(hostname).catch(() => ({ endpoints: [] }))).endpoints.some((e) => isPrivateIp(e.address));
  }
  private async allowed(url: string, main: boolean, from = ''): Promise<boolean> {
    const to = new URL(url);
    if (this.inside.has(to.host) || !(await this.atHome(to.hostname))) return true;
    let page: URL;
    try { page = new URL(from); } catch { return false; }
    const here = /^(localhost|127(\.\d+){3}|\[::1\])$/i;
    if (page.protocol === 'file:') return !main && here.test(to.hostname); // a page on this PC that talks to a server on this PC
    return this.inside.has(page.host) && (!main || page.hostname === to.hostname);
  }
  private approve(url?: string) { try { const u = new URL(url ?? ''); if (/^https?:$/.test(u.protocol) && isLocalHost(u.hostname)) this.inside.add(u.host); } catch { /* not an address */ } }
  // Camera, microphone, location, notifications and everything else stay off.
  private permit(wc: WebContents | null, permission: string): boolean {
    if (permission === 'fullscreen') return true;
    if (permission === 'clipboard-sanitized-write' && this.hooks.mayCopy()) return true;
    if (wc && permission.includes('clipboard')) this.notice(wc, permission === 'clipboard-sanitized-write' ? 'The page tried to copy something to the clipboard. That is switched off in Settings, Permissions.' : 'The page tried to read the clipboard. Pages never may.');
    return false;
  }
  private notice(wc: WebContents, text: string) { const t = this.tabs.find((x) => x.wc === wc); if (t && !t.notices.includes(text)) t.notices.push(text); }

  private tab(): Tab { if (!this.active) throw new Error('The browser is not open. Open a page first.'); return this.active; }

  private create(): Tab {
    const win = this.hooks.window();
    if (!win) throw new Error('Cinderpanda\'s window is closed.');
    if (this.tabs.length >= TABS) throw new Error(`There are already ${TABS} tabs open. Close one first.`);
    const view = new WebContentsView({ webPreferences: { session: this.profile(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } });
    view.setBackgroundColor('#ffffff');
    const wc = view.webContents;
    const tab: Tab = { id: this.nextId++, view, wc, console: [], refs: new Set(), mouse: { x: 80, y: 80 }, notices: [], ready: Promise.resolve() };
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url) && this.tabs.length < TABS) setImmediate(() => { const t = this.create(); void t.ready.then(() => t.wc.loadURL(url)).catch(() => {}); });
      return { action: 'deny' };
    });
    for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect'] as const) wc.on(event as 'will-navigate', (e) => { if (!isWeb(e.url)) e.preventDefault(); });
    wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { tab.refs.clear(); tab.console = []; } });
    for (const event of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading'] as const) wc.on(event as 'did-stop-loading', () => { if (event === 'did-navigate') this.zoom(tab); this.tell(); });
    wc.on('render-process-gone', () => { tab.console.push({ level: 'error', text: 'The page crashed.' }); this.tell(); });
    this.tabs.push(tab);
    this.active = tab;
    win.contentView.addChildView(view);
    this.place();
    // The debugging connection only answers once a page exists.
    tab.ready = wc.loadURL('about:blank').then(() => this.attach(tab));
    tab.ready.catch(() => {});
    this.tell();
    return tab;
  }

  private async attach(tab: Tab) {
    const d: Debugger = tab.wc.debugger;
    d.attach('1.3');
    const log = (level: string, text: string) => { tab.console.push({ level, text: text.slice(0, 1000) }); if (tab.console.length > 200) tab.console.shift(); };
    d.on('message', (_e, method, p: any) => {
      if (method === 'Runtime.consoleAPICalled') log(p.type === 'warning' ? 'warning' : p.type === 'error' || p.type === 'assert' ? 'error' : 'log', p.args.map((a: any) => a.value ?? a.description ?? a.type).join(' '));
      if (method === 'Runtime.exceptionThrown') { const x = p.exceptionDetails; log('error', `Uncaught: ${x.exception?.description ?? x.text} (${x.url ?? ''}:${x.lineNumber + 1})`); }
      if (method === 'Log.entryAdded' && p.entry.source !== 'console-api') log(p.entry.level, `${p.entry.text}${p.entry.url ? ` (${p.entry.url})` : ''}`);
      if (method === 'Page.javascriptDialogOpening') {
        // Questions are answered with No: agreeing to something is the user's decision.
        tab.notices.push(p.type === 'alert' ? `The page showed a message: "${p.message}"` : `The page asked "${p.message}". Cinderpanda answered No. If it should be Yes, the user has to do this step in the browser panel.`);
        void d.sendCommand('Page.handleJavaScriptDialog', { accept: p.type === 'alert' || p.type === 'beforeunload' }).catch(() => {});
      }
    });
    for (const domain of ['Page', 'Runtime', 'DOM', 'Log', 'Accessibility']) await this.cdp(tab, `${domain}.enable`);
    await this.cdp(tab, 'Page.addScriptToEvaluateOnNewDocument', { source: CURSOR, worldName: WORLD });
  }

  private drop(t: Tab) {
    const win = this.hooks.window();
    if (win && !win.isDestroyed()) win.contentView.removeChildView(t.view);
    if (!t.wc.isDestroyed()) t.wc.close();
    this.tabs = this.tabs.filter((x) => x !== t);
    if (this.active === t) this.active = this.tabs.at(-1);
  }
  private place() {
    for (const t of this.tabs) {
      t.view.setVisible(t === this.active);
      if (t === this.active) { t.view.setBounds(this.bounds ?? this.parked()); this.zoom(t); }
    }
  }
  private parked(): Rectangle {
    const win = this.hooks.window();
    if (!this.working || !win || win.isDestroyed()) return { ...PARKED };
    const [w, h] = win.getContentSize();
    return { ...PARKED, x: w - 1, y: h - 1 };
  }
  private async drawn(t: Tab) {
    for (let i = 0; i < 20; i++) { if (await this.own(t, 'innerWidth * innerHeight').catch(() => 1)) return; await wait(100); }
  }
  // A narrow panel shows pages a little smaller, so they don't all switch to their phone layout.
  private zoom(t: Tab) { const z = Math.min(1, Math.max(0.6, (this.bounds?.width ?? PARKED.width) / 900)); if (!t.wc.isDestroyed() && Math.abs(t.wc.getZoomFactor() - z) > 0.01) t.wc.setZoomFactor(z); }
  private tell(reveal = false) { this.hooks.changed(this.state(), reveal); }

  // ---- the debugging protocol ----

  private cdp(t: Tab, method: string, params: object = {}, ms = CDP_MS): Promise<any> {
    if (t.wc.isDestroyed()) return Promise.reject(new Error('This tab was closed.'));
    let timer: NodeJS.Timeout;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The page did not answer in time.')), ms); });
    return Promise.race([t.wc.debugger.sendCommand(method, params), late]).finally(() => clearTimeout(timer));
  }
  private async world(t: Tab): Promise<number> {
    const { frameTree } = await this.cdp(t, 'Page.getFrameTree');
    return (await this.cdp(t, 'Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: WORLD })).executionContextId;
  }
  // Runs Cinderpanda's own code in its separate world. The cursor is only decoration, so it may fail.
  private async own(t: Tab, code: string) {
    const contextId = await this.world(t);
    return (await this.cdp(t, 'Runtime.evaluate', { contextId, expression: `${CURSOR}; ${code}`, awaitPromise: true, returnByValue: true })).result?.value;
  }
  private cursor(t: Tab, code: string) { return this.own(t, `__cinderpanda.${code}`).catch(() => {}); }

  // ---- finding things ----

  private async node(t: Tab, ref: number): Promise<{ objectId: string }> {
    if (!t.refs.has(ref)) throw new Error(`There is no element [${ref}] on the current page. Read the page again and use a number from that.`);
    try {
      const { object } = await this.cdp(t, 'DOM.resolveNode', { backendNodeId: ref, executionContextId: await this.world(t) });
      return object;
    } catch { throw new Error(`Element [${ref}] is gone. The page changed, so read it again.`); }
  }
  private async on<T>(t: Tab, ref: number, fn: (this: any, ...a: any[]) => T, ...args: unknown[]): Promise<T> {
    const { objectId } = await this.node(t, ref);
    const r = await this.cdp(t, 'Runtime.callFunctionOn', { objectId, functionDeclaration: fn.toString(), arguments: args.map((value) => ({ value })), returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] ?? 'The page refused this.');
    return r.result.value;
  }
  private async spot(t: Tab, ref: number) {
    await this.node(t, ref);
    await this.cdp(t, 'DOM.scrollIntoViewIfNeeded', { backendNodeId: ref }).catch(() => {});
    await wait(60);
    const { quads } = await this.cdp(t, 'DOM.getContentQuads', { backendNodeId: ref }).catch(() => ({ quads: [] }));
    const q = quads.find((x: number[]) => Math.abs(x[4] - x[0]) > 1 && Math.abs(x[5] - x[1]) > 1);
    if (!q) throw new Error(`Element [${ref}] is not visible, so it can't be used.`);
    const [x1, y1, x2, y2] = [Math.min(q[0], q[6]), Math.min(q[1], q[3]), Math.max(q[2], q[4]), Math.max(q[5], q[7])];
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, left: x1, top: y1, width: x2 - x1, height: y2 - y1 };
  }

  private async facts(ref: number): Promise<BrowserFacts> {
    const t = this.tab();
    const f = await this.on(t, ref, function (this: any) {
      const el = this.nodeType === 1 ? this : this.parentElement;
      const form = el.form ?? el.closest('form');
      const link = el.closest('a[href]');
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      const name = (el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.innerText || el.value || el.placeholder || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      const fields = form ? [...form.elements].filter((x: any) => /^(input|textarea|select)$/i.test(x.tagName) && !/^(hidden|submit|button|image|reset)$/.test(x.type)) : [];
      return {
        tag, type, name, href: link?.href, disabled: !!el.disabled, hint: `${el.autocomplete ?? ''} ${el.name ?? ''} ${el.id ?? ''}`.toLowerCase(),
        editable: el.isContentEditable || tag === 'textarea' || (tag === 'input' && !/^(button|submit|reset|image|checkbox|radio|file|range|color)$/.test(type)), options: tag === 'select' ? [...el.options].map((o: any) => o.text.trim()).slice(0, 60) : undefined,
        toggles: tag === 'summary' || el.getAttribute('role') === 'tab' || (el.hasAttribute('aria-expanded') && !(form && (type === '' || type === 'submit'))),
        submits: !!form && ((tag === 'button' && (type === '' || type === 'submit')) || (tag === 'input' && (type === 'submit' || type === 'image'))),
        form: form ? { method: (form.method || 'get').toLowerCase(), action: form.action?.href ?? String(form.action), secret: !!form.querySelector('input[type=password]'), fields: fields.length, search: form.getAttribute('role') === 'search' || fields.some((x: any) => x.type === 'search' || /^(q|query|search|s)$/i.test(x.name)) } : undefined,
      };
    });
    return { ...f, url: t.wc.getURL() };
  }

  // Refuses when the page is no longer on the site the step was approved for.
  private still(t: Tab, url: string) {
    if (originOf(t.wc.getURL()) !== originOf(url)) throw new Error('The page moved to another site in the meantime, so nothing was done. Read the page again.');
  }

  // ---- steps ----

  private async open(url: string, newTab: boolean, signal: AbortSignal) {
    this.approve(url);
    const t = newTab || !this.active ? this.create() : this.active;
    this.tell(true);
    await t.ready;
    t.notices = [];
    let problem = '';
    const loading = t.wc.loadURL(url).catch((e: any) => { if (e.code !== 'ERR_ABORTED') problem = String(e.code ?? e.message); });
    await Promise.race([loading, wait(25_000, signal)]).catch((e) => { t.wc.stop(); throw e; });
    if (problem && t.notices.length) throw new Error(t.notices.splice(0).join(' '));
    if (problem) throw new Error(`The page could not be opened (${problem.toLowerCase().replace(/^err_/, '').replace(/_/g, ' ')}).`);
    return this.after(t, signal, 0);
  }

  // Waits until the page has calmed down, then says where things stand.
  private async after(t: Tab, signal: AbortSignal, ms = 350) {
    await wait(ms, signal);
    for (let i = 0; i < 60 && !t.wc.isDestroyed() && t.wc.isLoadingMainFrame(); i++) await wait(250, signal);
    const now = this.active ?? t;
    if (now !== t) { await now.ready; for (let i = 0; i < 40 && now.wc.isLoadingMainFrame(); i++) await wait(250, signal); }
    const copied = await this.own(t, '(() => { const c = !!globalThis.__cinderpandaCopied; globalThis.__cinderpandaCopied = false; return c; })()').catch(() => false);
    if (copied) t.notices.push('The page tried to copy something to the clipboard. That is switched off in Settings, Permissions.');
    const notices = [...t.notices, ...(now !== t ? now.notices : [])];
    t.notices = []; now.notices = [];
    await this.cursor(now, `place(${now.mouse.x}, ${now.mouse.y}, ${now.wc.getZoomFactor()})`);
    return { url: now.wc.getURL(), title: now.wc.getTitle(), newTab: now !== t, notices };
  }

  private async read(expected?: string) {
    const t = this.tab();
    if (expected) this.still(t, expected);
    const { frameTree } = await this.cdp(t, 'Page.getFrameTree');
    const tree = await this.cdp(t, 'Accessibility.getFullAXTree', {}, 15_000);
    const out = outline(tree.nodes);
    const frames: string[] = [];
    for (const f of frameTree.childFrames ?? []) {
      // Frames from the same site can be read too. Others run apart, and only their address is known.
      try { const inner = outline((await this.cdp(t, 'Accessibility.getFullAXTree', { frameId: f.frame.id })).nodes); out.lines.push(`(inside the frame ${f.frame.url || 'without an address'})`, ...inner.lines); inner.refs.forEach((r) => out.refs.push(r)); } catch { frames.push(f.frame.url); }
    }
    t.refs = new Set(out.refs);
    const links = await this.own(t, '[...document.links].slice(0, 600).map((a) => a.href)').catch(() => []);
    const where = await this.own(t, '({ y: Math.round(scrollY), view: innerHeight, page: document.documentElement.scrollHeight, frames: [...document.querySelectorAll("iframe")].filter((f) => f.offsetWidth > 60 && f.offsetHeight > 40).map((f) => f.src) })').catch(() => undefined);
    if (expected) this.still(t, expected); // also not moved while it was being read
    return { url: t.wc.getURL(), title: t.wc.getTitle(), lines: out.lines, links, where, frames: where?.frames ?? frames };
  }

  private async moveTo(t: Tab, x: number, y: number, signal: AbortSignal) {
    const from = { ...t.mouse };
    const ms = Math.round(Math.min(700, Math.max(180, Math.hypot(x - from.x, y - from.y) * 0.9)));
    const shown = this.cursor(t, `move(${from.x}, ${from.y}, ${x}, ${y}, ${t.wc.getZoomFactor()}, ${ms})`);
    for (let i = 1; i <= 6; i++) {
      await this.cdp(t, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((x - from.x) * i) / 6, y: from.y + ((y - from.y) * i) / 6 });
      await wait(ms / 6, signal);
    }
    await shown;
    t.mouse = { x, y };
  }
  private async quiet(t: Tab) { if (!this.hooks.mayCopy()) await this.own(t, 'globalThis.__cinderpandaQuiet = Date.now() + 6000; 0').catch(() => {}); }

  private async press(t: Tab, ref: number, count: number, signal: AbortSignal) {
    const at = await this.spot(t, ref);
    await this.cursor(t, `outline(${at.left}, ${at.top}, ${at.width}, ${at.height}, 900)`);
    await this.moveTo(t, at.x, at.y, signal);
    await this.quiet(t);
    void this.cursor(t, `click(${at.x}, ${at.y})`);
    for (let n = 1; n <= count; n++) for (const type of ['mousePressed', 'mouseReleased']) await this.cdp(t, 'Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: n });
  }

  private async click({ ref, url, double, link, to }: any, signal: AbortSignal) {
    const t = this.tab();
    this.still(t, url);
    if (link && await this.on(t, ref, function (this: any) { return (this.nodeType === 1 ? this : this.parentElement).closest('a[href]')?.href; }) !== link) throw new Error('The link leads somewhere else now, so nothing was done. Read the page again.');
    this.approve(link ?? to);
    this.tell(true);
    const before = await this.own(t, SIGNATURE).catch(() => undefined);
    await this.press(t, ref, double ? 2 : 1, signal);
    const a = await this.after(t, signal);
    // A click that changes nothing is the most common way to get stuck, so it is said right away.
    if (before !== undefined && !a.newTab && before === await this.own(t, SIGNATURE).catch(() => undefined)) {
      const see: string[] = await this.own(t, DIAGNOSE(t.mouse)).catch(() => []) ?? [];
      a.notices.push(['Nothing visible changed after this click.', ...see].join(' '));
    }
    return a;
  }

  private async type({ ref, url, text, submit, to }: any, signal: AbortSignal) {
    const t = this.tab();
    this.still(t, url);
    this.approve(to);
    this.tell(true);
    const chosen = await this.on(t, ref, function (this: any, wanted: string) {
      if (this.tagName !== 'SELECT') return null;
      const o = [...this.options].find((x: any) => x.text.trim().toLowerCase() === wanted.toLowerCase()) ?? [...this.options].find((x: any) => x.text.toLowerCase().includes(wanted.toLowerCase()));
      if (!o) throw new Error(`The list has no "${wanted}". It has: ${[...this.options].map((x: any) => x.text.trim()).join(', ')}`);
      this.value = o.value;
      this.dispatchEvent(new Event('input', { bubbles: true }));
      this.dispatchEvent(new Event('change', { bubbles: true }));
      return o.text.trim();
    }, text);
    if (chosen !== null) { const at = await this.spot(t, ref); await this.moveTo(t, at.x, at.y, signal); await this.cursor(t, `outline(${at.left}, ${at.top}, ${at.width}, ${at.height}, 900)`); return { ...(await this.after(t, signal)), chosen }; }

    await this.press(t, ref, 1, signal);
    await this.cdp(t, 'DOM.focus', { backendNodeId: ref }).catch(() => {});
    await this.on(t, ref, function (this: any) { if (this.select) this.select(); else getSelection()?.selectAllChildren(this); });
    await this.keyPress(t, 'Backspace');
    // Typed in front of the user: letter by letter when short, in larger pieces when long.
    const letters = [...String(text)];
    const piece = Math.max(1, Math.ceil(letters.length / 60));
    for (let i = 0; i < letters.length; i += piece) { await this.cdp(t, 'Input.insertText', { text: letters.slice(i, i + piece).join('') }); await wait(letters.length > 200 ? 8 : 22, signal); }
    if (submit) await this.keyPress(t, 'Enter');
    return this.after(t, signal);
  }

  private async keyPress(t: Tab, key: string) {
    const codes: Record<string, [string, number, string?]> = {
      Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], Tab: ['Tab', 9], Backspace: ['Backspace', 8], Delete: ['Delete', 46], Space: ['Space', 32, ' '],
      ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34],
    };
    const [code, windowsVirtualKeyCode, text] = codes[key];
    await this.cdp(t, 'Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: key === 'Space' ? ' ' : key, code, windowsVirtualKeyCode, text });
    await this.cdp(t, 'Input.dispatchKeyEvent', { type: 'keyUp', key: key === 'Space' ? ' ' : key, code, windowsVirtualKeyCode });
  }
  private async key({ key, url }: any, signal: AbortSignal) {
    const t = this.tab();
    this.still(t, url);
    this.tell(true);
    await this.quiet(t);
    await this.keyPress(t, key);
    return this.after(t, signal);
  }

  private async scroll({ direction, amount = 1, url }: any, signal: AbortSignal) {
    const t = this.tab();
    if (url) this.still(t, url);
    this.tell(true);
    const { width, height } = await this.own(t, '({ width: innerWidth, height: innerHeight })');
    await this.moveTo(t, width / 2, height / 2, signal);
    const total = height * 0.8 * Math.min(20, Math.max(0.2, amount)) * (direction === 'up' ? -1 : 1);
    if (direction === 'top' || direction === 'bottom') await this.own(t, `scrollTo({ top: ${direction === 'top' ? 0 : 'document.documentElement.scrollHeight'}, behavior: 'smooth' })`);
    else for (let i = 0; i < 8; i++) { await this.cdp(t, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: width / 2, y: height / 2, deltaX: 0, deltaY: total / 8 }); await wait(35, signal); }
    await wait(350, signal);
    return this.own(t, '({ y: Math.round(scrollY), view: innerHeight, page: document.documentElement.scrollHeight })');
  }

  // Selects text on the page the way a person would mark it, and brings it into view.
  private async mark({ text, url }: any) {
    const t = this.tab();
    if (url) this.still(t, url);
    this.tell(true);
    const found = await this.own(t, `(() => {
      const want = ${JSON.stringify(String(text))}.replace(/\\s+/g, ' ').trim().toLowerCase();
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const parts = []; let all = '';
      while (walk.nextNode()) { const n = walk.currentNode; if (!n.parentElement?.checkVisibility?.() || /^(SCRIPT|STYLE)$/.test(n.parentElement.tagName)) continue; for (let i = 0; i < n.data.length; i++) { const c = /\\s/.test(n.data[i]) ? ' ' : n.data[i]; if (c === ' ' && all.endsWith(' ')) continue; all += c; parts.push([n, i]); } }
      const at = all.toLowerCase().indexOf(want);
      if (at < 0 || !want) return null;
      const r = document.createRange(); r.setStart(...parts[at]); const e = parts[at + want.length - 1]; r.setEnd(e[0], e[1] + 1);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      r.startContainer.parentElement.scrollIntoView({ block: 'center' });
      const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, text: s.toString().slice(0, 300) };
    })()`);
    if (!found) throw new Error('That text is not on the page.');
    await this.cursor(t, `outline(${found.x}, ${found.y}, ${found.w}, ${found.h}, 2200)`);
    return { text: found.text };
  }

  private async survey(t: Tab): Promise<Survey> {
    const s = await this.own(t, SURVEY).catch(() => undefined);
    // Without this look Cinderpanda doesn't know what is on the page, so there is no picture either.
    if (!s) throw new Error('Cinderpanda could not check this page for private details, so it took no picture.');
    return s;
  }

  private async screenshot({ whole, url }: any) {
    const t = this.tab();
    if (url) this.still(t, url);
    const win = this.hooks.window();
    if (win?.isMinimized() || win?.isVisible() === false) throw new Error('Cinderpanda\'s window is minimized or closed, so there is nothing to take a picture of. Ask the user to bring it back.');
    this.tell(true);
    try {
      const size = await this.own(t, '({ x: scrollX, y: scrollY, width: innerWidth, height: innerHeight, full: document.documentElement.scrollHeight })');
      if (!(size?.width && size.height)) throw new Error('The page is not being drawn, so there is nothing to take a picture of.');
      await this.cursor(t, 'hide()');
      const clip = { x: size.x, y: whole ? 0 : size.y, width: size.width, height: whole ? Math.min(size.full, 5000) : size.height, scale: 1 };
      clip.scale = Math.min(2, 1400 / clip.width, 4000 / clip.height);
      // Looked for before and after, in case something moved or appeared in between.
      const before = await this.survey(t);
      const { data } = await this.cdp(t, 'Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: !!whole }, 15_000);
      const later = await this.survey(t);
      const png = cover(Buffer.from(data, 'base64'), [...before.boxes, ...later.boxes], { x: clip.x, y: clip.y, w: clip.width, h: clip.height });
      return { data: new Uint8Array(png), covers: [...new Set([...before.covers, ...later.covers])], url: t.wc.getURL(), title: t.wc.getTitle() };
    } finally { await this.cursor(t, 'show()'); }
  }

  private async history(go: string, signal: AbortSignal) {
    const t = this.tab();
    this.tell(true);
    const h = t.wc.navigationHistory;
    if (go === 'back' && !h.canGoBack()) throw new Error('There is no earlier page.');
    if (go === 'forward' && !h.canGoForward()) throw new Error('There is no later page.');
    this.go(go);
    return this.after(t, signal, 500);
  }

  // Runs approved code in a world of its own: it can read and change what is on the page, but not
  // call the page's own functions, and it is stopped after ten seconds.
  private async script({ code, url }: any) {
    const t = this.tab();
    this.still(t, url);
    this.tell(true);
    const { frameTree } = await this.cdp(t, 'Page.getFrameTree');
    const { executionContextId: contextId } = await this.cdp(t, 'Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'cinderpanda-script' });
    const r = await this.cdp(t, 'Runtime.evaluate', { contextId, expression: `(async () => {\n${code}\n})()`, awaitPromise: true, returnByValue: true, timeout: 10_000 }, 12_000);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result?.value === undefined ? '(no result)' : typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value, null, 1);
  }

  private async switchTab(go: string, id?: number) {
    if (go === 'close') { const t = id === undefined ? this.tab() : this.tabs.find((x) => x.id === id); if (!t) throw new Error(`There is no tab ${id}.`); this.close(t.id); }
    if (go === 'switch') { if (!this.tabs.some((x) => x.id === id)) throw new Error(`There is no tab ${id}.`); this.select(id!); this.tell(true); }
    return this.state();
  }
}
