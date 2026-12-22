import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Guard } from '../src/core/guard/guard.ts';
import { Moves } from '../src/core/moves.ts';
import { resolvePath } from '../src/core/tools/paths.ts';
import { folderOverview, organizerTools } from '../src/core/tools/organizer.ts';
import { pcTools } from '../src/core/tools/pc.ts';
import { Skills } from '../src/core/skills.ts';
import { Store } from '../src/core/store.ts';
import type { Args } from '../src/core/tools/types.ts';
import { tempDir, textOf } from './helpers.ts';

const signal = new AbortController().signal;
async function place(files: Record<string, string>) {
  const root = await resolvePath(tempDir());
  const at = (...n: string[]) => join(root, 'Mess', ...n);
  mkdirSync(at());
  for (const [n, text] of Object.entries(files)) { mkdirSync(join(at(n), '..'), { recursive: true }); writeFileSync(at(n), text); }
  const data = join(root, 'cinderpanda-data');
  const moves = new Moves(join(data, 'moves'));
  const tools = organizerTools(moves, data);
  const plan = async (name: string, args: Args) => tools.find((t) => t.name === name)!.plan(args);
  const run = async (name: string, args: Args = {}) => textOf(await (await plan(name, args)).run(signal, () => {}));
  const all = () => readdirSync(at(), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(at().length + 1).replaceAll('\\', '/')).sort();
  return { root, at, data, moves, plan, run, all };
}

test('a folder is sorted, every file is named for the guard, and it can all go back', async () => {
  const p = await place({ 'a.jpg': '1', 'b.PDF': '2', 'c.zip': '3', 'noending': '4', 'game.lnk': '5', 'half.crdownload': '6', 'desktop.ini': '7', 'Pictures/a.jpg': 'old', 'sub/x.jpg': '8' });
  const before = p.all();
  const plan = await p.plan('organize_folder', { folder: p.at(), by: 'type', folder_names: { Documents: 'Doku/mente..', Archives: '..' } });
  assert.deepEqual(plan.ops.map((o) => [o.op, o.path!.slice(p.at().length + 1)]), [
    ['files.write', 'a.jpg'], ['files.write', 'Pictures\\a (2).jpg'], ['files.write', 'b.PDF'], ['files.write', 'Dokumente\\b.PDF'],
    ['files.write', 'c.zip'], ['files.write', 'Archives\\c.zip'], ['files.write', 'noending'], ['files.write', 'Other\\noending']]);
  assert.match(plan.show.preview, /a\.jpg → a \(2\)\.jpg/);
  assert.deepEqual(p.all(), before, 'planning moves nothing');
  assert.match(textOf(await plan.run(signal, () => {})), /Moved or renamed 4 files[\s\S]*undo_moves/);
  assert.deepEqual(p.all(), ['Archives/c.zip', 'Dokumente/b.PDF', 'Other/noending', 'Pictures/a (2).jpg', 'Pictures/a.jpg', 'desktop.ini', 'game.lnk', 'half.crdownload', 'sub/x.jpg']);
  assert.equal(readFileSync(p.at('Pictures/a.jpg'), 'utf8'), 'old');
  assert.match(await p.run('undo_moves'), /Put back 4 files[\s\S]*The 3 folders Cinderpanda had made for it are gone again/);
  assert.deepEqual(p.all(), before);
  assert.ok(!existsSync(p.at('Archives')) && existsSync(p.at('Pictures')), 'only folders Cinderpanda made go away');
  await assert.rejects(p.plan('undo_moves', {}), /nothing to undo/);
});

test('names follow one rule, and never collide or break', async () => {
  const p = await place({ '2.jpg': 'two', '3.jpg': 'three', '10.jpg': 'ten', 'x.txt': 'x' });
  await p.run('rename_files', { folder: p.at(), name: '*.jpg', pattern: '{n}' });
  assert.deepEqual(['1', '2', '3'].map((n) => readFileSync(p.at(`${n}.jpg`), 'utf8')), ['two', 'three', 'ten'], 'in the order people count');
  await p.run('undo_moves');
  assert.equal(readFileSync(p.at('3.jpg'), 'utf8'), 'three');
  await p.run('rename_files', { folder: p.at(), find: 'x', replace: 'X $& y' });
  assert.ok(p.all().includes('X $& y.txt'));
  const fails = async (args: Args, why: RegExp) => assert.rejects(async () => { await p.run('rename_files', { folder: p.at(), ...args }); }, why);
  await fails({ pattern: '../{n}' }, /doesn't allow/);
  await fails({ pattern: 'same' }, /every file would get the same name/);
  await fails({ name: 'X*', pattern: 'con{n}', find: 'a' }, /either find, or pattern/);
  await fails({ find: '2', replace: '' }, /doesn't allow/);
});

test('duplicates are found by content, and one always stays', async () => {
  const big = 'z'.repeat(70_000);
  const p = await place({ 'photo (1).jpg': big + 'a', 'deep/photo.jpg': big + 'a', 'other.jpg': big + 'b', 'note.txt': 'same', 'note copy.txt': 'same', 'empty1': '', 'empty2': '' });
  await assert.rejects(p.plan('move_duplicates', { folder: p.at() }), /find_duplicates/);
  const found = await p.run('find_duplicates', { folder: p.at() });
  assert.match(found, /2 too many/);
  assert.ok(found.indexOf('deep\\photo.jpg') < found.indexOf('photo (1).jpg') && found.indexOf('note.txt') < found.indexOf('note copy.txt') && !found.includes('other') && !found.includes('empty'), found);
  writeFileSync(p.at('note.txt'), 'diff'); utimesSync(p.at('note.txt'), 1, 1); // the one to keep changed since
  await p.run('move_duplicates', { folder: p.at() });
  assert.deepEqual(p.all(), ['Duplicates/photo (1).jpg', 'deep/photo.jpg', 'empty1', 'empty2', 'note copy.txt', 'note.txt', 'other.jpg']);
});

test('projects, large folders and links are refused or judged by where they really are', async () => {
  const p = await place({ 'package.json': '{}', 'a.js': '1', 'in/b.txt': 'b', 'in/tool.exe': 'x' });
  const why = async (name: string, args: Args) => { try { await p.run(name, args); return 'ran'; } catch (e) { return (e as Error).message; } };
  assert.match(await why('organize_folder', { folder: p.at(), by: 'type' }), /looks like a project/);
  assert.match(await why('organize_folder', { folder: '~', by: 'type' }), /too important/);
  assert.match(await why('organize_folder', { folder: 'C:\\', by: 'type' }), /too important/);
  mkdirSync(join(p.root, 'real'));
  symlinkSync(join(p.root, 'real'), p.at('in', 'Other'), 'junction');
  writeFileSync(p.at('in', 'odd.xyz'), 'o');
  const plan = await p.plan('organize_folder', { folder: p.at('in'), by: 'type' });
  assert.ok(plan.ops.some((o) => o.path === join(p.root, 'real', 'odd.xyz')), 'the guard sees where the link leads');
  assert.equal(plan.grant, undefined, 'so a permission for the folder is not enough');
  const guard = new Guard(() => new Store(':memory:').getPermissions(), { dataDir: p.data, appDir: join(p.root, 'app') });
  assert.deepEqual([guard.check(plan.ops).decision, guard.check(plan.ops).risk], ['ask', 'high'], 'a program among them counts');
  const into = await p.plan('move_files', { files: [p.at('in', 'b.txt')], to: join(p.data, 'x') });
  assert.equal(guard.check(into.ops).decision, 'block');
});

test('after a crash or with a file in use, the rest still goes back', async () => {
  const p = await place({ 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' });
  const list = ['a', 'b', 'c'].map((n) => ({ from: p.at(`${n}.txt`), to: p.at('T', `${n}.txt`) }));
  await p.moves.run('x', list);
  writeFileSync(p.at('b.txt'), 'new'); // someone took the old place
  assert.match(await p.run('undo_moves'), /Put back 2 files[\s\S]*b\.txt: there is a file/);
  assert.equal(readFileSync(p.at('b.txt'), 'utf8') + readFileSync(p.at('T', 'b.txt'), 'utf8'), 'newb');
  await p.run('undo_moves');
  assert.equal(await p.moves.last(), undefined, 'what can\'t go back does not block older ones');
  // Written down, but Cinderpanda stopped before it moved the second one.
  const file = join(p.moves.dir, '9999999999999-x.json');
  writeFileSync(p.at('T', 'a.txt'), 'moved'); 
  const { rmSync } = await import('node:fs'); rmSync(p.at('a.txt'));
  writeFileSync(file, JSON.stringify({ id: '9999999999999-x', at: 1, label: 'x', folders: [], moves: [list[0], list[2]] }));
  assert.match(await p.run('undo_moves'), /Put back 1 file\./);
  assert.equal(await p.moves.last(), undefined);
});

test('an overview measures everything but Cinderpanda\'s own data', async () => {
  const p = await place({ 'big.mp4': 'v'.repeat(300_000), 'sub/deep/x.pdf': 'p'.repeat(2000) });
  mkdirSync(p.data); writeFileSync(join(p.data, 'secret-name.db'), 'x'.repeat(9999));
  const said = textOf(await (await folderOverview(p.data).plan({ folder: p.root })).run(signal, () => {}));
  assert.match(said, /in 2 files/); assert.match(said, /Mess\\sub: 2\.0 KB|Mess\\sub: 2 KB/); assert.match(said, /Videos: /);
  assert.ok(!said.includes('secret-name'), said);
});

test('the PC helper reads without administrator rights', { timeout: 120_000 }, async () => {
  for (const t of pcTools) {
    const plan = await t.plan({});
    assert.deepEqual(plan.ops.map((o) => o.op), ['system.read']);
    const said = textOf(await plan.run(signal, () => {}));
    assert.doesNotMatch(said, /At line|CategoryInfo|FullyQualified/, said);
    assert.match(said, t.name === 'check_pc' ? /Memory: [\s\S]*Drives:[\s\S]*Problems in the last 14 days[^\n]*\n\s*- / : /Starts when the user signs in/);
  }
});

test('each skill comes up when it is meant, and not otherwise', () => {
  const skills = new Skills('skills', tempDir());
  const on = (content: string) => skills.active([{ role: 'user', content }]).map((s) => s.name);
  for (const [text, want] of [
    ['Why is my PC so slow?', 'pc-helper'], ['Mój komputer się zacina', 'pc-helper'], ['Tidy up my Downloads folder', 'file-organizer'], ['Find duplicate photos', 'file-organizer'],
    ['Posprzątaj pobrane', 'file-organizer'], ['Research the best e-bikes, with sources', 'research'],
  ] as const) assert.deepEqual(on(text), [want], text);
  for (const text of ['Hello, how are you?', 'Write a poem about the sea', 'Sort this list: b, a, c', 'What is 2 + 2?', 'Fix this function']) assert.deepEqual(on(text), [], text);
});
