// The cloud providers, against small servers on this PC that speak their formats. No real provider
// is contacted and no real key is used: the keys below are made up.
import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { claudeThinking } from '../src/core/cloud/anthropic.ts';
import { Connections } from '../src/core/cloud/connections.ts';
import { discover, firstChoice } from '../src/core/cloud/models.ts';
import { checkBase, pinnedFetch } from '../src/core/cloud/net.ts';
import { isPrivateIp } from '../src/shared/network.ts';
import { chatEffort, CloudSource } from '../src/core/cloud/provider.ts';
import type { Provider, TurnHooks, TurnRequest } from '../src/core/providers/types.ts';
import { redact } from '../src/core/redact.ts';
import { Store } from '../src/core/store.ts';
import { detectKey, KEY_IN_TEXT, type CloudConnection } from '../src/shared/cloud.ts';
import { applyDepth, DEPTHS, explainDepth, type Effort } from '../src/shared/thinking.ts';
import { fakeHost, setup, tool } from './helpers.ts';

const KEY = 'sk-madeup-0123456789abcdefghijKLMN';
interface Seen { url: string; headers: IncomingHttpHeaders; body: any }
type Answer = { status?: number; json?: unknown; events?: unknown[]; text?: string; headers?: Record<string, string>; named?: boolean };

async function stand(answer: (r: Seen, n: number) => Answer) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; }).on('end', () => {
      const r = { url: req.url!, headers: req.headers, body: raw ? JSON.parse(raw) : undefined };
      seen.push(r);
      const a = answer(r, seen.length);
      res.writeHead(a.status ?? 200, { 'content-type': a.events ? 'text/event-stream' : 'application/json', ...a.headers });
      if (a.events) { for (const e of a.events) res.write(`${a.named ? `event: ${(e as any).type}\n` : ''}data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`); res.end(); } else res.end(a.text ?? JSON.stringify(a.json ?? {}));
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => { server.closeAllConnections(); server.close(); } };
}
const connection = (base: string, over: Partial<CloudConnection> = {}): CloudConnection => ({ id: 'cloud-test-1234', provider: 'custom', label: 'Standin', base, protocol: 'chat', local: true, ending: 'KLMN', addedAt: 1, models: [], shown: [], ...over });
const request = (over: Partial<TurnRequest> = {}): TurnRequest => ({ taskId: 't', conversationId: 'c', model: 'm', round: 1, system: 'sys', skills: [], messages: [{ seq: 1, entry: { role: 'user', content: 'hi' } }], tools: [tool('look', () => '')], ...over });
const source = (c: CloudConnection, learned: [string, Effort[]][] = []) => new CloudSource({ get: () => c, key: async () => KEY, learn: (m, e) => { learned.push([m, e]); }, pause: 1 });
function watch() { const notices: string[] = []; const thought: number[] = []; let text = ''; const hooks: TurnHooks = { signal: AbortSignal.timeout(10_000), onText: (t) => { text = t; }, onThinking: (n) => { thought.push(n); }, onRelay() {}, onNotice: (_k, t, d) => notices.push(`${t}: ${d}`) }; return { hooks, notices, thought, text: () => text }; }
const said = (text: string, finish = 'stop') => ({ events: [{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5 } }, '[DONE]'] });

test('a key is matched to its provider by its form, and never guessed', () => {
  assert.equal(detectKey('sk-ant-api03-abcdefghijklmnop').provider, 'anthropic');
  assert.equal(detectKey('  sk-or-v1-abcdefghijklmnopqrst ').provider, 'openrouter');
  assert.equal(detectKey('gsk_abcdefghijklmnopqrstuv').provider, 'groq');
  assert.equal(detectKey('sk-proj-abcdefghijklmnopqrstuv').provider, 'openai');
  assert.equal(detectKey('AIzaSyabcdefghijklmnopqrstuv').provider, 'gemini');
  const unclear = detectKey(`sk-${'0a'.repeat(16)}`);
  assert.equal(unclear.provider, undefined);
  assert.deepEqual(unclear.candidates, ['openai', 'deepseek', 'qwen']);
  assert.deepEqual(detectKey('something-else-entirely-here'), { candidates: [] });
  assert.match(detectKey('sk-ant-admin01-abcdefghijklmn').problem!, /admin key/);
  assert.match(detectKey('two words here and more').problem!, /no spaces/);
  assert.ok(KEY_IN_TEXT.test('my key is gsk_abcdefghijklmnopqrstuvwxyz0123456789 ok'));
  assert.ok(!KEY_IN_TEXT.test('what does sk-learn do, and is hf_hub a package?'));
});

test('six modes become what each model really has', () => {
  const all: Effort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  assert.deepEqual(DEPTHS.map((d) => applyDepth(d, all).effort), ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(DEPTHS.map((d) => applyDepth(d, ['low', 'medium', 'high']).effort), ['low', 'low', 'medium', 'high', 'high', 'high']);
  assert.deepEqual(DEPTHS.map((d) => applyDepth(d, ['none', 'on']).effort), ['none', 'on', 'on', 'on', 'on', 'on']);
  assert.deepEqual(DEPTHS.map((d) => applyDepth(d, ['none', 'high']).effort), ['none', 'high', 'high', 'high', 'high', 'high']);
  assert.deepEqual(DEPTHS.map((d) => applyDepth(d, []).effort), [undefined, undefined, undefined, undefined, undefined, undefined]);
  assert.equal(explainDepth('max', all, 'X'), '');
  assert.match(explainDepth('max', ['low', 'high'], 'X'), /no level for Max.*high/);
  assert.match(explainDepth('none', ['low', 'high'], 'X'), /can't switch thinking off.*low/);
  assert.match(explainDepth('high', [], 'X'), /no thinking setting/);
});

test('each provider is told in its own words how much to think', () => {
  assert.deepEqual(chatEffort('deepseek', 'm', 'none'), { thinking: { type: 'disabled' } });
  assert.deepEqual(chatEffort('deepseek', 'm', 'max'), { thinking: { type: 'enabled' }, reasoning_effort: 'max' });
  assert.deepEqual(chatEffort('openrouter', 'm', 'xhigh'), { reasoning: { effort: 'xhigh' } });
  assert.deepEqual(chatEffort('together', 'm', 'none'), { reasoning: { enabled: false } });
  assert.deepEqual(chatEffort('groq', 'qwen/qwen3.8', 'high'), { reasoning_effort: 'high', reasoning_format: 'parsed' });
  assert.deepEqual(chatEffort('groq', 'openai/gpt-oss-20b', 'low'), { reasoning_effort: 'low' });
  assert.deepEqual(chatEffort('gemini', 'm', undefined), {});
  assert.deepEqual(claudeThinking('claude-sonnet-5-5', 'none').thinking, { type: 'between_tools' });
  assert.deepEqual(claudeThinking('claude-opus-4-8', 'none').thinking, { type: 'disabled' });
  assert.equal((claudeThinking('claude-opus-5-5', 'max') as any).output_config.effort, 'max');
  assert.deepEqual(claudeThinking('claude-haiku-4-5', 'medium'), { betas: [], thinking: { type: 'enabled', budget_tokens: 8192 } });
});

test('addresses: only https to the outside, only on purpose to the inside, never anywhere else', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.100.1.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:a00:1', '64:ff9b::a00:1', '::ffff:0:a00:1', '::10.0.0.1', '2002:a00:1::', 'fe80::1%12', '[::1]', 'nonsense']) assert.ok(isPrivateIp(ip), ip);
  for (const ip of ['1.1.1.1', '172.32.0.1', '2606:4700::1111', '64:ff9b::101:101', '::ffff:1.1.1.1']) assert.ok(!isPrivateIp(ip), ip);
  assert.throws(() => checkBase('http://api.example.com/v1', false), /https/);
  assert.throws(() => checkBase('https://192.168.1.5/v1', false), /your own PC or network/);
  assert.throws(() => checkBase('https://user:pw@api.example.com', false), /name or password/);
  assert.throws(() => checkBase('https://api.example.com/v1?to=x', false), /without \?/);
  assert.throws(() => checkBase('http://api.example.com/v1', true), /not on your own/);
  assert.throws(() => checkBase('file:///c:/x', true));
  const s = await stand((r) => (r.url === '/go' ? { status: 302, headers: { location: 'http://127.0.0.1:1/stolen' } } : { json: { ok: true } }));
  const f = pinnedFetch({ base: s.base, local: true });
  assert.equal((await f(`${s.base}/x`)).status, 200);
  await assert.rejects(f('https://example.com/x'), /did not choose/);
  await assert.rejects(f(`${s.base}/go`), TypeError);
  // A public looking name that leads into the own network. localtest.me style names resolve to 127.0.0.1.
  await assert.rejects(pinnedFetch({ base: 'https://localhost.example', local: false })('https://127.0.0.1/x'), /did not choose/);
  s.close();
});

test('chat format: text, tools, usage and the model\'s own notes come back; the key only in the header', async () => {
  const s = await stand((_r, n) => (n === 1 ? { events: [
    { choices: [{ delta: { reasoning_content: 'secret ' } }] }, { choices: [{ delta: { reasoning_content: 'thoughts' } }] }, { choices: [{ delta: { content: 'Looking.' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'theirs', function: { name: 'look', arguments: '{"n"' } }] } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':1}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } }, '[DONE]'] } : said('done')));
  const c = connection(s.base, { provider: 'deepseek', models: [{ id: 'm', label: 'M', tools: true, vision: false, efforts: ['none', 'low', 'high', 'max'], sure: true }] });
  const w = watch();
  const one = await source(c).turn(request({ effort: 'high' }), w.hooks);
  assert.deepEqual([one.text, one.toolCalls[0].name, one.toolCalls[0].args, one.usage], ['Looking.', 'look', { n: 1 }, { input: 100, output: 20, thinking: undefined }]);
  assert.deepEqual(w.thought, [7, 15], 'only how much it thought, not what');
  assert.equal(s.seen[0].headers.authorization, `Bearer ${KEY}`);
  assert.ok(!s.seen[0].url.includes(KEY) && !JSON.stringify(s.seen[0].body).includes(KEY));
  assert.equal(s.seen[0].body.reasoning_effort, 'high');
  // The next round: the same model gets its reasoning back, another one never does.
  const entry = { role: 'assistant' as const, content: 'Looking.', toolCalls: [{ id: 'mine', name: 'look', args: { n: 1 } }], native: { by: `${c.id}/m`, data: one.native } };
  const messages = [{ seq: 1, entry: { role: 'user' as const, content: 'hi' } }, { seq: 2, entry }, { seq: 3, entry: { role: 'tool' as const, callId: 'mine', name: 'look', content: 'seen' } }];
  await source(c).turn(request({ messages }), w.hooks);
  assert.equal(s.seen[1].body.messages[2].reasoning_content, 'secret thoughts');
  await source({ ...c, provider: 'custom' }).turn(request({ model: 'other', messages }), w.hooks);
  assert.ok(!JSON.stringify(s.seen[2].body).includes('secret thoughts'));
  s.close();
});

test('OpenAI\'s newer format: sealed reasoning travels along, nothing is stored there', async () => {
  const items = [{ type: 'reasoning', id: 'r1', encrypted_content: 'sealed' }, { type: 'function_call', id: 'f1', call_id: 'call_9', name: 'look', arguments: '{"n":2}' }];
  const s = await stand((_r, n) => (n === 1 ? { events: [{ type: 'response.output_item.added', item: items[0] }, ...items.map((item) => ({ type: 'response.output_item.done', item })), { type: 'response.completed', response: { usage: { input_tokens: 7, output_tokens: 3 } } }] }
    : { events: [{ type: 'response.output_text.delta', delta: 'Hi ' }, { type: 'response.output_text.delta', delta: 'there' }, { type: 'response.completed', response: {} }] }));
  const c = connection(s.base, { provider: 'openai', protocol: 'responses' });
  const w = watch();
  const one = await source(c).turn(request({ effort: 'xhigh' }), w.hooks);
  assert.deepEqual([one.toolCalls[0].args, one.usage!.input], [{ n: 2 }, 7]);
  const b = s.seen[0].body;
  assert.deepEqual([s.seen[0].url, b.store, b.reasoning, b.tools[0].name, b.tools[0].strict], ['/responses', false, { effort: 'xhigh' }, 'look', false]);
  const two = await source(c).turn(request({ messages: [{ seq: 1, entry: { role: 'user', content: 'hi' } }, { seq: 2, entry: { role: 'assistant', content: '', toolCalls: [{ id: 'mine', name: 'look', args: { n: 2 } }], native: { by: `${c.id}/m`, data: one.native } } }, { seq: 3, entry: { role: 'tool', callId: 'mine', name: 'look', content: 'seen' } }] }), w.hooks);
  assert.equal(two.text, 'Hi there');
  assert.deepEqual(s.seen[1].body.input.slice(1), [...items, { type: 'function_call_output', call_id: 'call_9', output: 'seen' }]);
  s.close();
});

test('Claude: thinking blocks go back unchanged, progress notes reach the user, refusals are explained', async () => {
  const start = { type: 'message_start', message: { id: 'x', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 50, output_tokens: 1 } } };
  const end = (stop_reason: string) => [{ type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 9 } }, { type: 'message_stop' }];
  const s = await stand((_r, n) => (n === 1 ? { named: true, events: [start,
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Found the file.' } }, { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG' } }, { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'look', input: {} } }, { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"n":3}' } }, { type: 'content_block_stop', index: 1 }, ...end('tool_use')] }
    : n === 2 ? { named: true, events: [start, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } }, { type: 'content_block_stop', index: 0 }, ...end('end_turn')] }
    : { named: true, events: [start, ...end('refusal')] }));
  const c = connection(s.base, { provider: 'anthropic', protocol: 'anthropic' });
  const w = watch();
  const notes: string[] = [];
  const hooks = { ...w.hooks, onProgress: (t: string) => { notes.push(t); } };
  const model = 'claude-opus-5-5';
  const one = await source(c).turn(request({ model, effort: 'max' }), hooks);
  assert.deepEqual([one.toolCalls[0].args, notes], [{ n: 3 }, ['Found the file.']]);
  const first = s.seen[0];
  assert.equal(first.headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual([first.body.output_config.effort, first.body.thinking.type, first.body.thinking.block_binding.prefix_mismatch_behavior], ['max', 'adaptive', 'drop_block']);
  const two = await source(c).turn(request({ model, effort: 'max', messages: [{ seq: 1, entry: { role: 'user', content: 'hi' } }, { seq: 2, entry: { role: 'assistant', content: '', toolCalls: [{ id: 'mine', name: 'look', args: { n: 3 } }], native: { by: `${c.id}/${model}`, data: one.native } } }, { seq: 3, entry: { role: 'tool', callId: 'mine', name: 'look', content: 'seen' } }] }), hooks);
  assert.equal(two.text, 'Done.');
  assert.deepEqual(s.seen[1].body.messages[1].content[0], { type: 'thinking', thinking: 'Found the file.', signature: 'SIG' });
  assert.equal(s.seen[1].body.messages[2].content[0].tool_use_id, 'toolu_1');
  await assert.rejects(source(c).turn(request({ model }), hooks), /declined to answer/);
  s.close();
});

test('a refused thinking level is replaced, said out loud and remembered', async () => {
  const s = await stand((r) => (['xhigh', 'max'].includes(r.body.reasoning_effort) ? { status: 400, json: { error: { message: `Unsupported value: 'reasoning_effort' does not support '${r.body.reasoning_effort}'. Supported values are: 'low', 'medium', and 'high'.` } } } : said('ok')));
  const learned: [string, Effort[]][] = [];
  const w = watch();
  assert.equal((await source(connection(s.base), learned).turn(request({ effort: 'max' }), w.hooks)).text, 'ok');
  assert.equal(s.seen.at(-1)!.body.reasoning_effort, 'high');
  assert.deepEqual(learned, [['m', ['low', 'medium', 'high']]]);
  assert.match(w.notices[0], /refused this thinking level.*level "high"/);
  s.close();
});

test('a busy provider is asked again a few times, a wrong key is not, and no error shows the key', async () => {
  const s = await stand((_r, n) => (n < 3 ? { status: 503, text: '<html>gateway</html>' } : said('back')));
  const w = watch();
  assert.equal((await source(connection(s.base)).turn(request(), w.hooks)).text, 'back');
  assert.equal(w.notices.length, 2);
  s.close();
  const down = await stand(() => ({ status: 429, json: { error: { message: 'slow down' } } }));
  await assert.rejects(source(connection(down.base)).turn(request(), watch().hooks), /reached a limit at Standin.*slow down/);
  assert.equal(down.seen.length, 4, 'never endlessly');
  down.close();
  const no = await stand(() => ({ status: 401, json: { error: { message: `Incorrect API key provided: ${KEY}. Also ${Buffer.from(KEY).toString('base64')}` } } }));
  await assert.rejects(source(connection(no.base)).turn(request(), watch().hooks), (e: Error) => { assert.match(e.message, /did not accept the key/); assert.ok(!e.message.includes(KEY) && !e.message.includes(Buffer.from(KEY).toString('base64').slice(0, 20)), e.message); return true; });
  assert.equal(no.seen.length, 1);
  no.close();
});

test('models are found with what the provider says about them', async () => {
  const s = await stand((r) => r.url === '/key' ? { json: {} } : r.url.startsWith('/v1/models') ? { json: { data: [{ id: 'claude-x', display_name: 'Claude X', max_input_tokens: 1e6, max_tokens: 128000, capabilities: { image_input: { supported: true }, effort: { low: { supported: true }, high: { supported: true }, max: { supported: true }, xhigh: { supported: false } } } }] } }
    : { json: { data: [{ id: 'big/paid', name: 'Paid', created: 5, context_length: 9, pricing: { prompt: '0.000002', completion: '0.00001' }, supported_parameters: ['tools'], architecture: { input_modalities: ['text', 'image'] }, reasoning: { mandatory: true, supported_efforts: null } }, { id: 'small/free:free', name: 'Free one', created: 4, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }, { id: 'text-embedding-3', name: 'E', architecture: { output_modalities: ['embeddings'] } }] } });
  const or = connection(s.base, { provider: 'openrouter' });
  const list = await discover(or, KEY);
  assert.deepEqual(list.map((m) => m.id), ['big/paid', 'small/free:free']);
  assert.deepEqual([list[0].vision, list[0].efforts.includes('none'), list[0].price!.map(Math.round), list[1].free], [true, false, [2, 10], true]);
  assert.deepEqual(firstChoice(or, list), ['small/free:free'], 'nobody spends money by accident');
  const [claude] = await discover(connection(s.base, { provider: 'anthropic', protocol: 'anthropic' }), KEY);
  assert.deepEqual([claude.label, claude.efforts, claude.out], ['Claude X', ['low', 'high', 'max'], 128000]);
  s.close();
});

test('connections: a wrong key never replaces a good one, keys are in no stored text, removal is complete', async () => {
  const s = await stand((r) => (r.headers.authorization === 'Bearer good-key-good-key-1' ? { json: { data: [{ id: 'model-a' }, { id: 'model-b' }] } } : { status: 401, json: { error: { message: 'bad key' } } }));
  const store = new Store(':memory:');
  const vault = new Map<string, string>([['a--new', 'good-key-good-key-1'], ['b--new', 'wrong-key-wrong-key']]);
  const providers = new Map<string, Provider>();
  const host = fakeHost({ key: async (id) => vault.get(id) ?? Promise.reject(new Error('none')) });
  const cs = new Connections(store, host, providers, () => {});
  const id = 'cloud-0000000001';
  const c = await cs.connect({ id, slot: 'a--new', ending: 'ey-1', provider: 'custom', label: 'Mine', base: `${s.base}/`, local: true });
  assert.deepEqual([c.shown, c.ok, providers.has(id)], [['model-a', 'model-b'], true, true]);
  await assert.rejects(cs.connect({ id, slot: 'b--new', ending: 'key', provider: 'custom', label: 'Mine', base: 'http://127.0.0.1:1', local: true }), /did not accept the key/);
  assert.deepEqual([cs.get(id).ending, cs.get(id).base], ['ey-1', s.base], 'the old key and address stay');
  assert.ok(!JSON.stringify(store.getConnections()).includes('good-key'));
  assert.ok(!redact('the key is good-key-good-key-1 here').includes('good-key-good-key-1'), 'a saved key is hidden in any text');
  await assert.rejects(cs.connect({ id: 'cloud-0000000002', slot: 'a--new', ending: 'x', provider: 'custom', base: 'http://api.example.com', local: false }), /https/);
  await assert.rejects(cs.connect({ id: '../../etc', slot: 'a--new', ending: 'x', provider: 'openai' }), /Not allowed/);
  await cs.remove(id);
  assert.deepEqual([cs.list(), providers.size], [[], 0]);
  s.close();
});

test('the modes reach the model, and the highest ones check their answer once', async () => {
  const look = () => tool('look', () => 'fact');
  const call = (n: number) => ({ toolCalls: [{ id: '', name: 'look', args: { n } }] });
  const over: Partial<Provider> = { effortsOf: () => ['low', 'medium', 'high', 'max'] };
  const efforts: unknown[] = [];
  const t = setup([(r) => { efforts.push(r.effort); return call(1); }, (r) => { efforts.push(r.effort); return call(2); }, { text: 'It is 5.' }, { text: 'CHECKED' }], [look()], undefined, undefined, [], {}, over);
  await t.ask('q', 'ultra');
  assert.deepEqual(efforts, ['high', 'high'], 'no extra high level, so the nearest one');
  assert.equal(t.last().content, 'It is 5.');
  assert.ok(t.last().task!.steps.some((s) => s.title === 'm has no level for Ultra'));
  assert.ok(t.last().task!.steps.some((s) => s.title === 'Checking the answer'));
  assert.ok(!JSON.stringify(t.store.getTranscript('c')).includes('CHECKED'));
  for (const [last, want] of [['It is 5. CHECKED', 'It is 5.'], ['**CHECKED**', 'It is 5.'], ['It is 7.\n\nCHECKED.', 'It is 7.']] as const) {
    const again = setup([call(1), call(2), { text: 'It is 5.' }, call(3), { text: last }], [look()], undefined, undefined, [], {}, over);
    await again.ask('q', 'ultra');
    assert.equal(again.last().content, want, 'the word never reaches the user, also after another lookup');
    assert.ok(!again.store.getTranscript('c').some((m) => m.entry.role === 'assistant' && m.entry.content.includes('CHECKED')));
  }
  const repeated = setup([call(1), call(2), { text: 'It is 5.' }, { text: 'It is 5.\n\nCHECKED' }], [look()], undefined, undefined, [], {}, over);
  await repeated.ask('q', 'ultra');
  assert.equal(repeated.last().content, 'It is 5.');
  const fixed = setup([call(1), call(2), { text: 'It is 5.' }, { text: 'It is 6, as the second lookup shows.' }], [look()], undefined, undefined, [], {}, over);
  await fixed.ask('q', 'max');
  assert.equal(fixed.last().content, 'It is 6, as the second lookup shows.');
  const simple = setup([{ text: 'Four.' }], [look()], undefined, undefined, [], {}, over);
  await simple.ask('2+2', 'max');
  assert.equal(simple.requests.length, 1, 'a simple question is not investigated');
  const fast = setup([call(1), call(2), { text: 'Done.' }], [look()], undefined, undefined, [], {}, { effortsOf: () => ['none', 'on'] });
  await fast.ask('q', 'none');
  assert.equal(fast.requests.every((r) => r.effort === 'none'), true);
});

test('limits end a task with an answer instead of going on forever', async () => {
  const store = new Store(':memory:');
  store.saveSettings({ limits: { maxRounds: 5, maxMinutes: 45, cloudTokens: 50, rounds: {} } });
  const t = setup([...Array.from({ length: 5 }, (_, n) => ({ toolCalls: [{ id: '', name: 'look', args: { n } }] })), { text: 'This far I got.' }], [tool('look', () => 'x')], undefined, store);
  await t.ask('q', 'max');
  assert.equal(t.last().content, 'This far I got.');
  assert.ok(t.last().task!.steps.some((s) => s.title.startsWith('Reached the limit')));
  store.saveSettings({ limits: { maxRounds: 100, maxMinutes: 45, cloudTokens: 50, rounds: {} } });
  const spend = setup([{ toolCalls: [{ id: '', name: 'look', args: { n: 1 } }], usage: { input: 60_000, output: 10 } }, { text: 'Enough.' }], [tool('look', () => 'x')], undefined, store, [], {}, { kind: 'cloud' });
  await spend.ask('q', 'medium');
  assert.equal(spend.last().content, 'Enough.');
  assert.match(spend.last().task!.steps.find((s) => s.title.startsWith('Reached'))!.output!, /50,000 tokens/);
  assert.equal(spend.last().task!.usage!.input, 60_000);
});
