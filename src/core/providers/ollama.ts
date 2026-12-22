import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LEVELS, type Effort } from '../../shared/thinking.ts';
import type { Caps, ModelInfo, ProviderStatus } from '../../shared/types.ts';
import type { ToolSpec } from '../tools/types.ts';
import { isCloud, NO_CLOUD, parseModel } from '../models/registry.ts';
import { ollamaCare } from '../models/safety.ts';
import { Thoughts } from './thoughts.ts';
import { TooMuch, systemMessage, type ModelMessage, type Provider, type ToolCall, type TurnHooks, type TurnRequest, type TurnResult, type Usage } from './types.ts';

const CONTEXT_TOKENS = 16_384;
const SMALL_CONTEXT = 8192; // after the PC ran out of memory
const FOR_ANSWER = 3000; // tokens of it that stay free for thinking and the answer
// Loading a model from disk can take a while; after that, silence means something is wrong.
const FIRST_CHUNK_MS = 240_000;
const NEXT_CHUNK_MS = 90_000;
// Ollama sends a tool request only when it is complete. Measured here: 103 seconds of silence for a
// script of 150 lines. So with tools, silence is fine for as long as the model is still loaded.
const WRITING_MS = 900_000;
const LOOK_MS = 10_000;
const STILL_READING_MS = 60_000;

interface Tag { name: string; digest: string; size: number; remote_host?: string; remote_model?: string; details?: { parameter_size?: string; quantization_level?: string } }

export class OllamaProvider implements Provider {
  id = 'ollama';
  kind = 'local' as const;
  private base: string;
  private known = new Map<string, { caps: Caps; context?: number; chat: boolean; efforts: Effort[]}>(); // by digest
  private cares?: { at: number; list: Promise<string[]> };

  private small = new Set<string>(); // models that get the small context
  private look: number;
  constructor(base = 'http://127.0.0.1:11434', look = LOOK_MS) { this.base = base; this.look = look; }

  private window(model: string) { return this.small.has(model) ? SMALL_CONTEXT : CONTEXT_TOKENS; }
  contextChars(overhead: number, model: string, perToken = 3) { const w = this.window(model); return Math.max(3000, (w - Math.min(FOR_ANSWER, w / 4)) * perToken - overhead); }

  async capsOf(model: string): Promise<Caps> {
    const found = (await this.tags().catch(() => [])).find((m) => m.name === model);
    return found ? (await this.details(found)).caps : { tools: true, thinking: true, vision: false };
  }

  async effortsOf(model: string): Promise<Effort[]> {
    const found = (await this.tags().catch(() => [])).find((m) => m.name === model);
    return found ? (await this.details(found)).efforts : [];
  }

  async showsReasoning(model: string) { return (await this.capsOf(model)).thinking ? 'notes' as const : undefined; }

  private async listed(): Promise<Tag[]> {
    const res = await fetch(`${this.base}/api/tags`, { signal: AbortSignal.timeout(3000) });
    return ((await res.json()) as { models: Tag[] }).models;
  }
  // Ollama can also list models that run on its paid cloud. Cinderpanda never uses those.
  private async tags(): Promise<Tag[]> { return (await this.listed()).filter((m) => !remote(m)); }

  // What the user should put right about Ollama itself. Looked at again after a minute.
  care(): Promise<string[]> {
    if (!this.cares || Date.now() - this.cares.at > 60_000) this.cares = { at: Date.now(), list: ollamaCare(this.base).catch(() => []) };
    return this.cares.list;
  }
  private async details(m: Tag) {
    const cached = this.known.get(m.digest);
    if (cached) return cached;
    const res = await fetch(`${this.base}/api/show`, { method: 'POST', body: JSON.stringify({ model: m.name }), signal: AbortSignal.timeout(5000) });
    const d = await res.json() as { capabilities?: string[]; model_info?: Record<string, unknown>; thinking?: { values?: unknown[] } };
    const c = d.capabilities ?? [];
    const context = Object.entries(d.model_info ?? {}).find(([k]) => k.endsWith('.context_length'))?.[1];
    const info = { caps: { tools: c.includes('tools'), thinking: c.includes('thinking'), vision: c.includes('vision') }, context: Number(context) || undefined, chat: !c.length || c.includes('completion'), efforts: c.includes('thinking') ? thinkValues(d.thinking?.values, m.name) : [] };
    this.known.set(m.digest, info);
    return info;
  }

  // Downloads a model from Ollama's library. Stopping keeps what was loaded, so it can continue later.
  async pull(model: string, signal: AbortSignal, onProgress: (status: string, percent?: number) => void) {
    parseModel(model); // refuses cloud models and servers Cinderpanda doesn't know
    const res = await fetch(`${this.base}/api/pull`, { method: 'POST', signal, body: JSON.stringify({ model, stream: true }) })
      .catch((e) => { throw signal.aborted ? e : new Error('Cinderpanda could not reach Ollama. Open it from the Start menu.'); });
    if (!res.ok || !res.body) throw new Error(safeError(await res.text()) || res.statusText);
    const layers = new Map<string, { total: number; completed: number }>();
    let done = false;
    for await (const line of lines(res.body)) {
      const c = JSON.parse(line);
      if (c.error) throw new Error(/file does not exist|not found/i.test(c.error) ? 'Ollama\'s library has no model with that name.' : c.error);
      if (c.digest && c.total) layers.set(c.digest, { total: c.total, completed: c.completed ?? 0 });
      const all = [...layers.values()];
      const total = all.reduce((n, l) => n + l.total, 0);
      onProgress(c.status === 'success' || /^pulling/.test(c.status) ? 'Downloading' : 'Finishing', total ? (100 * all.reduce((n, l) => n + l.completed, 0)) / total : undefined);
      done = c.status === 'success';
    }
    if (!done) throw new Error('The download stopped before it was finished. Start it again to continue.');
    // Looked at once more after it arrived, whatever its description said before.
    const got = (await this.listed()).find((m) => m.name === model || m.name === `${model}:latest`);
    if (got && remote(got)) { await this.remove(got.name).catch(() => {}); throw new Error(NO_CLOUD); }
  }

  async remove(model: string) {
    const res = await fetch(`${this.base}/api/delete`, { method: 'DELETE', body: JSON.stringify({ model }) });
    if (!res.ok) throw new Error(safeError(await res.text()) || 'Ollama could not delete this model.');
  }


  async status(): Promise<ProviderStatus> {
    const s = { id: this.id, label: 'Ollama', kind: this.kind };
    try {
      const models: ModelInfo[] = [];
      for (const m of await this.tags()) {
        const d = await this.details(m);
        if (!d.chat) continue; // models for search or classification cannot hold a conversation
        models.push({ id: m.name, label: prettyName(m.name), caps: d.caps, efforts: d.efforts, reasoning: d.caps.thinking ? 'notes' : undefined, context: d.context, sizeGb: m.size / 1e9, params: m.details?.parameter_size, quant: m.details?.quantization_level });
      }
      return { ...s, ready: models.length > 0, installed: true, models, detail: models.length ? 'Running on this PC' : 'Running, but it has no chat model yet' };
    } catch {
      const installed = existsSync(join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama'));
      return {
        ...s, ready: false, installed, models: [], detail: installed ? 'Installed, but not running' : 'Not installed',
        help: installed ? { text: 'Open Ollama from the Start menu.' } : { text: 'Install Ollama, then come back here to download a model.', url: 'https://ollama.com/download' },
      };
    }
  }

  // Whether Ollama has the model in memory right now. Undefined when it doesn't say.
  private async loaded(model: string): Promise<boolean | undefined> {
    return fetch(`${this.base}/api/ps`, { signal: AbortSignal.timeout(3000) }).then(async (r) => ((await r.json()) as { models?: { name?: string; model?: string }[] }).models?.some((m) => m.name === model || m.model === model), () => undefined);
  }

  async presence(model: string) { const there = await this.loaded(model); return there === undefined ? 'off' as const : there ? 'ready' as const : 'away' as const; }

  async turn(req: TurnRequest, hooks: TurnHooks): Promise<TurnResult> {
    let begun = false;
    if (req.tight) this.small.add(req.model); // stays small, so the model isn't loaded again each time
    const idle = new AbortController();
    let heard = Date.now();
    let gone = 0;
    const watch = setInterval(async () => {
      const quiet = Date.now() - heard;
      if (quiet < Math.min(this.look * 2, NEXT_CHUNK_MS)) return;
      const there = await this.loaded(req.model);
      if (idle.signal.aborted || Date.now() - heard < quiet) return;
      // Before its first word it is most likely still reading, so that is not called writing too soon.
      if (there && req.tools.length && (begun || quiet > STILL_READING_MS)) hooks.onQuiet?.();
      // Once it was loaded, a model that is gone without an answer won't come back.
      gone = begun && there === false ? gone + 1 : 0;
      if (gone >= 2 || quiet > (there && req.tools.length ? WRITING_MS : begun ? NEXT_CHUNK_MS : FIRST_CHUNK_MS)) idle.abort();
    }, this.look);
    const signal = AbortSignal.any([hooks.signal, idle.signal]);
    try {
      // Looking the model up first also keeps paid cloud models out, whatever they are called.
      const model = (await this.tags()).find((m) => m.name === req.model);
      if (!model) throw new Error(`${req.model} is not installed in Ollama. Choose another model, or download it under Models.`);
      const { caps } = await this.details(model);
      const think = !caps.thinking || !req.effort ? undefined : req.effort === 'none' ? false : req.effort === 'on' ? true : req.effort;
      const res = await fetch(`${this.base}/api/chat`, {
        method: 'POST', signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: req.model, stream: true, ...(think === undefined ? {} : { think }),
          messages: [...systemMessage(req), ...req.messages.map((m) => toOllama(m.entry))],
          ...(req.tools.length ? { tools: req.tools.map(toFunction) } : {}),
          options: { num_ctx: this.window(req.model), num_predict: this.window(req.model) / 2 },
          keep_alive: '10m',
        }),
      });
      if (!res.ok || !res.body) {
        const body = await res.text().catch(() => '');
        const said = safeError(body);
        if (garbled(said, req)) return { text: '', toolCalls: [], finish: 'stop', malformed: said };
        throw failure(said || res.statusText);
      }
      const reply = new Thoughts();
      let sent = '';
      let thought = 0;
      let shown = '';
      let pieces = 0;
      const thinks = (t: string) => { if (!t) return; hooks.onThinking(thought += t.length); if (req.reasoning) hooks.onReasoning?.(shown += t); };
      let usage: Usage | undefined;
      let finish: TurnResult['finish'] | undefined;
      const toolCalls: ToolCall[] = [];
      for await (const line of lines(res.body)) {
        begun = true;
        heard = Date.now();
        const chunk = JSON.parse(line);
        if (chunk.error) {
          if (garbled(String(chunk.error), req)) { reply.end(); return { text: reply.text, toolCalls: [], finish: 'stop', malformed: String(chunk.error) }; }
          throw failure(String(chunk.error));
        }
        if (chunk.message?.thinking || chunk.message?.content) hooks.onTokens?.(++pieces);
        if (chunk.message?.thinking) thinks(chunk.message.thinking);
        if (chunk.message?.content) { const before = reply.thought.length; reply.push(chunk.message.content); thinks(reply.thought.slice(before)); if (reply.text !== sent) hooks.onText(sent = reply.text); }
        for (const c of chunk.message?.tool_calls ?? []) {
          toolCalls.push({ id: '', name: String(c.function?.name ?? ''), args: c.function?.arguments ?? {} });
        }
        if (chunk.done) { finish = chunk.done_reason === 'length' ? 'length' : 'stop'; usage = { input: chunk.prompt_eval_count ?? 0, output: chunk.eval_count ?? 0, readMs: ms(chunk.prompt_eval_duration), writeMs: ms(chunk.eval_duration) }; }
      }
      reply.end();
      const { text } = reply;
      if (text !== sent) hooks.onText(text);
      if (!finish) throw new Error('The local model stopped in the middle of its reply.');
      return { text, toolCalls, finish, usage };
    } catch (err) {
      if (idle.signal.aborted && !hooks.signal.aborted) {
        if (begun) throw new TooMuch('The local model stopped in the middle of its reply and did not go on.', true);
        throw await this.loaded(req.model) === false
          ? new TooMuch('The local model could not be loaded in time. This PC probably has too little free memory for it. Close other heavy programs, or go on with a smaller model.', true)
          : new TooMuch('The local model took too long to read the request, so Cinderpanda stopped waiting. It is probably too large to run well on this PC.', true);
      }
      if (!hooks.signal.aborted && err instanceof TypeError) throw new Error('Cinderpanda could not reach Ollama. Open it from the Start menu, then choose Continue.');
      throw err;
    } finally {
      clearInterval(watch);
    }
  }
}

async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let rest = '';
  const decoder = new TextDecoder();
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(chunk, { stream: true });
    const parts = rest.split('\n');
    rest = parts.pop()!;
    for (const p of parts) if (p.trim()) yield p;
  }
  if (rest.trim()) yield rest;
}

function toOllama(m: ModelMessage) {
  if (m.role === 'tool') return { role: 'tool', tool_name: m.name, content: m.content };
  if (m.role === 'user') return { role: 'user', content: m.content, ...(m.pictures?.length ? { images: m.pictures } : {}) };
  return {
    role: 'assistant', content: m.content,
    ...(m.toolCalls ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.args } })) } : {}),
  };
}

export function toFunction(t: ToolSpec) {
  return {
    type: 'function',
    function: {
      name: t.name, description: t.description,
      parameters: {
        type: 'object',
        required: Object.entries(t.params).filter(([, p]) => p.required).map(([n]) => n),
        properties: Object.fromEntries(Object.entries(t.params).map(([n, p]) => [n, p.schema ?? { type: p.type, description: p.description }])),
      },
    },
  };
}

// Ollama reads the tool requests itself, and gives up on one the model wrote wrongly. That is not the
// end: the model can write it again.
const garbled = (said: string, req: TurnRequest) => req.tools.length > 0 && /XML syntax error|pars\w+ tool call|tool call pars|invalid character .+ (looking for|in|after)|unexpected end of JSON/i.test(said);

// Running out of memory is something a smaller request can help with.
function failure(said: string): Error {
  return /memory|runner|terminated|allocate|exit status|cuda|vram/i.test(said) ? new TooMuch(`This PC could not run the model. Ollama said: ${said}`, true)
    : /context|too long/i.test(said) ? new TooMuch(`Ollama said: ${said}`) : new Error(`Ollama said: ${said}`);
}

function safeError(body: string): string {
  try { return String(JSON.parse(body).error ?? ''); } catch { return body.slice(0, 300); }
}

// Newer versions of Ollama say which values a model takes. Older ones only say that it can think.
function thinkValues(values: unknown[] | undefined, name: string): Effort[] {
  if (!values?.length) return /gpt-oss/i.test(name) ? ['low', 'medium', 'high'] : ['none', 'on'];
  const levels = LEVELS.filter((l) => l !== 'none' && values.includes(l));
  return [...(values.includes(false) ? ['none' as const] : []), ...(levels.length ? levels : values.includes(true) ? ['on' as const] : [])];
}

const ms = (nanoseconds: unknown) => (typeof nanoseconds === 'number' ? nanoseconds / 1e6 : undefined);
const remote = (m: Tag) => !!m.remote_host || !!m.remote_model || isCloud(m.name);

export function prettyName(id: string): string {
  const [name, tag] = id.split(':');
  const nice = name.split('/').pop()!.replace(/([a-z])(\d)/i, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  return tag && tag !== 'latest' ? `${nice} ${tag.toUpperCase()}` : nice;
}
