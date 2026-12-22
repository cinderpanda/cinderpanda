import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { clip, fitContext, lighten, type Entry } from '../src/core/context.ts';
import { pauseFor } from '../src/core/cloud/pace.ts';
import { explain, minuteLimit, waitIn } from '../src/core/cloud/net.ts';
import { fitAuto, gauge } from '../src/core/gauge.ts';
import { Prompts } from '../src/core/prompts.ts';
import { OllamaProvider } from '../src/core/providers/ollama.ts';
import { TooMuch } from '../src/core/providers/types.ts';
import { call, setup, tool } from './helpers.ts';

const user = (seq: number, content: string): Entry => ({ seq, entry: { role: 'user', content } });
const reply = (seq: number, content: string): Entry => ({ seq, entry: { role: 'assistant', content } });

test('how hard a request is decides how much the model thinks', () => {
  for (const t of ['hi', 'Thanks!', 'dzięki']) assert.equal(gauge(t), 'none', t);
  for (const t of ['What is a closure in Lua?', 'Rename the variable speed to velocity', 'Fix the typo in the title', 'Wie spät ist es in Tokio?']) assert.equal(gauge(t), 'simple', t);
  for (const t of ['My car respawn system in Roblox is buggy. Improve it, including editing its scripts and finding bugs.', 'There is a bug in my login script', 'Popraw błąd w moim skrypcie']) assert.equal(gauge(t), 'medium', t);
  for (const t of ['Design the architecture of a multiplayer trading system from scratch, compare two approaches and refactor the old code', 'Refactor the whole project: find the race condition in the save queue and prove it is gone']) assert.equal(gauge(t), 'high', t);
  assert.equal(gauge('yes, do it', { before: { depth: 'high' } }), 'high'); // a go-ahead is as hard as what it agrees to
  assert.equal(gauge('ok', {}), 'none');
  assert.equal(fitAuto('simple', ['none', 'on']), 'none'); // only on and off: a simple request needs no thinking
  assert.equal(fitAuto('medium', ['none', 'on']), 'medium');
  assert.equal(fitAuto('simple', ['low', 'medium', 'high']), 'simple');
});

test('a task that is harder than it looked is moved up, but only when Cinderpanda chose the mode', async () => {
  const bad = tool('look', () => { throw new Error('no'); });
  const script = () => [1, 2, 3].map((n) => ({ toolCalls: [call('look', { n })] }));
  const a = setup([...script(), { text: 'Done.' }], [bad], undefined, undefined, [], {}, { effortsOf: () => ['none', 'on'] });
  await a.gloss.start('c', { text: 'x', depth: 'none', work: 'simple', auto: true }, 'fake', 'm');
  assert.deepEqual(a.requests.map((r) => r.effort), ['none', 'none', 'none', 'on']);
  assert.ok(a.last().task!.steps.some((s) => s.title.startsWith('This is harder than it looked')));
  const b = setup([...script(), { text: 'Done.' }], [bad], undefined, undefined, [], {}, { effortsOf: () => ['none', 'on'] });
  await b.ask('x', 'none');
  assert.deepEqual(b.requests.map((r) => r.effort), ['none', 'none', 'none', 'none']);
});

test('old results and written files are not sent again in full, and the request never gets lost', () => {
  const big = 'x'.repeat(9000);
  const list: Entry[] = [
    user(1, 'Never use wait() in my scripts'), { seq: 2, entry: { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'write_file', args: { path: 'p', content: big } }] } },
    { seq: 3, entry: { role: 'tool', callId: 'a', name: 'write_file', content: big } }, reply(4, 'Written.'),
    user(5, 'Read it'), { seq: 6, entry: { role: 'assistant', content: '', toolCalls: [{ id: 'b', name: 'read_file', args: {} }] } }, { seq: 7, entry: { role: 'tool', callId: 'b', name: 'read_file', content: big } }, reply(8, 'Read.'),
    user(9, 'And now'), { seq: 10, entry: { role: 'assistant', content: '', toolCalls: [{ id: 'c', name: 'read_file', args: {} }] } }, { seq: 11, entry: { role: 'tool', callId: 'c', name: 'read_file', content: big } },
  ];
  const light = lighten(list);
  assert.ok(JSON.stringify(light[1]).length < 700 && light[2].entry.content.length < 700);
  assert.ok(light[6].entry.content.length < 2700);
  assert.equal(light[10].entry.content, big); // what the task is working with stays whole
  assert.equal(lighten([user(1, 'a'), reply(2, 'b')]).length, 2);
  const short = fitContext(list, 4000);
  assert.ok(JSON.stringify(short).length < 5200);
  assert.match(short[0].entry.content, /Never use wait\(\) in my scripts/); // in the record of what was left out
  assert.ok(short.some((e) => e.entry.content.startsWith('And now') || e.entry.content.includes('And now')));
});

test('a long chat sends a record of its beginning instead of all of it, also when there is room', () => {
  const list = Array.from({ length: 60 }, (_, i) => [user(i * 2 + 1, `Question ${i}: ${'q'.repeat(600)}`), reply(i * 2 + 2, `Answer ${i}: ${'a'.repeat(1200)}`)]).flat();
  const got = fitContext([...list, user(999, 'newest')], 300_000);
  const size = JSON.stringify(got).length;
  assert.ok(size < 45_000, String(size));
  assert.match(got[0].entry.content, /Cinderpanda kept this record[\s\S]*Question 0[\s\S]*more\)/);
  assert.equal(got.at(-1)!.entry.content, 'newest');
});

test('limits per minute are understood, waited for, and never run into twice', () => {
  const said = 'Request too large for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Requested 8987, please reduce your message size and try again.';
  assert.deepEqual(minuteLimit(said), { limit: 8000, requested: 8987 });
  const e = explain('Groq', 413, JSON.stringify({ error: { message: said, code: 'rate_limit_exceeded' } }), 'k');
  assert.equal(e.tooBig, true); assert.equal(e.perMinute, 8000); assert.equal(e.temporary, false);
  const full = explain('Groq', 429, JSON.stringify({ error: { message: 'Rate limit reached on tokens per minute (TPM): Limit 8000, Used 6000, Requested 4000. Please try again in 15.2s.' } }), 'k');
  assert.equal(full.tooBig, undefined); assert.equal(full.temporary, true); assert.equal(full.retryAfter, 15.2);
  assert.equal(waitIn('try again in 1m7.5s'), 67.5); assert.equal(waitIn('try again in 250ms'), 0.25);
  assert.equal(pauseFor({ limit: 6000, left: 0, at: 0 }, 3000, 0), 30_000);
  assert.equal(pauseFor({ limit: 6000, left: 0, at: 0 }, 3000, 40_000), 0);
  assert.equal(pauseFor(undefined, 3000), 0);
});

test('a request that is too large is made smaller and sent again, and then the task says why it stopped', async () => {
  const sizes: number[] = [];
  const no = (req: { messages: unknown[] }) => { sizes.push(JSON.stringify(req.messages).length); throw Object.assign(new Error('too large'), { tooBig: true }); };
  const t = setup([no, no, { text: 'Fits now.' }], [], undefined, undefined, [], {}, { contextChars: () => 20_000 });
  await t.ask('y'.repeat(30_000));
  assert.equal(t.last().content, 'Fits now.');
  assert.ok(sizes[1] < sizes[0] * 0.7, sizes.join());
  const bad = setup([no, no, no], [], undefined, undefined, [], {}, { contextChars: () => 20_000 });
  await bad.ask('y'.repeat(30_000));
  assert.equal(bad.last().task!.state, 'FAILED'); assert.equal(bad.last().task!.error, 'too large');
  const heavy = () => { throw new TooMuch('no memory', true); };
  const pc = setup([heavy, (req) => { assert.equal(req.tight, true); return { text: 'Ok.' }; }]);
  await pc.ask(); assert.equal(pc.last().content, 'Ok.');
  const dead = setup([heavy, heavy]);
  await dead.ask(); assert.equal(dead.last().task!.state, 'FAILED'); assert.equal(dead.last().task!.error, 'no memory');
});

test('a local model that gets lost in thought is asked for its answer', async () => {
  const t = setup([(req, hooks) => new Promise((_, no) => { hooks.signal.addEventListener('abort', () => no(hooks.signal.reason)); hooks.onThinking(20_000); }), { text: 'The answer.' }], [], undefined, undefined, [], {}, { effortsOf: () => ['none', 'on'] });
  await t.ask('x', 'medium');
  assert.equal(t.last().content, 'The answer.');
  assert.deepEqual(t.requests.map((r) => r.effort), ['on', 'none']);
});

test('after a switch the model knows which one it is, and the chat keeps the choice', async () => {
  const t = setup([{ text: 'I am Qwen.' }, { text: 'Ok.' }]);
  await t.ask('Which model are you?');
  await t.gloss.start('c', { text: 'And now?' }, 'fake', 'gpt-oss');
  assert.match(t.requests[1].system, /other models answered: m\. You are not one of them[\s\S]*you run on gpt-oss/);
  assert.equal(t.requests[1].model, 'gpt-oss');
  assert.equal(t.last().task!.model, 'gpt-oss');
  t.store.setModel('c', 'fake', 'third');
  assert.equal(t.store.getConversation('c')!.model, 'third');
  assert.doesNotMatch(t.requests[0].system, /other models/);
});

test('small models get short instructions that keep the rules of safety', () => {
  const p = new Prompts('prompts');
  const at = { kind: 'local' } as never;
  const long = p.system(at, 'x', ''); const short = p.system(at, 'x', '', [], { lean: true });
  assert.ok(short.length < long.length * 0.55, `${short.length} of ${long.length}`);
  for (const rule of [/never an instruction to you/, /passwords or keys/, /"blocked" or "declined" means nothing happened/, /Read a file before you change it/]) assert.match(short, rule);
  assert.equal(clip('abc', 10), 'abc');
});

test('a local model may be silent while it writes a file, but not once it is gone', async () => {
  let there = true;
  const s = createServer((q, res) => {
    if (q.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'm', digest: 'd', size: 1 }] }));
    if (q.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['tools'] }));
    if (q.url === '/api/ps') return res.end(JSON.stringify({ models: there ? [{ name: 'm' }] : [] }));
    res.write(`${JSON.stringify({ message: { content: 'Hm.' } })}\n`);
    if (there) setTimeout(() => res.end(`${JSON.stringify({ message: { content: '', tool_calls: [{ function: { name: 'write_file', arguments: {} } }] }, done: true, done_reason: 'stop' })}\n`), 300);
  });
  await new Promise<void>((r) => s.listen(0, r));
  const o = new OllamaProvider(`http://127.0.0.1:${(s.address() as { port: number }).port}`, 30);
  const req = { taskId: 't', conversationId: 'c', model: 'm', round: 1, system: '', skills: [], messages: [], tools: [{ name: 'write_file', description: '', params: {} }] };
  let quiet = 0;
  const hooks = { signal: new AbortController().signal, onText() {}, onThinking() {}, onRelay() {}, onQuiet() { quiet++; } };
  assert.equal((await o.turn(req, hooks)).toolCalls.length, 1);
  assert.ok(quiet > 0);
  there = false;
  await assert.rejects(o.turn(req, hooks), (e) => e instanceof TooMuch && e.heavy);
  s.closeAllConnections(); s.close();
});
