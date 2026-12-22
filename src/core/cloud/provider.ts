// One saved cloud connection as a model source for Gloss 1.
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { lockText, type Access, type CloudConnection, type CloudModel } from '../../shared/cloud.ts';
import { EFFORT_LABEL, LEVELS, type Effort } from '../../shared/thinking.ts';
import type { Caps, ProviderStatus } from '../../shared/types.ts';
import { readChat, toChat, type ChatNative, type ChatQuirks } from '../providers/chat-format.ts';
import { toFunction } from '../providers/ollama.ts';
import { withSkills, type Provider, type TurnHooks, type TurnRequest, type TurnResult } from '../providers/types.ts';
import { claudeTurn, type Less } from './anthropic.ts';
import { authHeaders } from './models.ts';
import { CloudError, explain, pinnedFetch, tidy, unreachable } from './net.ts';
import { allowance, pauseFor, SHARE, type Allowance } from './pace.ts';
import { responsesTurn } from './responses.ts';

const IDLE_MS = 300_000; // deep thinking can be silent for minutes
const MOST_TOKENS = 120_000; // what a chat may send at once, even if the model could take more. Every token costs
const TRIES = 3;

export interface CloudDeps {
  get(): CloudConnection;
  key(): Promise<string>;
  learn(model: string, efforts: Effort[]): void; // the model turned out to accept other thinking levels
  access?(model: string, access: Access): void; // an answer or a refusal showed whether the key may use it
  limit?(model: string, perMinute: number): void; // the provider said how many tokens a minute are allowed
  pause?: number; // shorter in tests
}

export class CloudSource implements Provider {
  kind = 'cloud' as const;
  private d: CloudDeps;
  constructor(d: CloudDeps) { this.d = d; }
  get id() { return this.d.get().id; }

  private model(id: string): CloudModel | undefined { return this.d.get().models.find((m) => m.id === id); }
  capsOf(id: string): Caps { const m = this.model(id); return { tools: m?.tools ?? true, vision: m?.vision ?? false, thinking: !!m?.efforts.length }; }
  effortsOf(id: string): Effort[] { return this.model(id)?.efforts ?? []; }
  private left = new Map<string, Allowance>(); // by model, from its last answer
  contextChars(overhead: number, id: string, perToken = 3) { const m = this.model(id); return Math.max(2500, Math.min((m?.context ?? 32_000) * 0.7, MOST_TOKENS, (m?.perMinute ?? Infinity) * SHARE) * perToken - overhead); }
  private heard(id: string, h: Headers) {
    const a = allowance(h);
    if (!a) return;
    this.left.set(id, a);
    if (this.model(id)?.perMinute !== a.limit) this.d.limit?.(id, a.limit);
  }

  // Which providers write a summary of the reasoning for people. Others send nothing like it, or the
  // raw thoughts, which are not meant to be shown.
  showsReasoning(id: string) {
    const c = this.d.get();
    if (!this.model(id)?.efforts.some((e) => e !== 'none')) return undefined;
    return ['openai', 'anthropic', 'gemini', 'openrouter'].includes(c.provider) ? 'summary' as const : undefined;
  }
  lockOf(id: string) { const a = this.model(id)?.access; return a && !a.open ? lockText(a.kind ?? 'gone', this.d.get().label) : undefined; }

  // From what is saved. Looking here never contacts the provider.
  async status(): Promise<ProviderStatus> {
    const c = this.d.get();
    const models = c.shown.flatMap((id) => { const m = this.model(id); return m ? [{ id, label: m.label, caps: this.capsOf(id), efforts: m.efforts, reasoning: this.showsReasoning(id), lock: this.lockOf(id), checking: (c.checking && !m.access) || undefined, context: m.context, free: m.free, price: m.price }] : []; });
    return { id: c.id, label: c.label, kind: 'cloud', brand: c.provider, ready: c.ok !== false && models.length > 0, installed: true, detail: c.detail ?? 'Not tested yet', models };
  }

  async turn(req: TurnRequest, hooks: TurnHooks): Promise<TurnResult> {
    const c = this.d.get();
    // Nothing is sent to a model that this key is known not to reach.
    const lock = this.lockOf(req.model);
    if (lock) throw new CloudError(`${lock} Choose another model, or check it again in Settings, API keys.`);
    const key = await this.d.key();
    let effort = req.effort;
    let { reasoning } = req;
    let less: Less = 0;
    let fails = 0;
    const size = JSON.stringify(req.messages.map((m) => ({ ...m.entry, native: undefined, pictures: undefined }))).length + req.system.length + JSON.stringify([req.skills, req.tools]).length;
    const rest = Math.min(70_000, pauseFor(this.left.get(req.model), size / 3)) * ((this.d.pause ?? 1000) / 1000);
    if (rest > 1500 * ((this.d.pause ?? 1000) / 1000)) {
      hooks.onNotice?.('pace', `Keeping to the limit of ${c.label}`, `Your plan allows ${this.left.get(req.model)!.limit} tokens a minute for this model. Ember waits ${Math.ceil(rest / 1000)} seconds, so the request isn't refused.`);
      await wait(rest, undefined, { signal: hooks.signal });
    }
    for (;;) {
      const idle = new AbortController();
      let timer = setTimeout(() => idle.abort(), IDLE_MS);
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), IDLE_MS); };
      const signal = AbortSignal.any([hooks.signal, idle.signal]);
      const now = { ...req, effort, reasoning };
      try {
        const result = c.protocol === 'anthropic' ? await claudeTurn(c, key, this.model(req.model), now, hooks, signal, alive, less)
          : c.protocol === 'responses' ? await responsesTurn(c, key, now, hooks, signal, alive) : await this.chat(c, key, now, hooks, signal, alive);
        if (!this.model(req.model)?.access?.open) this.d.access?.(req.model, { open: true, at: Date.now() });
        return result;
      } catch (err) {
        hooks.signal.throwIfAborted();
        let e = idle.signal.aborted ? new CloudError(`${c.label} stopped responding.`, 503) : unreachable(c.label, err);
        const code = Number((err as { code?: unknown }).code); // an error inside a reply that had begun
        if (!(e instanceof CloudError) && code >= 400) e = explain(c.label, code, (err as Error).message, key);
        if (e instanceof CloudError && e.perMinute && this.model(req.model)?.perMinute !== e.perMinute) this.d.limit?.(req.model, e.perMinute);
        // The summary is an extra. If it is refused, the answer still comes.
        if (e instanceof CloudError && (e.status === 400 || e.status === 403 || e.status === 422) && reasoning && /summar|verif|include_thoughts|thinking_config|extra_body/i.test(e.raw)) { reasoning = false; hooks.onNotice?.('summary', `${c.label} gave no summary of the reasoning`, `${e.message} The answer itself is not affected.`); continue; }
        if (e instanceof CloudError && e.lock) { this.d.access?.(req.model, { open: false, at: Date.now(), kind: e.lock, said: e.raw || undefined }); throw e; }
        if (e instanceof CloudError && (e.status === 400 || e.status === 422) && effort && less < 2 && /effort|reasoning|thinking|adaptive|budget|display|beta|block_binding/i.test(e.raw)) {
          if (c.protocol === 'anthropic' && !less && /block_binding|display|beta/i.test(e.raw)) { less = 1; continue; }
          const next = this.adapt(req.model, effort, e.raw);
          hooks.onNotice?.('effort', `${this.model(req.model)?.label ?? req.model} refused this thinking level`, next ? `Ember went on with the level "${EFFORT_LABEL[next]}" and will remember what this model accepts.` : 'Ember went on without a thinking setting, so the model decides by itself how much to think.');
          effort = next;
          less = next ? less : 2;
          continue;
        }
        const pauses = [2, 8, 20].map((s) => s * (this.d.pause ?? 1000));
        const ask = e instanceof CloudError ? (e.retryAfter ?? 0) * (this.d.pause ?? 1000) : 0;
        if (e instanceof CloudError && e.temporary && fails < TRIES && ask <= 60_000) {
          const ms = Math.max(ask, pauses[fails++]);
          hooks.onNotice?.(`retry${fails}`, `${c.label} is busy or out of reach. Trying again`, `${e.message}\nAttempt ${fails} of ${TRIES}, after a pause of ${Math.round(ms / 1000)} seconds.`);
          hooks.onText('');
          await wait(ms, undefined, { signal: hooks.signal });
          continue;
        }
        throw e instanceof CloudError ? e : new Error(tidy(e.message, key));
      } finally { clearTimeout(timer); }
    }
  }

  // The error often names the accepted levels. If not, the model gets no setting from now on.
  private adapt(model: string, tried: Effort, said: string): Effort | undefined {
    const list = /(?:supported|valid|allowed|expected|one of|must be)[^]*/i.exec(said)?.[0] ?? '';
    const named = LEVELS.filter((l) => l !== tried && new RegExp(`['"\`]${l}['"\`]|\\b${l}\\b(?=\\s*(,|and|or|\\.|$|\\]))`, 'i').test(list));
    this.d.learn(model, named);
    if (!named.length) return undefined;
    const at = LEVELS.indexOf(tried as typeof LEVELS[number]);
    const real = tried === 'none' ? named : named.filter((l) => l !== 'none');
    return real.filter((l) => LEVELS.indexOf(l) < at).at(-1) ?? real[0];
  }

  private async chat(c: CloudConnection, key: string, req: TurnRequest, hooks: TurnHooks, signal: AbortSignal, alive: () => void): Promise<TurnResult> {
    const by = `${c.id}/${req.model}`;
    const quirks: ChatQuirks = {
      // Mistral only takes ids of nine letters and digits.
      callId: c.provider === 'mistral' ? (id) => createHash('sha256').update(id).digest('hex').slice(0, 9) : undefined,
      native: (m) => {
        const n = m.native?.by === by ? m.native.data as ChatNative : undefined;
        // DeepSeek wants the field in every turn. Gemini wants a seal on tool requests; this value is its
        // own way to say that the request came from somewhere else.
        if (c.provider === 'deepseek' || c.provider === 'kimi') return { ...n, fields: { reasoning_content: '', ...n?.fields } };
        if (c.provider === 'gemini' && m.toolCalls && !n?.calls?.[0]) return { ...n, calls: [{ extra_content: { google: { thought_signature: 'skip_thought_signature_validator' } } }] };
        return n;
      },
    };
    const res = await pinnedFetch(c)(`${c.base.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST', signal, headers: { ...authHeaders(c, key), 'content-type': 'application/json' },
      body: JSON.stringify({
        model: req.model, stream: true, ...(c.provider === 'mistral' || c.provider === 'custom' ? {} : { stream_options: { include_usage: true } }),
        messages: [{ role: 'system', content: withSkills(req) }, ...req.messages.map((m) => toChat(m.entry, quirks))],
        ...(req.tools.length ? { tools: req.tools.map(toFunction) } : {}), ...chatEffort(c.provider, req.model, req.effort, req.reasoning),
        // Without a limit, OpenRouter reserves credit for the longest reply the model could give.
        ...(c.provider === 'openrouter' && !this.model(req.model)?.free ? { max_tokens: Math.min(32_000, Math.floor((this.model(req.model)?.context ?? 64_000) / 2)) } : {}),
      }),
    });
    this.heard(req.model, res.headers);
    if (!res.ok || !res.body) throw explain(c.label, res.status, await res.text().catch(() => ''), key, res.headers.get('retry-after'));
    return readChat(res.body, c.label, hooks, alive, !req.reasoning ? undefined : c.provider === 'gemini' ? 'inline' : c.provider === 'openrouter' ? 'details' : undefined);
  }
}

// How each provider wants to be told how much to think.
const BUDGET: Partial<Record<Effort, number>> = { none: 0, low: 1024, medium: 8192, high: 24_576 }; // Gemini 2.5 counts in tokens, as in Google's own table
export function chatEffort(provider: string, model: string, e: Effort | undefined, reasoning = false): Record<string, unknown> {
  if (!e) return {};
  switch (provider) {
    // Google takes either its own thinking settings, which include the summary, or the common one.
    case 'gemini': return !reasoning || e === 'none' || e === 'on' ? { reasoning_effort: e } : { extra_body: { google: { thinking_config: { ...(/gemini-2\.5/.test(model) ? { thinking_budget: BUDGET[e] ?? -1 } : { thinking_level: e }), include_thoughts: true } } } };
    case 'kimi': return /kimi-k3/.test(model) ? (e === 'on' || e === 'none' ? {} : { reasoning_effort: e }) : { thinking: { type: e === 'none' ? 'disabled' : 'enabled' } };
    case 'qwen': return { enable_thinking: e !== 'none' };
    case 'deepseek': return e === 'none' ? { thinking: { type: 'disabled' } } : { thinking: { type: 'enabled' }, reasoning_effort: e };
    case 'openrouter': return { reasoning: e === 'on' ? { enabled: true } : { effort: e } };
    case 'together': return e === 'none' ? { reasoning: { enabled: false } } : e === 'on' ? { reasoning: { enabled: true } } : { reasoning_effort: e };
    case 'groq': return { reasoning_effort: e, ...(/gpt-oss/.test(model) ? {} : { reasoning_format: 'parsed' }) };
    default: return e === 'on' ? {} : { reasoning_effort: e };
  }
}
