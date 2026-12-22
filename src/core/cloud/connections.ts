// The user's cloud connections: adding, checking and removing them. Their keys are not here. Each
// request asks the main process for its key, and nothing in this file writes one down.
import type { Access, CloudConnection, CloudModel, NewConnection, Protocol } from '../../shared/cloud.ts';
import { cloudById, knowsItself, lockText } from '../../shared/cloud.ts';
import type { Host } from '../host.ts';
import type { Provider } from '../providers/types.ts';
import { rememberSecret } from '../redact.ts';
import type { Store } from '../store.ts';
import { account, applyAccount, AT_ONCE, MOST_CHECKS, probe, tierFrom, type Probe } from './access.ts';
import { discover, firstChoice, openModelEfforts } from './models.ts';
import { checkBase, CloudError } from './net.ts';
import { CloudSource } from './provider.ts';

const PROTOCOLS: Protocol[] = ['chat', 'responses', 'anthropic'];
const ID = /^cloud-[\w-]{8,60}$/;

export class Connections {
  private store: Store; private host: Host; private providers: Map<string, Provider>; private changed: () => void;
  constructor(store: Store, host: Host, providers: Map<string, Provider>, changed: () => void) {
    this.store = store; this.host = host; this.providers = providers; this.changed = changed;
    // Asking for the keys now lets Cinderpanda recognise them in files and pages from the first task on.
    for (const c of store.getConnections()) { this.register(c.id); void this.key(c).catch(() => {}); }
  }

  private checking = new Map<string, Promise<void>>(); // connections whose models are being tried out

  list(): CloudConnection[] { return this.store.getConnections().map((c) => (this.checking.has(c.id) ? { ...c, checking: true } : c)); }
  get(id: string): CloudConnection {
    const c = this.list().find((x) => x.id === id);
    if (!c) throw new Error('This connection was removed.');
    return c;
  }
  private save({ checking: _now, ...c }: CloudConnection) {
    const all = this.store.getConnections();
    const at = all.findIndex((x) => x.id === c.id);
    this.store.saveConnections(at < 0 ? [...all, c] : all.with(at, c));
    this.changed();
    return c;
  }
  private register(id: string) { this.providers.set(id, new CloudSource({ get: () => this.get(id), key: () => this.key(this.get(id)), learn: (model, efforts) => this.learn(id, model, { efforts, learned: true }), access: (model, access) => this.learn(id, model, { access }), limit: (model, perMinute) => this.learn(id, model, { perMinute }) })); }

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
    if (!known && p.provider !== 'custom') throw new Error('Cinderpanda does not know this provider.');
    const c: CloudConnection = old ? { ...old, ending: p.ending } : {
      id: p.id, provider: p.provider, label: (known?.label ?? p.label?.trim() ?? '').slice(0, 60) || 'Own server', base: known?.base ?? String(p.base ?? '').trim().replace(/\/+$/, ''),
      protocol: known?.protocol ?? (PROTOCOLS.includes(p.protocol!) ? p.protocol! : 'chat'), local: !known && !!p.local, ending: p.ending, addedAt: Date.now(), models: [], shown: [],
    };
    checkBase(c.base, c.local);
    if (!old) c.label = this.unused(c.label);
    const key = p.slot ? await this.key(c, p.slot) : '';
    // Another key may have other rights, so nothing known about the old one counts any more.
    const next = await this.look({ ...c, tier: undefined, models: c.models.map(({ access: _old, perMinute: _its, ...m }) => m) }, key);
    if (!old) this.register(c.id);
    this.save(next);
    this.check(next.id, key, next.shown, !old);
    return this.get(next.id);
  }

  // Tries out which models the key may use, in the background. `fill`: the menu was filled by Cinderpanda,
  // so models that turn out to be locked get company from others, up to the limit of one go.
  private check(id: string, key: string, wanted: string[], fill = false) {
    const c = this.get(id);
    if (knowsItself(c.provider) || c.local || this.checking.has(id) || !wanted.length) return;
    const job = this.tryOut(id, key, wanted, fill).catch(() => {}).finally(() => { this.checking.delete(id); this.changed(); });
    this.checking.set(id, job);
    this.changed();
  }
  private async tryOut(id: string, key: string, wanted: string[], fill: boolean) {
    const c = this.get(id);
    const results: [string, Probe][] = [];
    const queue = wanted.slice(0, MOST_CHECKS);
    const spare = fill ? firstChoice(c, c.models, MOST_CHECKS).filter((m) => !queue.includes(m)) : [];
    const target = queue.length;
    while (queue.length && results.length < MOST_CHECKS) {
      const some = queue.splice(0, AT_ONCE);
      const got = await Promise.all(some.map(async (m): Promise<[string, Probe]> => [m, await probe(c, key, m)]));
      results.push(...got);
      if (got.some(([, r]) => r.failed?.status === 401)) break; // the key itself is the problem
      if (got.every(([, r]) => r.failed && !r.failed.status)) break; // no connection
      const open = results.filter(([, r]) => r.access?.open).length;
      if (!queue.length && open < target) queue.push(...spare.splice(0, Math.min(target - open, MOST_CHECKS - results.length)));
    }
    const now = this.store.getConnections().find((x) => x.id === id);
    if (!now) return; // removed meanwhile
    const found = new Map(results);
    const models = now.models.map((m) => { const r = found.get(m.id); return r?.access ? { ...m, access: r.access, perMinute: r.perMinute ?? m.perMinute } : m; });
    const extra = results.filter(([m, r]) => r.access?.open && !now.shown.includes(m) && !wanted.includes(m)).map(([m]) => m);
    const tier = tierFrom(now, results);
    this.save({ ...now, models, shown: [...now.shown, ...extra], tier: now.tier && tier.level === 'unknown' ? now.tier : tier });
  }
  // For tests, and for a check the user asked for and waits for.
  async settled(id: string) { await this.checking.get(id); }
  async checkModel(id: string, model: string): Promise<CloudConnection> {
    await this.settled(id);
    const c = this.get(id);
    const key = await this.key(c);
    if (knowsItself(c.provider)) { await this.refresh(id); return this.get(id); }
    const r = await probe(c, key, model);
    if (r.failed && !r.access) throw r.failed;
    this.learn(id, model, { access: r.access });
    return this.get(id);
  }
  // Why a model can't be used with this key. Undefined when nothing is in the way.
  lockOf(id: string, model: string): string | undefined {
    const c = this.store.getConnections().find((x) => x.id === id);
    const a = c?.models.find((m) => m.id === model)?.access;
    return c && a && !a.open ? lockText(a.kind ?? 'gone', c.label) : undefined;
  }
  private unused(label: string) { const names = this.list().map((c) => c.label); let name = label; for (let n = 2; names.includes(name); n++) name = `${label} ${n}`; return name; }

  private async look(c: CloudConnection, key: string): Promise<CloudConnection> {
    let models: CloudModel[];
    try { models = await discover(c, key); } catch (e) {
      // Some servers work but have no list. Their models are then added by name.
      if (['custom', 'qwen'].includes(c.provider) && (e as CloudError).status === 404) return { ...c, checkedAt: Date.now(), ok: undefined, detail: 'This server has no list of models. Add a model by its name.' };
      throw e;
    }
    const mine = await account(c, key);
    const before = new Map(c.models.map((m) => [m.id, m]));
    const own = c.models.filter((m) => c.shown.includes(m.id) && !models.some((x) => x.id === m.id) && m.created === -1); // added by hand
    // What was learned from a refused request is worth more than an estimate from the name.
    models = [...models.map((m) => { const b = before.get(m.id); return { ...m, perMinute: b?.perMinute, access: m.access ?? (knowsItself(c.provider) ? undefined : b?.access), ...(b?.learned && !m.sure ? { efforts: b.efforts, learned: true } : {}) }; }), ...own];
    if (knowsItself(c.provider)) models = applyAccount(c, mine, models);
    const shown = c.shown.filter((id) => models.some((m) => m.id === id));
    return { ...c, models, tier: mine?.tier ?? c.tier, shown: shown.length ? shown : firstChoice(c, models), checkedAt: Date.now(), ok: models.length > 0, detail: models.length ? 'Connected' : 'The key works, but it has no chat model.' };
  }

  async refresh(id: string): Promise<CloudConnection> {
    const c = this.get(id);
    await this.settled(id);
    try {
      const key = await this.key(c);
      const next = this.save(await this.look(this.get(id), key));
      // Models never tried come first, then the ones tried longest ago.
      const age = new Map(next.models.map((m) => [m.id, m.access?.at ?? 0]));
      this.check(id, key, [...next.shown].sort((a, b) => age.get(a)! - age.get(b)!));
      return this.get(id);
    } catch (e) {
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
    const next = this.save({ ...c, shown: [...new Set(shown)].filter((m) => c.models.some((x) => x.id === m)).slice(0, 40) });
    const fresh = next.shown.filter((m) => !c.shown.includes(m) && !next.models.find((x) => x.id === m)!.access);
    if (fresh.length) void this.key(next).then((key) => this.check(id, key, fresh)).catch(() => {});
    return next;
  }
  addModel(id: string, name: string): CloudConnection {
    const c = this.get(id);
    const model = name.trim();
    if (!/^[\w./:@+-]{1,150}$/.test(model)) throw new Error('That is not a model name. Copy it from the provider\'s website.');
    if (c.models.some((m) => m.id === model)) return this.show(id, [...c.shown, model]);
    this.save({ ...c, models: [{ id: model, label: model, tools: true, vision: false, efforts: openModelEfforts(model, c.provider), sure: false, created: -1 }, ...c.models] });
    return this.show(id, [...c.shown, model]);
  }
  private learn(id: string, model: string, patch: { efforts?: CloudModel['efforts']; learned?: boolean; access?: Access; perMinute?: number }) {
    const c = this.get(id);
    this.save({ ...c, models: c.models.map((m) => (m.id === model ? { ...m, ...patch } : m)) });
  }
}
