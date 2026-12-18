// The user's cloud connections: adding, checking and removing them. Their keys are not here. Each
// request asks the main process for its key, and nothing in this file writes one down.
import type { CloudConnection, CloudModel, NewConnection, Protocol } from '../../shared/cloud.ts';
import { cloudById } from '../../shared/cloud.ts';
import type { Host } from '../host.ts';
import type { Provider } from '../providers/types.ts';
import { rememberSecret } from '../redact.ts';
import type { Store } from '../store.ts';
import { discover, firstChoice, openModelEfforts } from './models.ts';
import { checkBase, CloudError } from './net.ts';
import { CloudSource } from './provider.ts';

const PROTOCOLS: Protocol[] = ['chat', 'responses', 'anthropic'];
const ID = /^cloud-[\w-]{8,60}$/;

export class Connections {
  private store: Store; private host: Host; private providers: Map<string, Provider>; private changed: () => void;
  constructor(store: Store, host: Host, providers: Map<string, Provider>, changed: () => void) {
    this.store = store; this.host = host; this.providers = providers; this.changed = changed;
    // Asking for the keys now lets Ember recognise them in files and pages from the first task on.
    for (const c of store.getConnections()) { this.register(c.id); void this.key(c).catch(() => {}); }
  }

  list(): CloudConnection[] { return this.store.getConnections(); }
  get(id: string): CloudConnection {
    const c = this.list().find((x) => x.id === id);
    if (!c) throw new Error('This connection was removed.');
    return c;
  }
  private save(c: CloudConnection) {
    const all = this.list();
    const at = all.findIndex((x) => x.id === c.id);
    this.store.saveConnections(at < 0 ? [...all, c] : all.with(at, c));
    this.changed();
    return c;
  }
  private register(id: string) { this.providers.set(id, new CloudSource({ get: () => this.get(id), key: () => this.key(this.get(id)), learn: (model, efforts) => this.learn(id, model, efforts) })); }

  private async key(c: CloudConnection, slot = c.id): Promise<string> {
    if (!c.ending && slot === c.id) return ''; // a server of the user's own that needs no key
    const key = await this.host.key(slot);
    rememberSecret(key); // from now on it is taken out of everything a model or the window gets to see
    return key;
  }

  // Called by the main process after it put the key into `slot`. Nothing is saved unless the
  // provider accepted the key, so a typing mistake never replaces a key that works.
  async connect(p: NewConnection & { id: string; slot?: string; ending: string }): Promise<CloudConnection> {
    if (!ID.test(p.id)) throw new Error('Not allowed');
    const known = cloudById(p.provider);
    const old = this.list().find((c) => c.id === p.id);
    if (!known && p.provider !== 'custom') throw new Error('Ember does not know this provider.');
    const c: CloudConnection = old ? { ...old, ending: p.ending } : {
      id: p.id, provider: p.provider, label: (known?.label ?? p.label?.trim() ?? '').slice(0, 60) || 'Own server', base: known?.base ?? String(p.base ?? '').trim().replace(/\/+$/, ''),
      protocol: known?.protocol ?? (PROTOCOLS.includes(p.protocol!) ? p.protocol! : 'chat'), local: !known && !!p.local, ending: p.ending, addedAt: Date.now(), models: [], shown: [],
    };
    checkBase(c.base, c.local);
    if (!old) c.label = this.unused(c.label);
    const key = p.slot ? await this.key(c, p.slot) : '';
    const next = await this.look(c, key);
    if (!old) this.register(c.id);
    return this.save(next);
  }
  private unused(label: string) { const names = this.list().map((c) => c.label); let name = label; for (let n = 2; names.includes(name); n++) name = `${label} ${n}`; return name; }

  private async look(c: CloudConnection, key: string): Promise<CloudConnection> {
    let models: CloudModel[];
    try { models = await discover(c, key); } catch (e) {
      // Some servers work but have no list. Their models are then added by name.
      if (c.provider === 'custom' && (e as CloudError).status === 404) return { ...c, checkedAt: Date.now(), ok: undefined, detail: 'This server has no list of models. Add a model by its name.' };
      throw e;
    }
    const before = new Map(c.models.map((m) => [m.id, m]));
    const own = c.models.filter((m) => c.shown.includes(m.id) && !models.some((x) => x.id === m.id) && m.created === -1); // added by hand
    // What was learned from a refused request is worth more than an estimate from the name.
    models = [...models.map((m) => { const b = before.get(m.id); return b?.learned && !m.sure ? { ...m, efforts: b.efforts, learned: true } : m; }), ...own];
    const shown = c.shown.filter((id) => models.some((m) => m.id === id));
    return { ...c, models, shown: shown.length ? shown : firstChoice(c, models), checkedAt: Date.now(), ok: models.length > 0, detail: models.length ? 'Connected' : 'The key works, but it has no chat model.' };
  }

  async refresh(id: string): Promise<CloudConnection> {
    const c = this.get(id);
    try { return this.save(await this.look(c, await this.key(c))); } catch (e) {
      const { status } = e as CloudError;
      this.save({ ...this.get(id), checkedAt: Date.now(), ok: status === 401 || status === 403 ? false : c.ok, detail: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }
  async remove(id: string) {
    this.store.saveConnections(this.list().filter((c) => c.id !== id));
    this.providers.delete(id);
    this.changed();
  }
  show(id: string, shown: string[]): CloudConnection {
    const c = this.get(id);
    return this.save({ ...c, shown: [...new Set(shown)].filter((m) => c.models.some((x) => x.id === m)).slice(0, 40) });
  }
  addModel(id: string, name: string): CloudConnection {
    const c = this.get(id);
    const model = name.trim();
    if (!/^[\w./:@+-]{1,150}$/.test(model)) throw new Error('That is not a model name. Copy it from the provider\'s website.');
    if (c.models.some((m) => m.id === model)) return this.show(id, [...c.shown, model]);
    return this.save({ ...c, models: [{ id: model, label: model, tools: true, vision: false, efforts: openModelEfforts(model, c.provider), sure: false, created: -1 }, ...c.models], shown: [...c.shown, model] });
  }
  private learn(id: string, model: string, efforts: CloudModel['efforts']) {
    const c = this.get(id);
    this.save({ ...c, models: c.models.map((m) => (m.id === model ? { ...m, efforts, learned: true } : m)) });
  }
}
