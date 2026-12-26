// Everything the model browser shows, built from what is really installed plus the catalog.
import type { Caps, Category, Download, ModelCard, ModelLibrary, ProviderStatus, Target } from '../../shared/types.ts';
import type { OllamaProvider } from '../providers/ollama.ts';
import type { Provider } from '../providers/types.ts';
import { CATALOG, SITE_NOTES } from './catalog.ts';
import { fitOf, hardware } from './hardware.ts';
import { lookUp } from './registry.ts';
import { safetyOf } from './safety.ts';

const FIT_ORDER = { good: 0, tight: 1, slow: 2, no: 3 };

export class Library {
  private downloads = new Map<string, { info: Download; abort: AbortController }>();
  private providers: Map<string, Provider>;
  private ollama: OllamaProvider;
  private emit: (d: Download, done: boolean) => void;
  private names = new Map<string, string>();
  private find: typeof lookUp;
  constructor(providers: Map<string, Provider>, ollama: OllamaProvider, emit: (d: Download, done: boolean) => void, find = lookUp) {
    this.providers = providers; this.ollama = ollama; this.emit = emit; this.find = find;
    for (const c of CATALOG) this.names.set(`ollama/${c.model}`, c.label);
  }

  nameOf({ provider, model }: Target) { return this.providers.get(provider)?.nameOf?.(model) ?? this.names.get(`${provider}/${model}`) ?? (provider === 'website' ? 'AI website' : model); }

  async statuses(): Promise<ProviderStatus[]> {
    const list = await Promise.all([...this.providers.values()].map((p) => p.status()));
    for (const s of list) {
      for (const m of s.models) {
        m.label = CATALOG.find((c) => s.id === 'ollama' && c.model === m.id)?.label ?? m.label;
        this.names.set(`${s.id}/${m.id}`, m.label);
      }
    }
    return list;
  }

  async all(): Promise<ModelLibrary> {
    const [runtimes, hw, care] = await Promise.all([this.statuses(), hardware(), this.ollama.care()]);
    const cards: ModelCard[] = [];
    for (const s of runtimes) {
      for (const m of s.models) {
        const base = { provider: s.id, model: m.id, label: m.label, runtime: s.label, ready: !m.lock, lock: m.lock, reasoning: m.reasoning, downloadable: false, safety: safetyOf(s.kind, s.id, s.label, m.id, care) };
        if (s.kind === 'relay') {
          const n = SITE_NOTES[m.id];
          cards.push({ ...base, maker: n.maker, categories: ['cloud', ...n.categories], caps: m.caps, strengths: n.strengths, limits: 'You paste and copy each round yourself, and what you paste goes to that website. The site decides which model answers.' });
          continue;
        }
        if (s.kind === 'website') {
          cards.push({ ...base, ready: !m.setup, maker: '', categories: ['cloud', 'general'], caps: m.caps, strengths: 'Chatting with the AI on a website you added, without leaving Cinderpanda.', limits: m.caps.tools ? 'It asks for tools in its messages, and your permissions decide about each one. What Cinderpanda reads for it is sent to that website.' : 'It only chats: it can\'t use Cinderpanda\'s tools. It gets your messages, but not Cinderpanda\'s persona, your instructions or what Cinderpanda remembers.' });
          continue;
        }
        if (s.kind === 'cloud') {
          const [maker, rest] = m.id.includes('/') ? m.id.split('/') : [s.label, ''];
          cards.push({ ...base, maker: rest ? maker : s.label, categories: ['cloud', ...(m.caps.thinking ? ['reasoning' as const] : []), 'general'], caps: m.caps, efforts: m.efforts, context: m.context, free: m.free, price: m.price, strengths: `Runs at ${s.label}, with your own key.`, limits: `What you write, and what Cinderpanda reads for you, is sent to ${s.label}.${m.free ? ' Free models have daily limits.' : ' Your account there pays for it.'}` });
          continue;
        }
        const known = s.id === 'ollama' ? CATALOG.find((c) => c.model === m.id) : undefined;
        cards.push({
          ...base, maker: known?.maker ?? '', params: known?.params ?? m.params, quant: m.quant ?? known?.quant, sizeGb: m.sizeGb ?? known?.sizeGb, context: m.context ?? known?.context, caps: m.caps, efforts: m.efforts,
          categories: ['local', ...(known?.categories ?? guess(m.caps, m.sizeGb))], tested: known?.tested,
          strengths: known?.strengths ?? 'You added this one yourself, so Cinderpanda has no notes about it.', limits: known?.limits ?? (m.caps.tools ? 'Not known.' : 'Cannot use tools.'),
          fit: m.sizeGb ? fitOf(m.sizeGb, hw) : undefined,
        });
      }
    }
    const ollama = runtimes.find((r) => r.id === 'ollama');
    for (const c of CATALOG) {
      if (cards.some((x) => x.provider === 'ollama' && x.model === c.model)) continue;
      cards.push({ ...c, provider: 'ollama', runtime: 'Ollama', ready: false, downloadable: !!ollama?.installed, categories: ['local', ...c.categories], fit: fitOf(c.sizeGb, hw), safety: safetyOf('local', 'ollama', 'Ollama', c.model, care) });
    }
    return { cards, runtimes, hardware: hw, downloads: [...this.downloads.values()].map((d) => d.info) };
  }

  download(model: string) {
    const name = model.trim();
    if (this.downloads.has(name)) return;
    const abort = new AbortController();
    const info: Download = { model: name, status: 'Starting' };
    this.downloads.set(name, { info, abort });
    let sent = 0;
    this.emit({ ...info }, false);
    // A name the user typed is looked up first, so a cloud model or a strange server is never reached.
    const checked = CATALOG.some((c) => c.model === name) ? Promise.resolve() : this.find(name);
    void checked.then(() => this.ollama.pull(name, abort.signal, (status, percent) => {
      Object.assign(info, { status, percent });
      if (Date.now() - sent < 250) return;
      sent = Date.now();
      this.emit({ ...info }, false);
    })).then(() => {}, (err) => { if (!abort.signal.aborted) info.error = err instanceof Error ? err.message : String(err); })
      .finally(() => { this.downloads.delete(name); this.emit({ ...info }, true); });
  }
  lookUp(model: string) { return this.find(model); }
  cancel(model: string) { this.downloads.get(model)?.abort.abort(); }
  stopAll() { for (const d of this.downloads.values()) d.abort.abort(); }

  // A better connected model for a task that went wrong: the strongest local one that fits and can
  // use tools, otherwise a website.
  async suggest(current: Target, pictures = false, heavy = false): Promise<{ target: Target; label: string; why: string } | null> {
    const { cards } = await this.all();
    const now = cards.find((c) => c.provider === current.provider && c.model === current.model);
    if (pictures) {
      const sees = cards.filter((c) => c.ready && c.caps.vision && c.categories.includes('local') && c !== now).sort((a, b) => Number(b.caps.tools) - Number(a.caps.tools))[0];
      return sees ? { target: { provider: sees.provider, model: sees.model }, label: sees.label, why: 'It can see pictures, on this PC' } : null;
    }
    // The model was too much for this PC, or the request for the plan: something lighter, or a cloud model with a key.
    if (heavy) {
      const own = cards.filter((c) => c.ready && !c.lock && c.caps.tools && c !== now && c.provider !== 'relay');
      const light = own.filter((c) => c.categories.includes('local') && c.fit?.level === 'good' && (!now?.categories.includes('local') || (c.sizeGb ?? 99) < (now.sizeGb ?? 0))).sort((a, b) => b.sizeGb! - a.sizeGb!)[0];
      const away = own.find((c) => c.categories.includes('cloud'));
      const other = light ?? away;
      if (other) return { target: { provider: other.provider, model: other.model }, label: other.label, why: other === light ? 'A lighter model on this PC' : 'A model in the cloud, with your key' };
    }
    const local = cards.filter((c) => c.ready && c.categories.includes('local') && c.caps.tools && c !== now && c.fit && FIT_ORDER[c.fit.level] < 3 && (c.sizeGb ?? 0) > (now?.sizeGb ?? 0) * 1.2)
      .sort((a, b) => FIT_ORDER[a.fit!.level] - FIT_ORDER[b.fit!.level] || b.sizeGb! - a.sizeGb!)[0];
    const pick = local ?? (current.provider === 'relay' ? undefined : cards.find((c) => c.provider === 'relay'));
    if (!pick) return null;
    return { target: { provider: pick.provider, model: pick.model }, label: pick.label, why: local ? 'A larger model on this PC' : 'A stronger model, through its website' };
  }
}

const guess = (caps: Caps, sizeGb = 99): Category[] => [...(caps.thinking ? ['reasoning' as const] : []), 'general', ...(sizeGb < 3.5 ? ['lightweight' as const] : [])];
