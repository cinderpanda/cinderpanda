// Long tasks: the goal is never lost, nothing is done twice for nothing, and a limit is said out loud.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fitContext, isRequest, type Cut, type Entry } from '../src/core/context.ts';
import { LIMITS } from '../src/core/gloss.ts';
import { pace, reserve } from '../src/core/progress.ts';
import { Store } from '../src/core/store.ts';
import { DEPTH, DEPTHS } from '../src/shared/thinking.ts';
import { call, setup, tool } from './helpers.ts';

const GOAL = 'Find where the tutorial can be turned on again';
const looks = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ toolCalls: [call('look', { n: from + i })] }));

test('deeper modes may take more steps, and each has room to be told before the end', () => {
  const rounds = DEPTHS.map((d) => DEPTH[d].rounds);
  assert.deepEqual(rounds, [...rounds].sort((a, b) => a - b));
  assert.ok(new Set(rounds).size === rounds.length);
  for (const r of rounds) assert.ok(reserve(r) < r / 2 && pace(r) >= 5);
});

test('in a small window the request survives a long task, and the steps left out are summed up', async () => {
  const t = setup([...looks(22), { text: 'It is in Settings.' }], [tool('look', () => 'y'.repeat(2500))], undefined, undefined, [], {}, { contextChars: () => 12_000 });
  await t.ask(GOAL, 'medium');
  assert.equal(t.last().content, 'It is in Settings.');
  for (const [i, r] of t.requests.entries()) {
    const text = r.messages.map((m) => m.entry.content).join('\n');
    assert.ok(r.messages.some((m) => isRequest(m.entry) && m.entry.content.includes(GOAL)), `round ${i + 1} still has the request`);
    assert.ok(text.length < 14_500, `round ${i + 1}: ${text.length}`);
  }
  const late = t.requests.at(-1)!.messages[0].entry.content;
  assert.match(late, /first steps of this task were left out[^]*Already done/);
  // Every tool result still follows the request it belongs to.
  for (const r of t.requests) for (const [i, m] of r.messages.entries()) if (m.entry.role === 'tool') { const id = m.entry.callId; assert.ok(r.messages.slice(0, i).some((x) => x.entry.role === 'assistant' && x.entry.toolCalls?.some((c) => c.id === id))); }
});

test('what a model already read stays the same from round to round', () => {
  const list: Entry[] = [{ seq: 1, entry: { role: 'user', content: GOAL } }];
  const cut: Cut = {};
  let same = 0;
  let before: string[] = [];
  for (let i = 0; i < 40; i++) {
    list.push({ seq: 2 + i * 2, entry: { role: 'assistant', content: '', toolCalls: [{ id: `c${i}`, name: 'look', args: { i } }] } }, { seq: 3 + i * 2, entry: { role: 'tool', callId: `c${i}`, name: 'look', content: `${i} ${'z'.repeat(900)}` } });
    const now = fitContext(list, 9000, cut, () => 'state').map((e) => JSON.stringify(e.entry));
    if (before.every((x, n) => x === now[n])) same++;
    before = now;
  }
  assert.ok(same >= 28, `the beginning changed in ${40 - same} of 40 rounds`);
});

test('a note from Cinderpanda is never taken for a new request', () => {
  const list: Entry[] = [{ seq: 1, entry: { role: 'user', content: GOAL } }, ...Array.from({ length: 10 }, (_, i): Entry[] => [{ seq: 10 + i * 3, entry: { role: 'assistant', content: 'x'.repeat(900) } }, { seq: 11 + i * 3, entry: { role: 'user', content: '[Automatic note from Cinderpanda, not the user] go on' } }]).flat()];
  assert.ok(fitContext(list, 4000)[0].entry.content.includes(GOAL));
});

test('the model is reminded of the goal now and then, and told in time that little is left', async () => {
  const t = setup([...looks(30), ...looks(5, 100)], [tool('look', () => 'x')]);
  await t.ask(GOAL, 'medium');
  const notes = t.store.getTranscript('c').filter((e) => e.entry.role === 'user' && !isRequest(e.entry)).map((e) => e.entry.content);
  assert.equal(notes.filter((n) => n.includes('Progress check')).length, 2);
  assert.equal(notes.filter((n) => n.includes(`Only ${reserve(DEPTH.medium.rounds)} replies are left`)).length, 1);
  assert.ok(notes.every((n) => !n.includes('Progress check') || (n.includes(GOAL) && /Left: \d+/.test(n))));
  const { task } = t.last();
  assert.deepEqual([task!.state, task!.notes!.goal, task!.notes!.rounds], ['FAILED', GOAL, DEPTH.medium.rounds], 'the state is kept, and nothing pretends to be done');
});

test('a task that ends at a limit says so and can go on where it was', async () => {
  const store = new Store(':memory:');
  store.saveSettings({ limits: { ...store.getSettings().limits, rounds: { medium: 4 } } });
  const t = setup([...looks(4), { text: 'Not found yet. I looked in four places.' }, { text: 'Found it: Settings, General.' }], [tool('look', () => 'x')], undefined, store);
  await t.ask(GOAL, 'medium');
  const first = t.last().task!;
  assert.deepEqual([first.state, t.last().content], ['COMPLETED', 'Not found yet. I looked in four places.']);
  assert.match(first.unfinished!, /all 4 rounds/);
  await t.gloss.resume(first.id);
  assert.equal(t.last().content, 'Found it: Settings, General.');
  assert.equal(t.last().task!.unfinished, undefined);
  const told = t.requests.at(-1)!.messages.at(-1)!.entry.content;
  assert.match(told, /Don't start over[^]*Already done[^]*- look/);
  assert.ok(told.includes(GOAL));
  assert.throws(() => { void t.gloss.resume(first.id); }, /cannot be resumed/);
});

test('the same look is not taken again when nothing changed, but is after a change', async () => {
  let runs = 0;
  let changed = 0;
  const other = (n: number) => ({ toolCalls: [call('other', { n })] });
  const same = { toolCalls: [call('look', { n: 1 })] };
  const t = setup([same, other(1), same, other(2), same, { toolCalls: [call('write')] }, same, { text: 'ok' }],
    [tool('look', () => { runs++; return 'the same'; }), tool('other', () => 'x'), tool('write', () => { changed++; return 'done'; }, [{ op: 'files.write', path: 'C:\\x\\y.txt' }])], (a, g) => g.decide({ approvalId: a.id, choice: 'once' }));
  await t.ask();
  assert.deepEqual([runs, changed], [LIMITS.same + 1, 1]);
  assert.match(t.last().task!.steps.find((s) => s.title.startsWith('Rejected'))!.output!, /already did exactly this 2 times[^]*the same/);
});

test('after three failures of one tool the model is told to step back', async () => {
  const t = setup([...looks(3).map((r) => ({ toolCalls: [call('bad', r.toolCalls[0].args)] })), { text: 'It can\'t be done.' }], [tool('bad', () => { throw new Error('no such file'); })]);
  await t.ask();
  assert.match(t.requests[3].messages.at(-1)!.entry.content, /bad failed 3 times in a row/);
  assert.equal(t.last().task!.notes!.failed.length, 1, 'the same failure is noted once');
});

test('the plan tool also keeps what was found', async () => {
  const t = setup([{ toolCalls: [call('update_plan', { steps: [{ text: 'Look in the settings', state: 'now' }, { text: 'Tell the user', state: 'open' }], found: ['The setting is called tour.again', 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz'], failed: ['Searching all of C: is too slow'] })] }, { text: 'ok' }], [tool('look', () => 'x')]);
  await t.ask(GOAL, 'high');
  const n = t.last().task!.notes!;
  assert.deepEqual([n.found[0], n.failed], ['The setting is called tour.again', ['Searching all of C: is too slow']]);
  assert.ok(!JSON.stringify(n).includes('sk-ant-api03-abc'), 'keys are not kept');
});

test('reasoning is kept for the user only if asked for, and never goes back to the model', async () => {
  for (const on of [false, true]) {
    const got: (boolean | undefined)[] = [];
    const t = setup([(r, h) => { got.push(r.reasoning); if (r.reasoning) h.onReasoning?.('Compared two dates.'); return { text: 'Friday.' }; }, { text: 'ok' }], [], undefined, undefined, [], {}, { effortsOf: () => ['none', 'on'], showsReasoning: () => 'notes' });
    (t.gloss as any).deps.reasoning = () => on;
    await t.ask('q', 'medium');
    assert.deepEqual([got[0], t.last().task!.steps[0].reasoning], [on, on ? 'Compared two dates.' : undefined]);
    await t.ask('again', 'none');
    assert.ok(!JSON.stringify(t.requests[1].messages).includes('Compared two dates'));
    assert.equal(t.last().task!.steps[0].title, 'Answering', 'No Think is not called thinking');
  }
});

test('a new message after a task that got stuck finds out where, and a finished one leaves nothing behind', async () => {
  const t = setup([{ toolCalls: [call('echo', { n: 1 })] }, () => { throw new Error('gone'); }, { text: 'Going on.' }, { text: 'Hello.' }], [tool('echo', () => 'ok')]);
  await t.ask('Build the shop');
  assert.equal(t.last().task!.state, 'FAILED');
  await t.ask('go on');
  const sent = t.requests.at(-1)!.messages.map((m) => m.entry.content).join('\n');
  assert.match(sent, /did not get to its end[\s\S]*Build the shop[\s\S]*Already done/);
  await t.ask('hi');
  assert.equal(t.requests.at(-1)!.messages.filter((m) => /did not get to its end/.test(m.entry.content)).length, 1);
});
