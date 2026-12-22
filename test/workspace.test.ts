import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/core/store.ts';
import { fileTools } from '../src/core/tools/files.ts';
import { saver } from '../src/core/tools/save.ts';
import { Workspace } from '../src/core/workspace.ts';
import { blocksOf, cleanName, languageOf } from '../src/shared/code.ts';
import { countChanges, diff, hunks } from '../src/shared/diff.ts';
import type { CoreEvent } from '../src/shared/types.ts';
import { call, setup, tempDir, textOf } from './helpers.ts';

const lines = (n: number, word = 'print') => Array.from({ length: n }, (_, i) => `${word}(${i})`).join('\n');
const signal = new AbortController().signal;
function space(dir = tempDir()) {
  const store = new Store(':memory:');
  store.createConversation({ id: 'c', title: 't', provider: 'fake', model: 'm', updatedAt: 1 });
  const events: CoreEvent[] = [];
  const work = new Workspace(store, (e) => events.push(e), saver(join(dir, 'backups')));
  const tools = fileTools(join(dir, 'backups'), { space: work, chat: 'c' });
  const run = async (name: string, args: object) => {
    const plan = await tools.find((t) => t.name === name)!.plan(args);
    return { plan, text: textOf(await plan.run(signal, () => {})) };
  };
  return { store, work, events, run, dir };
}

test('code blocks are found with their language and name', () => {
  const of = (t: string) => { const [b] = blocksOf(t); return [b.language, b.name]; };
  assert.deepEqual(of('```lua\n-- respawn.lua\nx\n```'), ['lua', 'respawn.lua']);
  assert.deepEqual(of('Here is **src/app.py**:\n```python\nx\n```'), ['python', 'src/app.py']);
  assert.deepEqual(of('```js title="main.js"\nx\n```'), ['javascript', 'main.js']);
  assert.deepEqual(of('```ts\nconst a = b.c\n```'), ['typescript', undefined]);
  assert.equal(blocksOf('```lua\na\nb')[0].open, true);
  assert.equal(blocksOf('````md\n```js\nx\n```\n````').length, 1);
  assert.equal(cleanName('../../C:\\Windows\\a.lua'), 'C/Windows/a.lua');
  assert.equal(languageOf('a.tsx'), 'typescript');
});

test('a diff names exactly the lines that changed', () => {
  const d = diff('a\nb\nc\nd\ne\nf\ng\nh', 'a\nb\nc\nd\nE\nf\ng\nh\ni');
  assert.deepEqual(countChanges(d), { added: 2, removed: 1 });
  assert.deepEqual(d.filter((l) => l.kind !== 'same').map((l) => [l.kind, l.text, l.a ?? l.b]), [['del', 'e', 5], ['add', 'E', 5], ['add', 'i', 9]]);
  assert.equal(hunks(d, 1)[0], 3);
  assert.deepEqual(diff('x', 'x').map((l) => l.kind), ['same']);
  assert.equal(countChanges(diff('', 'a\nb')).added, 2);
});

test('a model creates, reads and changes files in the workspace without touching the PC', async () => {
  const { work, run, events } = space();
  const made = await run('write_file', { path: 'workspace/respawn.lua', content: lines(30) });
  assert.equal(made.plan.inside, true);
  assert.deepEqual(made.plan.ops, []);
  assert.equal(made.plan.title, 'Creating respawn.lua');
  await run('edit_file', { path: 'workspace/respawn.lua', find: 'print(3)\n', replace: 'warn(3)\n' });
  const [f] = work.list('c');
  assert.deepEqual(countChanges(diff(f.original, f.text)), { added: 1, removed: 1 });
  assert.match((await run('read_file', { path: 'workspace/respawn.lua', start_line: 4, line_count: 1 })).text, /lines 4-4 of 30\nwarn\(3\)/);
  assert.match((await run('list_directory', { path: 'workspace' })).text, /workspace\/respawn\.lua {2}30 lines/);
  assert.match((await run('search_files', { folder: 'workspace/', text: 'warn' })).text, /4: warn\(3\)/);
  await assert.rejects(run('edit_file', { path: 'workspace/respawn.lua', find: 'print', replace: 'x' }), /appears 29 times/);
  await assert.rejects(run('read_file', { path: 'workspace/other.lua' }), /It has: respawn\.lua/);
  await assert.rejects(run('write_file', { path: 'workspace/a.lua', content: 'a\n[… 900 characters left out …]\nb' }), /left out/);
  assert.equal(events.filter((e) => e.type === 'file').length, 2);
});

test('a path that only looks like the workspace never leaves it, and others still go past the guard', async () => {
  const { work, run } = space();
  await run('write_file', { path: 'workspace/../../../Windows/evil.lua', content: 'x' });
  assert.equal(work.list('c')[0].name, 'Windows/evil.lua');
  assert.equal(work.list('c')[0].path, undefined);
  const tool = fileTools(tempDir(), { space: work, chat: 'c' }).find((t) => t.name === 'write_file')!;
  for (const path of ['C:\\x\\workspace\\a.lua', './workspace/a.lua', 'workspace2/a.lua', '~/workspace/a.lua']) {
    const plan = await tool.plan({ path, content: 'x' });
    assert.equal(plan.inside, undefined, path);
    assert.equal(plan.ops[0].op, 'files.write', path);
  }
});

test('a long file is cut at a whole line, with the place to go on', () => {
  const read = fileTools(tempDir()).find((t) => t.name === 'read_file')!;
  const cut = read.fit!(`C:\\a.lua, lines 101-400 of 900\n${Array.from({ length: 300 }, (_, i) => `line ${i + 101}`).join('\n')}`, 500);
  const last = Number(/up to line (\d+) of 900/.exec(cut)![1]);
  assert.ok(cut.includes(`line ${last}\n`) && !cut.includes(`line ${last + 1}\n`) && cut.includes(`start_line ${last + 1} `));
});

test('the user\'s own changes are kept, and can be taken back', async () => {
  const { work, run } = space();
  await run('write_file', { path: 'workspace/a.lua', content: 'one' });
  const f = await work.save(work.list('c')[0].id, 'two, by the user', 'one');
  assert.equal(f.by, 'user');
  await assert.rejects(run('write_file', { path: 'workspace/a.lua', content: 'three' }), /user changed a\.lua/);
  await run('read_file', { path: 'workspace/a.lua' });
  await run('write_file', { path: 'workspace/a.lua', content: 'three' });
  await assert.rejects(work.save(f.id, 'late', 'two, by the user'), /Cinderpanda changed this file/);
  assert.equal((await work.undo(f.id)).text, 'two, by the user');
  assert.match(work.note('c')!, /workspace\/a\.lua \(changed by the user\)/);
  assert.equal(work.add('c', 'a.lua').name, 'a-2.lua');
  work.remove(f.id);
  assert.equal(work.list('c').length, 1);
});

test('files on the PC appear with what they were before, and saving them checks for other changes', async () => {
  const { work, run, dir } = space();
  const path = join(dir, 'x.lua');
  writeFileSync(path, 'old');
  const { plan } = await run('write_file', { path, content: 'new' });
  assert.equal(plan.ops[0].op, 'files.write'); // the guard still decides about these
  const [f] = work.list('c');
  assert.deepEqual([f.original, f.text, f.name], ['old', 'new', 'x.lua']);
  await work.save(f.id, 'mine');
  assert.equal(readFileSync(path, 'utf8'), 'mine');
  writeFileSync(path, 'by another program');
  await assert.rejects(work.save(f.id, 'again'), /changed after this was prepared/);
  assert.equal(readFileSync(path, 'utf8'), 'by another program');
});

test('long code in an answer becomes a file, short code stays, and an excerpt never replaces a file', () => {
  const { work } = space();
  const first = work.lift('c', `Here:\n\n\`\`\`lua\n-- car.lua\n${lines(40)}\n\`\`\`\n\nShort:\n\n\`\`\`lua\nprint(1)\n\`\`\``);
  assert.match(first, /^Here:\n\n```cinderpanda-file\ncar\.lua\n```\n\nShort:\n\n```lua\nprint\(1\)\n```$/);
  assert.equal(work.lift('c', first), first);
  const part = `\`\`\`lua\n-- car.lua\n${lines(16, 'warn')}\n\`\`\``;
  assert.equal(work.lift('c', part), part);
  assert.equal(work.list('c').length, 1);
  work.lift('c', `\`\`\`lua\n-- car.lua\n${lines(39, 'warn')}\n\`\`\``);
  assert.match(work.list('c')[0].text, /warn\(1\)/);
  assert.match(work.list('c')[0].previous!, /print\(1\)/);
  assert.match(work.unfold('c', first), /\*\*car\.lua\*\*\n\n````\n-- car\.lua/);
  assert.equal(work.lift('c', `\`\`\`\n${lines(40)}\n\`\`\``).includes('cinderpanda-file'), false); // output, not code
  const two = work.lift('c', `\`\`\`js\n${lines(20, 'a')}\n\`\`\`\nand\n\`\`\`js\n${lines(20, 'b')}\n\`\`\``);
  assert.deepEqual([...two.matchAll(/script\S*\.js/g)].map((m) => m[0]), ['script.js', 'script-2.js']);
});

test('in a task, workspace files need no approval and the code is not sent back with every request', async () => {
  const { work, store } = space();
  const t = setup([
    { toolCalls: [call('write_file', { path: 'workspace/a.lua', content: lines(300) })] },
    { toolCalls: [call('edit_file', { path: 'workspace/a.lua', find: 'print(7)\n', replace: 'warn(7)\n' })] },
    { toolCalls: [call('read_file', { path: 'workspace/a.lua', line_count: 3 })] },
    { text: 'Done.' },
  ], fileTools(tempDir(), { space: work, chat: 'c' }), undefined, store);
  await t.ask('make it');
  assert.equal(t.last().content, 'Done.');
  assert.equal(t.events.filter((e) => e.type === 'approval').length, 0);
  assert.match(work.list('c')[0].text, /warn\(7\)/);
  assert.ok(JSON.stringify(t.requests[3].messages).length < JSON.stringify(t.requests[1].messages).length);
});

test('a model that only says it changed a file is sent back to do it, and then believed no more than the facts', async () => {
  const { work, store } = space();
  work.write('c', 'workspace/a.lua', 'local wait = 90');
  const tools = fileTools(tempDir(), { space: work, chat: 'c' });
  const t = setup([{ text: "I've changed the countdown to 45 seconds." }, { toolCalls: [call('edit_file', { path: 'workspace/a.lua', find: '90', replace: '45' })] }, { text: "I've changed the countdown in a.lua." }], tools, undefined, store);
  (t.gloss as any).deps.files = (id: string, room: number) => work.contents(id, room);
  await t.ask('Change it to 45');
  assert.equal(work.list('c')[0].text, 'local wait = 45');
  assert.equal(t.last().content, "I've changed the countdown in a.lua.");
  assert.match(JSON.stringify(t.requests[1].messages), /no tool has changed anything/);
  const u = setup([{ text: 'I updated a.lua.' }, { text: 'I updated a.lua.' }], tools);
  await u.ask('Change it');
  assert.ok(u.last().task!.steps.some((s) => s.title.startsWith('Careful: nothing was changed') && s.status === 'failed'));
  const v = setup([{ text: 'I created a short poem for you.' }], tools);
  await v.ask('A poem');
  assert.equal(v.requests.length, 1, 'talk that is not about files is left alone');
});

test('writing the same file again and again is stopped, a new request may write it again', async () => {
  const { work, run } = space();
  const write = (n: number) => run('write_file', { path: 'workspace/a.lua', content: `version ${n}` });
  assert.match((await write(1)).text, /complete as it stands/);
  assert.match((await write(2)).text, /2 times/);
  await write(3);
  await assert.rejects(write(4), /already written 3 times/);
  await run('edit_file', { path: 'workspace/a.lua', find: 'version 3', replace: 'version 4' });
  work.newRequest('c');
  await write(5);
  assert.equal(work.list('c')[0].text, 'version 5');
});
