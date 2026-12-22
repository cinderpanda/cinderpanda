import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { CATALOG, SITE_NOTES } from '../src/core/models/catalog.ts';
import { fitOf } from '../src/core/models/hardware.ts';
import { Library } from '../src/core/models/library.ts';
import { lookUp, parseModel } from '../src/core/models/registry.ts';
import { isOld, ollamaCare, safetyOf } from '../src/core/models/safety.ts';
import { OllamaProvider } from '../src/core/providers/ollama.ts';
import { LOCAL_RUNTIMES, OpenAiLocalProvider } from '../src/core/providers/openai-local.ts';
import { RELAY_SITES } from '../src/core/providers/relay.ts';
import type { Provider, TurnRequest } from '../src/core/providers/types.ts';
import { call, setup, tool } from './helpers.ts';

const other = (requests: TurnRequest[], caps = { tools: true, thinking: false, vision: false }): Provider => ({
  id: 'other', kind: 'local', capsOf: () => caps, contextChars: () => 30_000,
  status: async () => ({ id: 'other', label: 'Other', kind: 'local', ready: true, installed: true, detail: '', models: [] }),
  async turn(req) { requests.push({ ...req, tools: [...req.tools], messages: structuredClone(req.messages) }); return { text: 'Finished by the other model.', toolCalls: [], finish: 'stop' }; },
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hang = (_: unknown, h: { signal: AbortSignal }) => new Promise<never>((_r, no) => h.signal.addEventListener('abort', () => no(new Error('aborted'))));

test('switching while a model is answering keeps everything and restarts nothing', async () => {
  const seen: TurnRequest[] = [];
  let runs = 0;
  const t = setup([{ toolCalls: [call('look', { n: 1 })] }, hang], [tool('look', () => `fact ${++runs}`)], undefined, undefined, [other(seen)]);
  const done = t.ask('Find the fact');
  await wait(60);
  t.gloss.switchModel(t.last().task!.id, { provider: 'other', model: 'big' });
  await done;
  const m = t.last();
  assert.equal(m.content, 'Finished by the other model.');
  assert.deepEqual([m.task!.state, m.task!.provider, m.task!.model], ['COMPLETED', 'other', 'big']);
  assert.equal(runs, 1);
  assert.equal(t.store.getMessages('c').length, 2, 'still one reply');
  const given = seen[0].messages.map((x) => x.entry.content).join('\n');
  assert.ok(given.includes('Find the fact') && given.includes('fact 1') && given.includes('do not repeat'));
  assert.ok(m.task!.steps.some((s) => s.kind === 'model' && s.title === 'big took over from m'));
  assert.equal(t.store.getConversation('c')!.model, 'big');
});

test('switching during a tool waits for the tool', async () => {
  const seen: TurnRequest[] = [];
  let finished = false;
  const t = setup([{ toolCalls: [call('slow')] }], [tool('slow', async () => { await wait(80); finished = true; return 'slow result'; })], undefined, undefined, [other(seen)]);
  const done = t.ask();
  await wait(30);
  t.gloss.switchModel(t.last().task!.id, { provider: 'other', model: 'big' });
  assert.equal(finished, false);
  await done;
  assert.equal(finished, true);
  assert.match(seen[0].messages.map((x) => x.entry.content).join(), /slow result/);
  assert.throws(() => t.gloss.switchModel(t.last().task!.id, { provider: 'other', model: 'x' }), /not running/);
});

test('a model without tools gets the history as text, and the user is told', async () => {
  const seen: TurnRequest[] = [];
  const t = setup([{ toolCalls: [call('look')] }, hang], [tool('look', () => 'the fact')], undefined, undefined, [other(seen, { tools: false, thinking: false, vision: false })]);
  const done = t.ask();
  await wait(60);
  t.gloss.switchModel(t.last().task!.id, { provider: 'other', model: 'plain' });
  await done;
  assert.equal(seen[0].tools.length, 0);
  assert.ok(seen[0].messages.every((x) => x.entry.role !== 'tool') && seen[0].messages.some((x) => x.entry.content.includes('the fact')));
  assert.match(seen[0].system, /no tools with the current model/);
  assert.ok(t.last().task!.steps.some((s) => s.title === 'plain can\'t use tools'));
});

test('a failed task can continue with another model', async () => {
  const seen: TurnRequest[] = [];
  const t = setup([() => { throw new Error('out of memory'); }], [], undefined, undefined, [other(seen)]);
  await t.ask('Question');
  assert.equal(t.last().task!.state, 'FAILED');
  await t.gloss.resume(t.last().task!.id, { provider: 'other', model: 'big' });
  assert.equal(t.last().task!.state, 'COMPLETED');
  assert.match(seen[0].messages[0].entry.content, /Question/);
});

async function serve(handler: RequestListener) {
  const server = createServer(handler).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
const turnOf = (model: string): TurnRequest => ({ taskId: 't', conversationId: 'c', model, round: 1, system: 's', skills: [{ name: 'k', text: 'skill text' }], messages: [{ seq: 1, entry: { role: 'user', content: 'hi' } }], tools: [tool('look', () => '')], effort: 'none' });
const hooks = { signal: new AbortController().signal, onText() {}, onThinking() {}, onRelay() {} };

test('Ollama: paid cloud models are never listed, used or downloaded; downloads report progress', async () => {
  const chats: any[] = [];
  const s = await serve((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const p = body ? JSON.parse(body) : {};
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'a:1b', digest: 'a', size: 2e9 }, { name: 'kimi-k3.1-pro:cloud', digest: 'b', size: 1 }, { name: 'sneaky', digest: 'c', size: 1, remote_host: 'https://ollama.com' }] }));
      if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['completion'], model_info: { 'x.context_length': 4096 } }));
      if (req.url === '/api/pull') {
        if (p.model === 'missing:1b') return res.end('{"error":"pull model manifest: file does not exist"}\n');
        return res.end('{"status":"pulling manifest"}\n{"status":"pulling x","digest":"x","total":200,"completed":50}\n{"status":"pulling x","digest":"x","total":200,"completed":200}\n{"status":"success"}\n');
      }
      chats.push(p);
      return res.end('{"message":{"content":"hello"},"done":true,"done_reason":"stop"}\n');
    });
  });
  const o = new OllamaProvider(s.url);
  assert.deepEqual((await o.status()).models.map((m) => m.id), ['a:1b']);
  for (const m of ['kimi-k3.1-pro:cloud', 'sneaky']) await assert.rejects(o.turn(turnOf(m), hooks), /not installed/);
  await assert.rejects(o.pull('glm-5.3:cloud', hooks.signal, () => {}), /paid cloud/);
  await assert.rejects(o.pull('missing:1b', hooks.signal, () => {}), /no model with that name/);
  assert.equal((await o.turn(turnOf('a:1b'), hooks)).text, 'hello');
  assert.equal(chats.length, 1);
  assert.equal(chats[0].think, undefined, 'thinking is only asked of models that have it');
  assert.match(chats[0].messages[0].content, /skill text/);
  const done = new Promise<any[]>((resolve) => { const all: any[] = []; new Library(new Map(), o, (d, end) => { all.push(d); if (end) resolve(all); }, async (model) => ({ model, sizeGb: 2, safety: safetyOf('local', 'ollama', 'Ollama', model) })).download('a:1b'); });
  const last = (await done).at(-1);
  assert.deepEqual([Math.round(last.percent), last.error], [100, undefined]);
  s.close();
});

test('LM Studio format: streamed text, tool calls in pieces, unreadable arguments', async () => {
  let bad = false;
  const s = await serve((req, res) => {
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'm', type: 'llm', capabilities: ['tool_use'], loaded_context_length: 8000 }, { id: 'e', type: 'embeddings' }] }));
    const part = (o: unknown) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    part({ choices: [{ delta: { content: 'Let me ' } }] }); part({ choices: [{ delta: { content: 'look.' } }] });
    part({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'look', arguments: '{"n":' } }] } }] });
    part({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: bad ? 'oops' : '4}' } }] }, finish_reason: 'tool_calls' }] });
    return res.end('data: [DONE]\n\n');
  });
  const p = new OpenAiLocalProvider(LOCAL_RUNTIMES[0], s.url);
  assert.deepEqual((await p.status()).models.map((m) => [m.id, m.caps.tools]), [['m', true]]);
  const r = await p.turn(turnOf('m'), hooks);
  assert.deepEqual([r.text, r.toolCalls[0].name, r.toolCalls[0].args], ['Let me look.', 'look', { n: 4 }]);
  bad = true;
  assert.match((await p.turn(turnOf('m'), hooks)).malformed!, /not valid JSON/);
  s.close();
  assert.equal((await p.status()).ready, false);
});

test('fit on an 8 GB card with 16 GB memory', () => {
  const pc = { vramGb: 8.59, ramGb: 16.8 };
  const level = (m: string) => fitOf(CATALOG.find((c) => c.model === m)!.sizeGb, pc).level;
  assert.deepEqual(['qwen3.5:4b', 'qwen3.5:9b', 'gpt-oss:20b', 'qwen3.8:27b'].map(level), ['good', 'tight', 'slow', 'no']);
  assert.equal(new Set(CATALOG.map((c) => c.model)).size, CATALOG.length);
  assert.ok(RELAY_SITES.every((s) => SITE_NOTES[s.id]));
});

test('a model is looked up before it is downloaded, and cloud models or strange servers are refused', async () => {
  const digest = `sha256:${'a'.repeat(64)}`;
  const asked: string[] = [];
  const reply = (config: object, layers: object[]) => (async (url: string) => { asked.push(url); return new Response(JSON.stringify(url.includes('/blobs/') ? config : { config: { digest }, layers })); }) as unknown as typeof fetch;
  const weights = [{ mediaType: 'application/vnd.ollama.image.model', size: 3e9 }];
  const ok = await lookUp('qwen3.5:4b', reply({ model_format: 'gguf' }, weights));
  assert.deepEqual([ok.sizeGb, ok.safety.stays], [3, 'here']);
  assert.equal(asked[0], 'https://registry.ollama.ai/v2/library/qwen3.5/manifests/4b');
  assert.equal((await lookUp('someone/fun', reply({}, weights))).safety.stays, 'unknown');
  await assert.rejects(lookUp('sneaky', reply({ remote_host: 'https://ollama.com' }, weights)), /paid cloud/);
  await assert.rejects(lookUp('empty', reply({}, [])), /paid cloud/);
  for (const bad of ['evil.example/a/b', '192.168.1.5/a/b', 'http://x', '../x', 'a b', 'a/b/c/d']) assert.throws(() => parseModel(bad), Error, bad);
  assert.equal(parseModel('hf.co/unsloth/x-GGUF:Q4_K_M').base, 'https://huggingface.co/v2');
});

test('safety facts claim only what was checked', async () => {
  const texts = (m: string) => safetyOf('local', 'ollama', 'Ollama', m).points.map((p) => p.text).join(' ');
  assert.match(texts('qwen3.5:4b'), /Measured on/);
  for (const c of CATALOG.filter((x) => !['qwen3.5:4b', 'qwen3.5:9b'].includes(x.model))) assert.match(texts(c.model), /Not measured/, c.model);
  assert.match(texts('someone/x'), /Cinderpanda has not checked it/);
  assert.equal(safetyOf('cloud', 'cloud-1', 'OpenAI', 'gpt').stays, 'leaves');
  assert.equal(safetyOf('relay', 'relay', 'Relay', 'qwen').stays, 'leaves');
  assert.deepEqual(['0.17.5', '0.12.0', '0.17.6', '0.40.23', '1.0.0', '0.0.0', ''].map(isOld), [true, true, false, false, false, false, false]);
  const old = await serve((_q, r) => r.end('{"version":"0.15.1"}'));
  assert.match((await ollamaCare(old.url, ['127.0.0.1'])).join(), /known security holes.*other devices/);
  assert.deepEqual(await ollamaCare('http://127.0.0.1:1', []), []);
  old.close();
});

test('a tool request Ollama can\'t read is asked for again, other errors are errors', async () => {
  let reply: [number, string] = [200, ''];
  const s = await serve((req, res) => {
    if (req.url === '/api/tags') return void res.end(JSON.stringify({ models: [{ name: 'a:1b', digest: 'a', size: 2e9 }] }));
    if (req.url === '/api/show') return void res.end(JSON.stringify({ capabilities: ['completion', 'tools'], model_info: { 'x.context_length': 4096 } }));
    res.statusCode = reply[0]; res.end(reply[1]);
  });
  const o = new OllamaProvider(s.url);
  const turn = (tools: unknown[] = [{ name: 'look', description: 'd', params: {} }]) => o.turn({ taskId: 't', conversationId: 'c', model: 'a:1b', round: 1, system: '', skills: [], messages: [], tools } as never, { signal: new AbortController().signal, onText() {}, onThinking() {} } as never);
  const bad = 'XML syntax error on line 2: element <function> closed by </parameter>';
  reply = [200, `{"message":{"content":"Looking."}}\n${JSON.stringify({ error: bad })}\n`];
  assert.deepEqual(await turn().then((r) => [r.text, r.malformed, r.toolCalls]), ['Looking.', bad, []]);
  reply = [500, JSON.stringify({ error: 'error parsing tool call: raw=\'{"a\', err=unexpected end of JSON input' })];
  assert.match((await turn()).malformed!, /error parsing/);
  await assert.rejects(turn([]), /Ollama said/);
  reply = [500, '{"error":"something else broke"}'];
  await assert.rejects(turn(), /something else broke/);
  s.close();
});
