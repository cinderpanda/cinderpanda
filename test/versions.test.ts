// Editing a question or asking for another answer keeps every version, and the model only sees the shown one.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../src/core/store.ts';
import type { RelayRequest } from '../src/shared/types.ts';
import { createCore } from './agreed.ts';
import { call, fakeHost, setup, tempDir, tool } from './helpers.ts';

const texts = (s: Store, all = false) => s.getMessages('c', all).map((m) => m.content);
type T = ReturnType<typeof setup>;
const question = (t: T, text: string) => t.store.getMessages('c', true).findLast((m) => m.role === 'user' && m.content === text)!.id;
const again = (t: T, id: string, text: string) => t.gloss.start('c', { text, replaces: id }, 'fake', 'm');
const seen = (t: T) => t.requests.at(-1)!.messages.map((m) => m.entry.content);

test('an edited question keeps the old version with all that followed, and both can be gone on with', async () => {
  const t = setup(['a1', 'a2', 'a3', 'b2', 'b3', 'a4'].map((text) => ({ text })));
  for (const q of ['one', 'two', 'three']) await t.ask(q);
  const two = question(t, 'two');
  await again(t, two, 'TWO');
  assert.deepEqual(texts(t.store), ['one', 'a1', 'TWO', 'b2']);
  assert.deepEqual(seen(t), ['one', 'a1', 'TWO'], 'the model sees nothing of the old version');
  assert.deepEqual(t.store.getMessages('c').map((m) => m.versions?.at), [undefined, undefined, 1, undefined]);
  const gone = t.events.find((e) => e.type === 'replaced')!;
  assert.equal(gone.type === 'replaced' && gone.ids.length, 4);
  await t.ask('THREE');
  assert.deepEqual(texts(t.gloss.showVersion(two) && t.store), ['one', 'a1', 'two', 'a2', 'three', 'a3'], 'back, with what followed');
  await t.ask('four');
  assert.deepEqual(seen(t), ['one', 'a1', 'two', 'a2', 'three', 'a3', 'four']);
  assert.deepEqual(t.gloss.showVersion(question(t, 'TWO')).map((m) => m.content), ['one', 'a1', 'TWO', 'b2', 'THREE', 'b3']);
  assert.equal(texts(t.store, true).length, 12, 'nothing was deleted');
});

test('another answer to the same question, and versions inside versions', async () => {
  const t = setup(['a', 'b', 'c', 'd', 'e'].map((text) => ({ text })));
  await t.ask('q');
  await again(t, question(t, 'q'), 'q');
  await again(t, question(t, 'q'), 'q');
  const v = t.store.getMessages('c')[0]!.versions!;
  assert.deepEqual([v.ids.length, v.at, texts(t.store)], [3, 2, ['q', 'c']]);
  t.gloss.showVersion(v.ids[0]!);
  await t.ask('next');
  await again(t, question(t, 'next'), 'next!');
  assert.deepEqual(texts(t.store), ['q', 'a', 'next!', 'e']);
  t.gloss.showVersion(v.ids[1]!);
  assert.deepEqual(texts(t.store), ['q', 'b']);
  t.gloss.showVersion(v.ids[0]!);
  assert.deepEqual(texts(t.store), ['q', 'a', 'next!', 'e'], 'each version remembers its own newest path');
});

test('chats without versions are stored as before, and it all survives a restart', async () => {
  const file = join(tempDir(), 'x.db');
  const t = setup([{ text: 'a' }, { text: 'b' }, { text: 'c' }], [], undefined, new Store(file));
  await t.ask('q');
  await t.ask('r');
  const rows = () => { const db = new DatabaseSync(file, { readOnly: true }); const n = db.prepare('SELECT COUNT(*) AS n FROM turns').get()!.n; db.close(); return n; };
  assert.equal(rows(), 0);
  await again(t, question(t, 'q'), 'Q');
  t.store.close();
  assert.equal(rows(), 3);
  const s = new Store(file);
  assert.deepEqual(texts(s), ['Q', 'c']);
  s.chooseVersion(s.getMessages('c')[0]!.versions!.ids[0]!);
  assert.deepEqual(texts(s), ['q', 'a', 'r', 'b']);
  s.deleteConversation('c');
  s.close();
  assert.equal(rows(), 0, 'gone with the chat');
});

test('the model hears once about actions in versions it can not see', async () => {
  const did = /gone from it\. These actions from that part were run and not undone:\n- write/;
  const t = setup([{ toolCalls: [call('write', { n: 1 })] }, { text: 'done' }, { text: 'x' }, { text: 'y' }, { text: 'z' }, { text: 'w' }], [tool('write', () => 'ok', [{ op: 'files.write' }]), tool('look', () => 'ok')],
    (a, g) => g.decide({ approvalId: a.id, choice: 'once' }));
  await t.ask('make it');
  assert.deepEqual(t.last().task!.notes!.changed, ['write']);
  await again(t, question(t, 'make it'), 'make it blue');
  assert.match(seen(t).at(-1)!, did);
  await t.ask('and now');
  assert.equal(seen(t).filter((x) => did.test(x)).length, 1, 'told once');
  await again(t, question(t, 'make it blue'), 'make it red');
  assert.equal(seen(t).filter((x) => did.test(x)).length, 1, 'a third version is told too');
  t.gloss.showVersion(question(t, 'make it'));
  await t.ask('go on');
  assert.ok(!seen(t).some((x) => did.test(x)), 'where it happened it is in the chat already');
});

test('nothing moves while a task runs, and wrong messages are refused', async () => {
  let release = () => {};
  const t = setup([{ text: 'a' }, { text: 'b' }, async () => { await new Promise<void>((r) => { release = r; }); return { text: 'c' }; }]);
  await t.ask('q');
  const q = question(t, 'q');
  await again(t, q, 'Q');
  const run = t.ask('slow');
  assert.throws(() => t.gloss.showVersion(q), /still working/);
  assert.throws(() => again(t, q, 'no'), /still working/);
  while (t.requests.length < 3) await new Promise((r) => setTimeout(r, 5));
  release();
  await run;
  const before = texts(t.store, true);
  assert.throws(() => again(t, t.last().id, 'an answer is no question'), /not in the chat/);
  assert.throws(() => again(t, q, 'not shown now'), /not in the chat/);
  assert.throws(() => t.gloss.showVersion('nope'), /not in the chat/);
  assert.deepEqual(texts(t.store, true), before);
});

test('what was attached stays with the question, and the window can not swap it', async () => {
  const core = createCore({ dataDir: tempDir(), promptsDir: 'prompts', skillsDir: 'skills', appDir: tempDir(), host: fakeHost(), emit() {}, ollamaUrl: 'http://127.0.0.1:9' });
  try {
    const doc = await core.api.addDocument({ name: 'plan.csv', data: new TextEncoder().encode('a,b\n1,2\n'), origin: undefined });
    const target = { provider: 'ollama', model: 'none' };
    const { conversationId } = await core.api.send({ text: 'Read it', files: [{ name: 'x.txt', text: 'hello there' }], docs: [doc], ...target });
    const idle = async () => { for (let i = 0; i < 500 && core.gloss.isRunning(conversationId); i++) await new Promise((r) => setTimeout(r, 10)); };
    await idle();
    const [q] = await core.api.messages({ conversationId });
    await core.api.send({ conversationId, replaces: q!.id, text: 'Read it well', files: [{ name: 'evil.txt', text: 'other' }], ...target });
    await idle();
    const [now, ...rest] = await core.api.messages({ conversationId });
    assert.deepEqual([now!.content, now!.files?.map((f) => f.name), now!.docs?.map((d) => d.name), rest.length], ['Read it well', ['x.txt'], ['plan.csv'], 1]);
    const sent = core.store.getTranscript(conversationId).map((e) => e.entry.content).join('\n');
    assert.ok(sent.includes('hello there') && sent.includes('plan.csv') && !sent.includes('evil') && !sent.includes('Read it\n'));
    const list = await core.api.showVersion({ messageId: q!.id });
    assert.equal(list[0]!.content, 'Read it');
    await core.api.remove({ conversationId });
  } finally { await core.close(); }
});

test('a website needs a new chat after an edit, because its own chat went another way', async () => {
  const relays: RelayRequest[] = [];
  const core = createCore({ dataDir: tempDir(), promptsDir: 'prompts', skillsDir: 'skills', appDir: tempDir(), host: fakeHost(), emit: (e) => { if (e.type === 'relay') relays.push(e.relay); }, ollamaUrl: 'http://127.0.0.1:9' });
  try {
    const round = async (send: { text: string; conversationId?: string; replaces?: string }, answer: string) => {
      const n = relays.length;
      const { conversationId } = await core.api.send({ ...send, provider: 'relay', model: 'deepseek' });
      while (relays.length === n) await new Promise((r) => setTimeout(r, 5));
      const r = relays.at(-1)!;
      const { text } = await core.api.relayPrompt({ taskId: r.taskId });
      assert.equal((await core.api.relayReply({ taskId: r.taskId, text: `${answer}\n[cinderpanda:${r.code}:done]`, manual: false })).accepted, true);
      while (core.gloss.isRunning(conversationId)) await new Promise((r) => setTimeout(r, 5));
      return { conversationId, fresh: r.fresh, text };
    };
    const { conversationId } = await round({ text: 'What is a panda?' }, 'A bear.');
    assert.equal((await round({ conversationId, text: 'Where does it live?' }, 'In China.')).fresh, false);
    const first = (await core.api.messages({ conversationId }))[0]!.id;
    const edited = await round({ conversationId, replaces: first, text: 'What is a red panda?' }, 'Not a bear.');
    assert.ok(edited.fresh && edited.text.includes('What is a red panda?') && !edited.text.includes('In China'));
    await core.api.showVersion({ messageId: first });
    const back = await round({ conversationId, text: 'What does it eat?' }, 'Bamboo.');
    assert.ok(back.fresh && back.text.includes('In China') && !back.text.includes('red panda'));
  } finally { await core.close(); }
});
