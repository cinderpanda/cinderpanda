// The OpenAI chat format, shared by the local programs and the cloud providers that speak it.
import type { ModelMessage, ToolCall, TurnHooks, TurnResult, Usage } from './types.ts';

// What a model wants to get back word for word in the next round: its sealed reasoning and the
// marks on its tool calls. Stored with the chat, never shown.
export interface ChatNative { fields?: Record<string, unknown>; calls?: (Record<string, unknown> | undefined)[] }
export interface ChatQuirks { callId?(id: string): string; native?(m: Extract<ModelMessage, { role: 'assistant' }>): ChatNative | undefined }

export async function* sse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let rest = '';
  const decoder = new TextDecoder();
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(chunk, { stream: true });
    const parts = rest.split(/\r?\n/);
    rest = parts.pop()!;
    if (rest.length > 20_000_000) throw new Error('The reply was not readable.');
    for (const p of parts) if (p.startsWith('data:')) yield p.slice(5).trim();
  }
  if (rest.startsWith('data:')) yield rest.slice(5).trim();
}

const picture = (p: string) => `data:image/${p.startsWith('iVBOR') ? 'png' : 'jpeg'};base64,${p}`;
export const pictureUrl = picture;

export function toChat(m: ModelMessage, q: ChatQuirks = {}): Record<string, unknown> {
  const id = q.callId ?? ((x: string) => x);
  if (m.role === 'tool') return { role: 'tool', tool_call_id: id(m.callId), content: m.content };
  if (m.role === 'user') {
    if (!m.pictures?.length) return { role: 'user', content: m.content };
    return { role: 'user', content: [{ type: 'text', text: m.content }, ...m.pictures.map((p) => ({ type: 'image_url', image_url: { url: picture(p) } }))] };
  }
  const n = q.native?.(m);
  return {
    role: 'assistant', content: m.content, ...n?.fields,
    ...(m.toolCalls ? { tool_calls: m.toolCalls.map((c, i) => ({ id: id(c.id), type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) }, ...n?.calls?.[i] })) } : {}),
  };
}

export function parseCalls(calls: { name: string; args: string }[]): { toolCalls: ToolCall[]; malformed?: string } {
  const toolCalls: ToolCall[] = [];
  for (const c of calls) {
    let args: unknown;
    try { args = c.args.trim() ? JSON.parse(c.args) : {}; } catch { return { toolCalls: [], malformed: `The arguments for ${c.name} were not valid JSON.` }; }
    if (!args || typeof args !== 'object' || Array.isArray(args)) return { toolCalls: [], malformed: `The arguments for ${c.name} were not a JSON object.` };
    toolCalls.push({ id: '', name: c.name, args: args as Record<string, unknown> });
  }
  return { toolCalls };
}

// Reads one streamed reply. `alive` is called for every piece, so silence can be noticed.
export async function readChat(body: ReadableStream<Uint8Array>, label: string, hooks: TurnHooks, alive: () => void): Promise<TurnResult> {
  let text = '';
  let thought = 0;
  let finish: string | undefined;
  let usage: Usage | undefined;
  const calls: { name: string; args: string; extra?: Record<string, unknown> }[] = [];
  const fields: Record<string, unknown> = {};
  const details: unknown[] = [];
  const chunks: any[] = []; // Mistral sends thoughts and text as a list of pieces
  const think = (t: unknown, field?: string) => {
    if (typeof t !== 'string' || !t) return;
    if (field) fields[field] = `${fields[field] ?? ''}${t}`;
    hooks.onThinking(thought += t.length);
  };
  for await (const data of sse(body)) {
    alive();
    if (data === '[DONE]') break;
    if (!data) continue;
    let chunk: any;
    try { chunk = JSON.parse(data); } catch { throw new Error(`${label} sent a reply Ember could not read.`); }
    if (chunk.error) throw Object.assign(new Error(`${label} said: ${chunk.error.message ?? chunk.error}`), { code: chunk.error.code });
    const u = chunk.usage ?? chunk.x_groq?.usage;
    if (u) usage = { input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0, thinking: u.completion_tokens_details?.reasoning_tokens };
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const d = choice.delta ?? {};
    if (d.reasoning_content) think(d.reasoning_content, 'reasoning_content');
    else if (d.reasoning) think(d.reasoning, 'reasoning');
    if (Array.isArray(d.reasoning_details)) details.push(...d.reasoning_details);
    if (typeof d.content === 'string') {
      if (chunks.length) addText(chunks, d.content);
      if (d.content) hooks.onText(text += d.content);
    } else if (Array.isArray(d.content)) {
      for (const p of d.content) {
        if (p.type === 'thinking') { const t = (p.thinking ?? []).map((x: any) => x.text ?? '').join(''); think(t); const last = chunks.at(-1); if (last?.type === 'thinking') last.thinking[0].text += t; else chunks.push({ type: 'thinking', thinking: [{ type: 'text', text: t }] }); }
        if (p.type === 'text' && p.text) { addText(chunks, p.text); hooks.onText(text += p.text); }
      }
    }
    for (const c of d.tool_calls ?? []) {
      const call = calls[c.index ?? calls.length] ??= { name: '', args: '' };
      call.name += c.function?.name ?? '';
      call.args += typeof c.function?.arguments === 'string' ? c.function.arguments : c.function?.arguments ? JSON.stringify(c.function.arguments) : '';
      if (c.extra_content) call.extra = { extra_content: c.extra_content }; // Gemini's seal on its reasoning
    }
    finish = choice.finish_reason ?? finish;
  }
  if (!finish) throw new Error(`${label} stopped in the middle of its reply.`);
  if (finish === 'content_filter' && !text) throw new Error(`${label} declined to answer this.`);
  const real = calls.filter(Boolean);
  const parsed = parseCalls(real);
  if (details.length) { fields.reasoning_details = details; delete fields.reasoning; }
  if (chunks.some((c) => c.type === 'thinking')) fields.content = chunks;
  const extras = real.map((c) => c.extra);
  const native: ChatNative | undefined = Object.keys(fields).length || extras.some(Boolean) ? { fields, calls: extras } : undefined;
  return { text, ...parsed, finish: finish === 'length' && !parsed.toolCalls.length ? 'length' : 'stop', usage, native };
}
const addText = (chunks: any[], t: string) => { const last = chunks.at(-1); if (last?.type === 'text') last.text += t; else if (t) chunks.push({ type: 'text', text: t }); };
