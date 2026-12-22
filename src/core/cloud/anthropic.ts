// Claude, through Anthropic's own library. Its network access is replaced by Cinderpanda's pinned one.
import Anthropic from '@anthropic-ai/sdk';
import type { CloudConnection, CloudModel } from '../../shared/cloud.ts';
import type { Effort } from '../../shared/thinking.ts';
import { toFunction } from '../providers/ollama.ts';
import { withSkills, type TurnHooks, type TurnRequest, type TurnResult } from '../providers/types.ts';
import { CloudError, explain, pinnedFetch } from './net.ts';

type Beta = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlockParam;

export function toClaude(req: TurnRequest, by: string): Beta[] {
  const ids = new Map<string, string>();
  const out: { role: 'user' | 'assistant'; content: Block[] }[] = [];
  const add = (role: 'user' | 'assistant', blocks: Block[]) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last?.role === role) last.content.push(...blocks); else out.push({ role, content: blocks });
  };
  for (const { entry: m } of req.messages) {
    if (m.role === 'user') add('user', [...(m.pictures ?? []).map((data): Block => ({ type: 'image', source: { type: 'base64', media_type: data.startsWith('iVBOR') ? 'image/png' : 'image/jpeg', data } })), ...(m.content.trim() ? [{ type: 'text' as const, text: m.content }] : [])]);
    else if (m.role === 'tool') add('user', [{ type: 'tool_result', tool_use_id: ids.get(m.callId) ?? m.callId, content: m.content || '(empty)', is_error: m.content.startsWith('Error:') || undefined }]);
    else if (m.native?.by === by) {
      const blocks = m.native.data as Block[];
      blocks.filter((b) => b.type === 'tool_use').forEach((b, n) => { const mine = m.toolCalls?.[n]?.id; if (mine) ids.set(mine, (b as { id: string }).id); });
      add('assistant', structuredClone(blocks));
    } else add('assistant', [...(m.content.trim() ? [{ type: 'text' as const, text: m.content }] : []), ...(m.toolCalls ?? []).map((c): Block => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args }))]);
  }
  return out;
}

const UPDATES = /fable-5|mythos-5|opus-5-5|sonnet-5-5/; // these write short progress notes between steps
const BUDGET: Partial<Record<Effort, number>> = { low: 2048, medium: 8192, high: 20_000, max: 40_000 };

// The thinking settings for one request. `less` leaves settings out that a model refused:
// 1 the ones still in testing at Anthropic, 2 all of them.
export type Less = 0 | 1 | 2;
export function claudeThinking(model: string, effort: Effort | undefined, less: Less = 0, readable = false) {
  if (!effort || less === 2) return { betas: [] as string[] };
  const old = /haiku-4|sonnet-4-5|opus-4-[015]/.test(model); // fixed budgets, before adaptive thinking
  if (old) return { betas: [], ...(effort === 'none' ? {} : { thinking: { type: 'enabled' as const, budget_tokens: BUDGET[effort] ?? 8192 } }) };
  if (effort === 'none') return { betas: [], thinking: /sonnet-5-5/.test(model) ? { type: 'between_tools' as const } : { type: 'disabled' as const }, output_config: { effort: 'low' as const } };
  if (less) return { betas: [], thinking: { type: 'adaptive' as const }, output_config: { effort: effort as 'high' } };
  const updates = UPDATES.test(model);
  return {
    betas: ['thinking-binding-controls-2026-08-01', ...(updates && !readable ? ['thinking-display-updates-2026-08-18'] : [])],
    // Cinderpanda shortens long chats, so reasoning that no longer fits its place is left out instead of failing the request.
    thinking: { type: 'adaptive' as const, display: readable ? 'summarized' as const : updates ? 'updates' as const : 'omitted' as const, block_binding: { prefix_mismatch_behavior: 'drop_block' as const } },
    output_config: { effort: effort as 'low' | 'medium' | 'high' | 'xhigh' | 'max' },
  };
}

export async function claudeTurn(c: CloudConnection, key: string, model: CloudModel | undefined, req: TurnRequest, hooks: TurnHooks, signal: AbortSignal, alive: () => void, less: Less = 0): Promise<TurnResult> {
  const client = new Anthropic({ apiKey: key, authToken: null, baseURL: c.base, fetch: pinnedFetch(c) as never, maxRetries: 0, logLevel: 'off', timeout: 60 * 60_000 });
  const { betas, ...thinking } = claudeThinking(req.model, req.effort, less, req.reasoning);
  const most = Math.min(model?.out ?? 16_000, 64_000);
  if (thinking.thinking?.type === 'enabled') thinking.thinking.budget_tokens = Math.min(thinking.thinking.budget_tokens, most - 2000);
  try {
    const stream = client.beta.messages.stream({
      model: req.model, max_tokens: most, system: withSkills(req) || undefined, messages: toClaude(req, `${c.id}/${req.model}`), cache_control: { type: 'ephemeral' }, ...thinking, ...(betas.length ? { betas } : {}),
      ...(req.tools.length ? { tools: req.tools.map((t) => { const f = toFunction(t).function; return { name: f.name, description: f.description, input_schema: f.parameters as Anthropic.Beta.BetaTool.InputSchema }; }) } : {}),
    }, { signal });
    let text = '';
    let thought = 0;
    let note = '';
    let shown = '';
    const readable = !!req.reasoning && less < 2; // then these blocks are Anthropic's own summary
    for await (const e of stream) {
      alive();
      if (e.type === 'content_block_start' && e.content_block.type === 'thinking') { note = ''; hooks.onThinking(thought); if (shown) shown += '\n\n'; }
      if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') hooks.onText(text += e.delta.text);
      if (e.type === 'content_block_delta' && e.delta.type === 'thinking_delta') { note += e.delta.thinking; hooks.onThinking(thought += e.delta.thinking.length); if (readable) hooks.onReasoning?.(shown += e.delta.thinking); }
      if (e.type === 'content_block_stop' && note.trim()) { if (UPDATES.test(req.model) && !readable) hooks.onProgress?.(note.trim()); note = ''; }
    }
    const m = await stream.finalMessage();
    if (m.stop_reason === 'refusal') throw new Error(`${c.label} declined to answer this${m.stop_details?.explanation ? `: ${m.stop_details.explanation}` : '.'} You can rephrase it or switch to another model.`);
    if (!m.stop_reason) throw new CloudError(`${c.label} stopped in the middle of its reply.`, 503);
    const uses = m.content.filter((b) => b.type === 'tool_use');
    const bad = uses.find((b) => !b.input || typeof b.input !== 'object' || Array.isArray(b.input));
    const cut = m.stop_reason === 'max_tokens' || m.stop_reason === 'model_context_window_exceeded';
    const native = m.content.flatMap((b): Block[] => b.type === 'thinking' ? [{ type: 'thinking', thinking: b.thinking, signature: b.signature }] : b.type === 'redacted_thinking' ? [{ type: 'redacted_thinking', data: b.data }]
      : b.type === 'text' ? (b.text.trim() ? [{ type: 'text', text: b.text }] : []) : b.type === 'tool_use' ? [{ type: 'tool_use', id: b.id, name: b.name, input: b.input }] : []);
    const u = m.usage;
    return {
      text, usage: { input: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: u.output_tokens }, finish: cut && !uses.length ? 'length' : 'stop',
      // A request that was cut off in the middle could be read as something else, so it never runs.
      ...(bad || (cut && uses.length) ? { toolCalls: [], malformed: 'The tool request was cut off.' } : { toolCalls: uses.map((b) => ({ id: '', name: b.name, args: b.input as Record<string, unknown> })), native: native.some((b) => /thinking/.test(b.type)) ? native : undefined }),
    };
  } catch (err) {
    if (signal.aborted || !(err instanceof Anthropic.APIError)) throw err;
    if (err instanceof Anthropic.APIConnectionError) throw Object.assign(new TypeError('fetch failed'), { cause: (err as Error & { cause?: { cause?: unknown } }).cause?.cause ?? err.cause });
    const busy = /overloaded/.test(JSON.stringify(err.error ?? '')) ? 529 : 0;
    throw explain(c.label, err.status ?? (busy || 400), JSON.stringify(err.error ?? err.message), key, err.headers?.get('retry-after'));
  }
}
