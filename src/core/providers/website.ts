// AI websites the user added, each used through its page like a person would. Each is a model of its own.
//
// The pages belong to the main process (sites.ts there). This part decides what is
// sent and when an answer is complete, follows the markers, and keeps each chat with its own chat on
// the website. There is no API involved. Who runs the website is not known and never guessed.
import { randomUUID } from 'node:crypto';
import type { ProviderStatus } from '../../shared/types.ts';
import { accepts, EXPLAIN, GO_ON, needsUser, NO_ADDRESS, onSite, readMarkers, RELOADED, samePage, startOf, stepsOf, SESSION_ENDED, SIGN_IN, siteOf, SWITCHES, WEBSITE, WINDOW_CLOSED, withoutHalfMarker, type Auth, type Look, type PageStatus, type Site, type SiteSaved, type SwitchId, type WebsiteData, type WebsiteThread } from '../../shared/website.ts';
import { clip, isRequest } from '../context.ts';
import type { Host } from '../host.ts';
import { composeRelay, newCode, parseReply } from './relay.ts';
import type { Provider, TurnHooks, TurnRequest, TurnResult } from './types.ts';

interface Deps {
  host: Host;
  sites: { all(): Site[]; get(id: string): Site | undefined; saved(id: string): SiteSaved; data(id: string): WebsiteData; keepData(id: string, data: WebsiteData): void };
  protocol: string; // how a website's AI asks for tools
  learned(): void; // something about the website changed that the window shows
  files(conversationId: string): Promise<{ name: string; data: Uint8Array }[]>; // documents of the newest question
}
interface Upload { name: string; mime: string; data: string } // base64
type Entries = TurnRequest['messages'];

const UNSET: Record<SwitchId, string> = { think: 'Thinking could not be set on the website', search: 'Search could not be set on the website' };
const QUIET = { sign: 800, marker: 1500, quick: 3000, silence: 6000 }; // milliseconds without a change until an answer counts as complete
const EVERY = 300;
const LONGEST_TAIL = 20_000;
const MIME: Record<string, string> = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', csv: 'text/csv', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const mimeOf = (name: string) => MIME[name.split('.').at(-1)!.toLowerCase()] ?? 'application/octet-stream';
const PROBLEMS: Record<string, string> = {
  input: 'The message box of the website was not found, so nothing was sent. If the website has changed, choose it again under Websites.',
  send: 'The send button of the website was not found, so nothing was sent. If the website has changed, choose it again under Websites.',
  fill: 'The message could not be written into the message box of the website, so nothing was sent.',
  off: 'The send button of the website stayed switched off, so nothing was sent.',
  halted: 'Cancelled',
  moved: 'The message box of the website was emptied again and again, so nothing was sent.',
  kept: 'The website did not take the message: it is still in the message box there. Look at the website before you try again.',
};

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(new Error('Cancelled'));
  const stop = () => { clearTimeout(t); reject(new Error('Cancelled')); };
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const join = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join('\n\n');
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

export class WebsiteProvider implements Provider {
  id = WEBSITE;
  kind = 'website' as const;
  private deps: Deps;
  private lanes = new Map<string, Lane>();
  constructor(deps: Deps) { this.deps = deps; }
  private lane(id: string): Lane { let l = this.lanes.get(id); if (!l) this.lanes.set(id, l = { shown: '', queue: Promise.resolve(), waiting: 0 }); return l; }

  // The next message of this chat needs a new chat on every website.
  forget(conversationId: string) {
    for (const { id } of this.deps.sites.all()) {
      const data = this.deps.sites.data(id);
      if (!data.threads[conversationId]) continue;
      delete data.threads[conversationId];
      this.deps.sites.keepData(id, data);
    }
  }

  contextChars() { return 120_000; } // most of a chat is already there, so this only matters for a new one
  // Whether the page takes pictures is known once it was open. Until then they are offered to it.
  capsOf(model: string) { const { accept } = this.deps.sites.data(model); const site = this.deps.sites.get(model); return { tools: !!site?.tools, thinking: this.thinks(model), vision: !site?.off.includes('file') && (accept === undefined || (accept !== null && accepts(accept, 'picture.png', 'image/png'))) }; }

  // Whether it thinks right now, as far as its switch says.
  private thinks(model: string) { const site = this.deps.sites.get(model); const wish = site?.off.includes('think') ? undefined : site?.think; return wish === 'on' || (wish === 'keep' && this.deps.sites.saved(model).checks?.think?.on === true); }
  showsReasoning() { return 'notes' as const; } // what the page shows of it

  async status(): Promise<ProviderStatus> {
    const models = this.deps.sites.all().map((s) => ({ id: s.id, label: s.name, caps: this.capsOf(s.id), ...(s.url ? {} : { setup: true }) }));
    return { id: this.id, label: 'Your websites', kind: this.kind, ready: models.some((x) => !x.setup), installed: true, detail: 'Used through their pages', models };
  }
  nameOf(model: string) { return this.deps.sites.get(model)?.name ?? 'Removed website'; }

  // A website has one page, so chats take turns there. Different websites work at the same time.
  async turn(req: TurnRequest, hooks: TurnHooks): Promise<TurnResult> {
    const site = this.deps.sites.get(req.model);
    if (!site) throw new Error('This website was removed. Choose another model.');
    const lane = this.lane(site.id);
    if (lane.waiting) hooks.onNotice?.('website-queue', 'Waiting for another chat to finish on the website', 'The website can only answer one chat at a time.');
    lane.waiting++;
    const before = lane.queue;
    let done = () => {};
    lane.queue = new Promise<void>((r) => { done = r; });
    try {
      await new Promise<void>((resolve, reject) => {
        const stop = () => reject(new Error('Cancelled'));
        if (hooks.signal.aborted) return stop();
        hooks.signal.addEventListener('abort', stop, { once: true });
        void before.then(() => { hooks.signal.removeEventListener('abort', stop); resolve(); });
      });
      return await new Turn(this.deps, req, hooks, lane).run();
    } finally {
      lane.waiting--;
      void before.then(done); // one that gave up while it waited must not let the next one in early
    }
  }
}

interface Filled { problem?: string; say?: string; why?: string; notes?: { id: string; problem: string }[] }
interface Lane { shown: string; token?: string; // the message sent last there
  queue: Promise<unknown>; waiting: number } // shown: the chat its page shows
class SignedOut extends Error { auth: Auth; constructor(auth: Auth) { super(SIGN_IN); this.auth = auth; } }

// One request of the user, with all the steps the website's AI takes for it.
class Turn {
  private deps: Deps;
  private req: TurnRequest;
  private hooks: TurnHooks;
  private lane: Lane;
  private s: Site;
  private site: string;
  private start: string; // where new chats begin
  private reopened = false;
  private pressed = false; // Send was pressed for the message that is being delivered
  private thoughts: string[] = []; // what the website showed of its thinking, for each message
  constructor(deps: Deps, req: TurnRequest, hooks: TurnHooks, lane: Lane) {
    this.deps = deps; this.req = req; this.hooks = hooks; this.lane = lane;
    this.s = deps.sites.get(req.model)!;
    this.site = siteOf(this.s.url);
    this.start = startOf(this.s.url);
  }

  private get chat() { return this.req.conversationId; }
  private get data() { return this.deps.sites.data(this.s.id); }
  private save(data: WebsiteData) { this.deps.sites.keepData(this.s.id, data); }
  private get thread(): WebsiteThread | undefined { const t = this.data.threads[this.chat]; return t?.site === this.site ? t : undefined; }
  private keep(change: Partial<WebsiteThread>) {
    const { data } = this;
    const now = this.thread ?? { site: this.site, url: this.s.url, seq: 0, tail: '' };
    data.threads[this.chat] = { ...now, ...change };
    this.save(data);
  }
  private learn({ ...change }: Partial<WebsiteData>) {
    if (this.s.off.includes('file')) delete change.accept; // the page wasn't asked for its file field
    const { data } = this;
    if (Object.entries(change).every(([k, v]) => data[k as keyof WebsiteData] === v)) return;
    this.save({ ...data, ...change });
    if ('accept' in change) this.deps.learned();
  }
  private async ask<T>(op: string, params: object = {}): Promise<T> {
    this.hooks.signal.throwIfAborted();
    if (!this.deps.host.website) throw new Error('The website can\'t be used here.');
    let result: T;
    try { result = await this.deps.host.website(op, { ...params, site: this.s.id, answer: this.data.answer ?? '' }, this.hooks.signal) as T; }
    catch (e) { if (messageOf(e) === SIGN_IN) throw new SignedOut('out'); throw e; }
    this.hooks.signal.throwIfAborted();
    if (op === 'go' || op === 'newChat') { const { auth } = result as PageStatus; if (needsUser(auth)) { await this.signIn(auth); return this.ask(op, params); } }
    return result;
  }
  private async open(): Promise<PageStatus> {
    for (;;) { const page = await this.ask<PageStatus>('open'); if (!needsUser(page.auth)) return page; await this.signIn(page.auth); }
  }

  // ---- signing in ----
  // Everything stands still until the user has done it on the page. Cinderpanda only looks whether it is done.
  private async signIn(auth: Auth, guest = false) {
    const over = this.hooks.onHold?.(auth === 'person');
    let went = false;
    try {
      for (;;) {
        await pause(700, this.hooks.signal);
        const page = await this.ask<PageStatus>('status').catch((e) => { if (this.hooks.signal.aborted || [WINDOW_CLOSED, SESSION_ENDED].includes(messageOf(e))) throw e; return undefined; });
        if (page && !needsUser(page.auth) && page.checks.input?.usable && !(guest && page.auth === 'guest')) break;
      }
      went = true;
    } finally { over?.(went); }
  }
  // Sends a message and waits for its answer. If the website wants a sign-in in between, it goes on
  // after that, and sends the message again only when it is really not there.
  private async exchange(message: string | undefined, seq: number, uploads: Upload[], before: string, code?: string): Promise<{ text: string; cut?: string }> {
    for (let tries = 0, send = message !== undefined; ; tries++) {
      try { if (send) await this.deliver(message!, seq, uploads, before, code); return await this.answer(before); } catch (e) {
        if (!(e instanceof SignedOut) || tries > 2) throw e;
        await this.signIn(e.auth, e.auth === 'guest');
        const t = this.thread;
        if (t && !samePage(t.url, this.start) && !samePage((await this.ask<PageStatus>('status')).url, t.url)) await this.ask('go', { url: t.url });
        send = message !== undefined && !(t?.pending && await this.find(t.pending));
      }
    }
  }
  private notice(key: string, title: string, detail: string) { this.hooks.onNotice?.(key, title, detail); }

  async run(): Promise<TurnResult> {
    if (!this.s.url) throw new Error(NO_ADDRESS);
    try {
      const result = this.s.tools ? await this.withTools() : await this.chatting();
      await this.ask('status').catch(() => {}); // some switches are only there after the first message
      return result;
    } catch (e) {
      // The user stopped here, so the website should stop writing too, if it has a button for that.
      if (this.hooks.signal.aborted) void this.deps.host.website?.('halt', { site: this.s.id }).catch(() => {});
      throw e;
    }
  }

  // The website's AI works with Cinderpanda's tools. It gets the instructions and the list of tools at the
  // start, asks for tools in its messages, and the task loop runs them like for any other model.
  private async withTools(): Promise<TurnResult> {
    const { messages, tools, skills } = this.req;
    const last = messages.at(-1)!.seq;
    const page = await this.open();
    this.learn({ accept: page.file ? page.file.accept : null });
    const here = this.thread;
    const back = here ? await this.back(here, page.url) : false;
    const open = back ? this.thread?.pending : undefined;
    const arrived = !!open && await this.find(open);
    let code = open?.code ?? '';
    let message: string | undefined;
    let uploads: Upload[] = [];
    if (!(open && arrived && open.seq === last && code)) {
      if (open && arrived) this.keep({ seq: Math.max(this.thread!.seq, open.seq), pending: undefined });
      const known = back && (arrived || !open?.sure);
      if (here && !known) this.notice('website-lost', 'Started a new chat on the website', LOST);
      if (!known) await this.fresh();
      const now = this.thread!;
      let part = messages.filter((m) => m.seq > now.seq);
      if (now.seq && part[0]?.entry.role === 'assistant') part = part.slice(1); // its own last reply
      code = newCode();
      message = composeRelay(this.req, part, code, this.deps.protocol, now.tools ? { tools: new Set(now.tools), skills: new Set(now.skills) } : undefined);
      uploads = this.pictures(part.flatMap((m) => (m.entry.role === 'user' ? m.entry.pictures ?? [] : [])), page);
    }
    const raw = await this.exchange(message, last, uploads, '', code);
    if (raw.cut) return { text: withoutRequests(raw.text), toolCalls: [], finish: 'stop', unfinished: raw.cut };
    const told = this.thread!;
    this.keep({ pending: undefined, tools: [...new Set([...(told.tools ?? []), ...tools.map((t) => t.name)])], skills: [...new Set([...(told.skills ?? []), ...skills.map((s) => s.name)])] });
    const got = parseReply(raw.text, code, tools, true);
    return 'reason' in got ? { text: withoutRequests(raw.text), toolCalls: [], finish: 'stop', malformed: 'It ended with an old reply code.' } : got;
  }

  private async chatting(): Promise<TurnResult> {
    const { messages } = this.req;
    const newest = messages.findLast((m) => isRequest(m.entry));
    if (!newest) throw new Error('Write a message first.');
    const page = await this.open();
    this.learn({ accept: page.file ? page.file.accept : null });

    const here = this.thread;
    const back = here ? await this.back(here, page.url) : false;
    // What was already answered to this request, if it is being continued.
    let before = messages.findLast((m) => m.seq > newest.seq && m.entry.role === 'assistant')?.entry.content ?? '';
    let message: string | undefined; // what to send. Nothing while an answer is only read
    let uploads: Upload[] = [];

    // A message whose answer never came in: maybe it was sent, maybe not. The page knows.
    const open = back ? this.thread?.pending : undefined;
    const arrived = !!open && await this.find(open);
    if (open && arrived) this.keep({ seq: Math.max(this.thread!.seq, open.seq), tail: tailOf(open.text), pending: { ...open, sure: true } });

    if (open && arrived && open.seq === newest.seq) before = open.before; // only its answer is missing, so it is not sent again
    else {
      const known = back && (arrived || !open?.sure);
      if (here && !known) this.notice('website-lost', 'Started a new chat on the website', LOST);
      if (!known) await this.fresh();
      const { seq: since } = this.thread!;
      if (newest.seq <= since) message = GO_ON; // Continue, after everything was answered
      else {
        before = '';
        uploads = await this.uploads(newest.entry, page);
        message = compose(messages.filter((m) => m.seq > since && m.seq <= newest.seq), newest.seq, uploads.some((u) => !u.mime.startsWith('image/')));
        if (!since && this.s.explain) message = `${message}\n\n${EXPLAIN}`;
      }
    }

    const said: string[] = []; // the answers to each step
    const result = (unfinished?: string): TurnResult => ({ text: join(before, ...said), toolCalls: [], finish: 'stop', ...(unfinished ? { unfinished } : {}) });
    for (let step = 0; ; step++) {
      try {
        const raw = await this.exchange(message, newest.seq, uploads, join(before, ...said));
        const { text, marker } = readMarkers(raw.text);
        if (raw.cut) { said.push(text); return result(raw.cut); } // still pending, so Continue reads the rest instead of asking again
        this.keep({ pending: undefined });
        const again = said.length > 0 && same(text, said.at(-1)!);
        if (!again) said.push(text);
        if (marker === 'error') return result('The website\'s AI reported an error and stopped.');
        if (marker !== 'continue') {
          if (!result().text) throw new Error('The website\'s AI finished without giving an answer.');
          if (marker === 'waiting') this.notice('website-waiting', 'The website\'s AI is waiting for you', 'Write your answer or your decision as the next message.');
          return result();
        }
        if (again) return result('The website\'s AI kept repeating the same step, so Cinderpanda stopped it.');
        if (step >= this.s.maxSteps) return result(`The limit of ${this.s.maxSteps} further steps on the website is reached.`);
        this.notice(`website-step:${step}`, `The website's AI wants to go on. Step ${step + 2}`, `Cinderpanda sent it: ${GO_ON}`);
        message = GO_ON;
        uploads = [];
      } catch (e) {
        // What the steps before said is kept, and it is not passed off as complete.
        if (this.hooks.signal.aborted || !said.some(Boolean)) throw e;
        return result(messageOf(e));
      }
    }
  }

  // ---- finding the right chat ----
  private async back(t: WebsiteThread, url: string): Promise<boolean> {
    // A new chat often gets its address only after the first message, maybe after the user stopped here.
    if (this.lane.shown === this.chat && t.pending && !samePage(url, t.url) && (await this.ask<Look>('look')).token === t.pending.token) { this.keep({ url }); return true; }
    // The address can change again after the answer was complete. What counts is that the last message or its answer is there.
    if (this.lane.shown === this.chat && onSite(url, this.s.url)) {
      const { token, echo } = await this.ask<Look>('look');
      if ((token && token === this.lane.token && echo) || (!samePage(url, t.url) && t.tail && (await this.ask<{ found: boolean }>('has', { text: t.tail, quick: true })).found)) { this.keep({ url }); return true; }
    }
    if (this.lane.shown !== this.chat || !samePage(url, t.url)) {
      if (samePage(t.url, this.start)) return false; // this website has no address for each chat, so an older one can't be opened
      await this.ask('go', { url: t.url });
    }
    if (t.tail && !(await this.ask<{ found: boolean }>('has', { text: t.tail })).found) return false;
    this.lane.shown = this.chat;
    return true;
  }
  private async fresh() {
    const { [this.chat]: _old, ...threads } = this.data.threads;
    this.save({ ...this.data, threads });
    this.lane.shown = '';
    const page = await this.ask<PageStatus>('newChat');
    this.lane.shown = this.chat;
    this.keep({ url: page.url });
    await this.custom('newChat');
  }
  // Whether a message really is on the page. Also gets the page to follow its answer again.
  private async find(p: { text: string; token: string }): Promise<boolean> {
    if ((await this.ask<Look>('look')).token === p.token) return true;
    return (await this.ask<{ found: boolean }>('rejoin', { text: p.text, token: p.token })).found;
  }

  // ---- sending ----
  private async uploads(entry: TurnRequest['messages'][number]['entry'], page: PageStatus): Promise<Upload[]> {
    const { accept, multiple } = page.file ?? { accept: '', multiple: false };
    const found = !!page.file;
    const out = this.pictures(entry.role === 'user' ? entry.pictures ?? [] : [], page);
    const docs = (await this.deps.files(this.chat)).map((d) => ({ name: d.name, mime: mimeOf(d.name), data: Buffer.from(d.data).toString('base64') }));
    if (docs.length && found && docs.every((d) => accepts(accept, d.name, d.mime)) && (multiple || docs.length + out.length === 1)) out.push(...docs);
    else if (docs.length) this.notice('website-docs', 'The website only got the text of the documents', this.s.off.includes('file') ? 'You switched attachments off for this website, so Cinderpanda put their text into the message.' : 'It has no place for files of this kind, so Cinderpanda put their text into the message.');
    if (out.length > 1 && !multiple) throw new Error('The website takes only one file at a time, so nothing was sent.');
    return out;
  }

  private pictures(list: string[], { file }: PageStatus): Upload[] {
    const out = list.map((data, i): Upload => { const png = data.startsWith('iVBOR'); return { name: `picture-${i + 1}.${png ? 'png' : 'jpg'}`, mime: png ? 'image/png' : 'image/jpeg', data }; });
    if (out.length && !(file && out.every((u) => accepts(file.accept, u.name, u.mime)))) throw new Error('The website doesn\'t take this picture, so nothing was sent. Choose Try again to send only the text in it.');
    if (out.length > 1 && !file!.multiple) throw new Error('The website takes only one file at a time, so nothing was sent.');
    return out;
  }
  // The user's own steps that belong here. One that fails is said and doesn't stop the message.
  private async custom(when: 'newChat' | 'message') {
    let ran = false;
    for (const a of this.s.custom) {
      if (a.off || a.when !== when || !stepsOf(a).length) continue;
      ran = true;
      const { problem } = await this.ask<{ problem?: string }>('act', { id: a.id });
      if (problem) this.failed(a.id, problem);
    }
    // Steps can lead away from the chat. The message still has to go into this one.
    const t = this.thread;
    if (ran && when === 'message' && t && !samePage(t.url, this.start) && !samePage((await this.ask<PageStatus>('status')).url, t.url)) await this.ask('go', { url: t.url });
  }

  private failed(id: string, problem: string) { this.notice(`website-act:${id}`, `"${this.s.custom.find((a) => a.id === id)?.name ?? id}" could not be done on the website`, problem); }

  private async deliver(text: string, seq: number, uploads: Upload[], before: string, code?: string) {
    // Some websites give a new chat its address as soon as something is written, and load the page anew for that.
    // Until Send is pressed nothing is lost by beginning again.
    for (let tries = 0; ; tries++) {
      this.pressed = false;
      try { if (await this.prepare(text, uploads, seq, before, code)) return; } catch (e) {
        if (messageOf(e) !== RELOADED || this.pressed || tries > 2) throw e;
        const { auth } = await this.ask<PageStatus>('open');
        if (needsUser(auth)) throw new SignedOut(auth);
        continue;
      }
      if (tries > 2) throw new Error(PROBLEMS.fill);
    }
  }
  // false: the page changed before anything was sent, so it has to be done once more.
  private async prepare(text: string, uploads: Upload[], seq: number, before: string, code?: string): Promise<boolean> {
    await this.idle();
    for (const id of SWITCHES) {
      if (this.s[id] === 'keep' || this.s.off.includes(id)) continue;
      const { problem } = await this.ask<{ problem?: string }>('act', { id, on: this.s[id] === 'on' });
      if (problem) this.notice(`website-${id}`, UNSET[id], problem);
    }
    await this.custom('message');
    if (uploads.length) {
      const { problem } = await this.ask<{ problem?: string }>('attach', { files: uploads });
      if (problem) throw new Error('The website did not take the attached files, so nothing was sent.');
    }
    const fill = async () => {
      const { problem, say, why, notes } = await this.ask<Filled>('fill', { text });
      for (const n of notes ?? []) this.failed(n.id, n.problem);
      if (problem) throw new Error(told(problem, say, why));
    };
    await fill();

    // Written down before the click. Whatever happens next, it can be found out whether it was sent.
    const pending = { seq, text, token: randomUUID(), sure: false, before, ...(code ? { code } : {}) };
    this.keep({ pending });
    this.pressed = true;
    this.lane.token = pending.token;
    let result: Filled = {};
    const press = () => this.ask<Filled>('submit', { text, token: pending.token, patience: Math.min(75, this.s.requestTimeout) * 1000 });
    try { result = await press(); for (let i = 0; i < 2 && result.problem === 'moved'; i++) { await fill(); result = await press(); } } catch (e) {
      if (messageOf(e) !== RELOADED) throw e;
      const { auth } = await this.ask<PageStatus>('open');
      if (needsUser(auth)) throw new SignedOut(auth);
      if (!await this.find(pending)) throw new Error('The website loaded its page anew while the message was sent, and the message is not there. Try again.');
    }
    const { problem } = result;
    if (problem) {
      this.keep({ pending: undefined });
      const { auth } = await this.ask<PageStatus>('status');
      if (needsUser(auth) || (auth === 'guest' && problem === 'kept')) throw new SignedOut(auth); // it wants a sign-in before it takes a message
      throw new Error(told(problem, result.say, result.why));
    }
    this.keep({ pending: { ...pending, sure: true }, seq, tail: tailOf(text) });
    return true;
  }

  // The website may still be writing, for example after the user stopped an earlier message here.
  private async idle() {
    for (const end = Date.now() + this.s.responseTimeout * 1000; ; await pause(EVERY, this.hooks.signal)) {
      const { busy, auth } = await this.ask<PageStatus>('status');
      if (needsUser(auth)) throw new SignedOut(auth);
      if (!busy) return;
      if (Date.now() > end) throw new Error('The website is still writing an earlier answer, so nothing was sent.');
    }
  }

  // ---- reading the answer ----
  // cut: it is not known to be complete, and why.
  private async answer(before: string): Promise<{ text: string; cut?: string }> {
    const limit = this.s.responseTimeout * 1000;
    let last = '';
    let thought = '';
    const at = this.thoughts.push('') - 1;
    const think = (t: string) => { if (t === thought) return; thought = this.thoughts[at] = t; since = Date.now(); this.hooks.onThinking(t.length); this.hooks.onReasoning?.(join(...this.thoughts)); };
    let seen = false; // the message was found on the page
    let gone = 0; // since when it is neither there nor at its address
    const first = this.thread?.url ?? this.start; // a new chat gets another address than this once
    let since = Date.now();
    for (;; await pause(EVERY, this.hooks.signal)) {
      let look: Look;
      try {
        look = await this.ask<Look>('look');
        if (needsUser(look.auth) && !look.text) throw new SignedOut(look.auth);
        const p = this.thread?.pending;
        if (!look.token && p) { if (!await this.find(p)) throw new Error('The website loaded its page anew, and the message is no longer there.'); continue; }
      } catch (e) {
        if (this.hooks.signal.aborted) throw e;
        if (messageOf(e) === RELOADED) { const { auth } = await this.ask<PageStatus>('open'); if (needsUser(auth)) throw new SignedOut(auth); continue; }
        if (messageOf(e) !== WINDOW_CLOSED || this.reopened) throw e;
        await this.reopen();
        since = Date.now();
        continue;
      }
      // The address belongs to this chat as long as its message is on the page.
      const url = this.thread?.url ?? first;
      const moved = !samePage(look.url, url);
      if (look.echo) { seen = true; gone = 0; if (look.url !== url && onSite(look.url, this.s.url)) this.keep({ url: look.url }); }
      // Without the message on the page, the address says whether it is still this chat. It counts if the chat has one of its own.
      else if (!moved && !samePage(url, this.start)) gone = 0;
      else if (!seen && moved && url === first && onSite(look.url, this.s.url)) this.keep({ url: look.url });
      else if (seen && Date.now() - (gone ||= Date.now()) < 6000) continue; // the page is being built anew
      else if (seen) { this.lane.shown = ''; throw new Error('The website shows another chat now, so its answer could not be read. Choose Try again to go back to it.'); }

      const { text, busy, quiet } = look;
      think(look.thinking);
      // Just finished: its thinking is told apart from the answer first, see below.
      if (text !== last && !(look.folded && busy === false && quiet < QUIET.sign)) { last = text; since = Date.now(); if (text) this.hooks.onText(join(before, this.s.tools ? withoutRequests(text) : withoutHalfMarker(text))); }
      if (busy !== true) {
        if (look.failure && quiet > QUIET.marker) throw new Error(`The website reports a problem: ${look.failure}`);
        const enough = look.sawBusy && busy === false ? QUIET.sign : readMarkers(text).marker ? QUIET.marker : busy === false && this.data.ends === 'sign' ? QUIET.quick : QUIET.silence;
        if (text && quiet >= enough) {
          const whole = look.folded ? await this.unfolded(look) : look;
          think(whole.thinking);
          this.learn({ ends: look.sawBusy ? 'sign' : this.data.ends ?? 'silence', ...(look.answerSelector ? { answer: look.answerSelector } : {}) });
          return { text: whole.text };
        }
        if (!text && look.alert && quiet > QUIET.silence) throw new Error(`The website reports a problem: ${look.alert}`);
        if (!text && look.sawBusy && busy === false && Date.now() - since > 2 * QUIET.silence) throw new Error(thought ? 'The website showed its thinking, but no answer after it.' : 'The website finished, but its answer was not found on the page. Enter a selector for the answer under Websites.');
      }
      if (Date.now() - since > limit) {
        if (text) return { text, cut: `Nothing new came from the website for ${this.s.responseTimeout} seconds, so this answer may not be complete.` };
        throw new Error(`The message was sent, but no answer was found on the website within ${this.s.responseTimeout} seconds. If one is there, enter a selector for the answer under Websites.`);
      }
    }
  }

  // Thinking that is folded up is opened once and read in full.
  private async unfolded(look: Look): Promise<Look> {
    try { await this.ask('unfold'); const next = await this.ask<Look>('look'); return next.token === look.token && next.text ? next : look; } catch (e) { if (this.hooks.signal.aborted) throw e; return look; }
  }

  private async reopen() {
    this.reopened = true;
    const t = this.thread!;
    this.notice('website-reopened', 'Opened the website again', 'It was closed while it was answering. Cinderpanda went back to the same chat there.');
    await this.open();
    if (!samePage(t.url, this.start)) await this.ask('go', { url: t.url });
    if (!await this.find(t.pending!)) throw new Error('The website was closed, and this chat could not be found there again. The message was sent, but its answer is lost.');
  }
}

const LOST = 'The chat this one belongs to could not be opened there any more. The new one got the conversation so far.';
// While an answer is being written: without requests for tools and the closing line, which are only for Cinderpanda.
const withoutRequests = (text: string) => text.split(/(?:^|\n)[ \t]*(?:(?:`{3,}|~{3,})[^\n]*\n\s*)?@tool\s/)[0]!.replace(/\n?[`*]*\\?\[\s*(?:c[inderpa]*(?::[^\]\n]*)?\]?[`*]*)?\s*$/i, '').trimEnd();
// Attached documents without the remarks that are only meant for Cinderpanda's own tools.
const plainDocs = (content: string, text: boolean) => content.replace(/\[Document the user attached: "([^\n]*?)" \([^\n]*\]\n("""\n[\s\S]*?\n""")/g, (_, name: string, inside: string) => `[Attached document: ${name}]${text ? `\n${inside}` : ''}`);
const tailOf = (text: string) => (text.length > LONGEST_TAIL ? '' : text);

const told = (problem: string, say?: string, why?: string) => [PROBLEMS[problem] ?? problem, why, say && `The page says: "${say}"`].filter(Boolean).join(' ');
// What to send: the user's own words. When the website doesn't know the chat yet, or other models
// answered in between, it gets what was said before too. Automatic notes never go along.
function compose(list: Entries, newest: number, filesGoAlong: boolean): string {
  const last = list.find((m) => m.seq === newest)!.entry.content;
  const request = plainDocs(last, !filesGoAlong).trim() || 'Look at the attached files.';
  const earlier = list.filter((m) => m.seq < newest);
  const first = earlier.findIndex((m) => m.entry.role !== 'assistant');
  const parts = (first < 0 ? [] : earlier.slice(first)).flatMap(({ entry: e }, i, l) => {
    if (e.role === 'assistant') return e.content.trim() && l[i + 1]?.entry.role !== 'assistant' ? [`## Earlier answer\n${e.content.trim()}`] : [];
    if (isRequest(e)) return e.content.trim() ? [`## Me\n${plainDocs(e.content, false).trim()}`] : [];
    return e.content.startsWith('[Result of ') ? [`## Result\n${clip(e.content, 3000)}`] : [];
  });
  return parts.length ? `Our conversation so far:\n\n${parts.join('\n\n')}\n\nMy new message:\n\n${request}` : request;
}
