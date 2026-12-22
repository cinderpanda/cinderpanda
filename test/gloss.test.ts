import { DEPTH } from '../src/shared/thinking.ts';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { LIMITS } from '../src/core/gloss.ts';
import { Store } from '../src/core/store.ts';
import { call, setup, tempDir, tool } from './helpers.ts';

test('many provider messages and tools stay one assistant message', async () => {
  let runs = 0;
  const echo = tool('echo', () => `result ${++runs}`);
  const t = setup([
    { text: 'I will check.', toolCalls: [call('echo', { n: 1 })] },
    { text: 'Found something, looking deeper', toolCalls: [call('echo', { n: 2 }), call('echo', { n: 3 })] },
    { toolCalls: [call('echo', { n: 4 })] },
    { text: 'All done.' },
  ], [echo]);
  await t.ask();
  const messages = t.store.getMessages('c');
  assert.equal(messages.length, 2);
  assert.equal(messages[1].intro, 'I will check.');
  assert.equal(messages[1].content, 'All done.');
  assert.equal(messages[1].task!.state, 'COMPLETED');
  assert.equal(runs, 4);
  assert.equal(messages[1].task!.steps.filter((s) => s.callId).length, 4);
  assert.deepEqual(t.requests[3].messages.filter((m) => m.entry.role === 'tool').map((m) => m.entry.content),
    ['result 1', 'result 2', 'result 3', 'result 4']);
});

test('the same provider id on two requests still means two separate runs', async () => {
  let runs = 0;
  const t = setup([{ toolCalls: [call('echo', { n: 1 })] }, { toolCalls: [call('echo', { n: 2 })] }, { text: 'ok' }], [tool('echo', () => String(++runs))]);
  await t.ask();
  assert.equal(runs, 2);
  assert.equal(new Set(t.last().task!.steps.filter((s) => s.callId).map((s) => s.callId)).size, 2);
});

test('a failing tool is reported to the model and the task goes on', async () => {
  const t = setup([{ toolCalls: [call('bad')] }, { text: 'It failed, sorry.' }], [tool('bad', () => { throw new Error('disk on fire'); })]);
  await t.ask();
  assert.equal(t.last().task!.state, 'COMPLETED');
  assert.equal(t.last().task!.steps.find((s) => s.callId)!.status, 'failed');
  assert.match(t.requests[1].messages.at(-1)!.entry.content, /disk on fire/);
});

test('unknown tools and bad arguments are rejected without running', async () => {
  let runs = 0;
  const t = setup([{ toolCalls: [call('nope'), call('echo', { n: 'x' }), call('echo', { evil: 1 })] }, { text: 'ok' }], [tool('echo', () => String(++runs))]);
  await t.ask();
  assert.equal(runs, 0);
  assert.equal(t.last().task!.steps.filter((s) => s.status === 'failed').length, 3);
});

test('an action that needs approval does not run when declined', async () => {
  let runs = 0;
  const t = setup([{ toolCalls: [call('danger')] }, { text: 'Understood.' }], [tool('danger', () => String(++runs), true)],
    (a, g) => { assert.equal(runs, 0); g.decide({ approvalId: a.id, choice: 'deny' }); });
  await t.ask();
  assert.equal(runs, 0);
  assert.equal(t.last().task!.steps.find((s) => s.callId)!.status, 'denied');
  assert.match(t.requests[1].messages.at(-1)!.entry.content, /declined/);
});

test('approving once asks again; approving for the conversation does not', async () => {
  for (const [choice, asks] of [['once', 2], ['conversation', 1]] as const) {
    let asked = 0;
    const t = setup([{ toolCalls: [call('w', { n: 1 })] }, { toolCalls: [call('w', { n: 2 })] }, { text: 'ok' }], [tool('w', () => 'x', true)],
      (a, g) => { asked++; g.decide({ approvalId: a.id, choice }); g.decide({ approvalId: a.id, choice }); });
    await t.ask();
    assert.equal(asked, asks);
  }
});

test('cancelling stops a running tool, a waiting approval and a thinking model', async () => {
  const hang = (signal?: AbortSignal) => new Promise<any>((_, no) => signal!.addEventListener('abort', () => no(new Error('x'))));
  const cases = [
    setup([{ toolCalls: [call('slow')] }], [tool('slow', hang)]),
    setup([{ toolCalls: [call('ask')] }], [tool('ask', () => 'x', true)]),
    setup([(_r, h) => hang(h.signal)]),
  ];
  for (const t of cases) {
    const running = t.ask();
    await new Promise((r) => setTimeout(r, 30));
    t.gloss.cancel(t.last().task!.id);
    await running;
    assert.equal(t.last().task!.state, 'CANCELLED');
    assert.ok(t.last().task!.steps.every((s) => s.status === 'cancelled' || s.status === 'ok'));
    assert.equal(t.gloss.pendingApprovals().length, 0);
  }
});

test('a failed connection ends the task and Continue finishes the same message', async () => {
  let runs = 0;
  const t = setup([{ toolCalls: [call('echo')] }, () => { throw new Error('connection lost'); }, { text: 'Finished.' }], [tool('echo', () => String(++runs))]);
  await t.ask();
  assert.equal(t.last().task!.state, 'FAILED');
  assert.equal(t.last().task!.error, 'connection lost');
  await t.gloss.resume(t.last().task!.id);
  assert.equal(t.store.getMessages('c').length, 2);
  assert.equal(t.last().content, 'Finished.');
  assert.equal(t.last().task!.error, undefined);
  assert.equal(runs, 1, 'work that was already done is not repeated');
});

test('after a crash, an action that had started is never run again by itself', async () => {
  const file = join(tempDir(), 'x.db');
  const first = setup([{ toolCalls: [call('slow')] }], [tool('slow', () => new Promise<string>(() => {}))], undefined, new Store(file));
  void first.ask();
  await new Promise((r) => setTimeout(r, 30));
  first.store.close(); // the process dies here

  const store = new Store(file);
  assert.equal(store.markInterrupted(), 1);
  let runs = 0;
  const t = setup([{ text: 'I checked the state first.' }], [tool('slow', () => String(++runs))], undefined, store);
  assert.equal(t.last().task!.state, 'INTERRUPTED');
  assert.equal(t.last().task!.steps.find((s) => s.callId)!.status, 'unknown');
  await t.gloss.resume(t.last().task!.id);
  assert.equal(runs, 0);
  assert.match(t.requests[0].messages.at(-2)!.entry.content, /may have partly or fully finished/);
  assert.match(t.requests[0].messages.at(-1)!.entry.content, /Don't start over[^]*was interrupted and may have partly finished/);
  assert.equal(t.last().task!.state, 'COMPLETED');
  store.close();
});

test('a model stuck in a loop is stopped', async () => {
  let runs = 0;
  const t = setup(Array.from({ length: 20 }, () => ({ toolCalls: [call('echo', { n: 1 })] })), [tool('echo', () => String(++runs))]);
  await t.ask();
  assert.equal(t.last().task!.state, 'FAILED');
  assert.equal(runs, LIMITS.repeats);
  const u = setup(Array.from({ length: 99 }, (_, n) => ({ toolCalls: [call('echo', { n })] })), [tool('echo', () => 'x')]);
  await u.ask();
  assert.equal(u.requests.length, DEPTH.medium.rounds + LIMITS.ending); // it may still write an answer
  assert.equal(u.last().task!.state, 'FAILED');
  assert.match(u.last().task!.error!, /all 24 rounds/);
});

test('empty, cut-off and unreadable replies do not count as finished', async () => {
  const t = setup([{ text: '' }, { text: 'Part one, ', finish: 'length' }, { malformed: 'no @end' }, { text: 'part two.' }]);
  await t.ask();
  assert.equal(t.last().content, 'Part one, part two.');
  const u = setup([{ text: '' }, { text: ' ' }]);
  await u.ask();
  assert.equal(u.last().task!.state, 'FAILED');
});

test('one conversation runs one task at a time', async () => {
  const t = setup([() => new Promise((r) => setTimeout(() => r({ text: 'a' }), 30)), { text: 'b' }]);
  const first = t.ask();
  assert.throws(() => t.ask(), /still working/);
  await first;
  await t.ask();
  assert.equal(t.store.getMessages('c').length, 4);
});

test('secrets in tool output are hidden from the model and the panel', async () => {
  const t = setup([{ toolCalls: [call('leak')] }, { text: 'ok' }], [tool('leak', () => 'password=hunter2hunter2 ghp_' + 'a'.repeat(36))]);
  await t.ask();
  const seen = JSON.stringify(t.requests[1].messages) + JSON.stringify(t.last().task);
  assert.doesNotMatch(seen, /hunter2|ghp_a/);
});

test('closing Cinderpanda stops a task cleanly and it can be continued later', async () => {
  const t = setup([{ toolCalls: [call('slow')] }, { text: 'Back again.' }], [tool('slow', (signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('x')))))]);
  void t.ask();
  await new Promise((r) => setTimeout(r, 30));
  await t.gloss.shutdown();
  assert.equal(t.last().task!.state, 'INTERRUPTED');
  await t.gloss.resume(t.last().task!.id);
  assert.ok(t.requests[1].messages.some((m) => /Interrupted while running/.test(m.entry.content)));
  assert.equal(t.last().content, 'Back again.');
});

test('a model that only announces something is asked once to do it', async () => {
  const look = tool('look', () => 'found');
  const s = setup([{ text: 'I will check your PC now to find out why.' }, { toolCalls: [call('look')] }, { text: 'It is fine.' }], [look]);
  await s.ask('why is it slow?');
  assert.equal(s.last().content, 'It is fine.');
  assert.ok(s.last().task!.steps.some((x) => x.title === 'Asked the model to really do what it announced'));
  const stubborn = setup([{ text: 'Let me check that.' }, { text: 'Let me check that.' }], [look]);
  await stubborn.ask();
  assert.equal(stubborn.last().content, 'Let me check that.', 'only once');
  for (const text of ['Let me know if you need more.', 'Should I check that? Then I will look at it.', 'You will find it under Settings.']) {
    const fine = setup([{ text }], [look]);
    await fine.ask();
    assert.equal(fine.last().content, text);
  }
});
