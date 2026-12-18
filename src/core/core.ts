import { randomUUID } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MODES, OPS, type Op, type Permissions, type Rule } from '../shared/permissions.ts';
import type { Api, CoreEvent, RelayRequest, Settings, SetupTest } from '../shared/types.ts';
import { Fonts } from './fonts.ts';
import { Gloss } from './gloss.ts';
import { Guard } from './guard/guard.ts';
import type { Host } from './host.ts';
import { Images, ocrLanguages } from './images.ts';
import { RobloxStudio } from './mcp/roblox.ts';
import { Library } from './models/library.ts';
import { Prompts } from './prompts.ts';
import { OllamaProvider } from './providers/ollama.ts';
import { LOCAL_RUNTIMES, OpenAiLocalProvider } from './providers/openai-local.ts';
import { RelayProvider } from './providers/relay.ts';
import type { Provider } from './providers/types.ts';
import { testBrowser, testLocal, testPictures, testRoblox } from './setup.ts';
import { Skills } from './skills.ts';
import { Store } from './store.ts';
import { Toolbox } from './toolbox.ts';
import { clipboardTools } from './tools/clipboard.ts';
import { fileTools } from './tools/files.ts';
import { isBroad, isInside, resolvePath } from './tools/paths.ts';
import { runPowershellTool } from './tools/powershell.ts';
import { systemTools } from './tools/system.ts';
import { ToolError } from './tools/types.ts';

type Async<T> = { [K in keyof T]: T[K] extends (...a: infer A) => infer R ? (...a: A) => R | Promise<R> : never };

export interface CoreOptions { dataDir: string; promptsDir: string; skillsDir: string; appDir: string; host: Host; emit(e: CoreEvent): void; ollamaUrl?: string; roblox?: RobloxStudio }

export function createCore({ dataDir, promptsDir, skillsDir, appDir, host, emit: send, ollamaUrl, roblox: given }: CoreOptions) {
  mkdirSync(dataDir, { recursive: true });
  const store = new Store(join(dataDir, 'ember.db'));
  store.markInterrupted();
  const prompts = new Prompts(promptsDir);
  const relay = new RelayProvider(prompts.relayProtocol());
  const ollama = new OllamaProvider(ollamaUrl);
  const providers = new Map<string, Provider>([ollama, ...LOCAL_RUNTIMES.map((r) => new OpenAiLocalProvider(r)), relay].map((p) => [p.id, p]));
  const library = new Library(providers, ollama, (download, done) => { send({ type: 'download', download, done }); if (done) send({ type: 'models' }); });
  const images = new Images(join(dataDir, 'images'));
  // The guard can only read the settings. Nothing that belongs to a tool gets a way to write them.
  const guard = new Guard(() => store.getPermissions(), { dataDir, appDir });
  const keep = (name: string, data: Uint8Array) => images.save(name, data);
  const roblox = given ?? new RobloxStudio({ enabled: () => store.getSettings().roblox, keep });
  if (store.getSettings().roblox) void roblox.status(); // joins in the background, so the first question finds it ready
  const skills = new Skills(skillsDir, join(dataDir, 'skills'));
  let browsing = ''; // the chat that steers the browser
  const claim = (id: string) => {
    if (browsing !== id && gloss.isRunning(browsing)) throw new ToolError('Another chat is using the browser right now. Wait until it is done.');
    browsing = id;
  };
  const toolbox = new Toolbox(
    [...systemTools, ...fileTools(join(dataDir, 'backups')), runPowershellTool, ...clipboardTools(host, () => guard.rule('clipboard.read') !== 'off')], skills, roblox, { host, keep, claim },
  );
  const testPage = join(appDir, 'assets', 'browser-test.html');
  const finishTest = (id: string, test: SetupTest) => { store.saveTest(id, test); emit({ type: 'setup-test', id, test }); return test; };
  const setPermissions = (next: Partial<Permissions>) => { const permissions = store.savePermissions(next); emit({ type: 'permissions', permissions }); return permissions; };
  const fonts = new Fonts(join(dataDir, 'fonts'));
  const relays = new Map<string, RelayRequest>();

  const emit = (e: CoreEvent) => {
    if (e.type === 'relay') relays.set(e.relay.taskId, e.relay);
    if (e.type === 'relay-closed') relays.delete(e.taskId);
    send(e);
  };
  const gloss = new Gloss({
    store, providers, emit, guard,
    pictures: (entries, sight) => images.forModel(entries, sight),
    trust: (script, reason) => { const { trusted } = store.getPermissions(); if (!trusted.some((t) => t.script === script)) setPermissions({ trusted: [...trusted, { script, reason, at: Date.now() }] }); },
    async toolset(id, messages) {
      const set = await toolbox.for(id, messages);
      const others = (await library.statuses()).flatMap((s) => s.models.map((m) => `${m.label} (${s.kind === 'relay' ? 'website' : 'on this PC'})`));
      set.notes.push(`Models the user can switch to: ${others.join(', ')}`);
      return set;
    },
    modelName: (t) => library.nameOf(t),
    systemPrompt: (p, model, notes) => prompts.system(p, library.nameOf({ provider: p.id, model }), store.getSettings().customInstructions, notes),
  });

  const api: Async<Api> = {
    bootstrap: () => ({
      settings: store.getSettings(), permissions: store.getPermissions(), conversations: store.listConversations(),
      approvals: gloss.pendingApprovals(), relays: [...relays.values()].filter((r) => r.conversationId),
    }),
    conversations: ({ query }) => store.listConversations(query),
    messages: ({ conversationId }) => store.getMessages(conversationId),
    async send({ conversationId, text, images: pictures = [], files = [], provider, model }) {
      const clean = text.trim();
      if (!clean && !pictures.length && !files.length) throw new Error('Write a message first.');
      const attached = pictures.slice(0, 10).map(({ id, name, mime, width, height }) => ({ id, name, mime, width, height }));
      for (const i of attached) await images.data(i).catch(() => { throw new Error(`The picture "${i.name}" is gone. Attach it again.`); });
      const parts = files.slice(0, 10).map((f) => ({ name: String(f.name).slice(0, 120), text: String(f.text).slice(0, 400_000) }));
      if (!providers.has(provider)) throw new Error(`Unknown model source: ${provider}`);
      let id = conversationId;
      if (id && !store.getConversation(id)) throw new Error('This conversation no longer exists.');
      if (!id) {
        id = randomUUID();
        const line = clean.split('\n')[0] || parts[0]?.name || attached[0]?.name || 'New chat';
        store.createConversation({ id, provider, model, updatedAt: Date.now(), title: line.length > 60 ? line.slice(0, 59).trimEnd() + '…' : line });
      }
      void gloss.start(id, { text: clean, images: attached.length ? attached : undefined, files: parts.length ? parts : undefined }, provider, model);
      return { conversationId: id };
    },
    cancel: ({ taskId }) => { if (relay.stopTest(taskId)) emit({ type: 'relay-closed', taskId }); else gloss.cancel(taskId); },
    resume: ({ taskId, target }) => { void gloss.resume(taskId, target); },
    switchModel: ({ taskId, target }) => gloss.switchModel(taskId, target),
    suggestModel({ taskId }) { const t = store.getTask(taskId); return t ? library.suggest(t, t.steps.some((s) => s.kind === 'image' && s.title.includes('only got the text'))) : null; },
    decide: (d) => gloss.decide(d),
    relayReply: ({ taskId, text, manual }) => relay.reply(taskId, text, manual),
    relayPrompt: ({ taskId, fresh }) => relay.prompt(taskId, fresh),
    rename({ conversationId, title }) {
      if (title.trim()) store.renameConversation(conversationId, title.trim().slice(0, 120));
      emit({ type: 'conversations' });
    },
    async remove({ conversationId }) {
      if (gloss.isRunning(conversationId)) throw new Error('Stop the task before deleting this conversation.');
      await images.remove(store.imagesOf(conversationId));
      store.deleteConversation(conversationId);
      emit({ type: 'conversations' });
    },
    exportMarkdown({ conversationId }) {
      const c = store.getConversation(conversationId);
      if (!c) throw new Error('This conversation no longer exists.');
      const body = store.getMessages(conversationId).map((m) => {
        const steps = m.task?.steps.filter((s) => s.kind !== 'thinking').map((s) => `- ${s.title} (${s.status})`).join('\n');
        return [`## ${m.role === 'user' ? 'You' : `Ember${m.task ? ` (${library.nameOf(m.task)})` : ''}`}`, m.intro, steps, m.content].filter(Boolean).join('\n\n');
      });
      return { name: c.title.replace(/[<>:"/\\|?*\x00-\x1f…]/g, '').trim().slice(0, 60) || 'conversation', text: `# ${c.title}\n\n${body.join('\n\n')}\n` };
    },
    providers: () => library.statuses(),
    library: () => library.all(),
    download: ({ model }) => library.download(model),
    cancelDownload: ({ model }) => library.cancel(model),
    async deleteModel({ model }) { await ollama.remove(model); send({ type: 'models' }); },
    async connections({ retry }) {
      return { connections: [await roblox.status(retry)], skills: skills.all().map(({ name, description, custom, connection }) => ({ name, description, custom, connection })) };
    },
    async fonts() { const [installed, custom] = await Promise.all([fonts.installed(), fonts.custom()]); return { installed, custom }; },
    importFont: ({ path }) => fonts.add(path),
    fontData: ({ file }) => fonts.data(file),
    removeFont: ({ file }) => fonts.remove(file),
    saveSettings(patch) {
      const allowed = ['theme', 'provider', 'model', 'customInstructions', 'localThinking', 'appearance', 'typography', 'companion', 'roblox', 'browserWidth'] as const;
      return store.saveSettings(Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k as any))) as Partial<Settings>);
    },
    addImage: ({ name, data }) => images.save(name, data),
    async imageData({ image }) { return new Uint8Array(await images.data(image)); },
    async savePermissions({ mode, rules, workspaces, trusted }) {
      const now = store.getPermissions();
      const next: Partial<Permissions> = {};
      if (mode && Object.hasOwn(MODES, mode)) next.mode = mode;
      if (rules) next.rules = Object.fromEntries(Object.entries(rules).filter(([op, rule]) => Object.hasOwn(OPS, op) && (['mode', 'ask', 'off'] as Rule[]).concat('always' in OPS[op as Op] ? [] : ['allow']).includes(rule!)));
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
      if (!provider || provider.kind !== 'local') throw new Error(`There is no test for ${id}.`);
      const { provider: p, model } = store.getSettings();
      return finishTest(id, await testLocal(provider, p === id ? model : undefined));
    },
    startRelayTest({ site }) {
      const taskId = `test:${randomUUID()}`;
      const request = relay.test(site, taskId, (reply) => {
        finishTest(site, { at: Date.now(), ok: true, summary: 'A message went there and back.', checks: [{ label: `Your message reached ${request.siteName}`, ok: true }, { label: `Its reply came back to Ember: "${reply.slice(0, 80)}"`, ok: true }] });
        emit({ type: 'relay-closed', taskId });
      });
      emit({ type: 'relay', relay: { ...request, stepId: '' } });
      return { taskId };
    },
  };
  return { api, gloss, store, async close() { library.stopAll(); await gloss.shutdown(); await roblox.close(); store.close(); } };
}
