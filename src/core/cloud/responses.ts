// OpenAI's Responses format. Its newest models use tools and thinking together only through this one.
// Nothing is stored at OpenAI (`store: false`); the sealed reasoning travels with the chat instead.
import type { CloudConnection } from '../../shared/cloud.ts';
import { parseCalls, pictureUrl, sse } from '../providers/chat-format.ts';
import { toFunction } from '../providers/ollama.ts';
import { withSkills, type TurnHooks, type TurnRequest, type TurnResult, type Usage } from '../providers/types.ts';
import { CloudError, explain, pinnedFetch } from './net.ts';
import { authHeaders } from './models.ts';

type Item = Record<string, any>;

export function toInput(req: TurnRequest, by: string): Item[] {
  const ids = new Map<string, string>(); // Cinderpanda's id of a request -> the one OpenAI gave it
  return req.messages.flatMap(({ entry: m }): Item[] => {
    if (m.role === 'user') return [{ role: 'user', content: [{ type: 'input_text', text: m.content }, ...(m.pictures ?? []).map((p) => ({ type: 'input_image', image_url: pictureUrl(p) }))] }];
    if (m.role === 'tool') return [{ type: 'function_call_output', call_id: ids.get(m.callId) ?? m.callId, output: m.content }];
    if (m.native?.by === by) {
      const items = m.native.data as Item[];
      items.filter((i) => i.type === 'function_call').forEach((i, n) => { const mine = m.toolCalls?.[n]?.id; if (mine) ids.set(mine, i.call_id); });
      return items;
    }
    return [...(m.content ? [{ role: 'assistant', content: m.content }] : []), ...(m.toolCalls ?? []).map((c) => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.args) }))];
  });
}

export async function responsesTurn(c: CloudConnection, key: string, req: TurnRequest, hooks: TurnHooks, signal: AbortSignal, alive: () => void): Promise<TurnResult> {
  const body = {
    model: req.model, stream: true, store: false, instructions: withSkills(req) || undefined, input: toInput(req, `${c.id}/${req.model}`),
    ...(req.effort ? { reasoning: { effort: req.effort, ...(req.reasoning && req.effort !== 'none' ? { summary: 'auto' } : {}) }, include: ['reasoning.encrypted_content'] } : {}),
    ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: 'function', ...toFunction(t).function, strict: false })) } : {}),
  };
  const res = await pinnedFetch(c)(`${c.base}/responses`, { method: 'POST', signal, headers: { ...authHeaders(c, key), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) throw explain(c.label, res.status, await res.text().catch(() => ''), key, res.headers.get('retry-after'));
  let text = '';
  let thought = 0;
  let summary = '';
  let usage: Usage | undefined;
  let finish: TurnResult['finish'] | undefined;
  const items: Item[] = [];
  for await (const data of sse(res.body)) {
    alive();
    if (!data || data === '[DONE]') continue;
    const e = JSON.parse(data) as Item;
    switch (e.type) {
      case 'response.output_text.delta': case 'response.refusal.delta': hooks.onText(text += e.delta ?? ''); break;
      case 'response.reasoning_summary_part.added': if (summary) summary += '\n\n'; break;
      case 'response.reasoning_summary_text.delta': hooks.onThinking(thought += (e.delta ?? '').length); if (req.reasoning) hooks.onReasoning?.(summary += e.delta ?? ''); break;
      case 'response.reasoning_text.delta': hooks.onThinking(thought += (e.delta ?? '').length); break;
      case 'response.output_item.added': if (e.item?.type === 'reasoning') hooks.onThinking(thought); break;
      case 'response.output_item.done': if (['reasoning', 'message', 'function_call'].includes(e.item?.type)) items.push(e.item); break;
      case 'response.completed': case 'response.incomplete': {
        const u = e.response?.usage;
        if (u) usage = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, thinking: u.output_tokens_details?.reasoning_tokens };
        if (e.type === 'response.incomplete' && e.response?.incomplete_details?.reason === 'content_filter') throw new Error(`${c.label} declined to answer this.`);
        finish = e.type === 'response.incomplete' ? 'length' : 'stop';
        break;
      }
      case 'response.failed': case 'error': {
        const err = e.response?.error ?? e.error ?? e;
        throw explain(c.label, /rate_limit/.test(err.code) ? 429 : /server|overload/.test(err.code) ? 503 : 400, JSON.stringify({ error: { message: err.message ?? err.code } }), key);
      }
    }
  }
  if (!finish) throw new CloudError(`${c.label} stopped in the middle of its reply.`, 503);
  const parsed = parseCalls(items.filter((i) => i.type === 'function_call').map((i) => ({ name: i.name, args: i.arguments ?? '' })));
  return { text, ...parsed, finish: parsed.toolCalls.length ? 'stop' : finish, usage, native: items.some((i) => i.type === 'reasoning') ? items : undefined };
}
