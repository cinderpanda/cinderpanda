import { randomUUID } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Attached, withoutDocuments } from './attached.ts';
import { MODES, newlyRisky, OPS, ruleOf, type Op, type Permissions, type Rule } from '../shared/permissions.ts';
import { CLOSING, PROMPT_MODES } from '../shared/types.ts';
import type { Api, ApiMethod, ChatUse, CoreEvent, DocRef, RelayRequest, Settings, SetupTest, SiteWait, Target, Task } from '../shared/types.ts';
import { DEPTHS, fitDepth, isDepth, LIMIT_RANGE, ROUNDS_RANGE, type Depth } from '../shared/thinking.ts';
import { Connections } from './cloud/connections.ts';
import { Fonts } from './fonts.ts';
import { Gloss } from './gloss.ts';
import { Guard } from './guard/guard.ts';
import type { Host } from './host.ts';
import { Images } from './images.ts';
import { Jobs } from './jobs.ts';
import { ocrLanguages, recognize } from './ocr.ts';
import { Scans } from './scans.ts';
import { RobloxStudio } from './mcp/roblox.ts';
import { Memories } from './memory.ts';
import { fitAuto, gauge } from './gauge.ts';
import { Library } from './models/library.ts';
import { Monitor, sumUse, type Eyes } from './models/monitor.ts';
import { Prompts } from './prompts.ts';
import { OllamaProvider } from './providers/ollama.ts';
import { LOCAL_RUNTIMES, OpenAiLocalProvider } from './providers/openai-local.ts';
import { RelayProvider } from './providers/relay.ts';
import { WebsiteProvider } from './providers/website.ts';
import { NO_ADDRESS, WEBSITE } from '../shared/website.ts';
import { Sites } from './sites.ts';
import { readFile } from 'node:fs/promises';
import type { Provider } from './providers/types.ts';
import { testBrowser, testLocal, testPictures, testRoblox } from './setup.ts';
import { describePage } from './sight.ts';
import { Community, type GitHub } from './community.ts';
import { TermsBook } from './terms.ts';
import type { Way } from './cloud/net.ts';
import { Extensions } from './extensions.ts';
import { Voice, type VoiceParts } from './voice.ts';
import { VOICE, VOICE_LANGUAGES } from '../shared/voice.ts';
import { Market } from './market.ts';
import { Verified } from './verified.ts';
import { Skills } from './skills.ts';
import { Store, DEFAULT_SETTINGS } from './store.ts';
import { Toolbox } from './toolbox.ts';
import { clipboardTools } from './tools/clipboard.ts';
import { documentTools, peekAt } from './tools/documents.ts';
import { fileTools } from './tools/files.ts';
import { isBroad, isInside, resolvePath } from './tools/paths.ts';
import { pictureTools } from './tools/pictures.ts';
import { keepText, saver } from './tools/save.ts';
import { powershellTool } from './tools/powershell.ts';
import { systemTools } from './tools/system.ts';
import { Moves } from './moves.ts';
import { folderOverview, organizerTools } from './tools/organizer.ts';
import { pcTools } from './tools/pc.ts';
import { Viewer } from './viewer.ts';
import { WindowsHands, type Hands } from './remote/hands.ts';
import { remoteTools } from './remote/remote.ts';
import { guideTools, type Around as Guiding } from './remote/guide.ts';
import { Workspace } from './workspace.ts';
import { ToolError } from './tools/types.ts';

type Async<T> = { [K in keyof T]: T[K] extends (...a: infer A) => infer R ? (...a: A) => R | Promise<R> : never };

const WITHOUT_TERMS = new Set<ApiMethod>(['terms', 'acceptTerms', 'bootstrap', 'saveSettings', 'conversations', 'messages', 'files', 'documents', 'providers', 'fonts', 'fontData', 'imageData', 'cancel', 'jobs', 'stopJob', 'dismissJob', 'stopWork']);

export interface CoreOptions { dataDir: string; promptsDir: string; skillsDir: string; marketDir?: string; github?: GitHub; termsSite?: Way; verifiedSite?: Way; voiceParts?: VoiceParts; appDir: string; programDir?: string; host: Host; emit(e: CoreEvent): void; ollamaUrl?: string; roblox?: RobloxStudio; eyes?: Eyes; hands?: Hands }

export function createCore({ dataDir, promptsDir, skillsDir, appDir, programDir, marketDir = join(appDir, 'market'), github, termsSite, verifiedSite, voiceParts, host, emit: send, ollamaUrl, roblox: given, eyes, hands = new WindowsHands() }: CoreOptions) {
  mkdirSync(dataDir, { recursive: true });
  const store = new Store(join(dataDir, 'cinderpanda.db'));
  store.markInterrupted();
  const prompts = new Prompts(promptsDir);
  const relay = new RelayProvider(prompts.relayProtocol());
  const ollama = new OllamaProvider(ollamaUrl);
  const { experimental } = store.getSettings(); // fixed until the next start
  const lab = () => { if (!experimental) throw new Error('This is an experimental feature. Switch it on under Settings, Experimental.'); };
  const sites = new Sites(store, (models) => { send({ type: 'sites', sites: sites.list() }); if (models) send({ type: 'models' }); });
  const website = new WebsiteProvider({
    host, sites, protocol: prompts.websiteProtocol(), learned: () => send({ type: 'models' }),
    // The documents of the newest question, as files.
    files: async (id) => Promise.all((store.getMessages(id).findLast((m) => m.role === 'user')?.docs ?? []).flatMap((d) => { const path = papers.file(d.id); return path ? [readFile(path).then((data) => ({ name: d.name, data }))] : []; })),
  });
  const providers = new Map<string, Provider>([ollama, ...LOCAL_RUNTIMES.map((r) => new OpenAiLocalProvider(r)), relay, ...(experimental ? [website] : [])].map((p) => [p.id, p]));
  const library = new Library(providers, ollama, (download, done) => { send({ type: 'download', download, done }); if (done) send({ type: 'models' }); });
  const cloud = new Connections(store, host, providers, () => send({ type: 'models' }));
  const monitor = new Monitor((load) => send({ type: 'load', load }), () => store.getSettings().monitor, eyes);
  const memories = new Memories(store, () => { recalled.clear(); send({ type: 'memories' }); });
  const images = new Images(join(dataDir, 'images'), undefined, host.combine);
  // The guard can only read the settings. Nothing that belongs to a tool gets a way to write them.
  const guard = new Guard(() => store.getPermissions(), { dataDir, appDir, programDir });
  const keep = (name: string, data: Uint8Array) => images.save(name, data);
  const backups = join(dataDir, 'backups');
  const roblox = given ?? new RobloxStudio({ enabled: () => store.getSettings().roblox, keep, backup: (name, text) => keepText(backups, name, text) });
  if (store.getSettings().roblox) void roblox.status(); // joins in the background, so the first question finds it ready
  const distrust = (name: string) => { const { [name]: _off, ...rest } = store.getOwnSkills(); store.saveOwnSkills(rest); };
  const verified = new Verified(marketDir, dataDir, verifiedSite);
  const extensions = new Extensions({ market: marketDir, dataDir, verified, program: process.execPath }, { get: () => store.getExtensions(), save: (list) => store.saveExtensions(list) });
  const skills = new Skills(skillsDir, join(dataDir, 'skills'), () => store.getOwnSkills(), () => extensions.asSkills());
  const market = new Market({ market: marketDir, dataDir, verified }, () => skills.all(), { get: () => store.getMarket(), save: (list) => store.saveMarket(list), distrust });
  const community = new Community(dataDir, { builtIn: () => new Set(new Skills(skillsDir, '').all().map((s) => s.name)), reviewed: () => market.names(), publishers: () => market.publishers() }, {
    get: () => store.getCommunity(), save: (list) => store.saveCommunity(list), distrust, isOn: (name) => skills.all().some((s) => s.custom && s.on && s.name === name),
  }, github);
  const voice = new Voice(dataDir, voiceParts);
  const marketInfo = () => ({ ...market.list(), extensions: extensions.list(), unverified: community.list(), voice: voice.info(), updated: verified.list().updated, checkedAt: verified.checked() });
  // The list of verified skills keeps itself up to date, once the terms are accepted.
  const renew = (every = 0) => {
    if (terms.state().due) return;
    const before = market.names();
    void verified.look(every).then((changed) => { if (!changed || closed) return; market.retire(before); extensions.retire(); send({ type: 'market' }); }).catch(() => {});
  };
  // One download of the same thing at a time. The window gets to know how far it is.
  const installing = new Map<string, Promise<void>>();
  const install = (name: string, kind: 'extension' | undefined, work: (got: (bytes: number) => void) => Promise<void>) => {
    const key = `${kind ?? 'skill'} ${name}`;
    const going = installing.get(key);
    if (going) return going;
    let told = 0;
    const p = work((done) => { if (Date.now() - told < 40) return; told = Date.now(); send({ type: 'install', name, kind, done }); }).finally(() => { installing.delete(key); send({ type: 'install', name, kind }); });
    installing.set(key, p);
    return p;
  };
  let closed = false;
  const renewing = setInterval(renew, 6 * 3_600_000);
  renewing.unref();
  let browsing = ''; // the chat that steers the browser
  const claim = (id: string) => {
    if (browsing !== id && gloss.isRunning(browsing)) throw new ToolError('Another chat is using the browser right now. Wait until it is done.');
    browsing = id;
  };
  const lastWindows = new Map<string, string>();
  let controlling = ''; // the chat that controls the PC
  const taskOf = (chat: string) => { const task = store.getMessages(chat).findLast((m) => m.task)?.task; return { id: task?.id ?? '', model: task ? library.nameOf(task) : 'AI' }; };
  const takeOver = (chat: string) => { if (controlling && controlling !== chat && gloss.isRunning(controlling)) throw new ToolError('Another chat is controlling the PC right now. Wait until it is done.'); controlling = chat; };
  const knownWindows: Guiding['known'] = new Map();
  let guiding = ''; // the chat that shows the user steps on the screen
  const guide = (chat: string) => (!host.remote ? [] : guideTools(hands, {
    chat, dataDir, program: process.execPath, known: knownWindows, task: () => taskOf(chat), asked: () => typed(chat).at(-1) ?? '', reader: async (file, signal) => (await recognize([file], { signal }))[0], claim: () => { takeOver(chat); guiding = chat; }, show: (op, params, signal) => host.remote!(op, params, signal),
  }));
  const remote = (chat: string) => (!host.remote ? [] : remoteTools(hands, {
    chat, dataDir, program: process.execPath, last: lastWindows, maySee: (target) => guard.check([{ op: 'remote.see', target, risk: 'low' }]).decision === 'allow', show: (op, params, signal) => host.remote!(op, params, signal),
    task: () => taskOf(chat), claim: () => takeOver(chat),
  }));
  const workspace = new Workspace(store, (e) => send(e), saver(backups));
  const moves = new Moves(join(dataDir, 'moves'));
  const viewer = new Viewer((e) => send(e));
  const scans = new Scans(join(dataDir, 'scans'));
  const papers = new Attached(join(dataDir, 'attached'), peekAt(scans));
  papers.sweep(new Set(store.docsOf().map((d) => d.id)));
  const working = () => ({ tasks: gloss.chats(), jobs: jobs.chats() });
  const changed = () => { if (guiding && !gloss.isRunning(guiding)) { guiding = ''; void host.remote?.('guide-end', {}).catch(() => {}); } send({ type: 'working', working: working() }); };
  const jobs = new Jobs(store, (e) => send(e), changed);
  const others = [...clipboardTools(host, () => guard.rule('clipboard.read') !== 'off')];
  const toolbox = new Toolbox(
    (chat) => [...systemTools, ...fileTools(backups, { space: workspace, chat, avoid: dataDir }), powershellTool({ room: () => jobs.room(), start: (title, script) => jobs.start(chat, title, script) }), ...jobs.tools(chat), ...others], skills, roblox, {
      host, claim, keep: (name, data) => images.save(name, data, !store.getSettings().keepScreenshots),
      maySend: () => { const r = guard.rule('pictures.send'); return r === 'allow' || r === 'off' ? r : 'ask'; },
      describer: async () => {
        const { provider, model } = store.getSettings();
        for (const p of providers.values()) {
          if (p.kind !== 'local') continue;
          const { models } = await p.status();
          const seer = models.filter((m) => m.caps.vision).sort((a, b) => Number(b.id === model && p.id === provider) - Number(a.id === model && p.id === provider) || (a.sizeGb ?? 99) - (b.sizeGb ?? 99))[0];
          if (seer) return async (image, question, signal) => ({ by: library.nameOf({ provider: p.id, model: seer.id }), text: await describePage(p, seer, (await images.data(image)).toString('base64'), question, signal) });
        }
        return undefined;
      },
    }, (list) => pictureTools(images, list), {
      documents: (chat) => documentTools(saver(backups), { chat, viewer, scans, attached: papers.shelf(() => store.docsOf(chat, true)), print: host.print && ((html, options, signal) => host.print!(html, options, signal)) }),
      files: () => organizerTools(moves, dataDir),
      pc: () => [...pcTools, folderOverview(dataDir)],
      'remote-control': remote,
      pawsteps: guide,
    }, (name) => extensions.tools(name),
  );
  const testPage = join(appDir, 'assets', 'browser-test.html');
  const finishTest = (id: string, test: SetupTest) => { store.saveTest(id, test); emit({ type: 'setup-test', id, test }); return test; };
  const setPermissions = (next: Partial<Permissions>) => { const permissions = store.savePermissions(next); emit({ type: 'permissions', permissions }); return permissions; };
  const fonts = new Fonts(join(dataDir, 'fonts'));
  const relays = new Map<string, RelayRequest>();
  const waits = new Map<string, SiteWait>();

  const emit = (e: CoreEvent) => {
    if (e.type === 'relay') relays.set(e.relay.taskId, e.relay);
    if (e.type === 'relay-closed') relays.delete(e.taskId);
    if (e.type === 'site-wait') waits.set(e.wait.taskId, e.wait);
    if (e.type === 'site-go') waits.delete(e.taskId);
    send(e);
  };
  // What the user typed, without attached files: those may come from anyone.
  const typed = (id: string) => store.getMessages(id).filter((m) => m.role === 'user').map((m) => m.content);
  // What was remembered when a task began counts for all of it, so its instructions stay the same.
  const recalled = new Map<string, string | undefined>();
  const memoryFor = (p: Provider, task: Task) => {
    const key = `${task.id} ${p.kind}`;
    if (!recalled.has(key)) {
      if (recalled.size > 50) recalled.clear();
      recalled.set(key, memories.prompt(typed(task.conversationId).slice(-3).map((x) => x.slice(0, 4000)).join('\n'), p.kind, typed(task.conversationId).at(-1) ?? ''));
    }
    return recalled.get(key);
  };
  const gloss = new Gloss({
    store, providers, emit, guard, changed, jobs: (id) => jobs.news(id),
    forget: (list) => { void images.forget(list).catch(() => {}); },
    pictures: (entries, sight) => images.forModel(entries, sight),
    trust: (script, reason) => { const { trusted } = store.getPermissions(); if (!trusted.some((t) => t.script === script)) setPermissions({ trusted: [...trusted, { script, reason, at: Date.now() }] }); },
    limits: () => store.getSettings().limits,
    lift: (id, answer) => workspace.lift(id, answer),
    files: (id, room) => workspace.contents(id, room),
    fuller: (id, entries, room) => {
      const docs = store.docsOf(id, true);
      const newest = entries.findLast((e) => e.entry.role === 'user' && e.entry.content !== withoutDocuments(e.entry.content));
      return !newest || !docs.length ? entries : entries.map((e) => (e === newest ? { ...e, entry: { ...e.entry, content: papers.fuller(e.entry.content, docs, room) } as typeof e.entry } : e));
    },
    reasoning: () => store.getSettings().reasoning,
    meter: monitor,
    async toolset(id, messages, depth, sight, taskId, lean) {
      const load = store.getSettings().systemPrompt;
      const set = await toolbox.for(id, messages, depth, sight, lean, load === 'none');
      set.tools = [...set.tools, ...memories.tools(id, taskId, () => typed(id).join('\n'), () => typed(id).at(-1) ?? '')];
      if (load !== 'full') return set;
      set.hint = memories.hint(taskId, typed(id).at(-1) ?? '');
      const others = (await library.statuses()).flatMap((s) => s.models.filter((m) => !m.lock).map((m) => `${m.label} (${s.kind === 'relay' || s.kind === 'website' ? 'website' : s.kind === 'cloud' ? `cloud, ${s.label}` : 'on this PC'})`));
      const files = workspace.note(id);
      if (files) set.notes.push(files);
      set.notes.push(`Models the user can switch to: ${others.slice(0, lean ? 8 : 40).join(', ')}`);
      return set;
    },
    modelName: (t) => library.nameOf(t),
    systemPrompt: (p, task, notes, lean) => {
      if (p.kind === 'website' && !sites.get(task.model)?.tools) return ''; // it gets the user's messages and nothing else
      const { customInstructions, systemPrompt: load } = store.getSettings();
      return prompts.system(p, library.nameOf(task), customInstructions, notes, { depth: task.depth, at: task.startedAt, memory: load === 'full' ? memoryFor(p, task) : undefined, lean, load });
    },
  });

  // Stops a message to a model the user's key can't use, before anything is sent or saved.
  const reachable = ({ provider, model }: Target) => {
    const p = providers.get(provider);
    if (provider === WEBSITE) lab();
    if (!p) throw new Error('The connection to this model was removed. Choose another model.');
    if (p === website) { const site = sites.get(model); if (!site) throw new Error('This website was removed. Choose another model.'); if (!site.url) throw new Error(NO_ADDRESS); }
    const lock = p.lockOf?.(model);
    if (lock) throw new Error(`${lock} Choose another model, or check it again in Settings, API keys.`);
  };
  // A task is never shown with a thinking mode its model doesn't have.
  const realDepth = async ({ provider, model }: Target, depth: Depth) => fitDepth(depth, await providers.get(provider)?.effortsOf?.(model) ?? []);

  const terms = new TermsBook({ get: () => store.getTerms(), save: (s) => store.saveTerms(s) });
  if (termsSite) void terms.look(termsSite).then((newer) => { if (newer && terms.state().due) send({ type: 'terms' }); }).catch(() => {}); // the app may have been closed meanwhile

  renew();

  const api: Async<Api> = {
    terms: () => terms.state(),
    acceptTerms: ({ updated }) => { const now = terms.accept(String(updated)); renew(); return now; },
    bootstrap: () => ({
      settings: store.getSettings(), permissions: store.getPermissions(), conversations: store.listConversations(),
      approvals: gloss.pendingApprovals(), relays: [...relays.values()].filter((r) => r.conversationId), working: working(), sites: experimental ? sites.list() : [], waits: [...waits.values()], experimental,
    }),
    jobs: ({ conversationId }) => jobs.list(conversationId),
    stopJob: ({ id }) => jobs.stop(String(id)),
    dismissJob: ({ id }) => jobs.dismiss(String(id)),
    async stopWork() { gloss.cancelAll(); await jobs.stopAll(); },
    conversations: ({ query }) => store.listConversations(query),
    messages: ({ conversationId }) => store.getMessages(conversationId),
    async send({ conversationId, replaces, text, images: pictures = [], files = [], docs: given = [], provider, model, depth }) {
      const clean = text.trim();
      const chat = conversationId ? store.getMessages(conversationId) : [];
      const at = replaces ? chat.findIndex((m) => m.id === replaces && m.role === 'user') : chat.length;
      if (at < 0) throw new Error('This message is not in the chat any more.');
      if (conversationId && gloss.isRunning(conversationId)) throw new Error('Cinderpanda is still working in this conversation.');
      const old = replaces ? chat[at] : undefined;
      if (old) ({ images: pictures = [], files = [], docs: given = [] } = old); // what was attached stays with the question
      if (!clean && !pictures.length && !files.length && !given.length) throw new Error('Write a message first.');
      const attached = pictures.slice(0, 10).map(({ id, name, mime, width, height }) => ({ id, name, mime, width, height }));
      for (const i of attached) await images.data(i).catch(() => { throw new Error(`The picture "${i.name}" is gone. Attach it again.`); });
      const parts = files.slice(0, 10).map((f) => ({ name: String(f.name).slice(0, 120), text: String(f.text).slice(0, 400_000) }));
      reachable({ provider, model });
      const own = isDepth(depth) ? depth : store.getSettings().autoDepth ? undefined : store.getSettings().depth;
      const before = own ? undefined : chat.slice(0, at).findLast((m) => m.task)?.task;
      const work = own ? undefined : gauge(clean, { files: parts.length + given.length, before: before?.auto ? before : undefined });
      const fitted = own ? await realDepth({ provider, model }, own) : fitAuto(work!, await providers.get(provider)?.effortsOf?.(model) ?? []);
      let id = conversationId;
      if (id && !store.getConversation(id)) throw new Error('This conversation no longer exists.');
      const docs = old ? given as DocRef[] : await papers.take(given, id ? store.docsOf(id) : []);
      if (!id) {
        id = randomUUID();
        const line = clean.split('\n')[0] || docs[0]?.name || parts[0]?.name || attached[0]?.name || 'New chat';
        store.createConversation({ id, provider, model, updatedAt: Date.now(), title: line.length > 60 ? line.slice(0, 59).trimEnd() + '…' : line });
      }
      workspace.newRequest(id);
      if (old) { relay.forget(id); website.forget(id); }
      void gloss.start(id, { text: clean, images: attached.length ? attached : undefined, files: parts.length ? parts : undefined, ...(docs.length ? { docs, docText: papers.message(docs) } : {}), replaces: old?.id, depth: fitted, ...(work ? { auto: true, work } : {}) }, provider, model);
      return { conversationId: id };
    },
    cancel: ({ taskId }) => { if (relay.stopTest(taskId)) emit({ type: 'relay-closed', taskId }); else gloss.cancel(taskId); },
    async resume({ taskId, target, depth }) {
      const t = target ?? store.getTask(taskId);
      if (t) reachable(t);
      void gloss.resume(taskId, target, isDepth(depth) ? t ? await realDepth(t, depth) : depth : undefined);
    },
    switchModel({ taskId, target }) {
      reachable(target);
      const t = store.getTask(taskId);
      // It may have ended just now. Then the choice counts for what comes next.
      if (t && !gloss.isRunning(t.conversationId)) store.setModel(t.conversationId, target.provider, target.model); else gloss.switchModel(taskId, target);
      emit({ type: 'conversations' });
    },
    useModel({ conversationId, target }) { reachable(target); store.setModel(conversationId, target.provider, target.model); emit({ type: 'conversations' }); },
    suggestModel({ taskId }) { const t = store.getTask(taskId); return t ? library.suggest(t, t.steps.some((s) => s.kind === 'image' && s.title.includes('only got the text')), t.state === 'FAILED' && /memory|could not be loaded|too long|too large|stopped responding|did not go on|could not run|limit/i.test(t.error ?? '')) : null; },
    decide: (d) => gloss.decide(d),
    relayReply: ({ taskId, text, manual }) => relay.reply(taskId, text, manual),
    relayPrompt: ({ taskId, fresh }) => relay.prompt(taskId, fresh),
    rename({ conversationId, title }) {
      if (title.trim()) store.renameConversation(conversationId, title.trim().slice(0, 120));
      emit({ type: 'conversations' });
    },
    showVersion({ messageId }) { const list = gloss.showVersion(String(messageId)); if (list[0]) { relay.forget(list[0].conversationId); website.forget(list[0].conversationId); } return list; },
    async remove({ conversationId }) {
      if (gloss.isRunning(conversationId)) throw new Error('Stop the task before deleting this conversation.');
      await jobs.stopAll(conversationId);
      await images.remove(store.imagesOf(conversationId));
      for (const d of viewer.list(conversationId)) viewer.close(d.id);
      await papers.remove(store.docsOf(conversationId));
      store.deleteConversation(conversationId);
      website.forget(conversationId);
      emit({ type: 'conversations' });
    },
    exportMarkdown({ conversationId }) {
      const c = store.getConversation(conversationId);
      if (!c) throw new Error('This conversation no longer exists.');
      const body = store.getMessages(conversationId).map((m) => {
        const steps = m.task?.steps.filter((s) => s.kind !== 'thinking').map((s) => `- ${s.title} (${s.status})`).join('\n');
        return [`## ${m.role === 'user' ? 'You' : `Cinderpanda${m.task ? ` (${library.nameOf(m.task)})` : ''}`}`, m.intro, steps, workspace.unfold(conversationId, m.content)].filter(Boolean).join('\n\n');
      });
      return { name: c.title.replace(/[<>:"/\\|?*\x00-\x1f…]/g, '').trim().slice(0, 60) || 'conversation', text: `# ${c.title}\n\n${body.join('\n\n')}\n` };
    },
    files: ({ conversationId }) => workspace.list(conversationId),
    addFile: ({ conversationId, name }) => workspace.add(conversationId, String(name)),
    saveFile: ({ id, text, base }) => workspace.save(id, String(text), base),
    undoFile: ({ id }) => workspace.undo(id),
    removeFile: ({ id }) => workspace.remove(id),
    documents: ({ conversationId }) => viewer.list(conversationId),
    documentPages: ({ id, pages, width }) => viewer.pictures(id, pages, width),
    closeDocument: ({ id }) => viewer.close(id),
    addDocument: ({ name, data, origin }) => papers.add(String(name), data, origin && String(origin)),
    async showAttached({ conversationId, id }) {
      const doc = store.docsOf(conversationId).find((d) => d.id === id && d.kind === 'pdf');
      const file = doc && papers.file(doc.id);
      if (!file) throw new Error('This document is not there any more.');
      await viewer.open(conversationId, file, undefined);
    },
    providers: () => library.statuses(),
    library: () => library.all(),
    lookUpModel: ({ model }) => library.lookUp(model),
    download: ({ model }) => library.download(model),
    cancelDownload: ({ model }) => library.cancel(model),
    async deleteModel({ model }) { await ollama.remove(model); send({ type: 'models' }); },
    async connections({ retry }) {
      return { connections: [await roblox.status(retry)], skills: skills.all().map(({ name, description, custom, on, text, connection, mark }) => ({ name, description, custom, on, connection, ...(custom ? { text, ...market.standing(name, mark), ...community.standing(name) } : {}) })) };
    },
    market() { renew(60_000); return marketInfo(); }, // opening it also looks for a newer list
    async installVoice({ model }) {
      await install(VOICE, 'extension', (got) => voice.install(model, got));
      return marketInfo();
    },
    cancelVoice() { voice.cancel(); },
    removeVoice({ model }) {
      voice.remove(model);
      return marketInfo();
    },
    async detectSpeech({ audio }) { if (!store.getSettings().voice.on) throw new Error('Voice input is switched off.'); return voice.detect(audio); },
    async writeSpeech({ audio, language }) { const { on, model } = store.getSettings().voice; if (!on) throw new Error('Voice input is switched off.'); return voice.write(model, audio, String(language)); },
    async installSkill({ name }) { await install(String(name), undefined, (got) => market.install(String(name), got)); return marketInfo(); },
    removeSkill({ name }) { market.remove(String(name)); return marketInfo(); },
    async installExtension({ name }) { await install(String(name), 'extension', (got) => extensions.install(String(name), got)); return marketInfo(); },
    async removeExtension({ name }) { await extensions.remove(String(name)); return marketInfo(); },
    useExtension({ name, on, accepted }) { extensions.use(String(name), on === true, accepted); return marketInfo(); },
    async loadPreview({ name, kind }) { await (kind === 'extension' ? extensions : market).picture(String(name)); return marketInfo(); },
    async checkRepo({ url, accepted }) { return { ...await community.check(url, accepted), market: marketInfo() }; },
    installUnverified({ id, accepted }) { community.install(String(id), accepted); return marketInfo(); },
    removeUnverified({ id }) { community.remove(String(id)); return marketInfo(); },
    useOwnSkill({ name, on, accepted }) {
      const skill = skills.all().find((s) => s.custom && s.name === name);
      if (on && skill?.connection === 'remote-control' && accepted !== true) throw new Error('This skill lets the AI control your PC. Read the warning and accept it first.');
      const { [name]: _old, ...rest } = store.getOwnSkills();
      store.saveOwnSkills(on && skill ? { ...rest, [name]: skill.mark } : rest);
    },
    async fonts() { const [installed, custom] = await Promise.all([fonts.installed(), fonts.custom()]); return { installed, custom }; },
    importFont: ({ path }) => fonts.add(path),
    fontData: ({ file }) => fonts.data(file),
    removeFont: ({ file }) => fonts.remove(file),
    setExperimental({ on, anyway }) {
      const { tasks, jobs: going } = working();
      if (!anyway && tasks.length + going.length) return { busy: true };
      // Without them, a new chat must not begin with a model that is no longer there.
      store.saveSettings({ experimental: on === true, ...(on !== true && store.getSettings().provider === WEBSITE ? { provider: DEFAULT_SETTINGS.provider, model: DEFAULT_SETTINGS.model } : {}) });
      return { busy: false };
    },
    sites: () => (experimental ? sites.list() : []),
    addSite: (p) => { lab(); return sites.add(p); },
    saveSite: ({ id, patch, accepted }) => { lab(); return sites.save(String(id), patch, accepted); },
    duplicateSite: ({ id, name }) => { lab(); return sites.duplicate(String(id), String(name ?? '')); },
    removeSite({ id }) {
      if (gloss.chats().some((c) => { const task = store.getMessages(c).findLast((m) => m.task)?.task; return task?.provider === WEBSITE && task.model === id; })) throw new Error('A task is still using this website. Stop it first.');
      sites.remove(String(id));
    },
    noteSite: ({ id, ...what }) => sites.note(String(id), what),
    siteLogo: ({ id }) => { lab(); return sites.logo(String(id)); },
    saveSiteLogo: ({ id, data }) => { lab(); return sites.setLogo(String(id), data); },
    saveSettings(patch) {
      const allowed = ['theme', 'provider', 'model', 'customInstructions', 'systemPrompt', 'depth', 'autoDepth', 'newChatDepth', 'limits', 'language', 'tour', 'appearance', 'typography', 'companion', 'fadeText', 'voice', 'roblox', 'keepScreenshots', 'browserWidth', 'reasoning', 'monitor', 'memory', 'closing', 'awake'] as const;
      const next = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k as any))) as Partial<Settings>;
      if ('systemPrompt' in next && !PROMPT_MODES.includes(next.systemPrompt!)) delete next.systemPrompt;
      if ('closing' in next && !CLOSING.includes(next.closing!)) delete next.closing;
      if ('awake' in next) next.awake = !!next.awake;
      if ('depth' in next && !isDepth(next.depth)) delete next.depth;
      if ('newChatDepth' in next && next.newChatDepth !== 'last' && !DEPTHS.includes(next.newChatDepth!)) delete next.newChatDepth;
      if (next.voice) {
        const got = voice.info().installed; // only what is here can be used
        const { on, model, language, sound } = { ...store.getSettings().voice, ...next.voice };
        next.voice = { on: !!on && got.length > 0, model: got.includes(model) ? model : got.at(-1) ?? 'small', language: (VOICE_LANGUAGES as readonly string[]).includes(language) ? language : 'auto', sound: !!sound };
      }
      if (next.limits) {
        const now = store.getSettings().limits;
        const rounds = Object.fromEntries(Object.entries({ ...now.rounds, ...next.limits.rounds }).filter(([d, n]) => isDepth(d) && d !== 'max' && Number.isFinite(Number(n))).map(([d, n]) => [d, Math.min(ROUNDS_RANGE[1], Math.max(ROUNDS_RANGE[0], Math.round(Number(n))))]));
        next.limits = Object.fromEntries(Object.entries(LIMIT_RANGE).map(([k, [min, max]]) => { const v = Math.round(Number(next.limits![k as keyof typeof now])); return [k, Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : now[k as keyof typeof now]]; })) as unknown as typeof now;
        next.limits.rounds = rounds;
      }
      if (next.memory) { const { on, auto, cloud: away, focus, never } = { ...store.getSettings().memory, ...next.memory }; next.memory = { on: !!on, auto: !!auto, cloud: !!away, focus: String(focus).slice(0, 500), never: String(never).slice(0, 500) }; recalled.clear(); }
      return store.saveSettings(next);
    },
    addImage: ({ name, data }) => images.save(name, data),
    keepImage: ({ image }) => images.keep(image),
    async imageData({ image }) { return new Uint8Array(await images.data(image)); },
    async savePermissions({ mode, rules, workspaces, trusted, accepted }) {
      const now = store.getPermissions();
      const next: Partial<Permissions> = {};
      if (mode && Object.hasOwn(MODES, mode)) next.mode = mode;
      if (rules) next.rules = Object.fromEntries(Object.entries(rules).filter(([op, rule]) => Object.hasOwn(OPS, op) && (['mode', 'ask', 'off'] as Rule[]).concat('always' in OPS[op as Op] ? [] : ['allow']).includes(rule!)));
      if (next.rules) {
        const unasked = newlyRisky(now.rules, next.rules).filter((op) => !accepted?.includes(op));
        if (unasked.length) throw new Error(`Read and accept the warning first: ${OPS[unasked[0]!].label}.`);
        // A choice from before a permission was split is written down for each part, so changing one part never changes another.
        for (const op of Object.keys(OPS) as Op[]) if (!now.rules[op] && !next.rules[op] && ruleOf(now.rules, op) !== ruleOf(next.rules, op)) next.rules[op] = ruleOf(now.rules, op);
      }
      if (workspaces) {
        next.workspaces = [];
        for (const w of workspaces.slice(0, 30)) {
          const path = await resolvePath(w.path);
          if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) { if (now.workspaces.some((x) => x.path === w.path)) next.workspaces.push({ path: w.path, write: !!w.write }); else throw new Error('That folder does not exist.'); continue; }
          if (isBroad(path) || isInside(path, dataDir) || isInside(dataDir, path)) throw new Error(`${path} is too broad. Choose the folder of one project.`);
          if (!next.workspaces.some((x) => x.path === path)) next.workspaces.push({ path, write: !!w.write });
        }
      }
      if (trusted) next.trusted = now.trusted.filter((t) => trusted.some((x) => x.script === t.script)); // scripts can only be taken off here
      return setPermissions(next);
    },
    audit: ({ only }) => store.audit(only),
    clearAudit: () => store.clearAudit(),
    guides: async () => ({ tests: store.getTests(), ocr: await ocrLanguages().catch(() => []) }),
    async testSetup({ id }) {
      if (id === 'roblox') return finishTest(id, await testRoblox(roblox));
      if (id === 'browser') return finishTest(id, await testBrowser(host, testPage));
      if (id === 'pictures') return finishTest(id, await testPictures(host, images, testPage));
      const provider = providers.get(id);
      if (!provider || provider.kind === 'relay' || provider.kind === 'website') throw new Error(`There is no test for ${id}.`);
      const { provider: p, model } = store.getSettings();
      return finishTest(id, await testLocal(provider, p === id ? model : undefined));
    },
    cloud: () => cloud.list(),
    connectCloud: (p) => cloud.connect(p),
    async removeCloud({ id }) { await cloud.remove(id); },
    refreshCloud: ({ id }) => cloud.refresh(id),
    showCloudModels: ({ id, shown }) => cloud.show(id, shown),
    addCloudModel: ({ id, model }) => cloud.addModel(id, model),
    checkCloudModel: ({ id, model }) => cloud.checkModel(id, model),
    chatUse({ conversationId }) {
      const out: ChatUse = {};
      for (const { provider, usage, use } of store.usesOf(conversationId)) {
        if (use) out.local = sumUse(out.local, use);
        // A task that changed models on the way: what wasn't counted on this PC was used elsewhere.
        const input = (usage?.input ?? 0) - (use?.input ?? 0);
        const output = (usage?.output ?? 0) - (use?.output ?? 0);
        if (input + output > 0 && (use || provider.startsWith('cloud-'))) out.cloud = { replies: (out.cloud?.replies ?? 0) + 1, input: (out.cloud?.input ?? 0) + input, output: (out.cloud?.output ?? 0) + output };
      }
      return out;
    },
    memories: () => memories.list(),
    saveMemory: (p) => memories.save(p),
    deleteMemory: ({ id }) => memories.remove(id),
    clearMemories: () => memories.clear(),
    startRelayTest({ site }) {
      const taskId = `test:${randomUUID()}`;
      const request = relay.test(site, taskId, (reply) => {
        finishTest(site, { at: Date.now(), ok: true, summary: 'A message went there and back.', checks: [{ label: `Your message reached ${request.siteName}`, ok: true }, { label: `Its reply came back to Cinderpanda: "${reply.slice(0, 80)}"`, ok: true }] });
        emit({ type: 'relay-closed', taskId });
      });
      emit({ type: 'relay', relay: { ...request, stepId: '' } });
      return { taskId };
    },
  };
  // Until the terms are accepted, only what the window needs to show itself. Stopping something always works.
  for (const name of Object.keys(api) as ApiMethod[]) {
    if (WITHOUT_TERMS.has(name)) continue;
    const run = api[name] as (p: never) => unknown;
    Object.assign(api, { [name]: (p: never) => { if (terms.state().due) throw new Error('Read and accept the terms first.'); return run(p); } });
  }
  return { api, gloss, store, jobs, async close() { closed = true; clearInterval(renewing); library.stopAll(); hands.end(); voice.close(); await Promise.all([gloss.shutdown(), jobs.shutdown()]); monitor.close(); await roblox.close(); await extensions.close(); store.close(); } };
}
