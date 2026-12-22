// Which models a key may really use, which thinking levels a model really has, and thoughts that
// arrive inside a reply. Against small servers on this PC. No real provider or key is involved.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { account, applyAccount } from '../src/core/cloud/access.ts';
import { Connections } from '../src/core/cloud/connections.ts';
import { discover, openModelEfforts } from '../src/core/cloud/models.ts';
import { explain, lockOf } from '../src/core/cloud/net.ts';
import { chatEffort, CloudSource } from '../src/core/cloud/provider.ts';
import { OpenAiLocalProvider, LOCAL_RUNTIMES, templateEfforts } from '../src/core/providers/openai-local.ts';
import { Thoughts } from '../src/core/providers/thoughts.ts';
import type { TurnHooks, TurnRequest } from '../src/core/providers/types.ts';
import { Store } from '../src/core/store.ts';
import { cloudForSite, type Access, type CloudConnection } from '../src/shared/cloud.ts';
import { fitDepth, offered, type Effort } from '../src/shared/thinking.ts';
import { fakeHost, tool } from './helpers.ts';

interface Seen { url: string; body: any }
async function stand(answer: (r: Seen) => { status?: number; json?: unknown; events?: unknown[] }) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; }).on('end', () => {
      const r = { url: req.url!, body: raw ? JSON.parse(raw) : undefined };
      seen.push(r);
      const a = answer(r);
      res.writeHead(a.status ?? 200, { 'content-type': a.events ? 'text/event-stream' : 'application/json' });
      if (a.events) { for (const e of a.events) res.write(`data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`); res.end(); } else res.end(JSON.stringify(a.json ?? {}));
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => { server.closeAllConnections(); server.close(); } };
}
const connection = (base: string, over: Partial<CloudConnection> = {}): CloudConnection => ({ id: 'cloud-test-1234', provider: 'custom', label: 'Standin', base, protocol: 'chat', local: true, ending: 'KLMN', addedAt: 1, models: [], shown: [], ...over });
const model = (id: string, over = {}) => ({ id, label: id, tools: true, vision: false, efforts: ['low', 'high'] as Effort[], sure: false, ...over });
const request = (over: Partial<TurnRequest> = {}): TurnRequest => ({ taskId: 't', conversationId: 'c', model: 'm', round: 1, system: 'sys', skills: [], messages: [{ seq: 1, entry: { role: 'user', content: 'hi' } }], tools: [tool('look', () => '')], ...over });
const watch = () => { const w = { text: '', reasoning: undefined as string | undefined, thought: 0, notices: [] as string[] }; const hooks: TurnHooks = { signal: AbortSignal.timeout(10_000), onText: (t) => { w.text = t; }, onThinking: (n) => { w.thought = n; }, onReasoning: (t) => { w.reasoning = t; }, onNotice: (_k, t) => { w.notices.push(t); }, onRelay() {} }; return { w, hooks }; };
const GEMINI_FREE = [{ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-4-neon', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }];

test('a refusal is only a lock when the provider says this key can\'t have the model', () => {
  const lock = (status: number, body: unknown) => explain('X', status, JSON.stringify(body), 'k').lock;
  const free = explain('Google Gemini', 429, JSON.stringify(GEMINI_FREE), 'k');
  assert.deepEqual([free.lock, free.freePlan, free.temporary], ['plan', true, false]);
  assert.equal(lock(429, { error: { message: 'Quota exceeded, limit: 20, try again in 30s', status: 'RESOURCE_EXHAUSTED' } }), undefined, 'a limit for today is no lock');
  assert.equal(lock(429, { error: { type: 'insufficient_quota', code: 'credit_balance_exhausted', message: 'x' } }), 'credit');
  assert.equal(lock(402, { message: 'no', code: 2314 }), 'plan');
  assert.equal(lock(402, { error: { message: 'Insufficient Balance' } }), 'credit');
  assert.equal(lock(400, { error: { message: 'Your credit balance is too low to access the Anthropic API.' } }), 'credit');
  assert.equal(lock(403, { error: { code: 'model_permission_blocked_org', message: 'blocked' } }), 'permission');
  assert.equal(lock(403, { error: { message: 'Your input was flagged by moderation' } }), undefined, 'that was about the message');
  assert.equal(lock(403, { error: { message: 'Country, region, or territory not supported' } }), 'region');
  assert.equal(lock(400, { error: { status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' } }), 'region');
  assert.equal(lock(403, { error: { code: 'AllocationQuota.FreeTierOnly', message: 'The free tier of the model has been exhausted.' } }), 'quota');
  assert.equal(lock(404, { error: { code: 'model_not_found', message: 'The model `x` does not exist or you do not have access to it.' } }), 'gone');
  for (const [s, m] of [[400, 'This model does not support the parameter max_tokens'], [503, 'overloaded'], [500, 'model not found in cache'], [401, 'bad key'], [400, "Unsupported value: 'reasoning_effort' does not support 'max'"]] as const) assert.equal(lockOf(s, m, ''), undefined, m);
  assert.equal(explain('X', 403, '<html>proxy</html>', 'k').lock, undefined);
});

test('a connection on the own PC is not tried out, and a public one never reaches the home network', async () => {
  const s = await stand(() => ({ json: {} }));
  const store = new Store(':memory:');
  const cs = new Connections(store, fakeHost({ key: async () => 'made-up-key-12345' }), new Map(), () => {});
  for (const local of [true, false]) {
    store.saveConnections([connection(s.base, { local, models: [model('a')], shown: [] })]);
    cs.show('cloud-test-1234', ['a']);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(store.getConnections()[0].checking, undefined, 'never stored');
    await cs.settled('cloud-test-1234');
    assert.equal(cs.get('cloud-test-1234').models[0].access, undefined);
  }
  assert.equal(s.seen.length, 0);
  s.close();
});

test('checking fills the menu up, learns the plan and keeps every answer', async () => {
  const s = await stand((r) => (/neon|carbon/.test(r.body.model) ? { status: 429, json: GEMINI_FREE } : { json: {} }));
  const names = ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.2-flash', 'gemini-3.0-flash'];
  const store = new Store(':memory:');
  const c = connection(s.base, { provider: 'gemini', models: names.map((n) => model(n)), shown: names.slice(0, 6) });
  store.saveConnections([c]);
  const cs = new Connections(store, fakeHost({ key: async () => 'made-up-key-12345' }), new Map(), () => {});
  await (cs as any).tryOut(c.id, 'k', c.shown, true);
  const now = cs.get(c.id);
  assert.equal(now.tier!.level, 'free');
  assert.deepEqual(now.models.map((m) => m.access!.open), [false, false, true, true, true, true, true, true]);
  assert.deepEqual(now.shown, names, 'two more took the place of the two locked ones, which stay to be seen');
  assert.ok(s.seen.every((r) => r.body.max_tokens === 1) && s.seen.length === 8);
  assert.match(cs.lockOf(c.id, 'gemini-4-neon')!, /needs a paid plan/);
  const src = new CloudSource({ get: () => cs.get(c.id), key: async () => 'k', learn() {} });
  await assert.rejects(src.turn(request({ model: 'gemini-4-neon' }), watch().hooks), /^Error: Locked: Google|Locked: Standin/);
  assert.equal(s.seen.length, 8, 'nothing was sent to the locked model');
  const status = await src.status();
  assert.deepEqual([!!status.models[0].lock, !!status.models[2].lock], [true, false]);
  const again = await cs.checkModel(c.id, 'gemini-4-neon');
  assert.equal(again.models[0].access!.open, false);
  assert.equal(s.seen.length, 9);
  s.close();
});

test('a refusal in the middle of work locks the model, an answer opens it', async () => {
  let open = false;
  const s = await stand(() => (open ? { events: [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }] } : { status: 404, json: { error: { code: 'model_not_found', message: 'The model does not exist or you do not have access to it.' } } }));
  const got: Access[] = [];
  const src = new CloudSource({ get: () => connection(s.base, { models: [model('m')] }), key: async () => 'k', learn() {}, access: (_m, a) => { got.push(a); }, pause: 1 });
  await assert.rejects(src.turn(request(), watch().hooks), /does not give your key this model/);
  assert.equal(s.seen.length, 1, 'not tried again');
  open = true;
  await src.turn(request(), watch().hooks);
  assert.deepEqual(got.map((a) => [a.open, a.kind]), [[false, 'gone'], [true, undefined]]);
  s.close();
});

test('account pages decide for all models at once', async () => {
  const s = await stand((r) => (r.url === '/key' ? { json: { data: { is_free_tier: true, limit_remaining: null, free_model_daily_requests: { used: 8, limit: 50, remaining: 42 } } } }
    : r.url === '/models/user' ? { json: { data: [{ id: 'a/paid', pricing: {} }, { id: 'b/free' }] } } : r.url === '/models' ? { json: { data: [{ id: 'a/paid', pricing: { prompt: '1', completion: '1' } }, { id: 'b/free', pricing: { prompt: '0', completion: '0' } }, { id: 'c/blocked', pricing: { prompt: '0', completion: '0' } }] } }
    : r.url === '/user/balance' ? { json: { is_available: false, balance_infos: [{ currency: 'USD', total_balance: '0.00' }] } } : r.url === '/users/me/balance' ? { json: { code: 0, data: { available_balance: 4.5 } } } : { json: { isPro: true, canPay: true } }));
  const or = connection(s.base, { provider: 'openrouter' });
  const a = await account(or, 'k');
  assert.deepEqual([a!.tier.level, a!.tier.detail, a!.credit], ['free', 'Free models today: 42 of 50 requests left.', false]);
  assert.deepEqual(applyAccount(or, a, await discover(or, 'k')).sort((x, y) => x.id.localeCompare(y.id)).map((m) => m.access!.open || m.access!.kind), ['credit', true, 'permission']);
  const ds = await account(connection(s.base, { provider: 'deepseek' }), 'k');
  assert.deepEqual([ds!.tier.level, ds!.credit], ['empty', false]);
  assert.equal((await account(connection(s.base, { provider: 'kimi' }), 'k'))!.tier.level, 'paid');
  assert.equal((await account(connection(s.base, { provider: 'huggingface' }), 'k'))!.tier.level, 'pro');
  assert.equal(await account(connection(s.base, { provider: 'openai' }), 'k'), undefined, 'no page, so nothing is claimed');
  s.close();
});

test('only thinking levels a model has are offered, under the nearest of Cinderpanda\'s names', () => {
  const show = (e: Effort[]) => offered(e).map((o) => `${o.depth}:${o.effort ?? ''}`).join(' ');
  assert.equal(show(['low']), 'simple:low');
  assert.equal(show(['none', 'on']), 'none:none medium:on');
  assert.equal(show(['none', 'high']), 'none:none high:high');
  assert.equal(show(['minimal', 'low', 'medium', 'high', 'xhigh']), 'simple:low medium:medium high:high ultra:xhigh');
  assert.equal(show(['low', 'medium', 'high', 'xhigh', 'max']), 'simple:low medium:medium high:high ultra:xhigh max:max');
  assert.equal(show([]), 'none:');
  assert.deepEqual([fitDepth('max', ['low', 'medium']), fitDepth('none', ['low', 'high']), fitDepth('high', []), fitDepth('simple', ['none', 'on']), fitDepth('max', ['none', 'on']), fitDepth('none', ['none', 'on'])], ['medium', 'simple', 'none', 'medium', 'medium', 'none']);
  assert.deepEqual(openModelEfforts('grok-4.7', 'xai').at(-1), 'xhigh');
  assert.deepEqual(openModelEfforts('kimi-k3.1-pro', 'kimi'), ['low', 'high', 'max']);
  assert.deepEqual(templateEfforts({ chat_template: '{% if enable_thinking %}' }), ['none', 'on']);
  assert.deepEqual(templateEfforts({ chat_template_caps: { reasoning_effort_levels: ['low', 'medium', 'high'], reasoning_effort_rejected: ['none'] } }), ['low', 'medium', 'high']);
  assert.deepEqual(templateEfforts({ chat_template: 'plain' }), []);
  assert.deepEqual(chatEffort('gemini', 'gemini-4-neon', 'xhigh'), { reasoning_effort: 'xhigh' });
  assert.deepEqual(chatEffort('gemini', 'gemini-4-neon', 'xhigh', true), { extra_body: { google: { thinking_config: { thinking_level: 'xhigh', include_thoughts: true } } } });
  assert.deepEqual(chatEffort('qwen', 'qwen4-max', 'none'), { enable_thinking: false });
  for (const site of ['deepseek', 'qwen', 'kimi', 'gemini', 'chatgpt', 'claude']) assert.ok(cloudForSite(site), site);
});

test('thoughts inside a reply never reach the answer, however the pieces are cut', () => {
  const cases: [string, string, string][] = [
    ['<think>plan it</think>\n\nThe answer.', 'The answer.', 'plan it'],
    ['<thought>**Looking**\nfirst</thought>Hello', 'Hello', '**Looking**\nfirst'],
    ['<thought>one</thought><thought>two</thought>Hi', 'Hi', 'onetwo'],
    ['<thought>never closed', '', 'never closed'],
    ['swallowed opening\n</think>\n\nFine.', 'Fine.', 'swallowed opening'],
    ['Plain answer, 3 < 4.', 'Plain answer, 3 < 4.', ''],
    ['<thinner> is no tag', '<thinner> is no tag', ''],
    ['Use the tag `<think>` like this: <think>x</think>.', 'Use the tag `<think>` like this: <think>x</think>.', ''],
    ['```\na\n</think>\n```', '```\na\n</think>\n```', ''],
    ['<', '<', ''],
  ];
  for (const [raw, text, thought] of cases) {
    for (const size of [1, 3, 7, 500]) {
      const t = new Thoughts();
      for (let i = 0; i < raw.length; i += size) { t.push(raw.slice(i, i + size)); assert.ok(!/^<\/?tho|^<\/?thi(nk)?>/.test(t.text), `half a mark was shown: ${t.text}`); }
      t.end();
      assert.deepEqual([t.text, t.thought.trim()], [text, thought.trim()], `${raw} in pieces of ${size}`);
    }
  }
});

test('reasoning is shown only where the provider offers it, and only when asked for', async () => {
  const s = await stand(() => ({ events: [{ choices: [{ delta: { content: '<thou' } }] }, { choices: [{ delta: { content: 'ght>Checking dates' } }] }, { choices: [{ delta: { content: '</thought>It is ' } }] }, { choices: [{ delta: { content: 'Friday.' } }] },
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', text: 'raw' }, { type: 'reasoning.summary', summary: 'A summary' }] }, finish_reason: 'stop' }] }] }));
  const run = async (provider: string, reasoning: boolean) => { const x = watch(); const src = new CloudSource({ get: () => connection(s.base, { provider, models: [model('m')] }), key: async () => 'k', learn() {} }); const r = await src.turn(request({ effort: 'high', reasoning }), x.hooks); return { r, w: x.w, kind: src.showsReasoning('m') }; };
  const off = await run('gemini', false);
  assert.deepEqual([off.r.text, off.w.text, off.w.reasoning], ['It is Friday.', 'It is Friday.', undefined]);
  assert.equal((await run('gemini', true)).w.reasoning, 'Checking dates');
  assert.equal((await run('openrouter', true)).w.reasoning, 'A summary', 'the raw text is left out');
  const groq = await run('groq', true);
  assert.deepEqual([groq.w.reasoning, groq.kind], [undefined, undefined]);
  s.close();
});

test('a refused summary costs only the summary', async () => {
  const s = await stand((r) => (r.body.reasoning.summary ? { status: 400, json: { error: { message: 'Your organization must be verified to generate reasoning summaries.', param: 'reasoning.summary' } } } : { events: [{ type: 'response.output_text.delta', delta: 'Hi' }, { type: 'response.completed', response: {} }] }));
  const { w, hooks } = watch();
  const r = await new CloudSource({ get: () => connection(s.base, { provider: 'openai', protocol: 'responses', models: [model('m')] }), key: async () => 'k', learn() {} }).turn(request({ effort: 'high', reasoning: true }), hooks);
  assert.deepEqual([r.text, w.reasoning, w.notices.length, s.seen[1].body.reasoning], ['Hi', undefined, 1, { effort: 'high' }]);
  s.close();
});

test('llama.cpp: levels from the template, thinking really switched off, its notes kept apart', async () => {
  const s = await stand((r) => (r.url === '/v1/models' ? { json: { data: [{ id: 'q.gguf', meta: { n_ctx: 8192 } }] } } : r.url === '/props' ? { json: { chat_template: '{% if enable_thinking %}' } }
    : { events: [{ choices: [{ delta: { reasoning_content: 'hm' } }] }, { choices: [{ delta: { content: 'Yes' }, finish_reason: 'stop' }] }] }));
  const p = new OpenAiLocalProvider(LOCAL_RUNTIMES[1], s.base);
  assert.deepEqual([(await p.status()).models[0].efforts, await p.showsReasoning('q.gguf')], [['none', 'on'], 'notes']);
  const a = watch();
  await p.turn(request({ model: 'q.gguf', effort: 'none' }), a.hooks);
  assert.deepEqual([s.seen.at(-1)!.body.chat_template_kwargs, a.w.reasoning], [{ enable_thinking: false }, undefined]);
  const b = watch();
  assert.equal((await p.turn(request({ model: 'q.gguf', effort: 'on', reasoning: true }), b.hooks)).text, 'Yes');
  assert.equal(b.w.reasoning, 'hm');
  s.close();
});
