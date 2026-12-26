// The AI websites the user added. Each one is a page of its own with a browser session of its own:
// cookies, storage and sign-in belong to that one website entry and are never shared, also not with
// another entry for the same address.
//
// A page is shown inside Cinderpanda's window and is used like a person would use it: through its
// message box and its buttons, never through an address the user did not give. Signing in, codes and
// checks for robots are left to the user.
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { BaseWindow, session, WebContentsView, type BrowserWindow, type Cookie, type Rectangle, type Session, type WebContents } from 'electron';
import { MOST_STEPS, startOf, stepsOf, SWITCHES, needsUser, NO_ADDRESS, onSite, RELOADED, samePage, SESSION_ENDED, SIGN_IN, WINDOW_CLOSED, type ActionStep, type Auth, type Checks, type Choice, type Done, type Look, type PageStatus, type Picked, type Shown, type Site, type SiteLive, type StopFound, type SwitchId, type Tried } from '../shared/website.ts';
import { driver, type PageConfig, type PageOp } from './website-page.ts';
import { picker } from './website-picker.ts';

const WORLD = 1907; // apart from the page's own scripts
const PAGE_OPS = new Set<string>(['status', 'fill', 'attach', 'submit', 'halt', 'look', 'rejoin', 'unfold', 'act', 'has'] satisfies PageOp[]);
const PARKED = { x: -20_000, y: 0, width: 1100, height: 800 }; // where a page works while nobody looks at it
const KEEP_DAYS = 90;
const COUNT = 'Count from 1 to 300, one number per line.'; // long enough to see the button that stops it
const FOLDER = 'cinderpanda-site-';
const partitionOf = (id: string) => (id === 'test' ? 'cinderpanda-website' : `${FOLDER}${id}`); // 'test': from the time when there was only one

export interface SiteHooks {
  window(): BrowserWindow | undefined;
  changed(state: SiteLive): void;
  note(id: string, what: { auth?: Auth; checks?: Checks; opened?: number; fresh?: boolean; flipped?: PageStatus['flipped']; stop?: Picked }): void; // to be kept for the next start
  data: string; // the folder with all sessions
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new Error('Cancelled'));
  const stop = () => { clearTimeout(t); reject(new Error('Cancelled')); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

export class Sites {
  private hooks: SiteHooks;
  private pages = new Map<string, SitePage>();
  private tidied = false;
  constructor(hooks: SiteHooks) { this.hooks = hooks; }

  configure(list: { site: Site; saved: { auth: Auth } }[]) {
    for (const { site, saved } of list) {
      const page = this.pages.get(site.id);
      if (page) page.configure(site); else this.pages.set(site.id, new SitePage(site, saved.auth, this.hooks));
    }
    for (const [id, page] of this.pages) if (!list.some((x) => x.site.id === id)) { page.close(); this.pages.delete(id); }
    if (!this.tidied) { this.tidied = true; void this.tidy(new Set(list.map((x) => partitionOf(x.site.id).toLowerCase()))).catch(() => {}); }
  }
  // The folders of removed websites. Windows lets go of them only once Cinderpanda was closed.
  private async tidy(known: Set<string>) {
    const at = join(this.hooks.data, 'Partitions');
    for (const name of await readdir(at).catch(() => [])) if (/^cinderpanda-site-[0-9a-f-]{36}$/i.test(name) && !known.has(name.toLowerCase())) await rm(join(at, name), { recursive: true, force: true }).catch(() => {});
  }
  get(id: unknown): SitePage { const p = this.pages.get(String(id)); if (!p) throw new Error('This website is no longer there.'); return p; }
  run(op: string, params: any, signal: AbortSignal) { return this.get(params?.site).run(op, params, signal); }
  states() { return [...this.pages.values()].map((p) => p.state); }
  // Only one page is on screen at a time.
  layout(id: string | undefined, bounds?: Rectangle) { for (const [key, p] of this.pages) p.layout(key === id ? bounds : undefined); }
  // The window came back from the taskbar.
  restored() { for (const p of this.pages.values()) p.place(); }
  closeAll() { for (const p of this.pages.values()) p.close(); }
}

export class SitePage {
  private site: Site;
  private hooks: SiteHooks;
  private view?: WebContentsView;
  private made?: Session;
  private opening?: Promise<PageStatus>;
  private bounds?: Rectangle;
  private shelf?: BaseWindow; // holds the page while the window is minimized, see place()
  private ended = false; // the user closed the session
  private auth: Auth;
  private outSince = 0;
  private detail?: string;
  private page_?: PageStatus;
  private picking?: string;
  private recording?: { name: string; count: number };
  private later = new Map<string, string>(); // choices to be taken on the page before the next message
  private told = '';
  private noted = '';
  private used = 0;
  private asked = 0; // when a task last did something here
  private resting?: NodeJS.Timeout;
  private idle?: NodeJS.Timeout;
  constructor(site: Site, auth: Auth, hooks: SiteHooks) { this.site = site; this.auth = auth; this.hooks = hooks; }

  // Another website: what is open doesn't belong to it.
  configure(next: Site) {
    const moved = this.site.url !== next.url;
    this.site = next;
    if (moved) { this.auth = 'unknown'; if (this.view) this.close(); }
  }
  private get wc(): WebContents | undefined { const wc = this.view?.webContents; return wc && !wc.isDestroyed() ? wc : undefined; }
  get state(): SiteLive {
    const wc = this.wc;
    return {
      id: this.site.id, open: !!wc, loading: !!wc?.isLoadingMainFrame(), url: wc?.getURL() ?? '', title: wc?.getTitle() ?? '', back: !!wc?.navigationHistory.canGoBack(), forward: !!wc?.navigationHistory.canGoForward(),
      auth: this.auth, working: Date.now() - this.asked < 4000, ...(this.detail ? { detail: this.detail } : {}), ...(wc && this.page_ ? { page: this.page_ } : {}), ...(this.picking ? { picking: this.picking } : {}), ...(this.recording ? { recording: { ...this.recording } } : {}),
    };
  }
  private tell() {
    const state = this.state;
    const now = JSON.stringify(state);
    if (now === this.told) return;
    this.told = now;
    this.hooks.changed(state);
  }

  // ---- what the core can ask for ----
  async run(op: string, p: any, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    if (op !== 'halt') {
      this.asked = Date.now();
      // Nothing else would tell the window that the page is free again.
      clearTimeout(this.idle);
      this.idle = setTimeout(() => this.tell(), 4100);
    }
    if (op === 'open') return this.open(signal);
    if (op === 'halt' && !this.wc) return {};
    if (!this.wc) throw new Error(this.ended ? SESSION_ENDED : WINDOW_CLOSED);
    if (op === 'go') {
      if (!onSite(String(p.url), this.site.url)) throw new Error('Not allowed');
      await this.load(String(p.url), signal);
      return this.ready(signal);
    }
    if (op === 'newChat') return this.newChat(signal);
    if (!PAGE_OPS.has(op)) throw new Error(`Unknown website step: ${op}`);
    if (op === 'status') return this.look();
    if (op === 'act' && !SWITCHES.includes(p?.id)) return this.steps(String(p?.id), undefined, undefined, signal);
    if (op === 'fill' && this.later.size) {
      const notes: { id: string; problem: string }[] = [];
      for (const [id, choice] of this.later) { this.later.delete(id); if (this.site.custom.find((a) => a.id === id)?.off) continue; const { problem } = await this.steps(id, choice, undefined, signal); if (problem) notes.push({ id, problem }); }
      return { ...await this.page<object>('fill', p), notes };
    }
    const halt = () => { this.page('halt', {}).catch(() => {}); };
    if (op === 'submit') signal.addEventListener('abort', halt, { once: true });
    try {
      const result = await this.page<any>(op as PageOp, p, String(p?.answer ?? ''));
      if (op === 'look' && needsUser((result as Look).auth)) this.see((result as Look).auth);
      return result;
    } finally { signal.removeEventListener('abort', halt); }
  }

  // ---- what the user can do ----
  async start(): Promise<void> { this.ended = false; if (!this.wc) await this.open(AbortSignal.timeout(300_000)); }
  async restart() { this.drop(); return this.start(); }
  // The user steers the page themself here, so any part of it may be opened.
  go(where: string) {
    const wc = this.wc;
    if (!wc) return;
    if (where === 'back') wc.navigationHistory.goBack();
    if (where === 'forward') wc.navigationHistory.goForward();
    if (where === 'reload') wc.reload();
    if (where === 'home') void wc.loadURL(this.site.url).catch(() => {});
  }
  close() { this.ended = true; this.detail = undefined; this.drop(); }
  // Deletes cookies and everything the website stored, only in this one session. all: the cache too.
  async clear(all: boolean) {
    this.close();
    const s = this.profile();
    await s.clearStorageData();
    await s.clearAuthCache();
    if (all) await s.clearCache();
    await s.cookies.flushStore();
    this.auth = 'unknown';
    this.page_ = undefined;
    this.noted = '';
    this.hooks.note(this.site.id, all ? { fresh: true } : { auth: 'unknown' }); // after signing out, the chats there may still be found
    this.tell();
  }
  layout(bounds?: Rectangle) { if (!bounds && !this.bounds) return; this.bounds = bounds; this.place(); }

  // Looks at the page. draft: choices the user has not saved yet.
  async check(draft?: Partial<Site>): Promise<SiteLive> {
    if (this.wc && !this.opening && !this.wc.isLoadingMainFrame()) await this.look(draft).catch((e) => { this.detail = (e as Error).message; this.tell(); });
    return this.state;
  }
  // One of the website's own switches, from the chat. While the page is closed or a task uses it, the next message sets it.
  async flip(id: string, on: boolean): Promise<{ problem?: string }> {
    if (!SWITCHES.includes(id as SwitchId)) throw new Error('Not allowed');
    if (!this.wc || this.opening || this.wc.isLoadingMainFrame() || this.state.working || needsUser(this.auth)) return {};
    const result = await this.page<{ problem?: string }>('act', { id, on });
    await this.check();
    return result;
  }
  async test(id: string, draft?: Partial<Site>, choice?: string): Promise<Tried> {
    if (!id.startsWith('custom:')) return this.page<Tried>('test', { id }, '', draft);
    const { problem } = await this.steps(id.slice(7), choice, draft);
    return problem ? { ok: false, text: problem } : { ok: true, text: 'Done. Look at the page to see whether it did what you want.' };
  }
  // One of the user's own actions, from the chat. A choice waits for the next message while the page can't be used.
  async perform(id: string, choice?: string): Promise<Done> {
    const busy = !this.wc || !!this.opening || !!this.wc.isLoadingMainFrame() || this.state.working || needsUser(this.auth);
    if (busy && choice !== undefined) { this.later.set(id, choice); return { later: true }; }
    for (let i = 0; i < 10 && this.state.working; i++) await wait(500); // a task that has just ended
    if (this.state.working) return { problem: 'A task is using this website right now.' };
    if (!this.wc) { this.ended = false; await this.open(AbortSignal.timeout(120_000)); }
    this.later.delete(id);
    const done = await this.steps(id, choice);
    await this.check();
    return done;
  }
  // Does the steps one after the other. Each may open a list, or lead to another page.
  private async steps(id: string, choice?: string, draft?: Partial<Site>, signal?: AbortSignal): Promise<{ problem?: string }> {
    const action = (draft?.custom ?? this.site.custom).find((a) => a.id === id);
    const list = action ? stepsOf(action, choice) : [];
    if (!list.length) return { problem: 'This action has no steps yet.' };
    const failed = (i: number, problem: string, say?: string) => ({ problem: `${list.length > 1 ? `Step ${i + 1} of ${list.length} did not work: ${problem}` : problem}${say ? ` The page says: "${say}"` : ''}` });
    await wait(300, signal); // a menu over the page has just closed, and the page gets its size back
    let opened = false; // whether the step before opens something
    for (let i = 0; i < list.length; i++) {
      const step = list[i]!;
      const seek = async (patience: number) => {
        for (let tries = 0; ; tries++) try { return await this.page<{ problem?: string; say?: string }>('step', { step, look: true, patience }, '', draft); } catch (e) { if ((e as Error).message !== RELOADED || tries > 3) throw e; await this.loaded(signal); patience = 12_000; }
      };
      let seen = await seek(i ? 5000 : 3000);
      // A list can close by itself when the page changes size, so it is opened once more.
      if (seen.problem && opened) { await this.page('step', { step: list[i - 1] }, '', draft).catch((e) => { if ((e as Error).message !== RELOADED) throw e; }); seen = await seek(5000); }
      if (seen.problem) return failed(i, seen.problem, seen.say);
      opened = false;
      try {
        const r = await this.page<{ problem?: string; open?: boolean; at?: { x: number; y: number } }>('step', { step, next: list[i + 1] }, '', draft);
        if (r.problem) return failed(i, r.problem);
        if (r.at && this.wc) {
          const zoom = this.wc.getZoomFactor();
          for (const d of [3, 0]) { this.wc.sendInputEvent({ type: 'mouseMove', x: Math.round((r.at.x - d) * zoom), y: Math.round(r.at.y * zoom) }); await wait(60, signal); }
          await wait(200, signal);
        }
        opened = !!r.open;
      } catch (e) { if ((e as Error).message !== RELOADED) throw e; await this.loaded(signal); } // the step led to another page
    }
    await wait(200, signal);
    return {};
  }
  private async loaded(signal?: AbortSignal) { for (let i = 0; i < 80 && this.wc?.isLoadingMainFrame(); i++) await wait(250, signal); await wait(300, signal); }
  // Reads what a list on the page offers.
  choices(target: Picked) { return this.page<{ problem?: string; say?: string; choices?: { name: string; steps: ActionStep[] }[] }>('choices', { target }); }
  // The user shows the steps on the page. null: cancelled.
  async record(name: string): Promise<Shown | null> {
    if (!this.wc) throw new Error('Open the website first.');
    if (this.picking) await this.unpick();
    if (this.recording) await this.recorded(false);
    const mine = this.recording = { name, count: 0 };
    const list: ActionStep[] = [];
    let others: Shown['others'] = [];
    this.tell();
    this.wc.focus();
    try {
      while (this.recording === mine && this.ending !== mine) {
        try {
          this.here();
          const got = await this.inside<{ step: ActionStep; others?: Shown['others'] } | null>(`(${driver.toString()})(); (${picker.toString()})(); return __cinderpandaRecord();`);
          if (!got) break;
          list.push(got.step);
          others = got.others ?? [];
          mine.count = list.length;
          this.tell();
          if (list.length >= MOST_STEPS) break;
        } catch (e) { if ((e as Error).message !== RELOADED) throw e; await this.loaded(); }
      }
      return this.dropped === mine ? null : { steps: list, others };
    } finally { await this.wc?.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'globalThis.__cinderpandaRecordEnd?.()' }]).catch(() => {}); if (this.recording === mine) this.recording = undefined; this.tell(); }
  }
  private dropped?: object;
  private ending?: object;
  async recorded(keep: boolean) {
    const now = this.recording;
    if (!now) return;
    if (!keep) this.dropped = now;
    this.ending = now; // on a page that is just loading, nobody hears the line below
    await this.wc?.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'globalThis.__cinderpandaRecordEnd?.()' }]).catch(() => {});
  }
  // Finds the button that stops an answer, with a short message in a new chat. Only when the user asks for it.
  async catchStop(): Promise<StopFound> {
    if (this.state.working) throw new Error('A task is using this website right now.');
    const signal = AbortSignal.timeout(120_000);
    if (!this.wc) await this.open(signal);
    const page = await this.newChat(signal);
    if (needsUser(page.auth)) throw new Error(SIGN_IN);
    for (let tries = 0; ; tries++) {
      try { return await this.page<StopFound>('catchStop', { text: COUNT }); } catch (e) { if ((e as Error).message !== RELOADED || tries) throw e; }
      // The new chat was moved to its own address with a new page. In that chat the next message no longer does that.
      await this.loaded(signal);
      for (let i = 0; i < 90 && (await this.look().catch(() => undefined))?.busy !== false; i++) await wait(500, signal);
    }
  }

  // Waits until the user has clicked on a part of the page. If the page changes meanwhile, it goes on there.
  async pick(what: string, name: string, words: Record<string, string>): Promise<Choice | null> {
    if (!this.wc) throw new Error('Open the website first.');
    if (this.picking) await this.unpick();
    this.picking = name;
    this.tell();
    this.wc.focus();
    try {
      for (;;) {
        this.here();
        const code = `(${driver.toString()})(); (${picker.toString()})(); return __cinderpandaPick(${JSON.stringify(what)}, ${JSON.stringify(words)});`;
        try { return await this.inside<Choice | null>(code); } catch (e) {
          if ((e as Error).message !== RELOADED || !this.picking) throw e;
          await wait(500);
        }
      }
    } finally { this.picking = undefined; this.tell(); }
  }
  async unpick() { this.picking = undefined; await this.wc?.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'globalThis.__cinderpandaUnpick?.()' }]).catch(() => {}); await wait(20); }

  // ---- the page ----
  private profile(): Session {
    if (this.made) return this.made;
    const s = this.made = session.fromPartition(`persist:${partitionOf(this.site.id)}`);
    // No camera, microphone, location, notifications or anything else, and no downloads.
    s.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    s.setPermissionCheckHandler(() => false);
    s.on('will-download', (e) => e.preventDefault());
    // Some websites keep a sign-in only until the browser is closed. So it lasts until the next start,
    // such a cookie gets an end date. It stays where it is, in this session's own cookie store.
    s.cookies.on('changed', (_e, c, _cause, removed) => { if (!removed && c.session) void s.cookies.set(lasting(c)).catch(() => {}); });
    return s;
  }
  private create() {
    const win = this.hooks.window();
    if (!win || win.isDestroyed()) throw new Error('Cinderpanda\'s window is closed.');
    const look = { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false };
    const v = this.view = new WebContentsView({ webPreferences: { ...look, session: this.profile(), backgroundThrottling: false } });
    v.setBackgroundColor('#ffffff');
    const wc = v.webContents;
    // Signing in often opens a window of its own. It gets the same session and no other rights.
    wc.setWindowOpenHandler(({ url }) => (/^(https?:|about:blank$)/i.test(url) ? { action: 'allow', overrideBrowserWindowOptions: { parent: win, width: 520, height: 700, autoHideMenuBar: true, webPreferences: look } } : { action: 'deny' }));
    wc.on('did-create-window', (w) => {
      w.removeMenu();
      onlyWeb(w.webContents);
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      // The address is always in the title, so it is clear whose page asks for a password.
      const title = () => { let host = ''; try { host = new URL(w.webContents.getURL()).host; } catch { /* nothing loaded yet */ } w.setTitle([host, w.webContents.getTitle()].filter(Boolean).join(' | ')); };
      w.on('page-title-updated', (e) => { e.preventDefault(); title(); });
      w.webContents.on('did-navigate', title);
      wc.once('destroyed', () => { if (!w.isDestroyed()) w.destroy(); });
    });
    onlyWeb(wc);
    for (const event of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading'] as const) wc.on(event as 'did-stop-loading', () => { if (this.view === v) this.tell(); });
    wc.on('did-navigate', () => { this.page_ = undefined; });
    wc.on('did-stop-loading', () => { if (this.view === v && !this.opening) setTimeout(() => { void this.check(); }, 600); });
    // While a part is being chosen, the page gets no keys at all.
    wc.on('before-input-event', (e, input) => {
      if (!this.picking) return;
      e.preventDefault();
      if (input.type === 'keyDown') void wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `globalThis.__cinderpandaKey?.(${JSON.stringify(input.key)})` }]).catch(() => {});
    });
    wc.on('render-process-gone', () => { if (this.view === v) { this.drop(); this.detail = WINDOW_CLOSED; this.tell(); } });
    win.contentView.addChildView(v);
    this.place();
  }
  // A page that is not on screen is not drawn and may have no size. So while something is done with it,
  // one pixel of it stays in the corner of the window.
  place() {
    const win = this.hooks.window();
    if (!this.view || !this.wc || !win || win.isDestroyed()) return;
    const working = Date.now() - this.used < 4000 || !!this.opening;
    const [w, h] = win.getContentSize() as [number, number];
    const to = this.bounds ?? (working ? { ...PARKED, x: w - 1, y: h - 1 } : PARKED);
    const now = this.view.getBounds();
    // In a minimized window a page that is opened or resized gets no size at all, and most of what it says would
    // count as hidden. Until the window is back, it is kept in one that nobody sees.
    if (win.isMinimized() && (this.shelf || now.width !== to.width || now.height !== to.height)) {
      this.shelf ??= new BaseWindow({ show: false, skipTaskbar: true, width: PARKED.width, height: PARKED.height });
      if (!this.shelf.contentView.children.includes(this.view)) this.shelf.contentView.addChildView(this.view);
      this.view.setBounds({ x: 0, y: 0, width: to.width, height: to.height });
    } else {
      if (this.shelf) { win.contentView.addChildView(this.view); this.shelf.destroy(); this.shelf = undefined; }
      this.view.setBounds(to);
    }
    this.view.webContents.setZoomFactor(this.bounds ? Math.min(1, Math.max(0.6, this.bounds.width / 900)) : 1);
    clearTimeout(this.resting);
    if (!this.bounds && working) this.resting = setTimeout(() => this.place(), 4500);
  }
  private busy() { const idle = Date.now() - this.used > 3000; this.used = Date.now(); if (idle && !this.bounds) this.place(); }
  private drop() {
    const v = this.view;
    this.view = undefined;
    this.opening = undefined;
    this.picking = undefined;
    this.recording = undefined;
    this.page_ = undefined;
    clearTimeout(this.resting);
    if (v) {
      const win = this.hooks.window();
      const holds = this.shelf ?? win;
      if (holds && !holds.isDestroyed()) holds.contentView.removeChildView(v);
      if (!v.webContents.isDestroyed()) v.webContents.close();
    }
    this.shelf?.destroy();
    this.shelf = undefined;
    this.tell();
  }

  private open(signal: AbortSignal): Promise<PageStatus> {
    // Two that ask at the same time get the same page.
    this.opening ??= this.connect(signal).finally(() => { this.opening = undefined; });
    return this.opening;
  }
  private async connect(signal: AbortSignal): Promise<PageStatus> {
    const { url } = this.site;
    if (!url) throw new Error(NO_ADDRESS);
    this.ended = false;
    try {
      const here = this.wc?.getURL() ?? '';
      if (here && !onSite(here, url)) return await this.look(); // the user may be signing in there right now
      if (!here || here === 'about:blank') { if (!this.wc) this.create(); this.detail = undefined; this.tell(); await this.load(url, signal); this.hooks.note(this.site.id, { opened: Date.now() }); }
      return await this.ready(signal);
    } catch (e) { this.detail = (e as Error).message; this.tell(); throw e; }
  }
  private async load(url: string, signal: AbortSignal) {
    const wc = this.wc!;
    let problem = '';
    const loading = wc.loadURL(url).catch((e: any) => { if (e.code !== 'ERR_ABORTED') problem = String(e.code ?? e.message); });
    const late = wait(this.site.requestTimeout * 1000, signal).then(() => { problem = 'ERR_TIMED_OUT'; });
    late.catch(() => {});
    await Promise.race([loading, late]).catch((e) => { if (!wc.isDestroyed()) wc.stop(); throw e; });
    if (wc.isDestroyed() || !this.view) throw new Error(this.ended ? SESSION_ENDED : WINDOW_CLOSED);
    if (problem) { this.drop(); throw new Error(`The website could not be opened (${problem.toLowerCase().replace(/^err_/, '').replace(/_/g, ' ')}).`); }
  }
  // The page builds itself after it has loaded, so its message box may take a moment. A sign-in page
  // counts only when it stays, because some websites show one for a blink.
  private async ready(signal: AbortSignal): Promise<PageStatus> {
    const end = Date.now() + Math.min(20, this.site.requestTimeout) * 1000;
    for (let out = 0; ; ) {
      const page = await this.look().catch((e) => { if (Date.now() < end && this.wc) return undefined; throw e; });
      if (page && needsUser(page.auth)) { if (out && Date.now() - out > 1500) return page; out ||= Date.now(); } else out = 0;
      if (page?.checks.input?.usable) return page;
      if (page && !out && Date.now() > end) throw new Error('The message box of the website was not found. If the website wants something from you, do that on its page. If it has changed, choose the message box again under Websites.');
      await wait(250, signal);
    }
  }
  // With the page's own button. Without one, the address of the website is opened again.
  private async newChat(signal: AbortSignal): Promise<PageStatus> {
    const start = startOf(this.site.url); // the address may be that of one chat, and a new one must not land there
    const before = this.wc!.getURL();
    const { problem } = await this.page<{ problem?: string }>('newChat', {});
    const left = () => samePage(before, start) || !samePage(this.wc?.getURL() ?? '', before);
    if (!problem) for (let i = 0; i < 20 && !left(); i++) await wait(250, signal);
    if (problem || !left()) await this.load(start, signal);
    return this.ready(signal);
  }

  // On another address, such as that of a sign-in service, Cinderpanda doesn't look into the page at all.
  private async look(draft?: Partial<Site>): Promise<PageStatus> {
    const here = this.wc?.getURL() ?? '';
    let page: PageStatus;
    if (here && here !== 'about:blank' && !onSite(here, this.site.url)) page = { url: here, checks: {}, file: null, busy: null, auth: 'out' };
    else page = await this.page<PageStatus>('status', {}, '', draft);
    this.detail = undefined;
    if (page.stop) { this.hooks.note(this.site.id, { stop: page.stop }); delete page.stop; }
    if (page.flipped) { this.hooks.note(this.site.id, { flipped: page.flipped }); delete page.flipped; }
    this.see(page.auth);
    page.auth = this.auth;
    this.page_ = page;
    this.tell();
    // Only what the saved choices gave is kept, and only when something is different.
    if (!draft && page.checks.input) {
      const now = JSON.stringify([this.auth, page.checks]);
      if (now !== this.noted) { this.noted = now; this.hooks.note(this.site.id, { auth: this.auth, checks: page.checks }); }
    }
    return page;
  }
  // Pages rarely say that someone is signed in. Whoever was asked to sign in and no longer is, is.
  private see(next: Auth) {
    if (needsUser(next)) this.outSince ||= Date.now();
    const was = this.auth;
    this.auth = next === 'ready' && (needsUser(was) || was === 'in') ? 'in' : next === 'unknown' && needsUser(was) ? was : next;
    if (this.auth !== was) { this.outSince = 0; this.tell(); }
  }
  private here() { const url = this.wc?.getURL() ?? ''; if (!onSite(url, this.site.url)) throw new Error(SIGN_IN); }

  // Runs one step in the page, and only while it really is the user's website.
  private async page<T>(op: PageOp, params: object, answer = '', draft?: Partial<Site>): Promise<T> {
    if (!this.wc) throw new Error(this.ended ? SESSION_ENDED : WINDOW_CLOSED);
    this.here();
    this.busy();
    const { actions, off, custom, reading } = { ...this.site, ...draft };
    const code = `(${driver.toString()})(); return __cinderpandaSite(${JSON.stringify(op)}, ${JSON.stringify(params)}, ${JSON.stringify({ actions, off, custom, reading, answer } satisfies PageConfig)});`;
    const r = await this.inside<{ ok?: T; error?: string }>(code, 90_000);
    if (r?.error !== undefined) throw new Error(r.error);
    return r.ok as T;
  }
  // code: the inside of a function. What goes wrong in it comes back with its reason, which Electron alone doesn't give.
  private async inside<T>(code: string, most?: number): Promise<T> {
    const wc = this.wc!;
    let gone = () => {};
    let anew = () => {};
    const closed = new Promise<never>((_, reject) => {
      gone = () => reject(new Error(this.ended ? SESSION_ENDED : WINDOW_CLOSED));
      anew = () => reject(new Error(RELOADED)); // a page that is loaded anew drops the answer to what was asked
      wc.once('destroyed', gone);
      wc.once('did-navigate', anew);
    });
    closed.catch(() => {});
    const over = new AbortController();
    const late = most ? wait(most, over.signal).then(() => { throw new Error('The website did not react.'); }) : new Promise<never>(() => {});
    late.catch(() => {});
    const whole = `(async () => { try { return { is: await (async () => { ${code} })() }; } catch (e) { return { wrong: String(e?.message ?? e) }; } })()`;
    try {
      const r = await Promise.race([wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: whole }]).catch((e) => { const why = String((e as Error)?.message ?? e); throw new Error(/frame was (removed|destroyed|disposed)/i.test(why) ? RELOADED : `The website did not let Cinderpanda's script run: ${why}`); }), closed, late]) as { is?: T; wrong?: string };
      if (r?.wrong !== undefined) throw new Error(`Cinderpanda's script failed on this page: ${r.wrong}`);
      return r?.is as T;
    }
    finally { over.abort(); if (!wc.isDestroyed()) { wc.off('destroyed', gone); wc.off('did-navigate', anew); } }
  }
}

function onlyWeb(wc: WebContents) { for (const event of ['will-navigate', 'will-redirect'] as const) wc.on(event as 'will-navigate', (e) => { if (!/^https?:/i.test(e.url)) e.preventDefault(); }); }
const lasting = (c: Cookie): Electron.CookiesSetDetails => ({
  url: `${c.secure ? 'https' : 'http'}://${(c.domain ?? '').replace(/^\./, '')}${c.path ?? '/'}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite,
  ...(c.hostOnly ? {} : { domain: c.domain }), expirationDate: Date.now() / 1000 + KEEP_DAYS * 86_400,
});
