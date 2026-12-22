// Local programs that speak the OpenAI chat format: LM Studio and llama.cpp's server.
// Both run on this PC. The address is fixed here, so a chat can never be sent somewhere else.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LEVELS, type Effort } from '../../shared/thinking.ts';
import type { Caps, ModelInfo, ProviderStatus } from '../../shared/types.ts';
import { toFunction } from './ollama.ts';
import { readChat, toChat } from './chat-format.ts';
import { TooMuch, withSkills, type Provider, type TurnHooks, type TurnRequest, type TurnResult } from './types.ts';

const FIRST_CHUNK_MS = 240_000;
const NEXT_CHUNK_MS = 90_000;

interface Runtime { id: string; label: string; base: string; installed(): boolean; off: string; help: { text: string; url: string } }

export const LOCAL_RUNTIMES: Runtime[] = [
  {
    id: 'lmstudio', label: 'LM Studio', base: 'http://127.0.0.1:1234',
    installed: () => [join(process.env.LOCALAPPDATA ?? '', 'Programs', 'LM Studio'), join(homedir(), '.lmstudio')].some((p) => existsSync(p)),
    off: 'Installed, but its server is off',
    help: { text: 'Install LM Studio, download a model in it, then start the server on its Developer page (port 1234).', url: 'https://lmstudio.ai/' },
  },
  {
    id: 'llamacpp', label: 'llama.cpp', base: 'http://127.0.0.1:8080', installed: () => false, off: 'Not running',
    help: { text: 'Start llama-server with your model on port 8080. Add --jinja so tools work.', url: 'https://github.com/ggml-org/llama.cpp' },
  },
];

const UNKNOWN: Caps = { tools: true, thinking: false, vision: false };

export class OpenAiLocalProvider implements Provider {
  kind = 'local' as const;
  id: string;
  private rt: Runtime;
  private caps = new Map<string, Caps>();
  private windows = new Map<string, number>();
  private efforts = new Map<string, Effort[]>();

  constructor(rt: Runtime, base = rt.base) { this.rt = { ...rt, base }; this.id = rt.id; }

  contextChars(overhead: number, model: string, perToken = 3) { return Math.max(3000, Math.min(this.windows.get(model) ?? 8192, 16_384) * 0.8 * perToken - overhead); }
  async capsOf(model: string): Promise<Caps> {
    if (!this.caps.has(model)) await this.status();
    return this.caps.get(model) ?? UNKNOWN;
  }

  async effortsOf(model: string): Promise<Effort[]> { if (!this.caps.has(model)) await this.status(); return this.efforts.get(model) ?? []; }
  async showsReasoning(model: string) { return (await this.capsOf(model)).thinking ? 'notes' as const : undefined; }

  // LM Studio loads a model when it is first needed. llama.cpp has one model and says when it is ready.
  async presence(model: string) {
    const ask = (path: string) => fetch(`${this.rt.base}${path}`, { signal: AbortSignal.timeout(3000) });
    try {
      if (this.rt.id !== 'lmstudio') return (await ask('/health')).status === 503 ? 'away' as const : 'ready' as const;
      const { data } = await (await ask('/api/v0/models')).json() as { data?: { id: string; state?: string }[] };
      const state = data?.find((m) => m.id === model)?.state;
      return state === undefined ? undefined : state === 'loaded' ? 'ready' as const : 'away' as const;
    } catch { return 'off' as const; }
  }

  async status(): Promise<ProviderStatus> {
    const { id, label, help, off } = this.rt;
    try {
      const models = id === 'lmstudio' ? await this.lmStudioModels() : await this.plainModels();
      return { id, label, kind: this.kind, ready: models.length > 0, installed: true, models, help, detail: models.length ? 'Running on this PC' : 'Running, but it has no chat model yet' };
    } catch {
      const installed = this.rt.installed();
      return { id, label, kind: this.kind, ready: false, installed, models: [], help, detail: installed ? off : id === 'llamacpp' ? off : 'Not installed' };
    }
  }

  // LM Studio's own list knows what each model can do.
  private async lmStudioModels(): Promise<ModelInfo[]> {
    const { data } = await this.get('/api/v0/models') as { data: any[] };
    // Its newer list also says which models think. The chat format Ember uses with LM Studio has no
    // documented way to set it, so such a model thinks the way it was set up there.
    const more = await this.get('/api/v1/models').catch(() => undefined) as { models?: any[]; data?: any[] } | undefined;
    const thinks = new Set((more?.models ?? more?.data ?? []).filter((m) => m.capabilities?.reasoning?.allowed_options?.some((o: string) => o !== 'off')).map((m) => m.key ?? m.id));
    return data.filter((m) => m.type !== 'embeddings').map((m) => {
      const caps = { tools: (m.capabilities ?? []).includes('tool_use'), thinking: thinks.has(m.id), vision: m.type === 'vlm' };
      this.caps.set(m.id, caps);
      this.windows.set(m.id, m.loaded_context_length ?? 4096);
      const efforts: Effort[] = caps.thinking ? ['on'] : [];
      this.efforts.set(m.id, efforts);
      return { id: m.id, label: m.id.split('/').pop(), caps, efforts, reasoning: caps.thinking ? 'notes' as const : undefined, quant: m.quantization, context: m.max_context_length };
    });
  }
  private async plainModels(): Promise<ModelInfo[]> {
    const { data } = await this.get('/v1/models') as { data: any[] };
    // llama.cpp says here whether its model can take pictures.
    const props = await this.get('/props').catch(() => undefined) as { modalities?: { vision?: boolean }; chat_template?: string; chat_template_caps?: { reasoning_effort_levels?: string[]; reasoning_effort_rejected?: string[] } } | undefined;
    const efforts = templateEfforts(props);
    return data.map((m) => {
      const caps = { ...UNKNOWN, thinking: efforts.length > 0, vision: !!props?.modalities?.vision };
      this.caps.set(m.id, caps);
      this.efforts.set(m.id, efforts);
      const context = m.meta?.n_ctx ?? m.meta?.n_ctx_train;
      if (context) this.windows.set(m.id, context);
      return { id: m.id, label: String(m.id).split(/[\\/]/).pop()!.replace(/\.gguf$/i, ''), caps, efforts, reasoning: efforts.length ? 'notes' as const : undefined, context };
    });
  }
  private async get(path: string) {
    const r = await fetch(this.rt.base + path, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) throw new Error(r.statusText);
    return r.json();
  }

  async turn(req: TurnRequest, hooks: TurnHooks): Promise<TurnResult> {
    const { label } = this.rt;
    const idle = new AbortController();
    let timer = setTimeout(() => idle.abort(), FIRST_CHUNK_MS);
    try {
      const res = await fetch(`${this.rt.base}/v1/chat/completions`, {
        method: 'POST', signal: AbortSignal.any([hooks.signal, idle.signal]), headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: req.model, stream: true, messages: [{ role: 'system', content: withSkills(req) }, ...req.messages.map((m) => toChat(m.entry))],
          ...(req.tools.length ? { tools: req.tools.map(toFunction) } : {}), ...(this.id === 'llamacpp' ? templateSetting(req.effort) : {}),
        }),
      });
      if (!res.ok || !res.body) { const said = `${label} said: ${(await res.text().catch(() => '')).slice(0, 300) || res.statusText}`; throw /context|too long|n_ctx|memory/i.test(said) ? new TooMuch(said) : new Error(said); }
      return await readChat(res.body, label, hooks, () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), NEXT_CHUNK_MS); }, req.reasoning ? 'all' : undefined);
    } catch (err) {
      if (idle.signal.aborted) throw new TooMuch(`${label} stopped responding. The model may be too large for this PC.`, true);
      if (!hooks.signal.aborted && err instanceof TypeError) throw new Error(`Ember could not reach ${label}. Start its server, then choose Continue.`);
      throw err;
    } finally { clearTimeout(timer); }
  }
}

// llama.cpp hands the setting to the model's own chat template, and says which levels that knows.
export function templateEfforts(props?: { chat_template?: string; chat_template_caps?: { reasoning_effort_levels?: string[]; reasoning_effort_rejected?: string[] } }): Effort[] {
  const { reasoning_effort_levels: known = [], reasoning_effort_rejected: no = [] } = props?.chat_template_caps ?? {};
  const levels = LEVELS.filter((l) => l !== 'none' && known.includes(l) && !no.includes(l));
  const t = props?.chat_template ?? '';
  if (levels.length) return [...(no.includes('none') ? [] : ['none' as const]), ...levels];
  return /enable_thinking/.test(t) ? ['none', 'on'] : /<think>/.test(t) ? ['on'] : [];
}
const templateSetting = (e?: Effort) => (!e ? {} : e === 'none' ? { reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } } : e === 'on' ? { chat_template_kwargs: { enable_thinking: true } } : { reasoning_effort: e });
