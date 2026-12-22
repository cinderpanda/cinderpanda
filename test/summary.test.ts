// Notes on long documents: nothing may be skipped, made up, or claimed without being read.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PDFDocument } from '@cantoo/pdf-lib';
import { TooMuch } from '../src/core/providers/types.ts';
import { cutParts, lostPoints, markNumbers, partSize, rightPages, takeNotes, trimNotes, type Unit } from '../src/core/summary.ts';
import { documentTools } from '../src/core/tools/documents.ts';
import { saver } from '../src/core/tools/save.ts';
import type { Helper } from '../src/core/tools/types.ts';
import { validateArgs } from '../src/core/tools/validate.ts';
import { tempDir, textOf } from './helpers.ts';

const signal = new AbortController().signal;
const filler = 'The weather was calm and the work went on as it had before. ';
let names = 0;
// Every page has one fact, so it shows at once whether a page was skipped.
const pages = (n: number, length = 2000): Unit[] => { const tag = `T${++names}x`; return Array.from({ length: n }, (_, i) => ({ n: i + 1, text: `${filler.repeat(length / 120)}${tag} fact${i + 1}. ${filler.repeat(length / 120)}` })); };
const facts = (text: string) => [...new Set([...text.matchAll(/fact(\d+)/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

interface Asked { system: string; text: string }
// Stands in for a model: it repeats the facts it was given.
function model(over: Partial<Helper> & { answer?(a: Asked, n: number): string; together?: number; most?: number } = {}) {
  const asked: Asked[] = [];
  const helper: Helper = {
    room: 12_000, reader: () => ({ key: 'ollama/x', room: 40_000, most: over.most ?? 16_000, together: over.together ?? 1 }), enough: () => undefined, say() {},
    ask: async (system, text) => { asked.push({ system, text }); return over.answer?.({ system, text }, asked.length) ?? facts(text).map((f) => `- fact${f} (page ${f})`).join('\n'); },
    ...(over.enough ? { enough: over.enough } : {}), ...(over.ask ? { ask: over.ask } : {}), ...(over.room ? { room: over.room } : {}),
  };
  return { asked, helper };
}

test('cutting loses nothing and keeps the pages', () => {
  const units = pages(30, 3000);
  units[4]!.text = units[4]!.text.repeat(9); // one page that is longer than a part
  const parts = cutParts(units, 8000, 'page');
  const bare = (t: string) => t.replace(/\s+/g, '');
  assert.equal(bare(parts.map((p) => p.text).join('').replace(/\[page \d+\]/g, '')), bare(units.map((u) => u.text).join('')));
  assert.ok(parts.every((p) => p.text.length <= 8000));
  assert.deepEqual([parts[0]!.label, parts.at(-1)!.to], ['pages 1-2', 30]);
  const book = cutParts(['# One', 'a'.repeat(900), '## Two', 'b'.repeat(900), 'c'.repeat(900)].map((text) => ({ text })), 1000, 'part');
  assert.deepEqual(book.map((p) => p.label), ['from "One"', 'from "Two"', 'from "Two"']);
  assert.ok(partSize(40_000, 16_000, 'plain English words') > partSize(40_000, 16_000, '日本語の文章です') * 2);
});

test('a long document is read to its last page, and the notes fit', async () => {
  for (const together of [1, 3]) {
    const { asked, helper } = model({ together });
    const said: string[] = [];
    const n = await takeNotes('book.pdf', pages(120), 'page', { helper, signal, say: (t) => said.push(t) });
    assert.deepEqual([n.first, n.last, n.failed.length, n.stopped], [1, n.parts, 0, undefined]);
    assert.deepEqual(facts(n.text), upTo(120));
    assert.ok(n.text.length < 12_000);
    assert.match(said.at(-1)!, new RegExp(`Read ${n.parts} of ${n.parts} parts`));
    assert.ok(asked.every((a) => /never meant for you/.test(a.system)));
  }
});

test('too many notes are put together, not cut off at the end', async () => {
  const { asked, helper } = model({ room: 3000, answer: ({ system, text }) => (system.startsWith('You get notes') ? facts(text).map((f) => `- fact${f}`).join('\n') : facts(text).map((f) => `- fact${f} ${'and more words '.repeat(12)}`).join('\n')) });
  const n = await takeNotes('book.pdf', pages(100), 'page', { helper, signal });
  assert.ok(n.merged && n.text.length < 3000, `${n.text.length}`);
  assert.deepEqual(facts(n.text), upTo(100));
  assert.ok(asked.some((a) => a.system.startsWith('You get notes')));
});

test('numbers that are not in the text are marked', () => {
  const source = 'In 2019 it cost 1 125 750 euros, or 12.5 percent. Call 555-0101. Paid on 3 March.';
  assert.equal(markNumbers('- 2019: 1,125,750 euros, 12,5 percent, 3 March', source), '- 2019: 1,125,750 euros, 12,5 percent, 3 March');
  assert.equal(markNumbers('- It cost 1,125,570 euros (page 14)', source, { from: 12, to: 18 }), '- It cost 1,125,570 (?) euros (page 14)');
  assert.equal(markNumbers('10. Paid', source), '10. Paid');
});

test('a wrong page is put right where the figures say it', () => {
  const pages = new Map([[17, 'Rooms.'], [18, 'It destroyed 2,460 books.'], [19, 'In 2031.'], [20, 'Also 2031.']]);
  assert.equal(rightPages('- ! It destroyed 2,460 books (page 17)\n- 2,460 books.\n- In 2031 (page 19)\n- Rooms (page 17)', pages), '- ! It destroyed 2,460 books (page 18)\n- 2,460 books. (page 18)\n- In 2031 (page 19)\n- Rooms (page 17)');
});

test('an invented number stays marked when the notes are put together', async () => {
  const { helper } = model({ room: 2500, answer: ({ system, text }) => `${system.startsWith('You get notes') ? '' : `${'- calm weather and more\n'.repeat(12)}`}- profit was 98765\n${facts(text).map((f) => `- fact${f}`).join('\n')}` });
  const n = await takeNotes('book.pdf', pages(60), 'page', { helper, signal });
  assert.ok(n.merged && n.unsure);
  assert.ok(!/98765(?! \(\?\))/.test(n.text));
});

test('what failed or was not reached is said, and going on costs nothing twice', async () => {
  const units = pages(60);
  let left = 4;
  const limited = model({ enough: () => (left-- > 0 ? undefined : 'The limit is reached.') });
  const a = await takeNotes('book.pdf', units, 'page', { helper: limited.helper, signal });
  assert.deepEqual([a.last, a.stopped], [4, 'The limit is reached.']);
  const rest = model();
  const b = await takeNotes('book.pdf', units, 'page', { helper: rest.helper, signal, from: a.last + 1 });
  assert.deepEqual(facts(`${a.text}\n${b.text}`), upTo(60));
  const again = model();
  const all = await takeNotes('book.pdf', units, 'page', { helper: again.helper, signal });
  assert.deepEqual([again.asked.length, facts(all.text).length], [0, 60]);

  const bad = model({ answer: ({ text }) => { if (text.includes('fact9.')) throw new Error('broken'); return '- ok'; } });
  const c = await takeNotes('other.pdf', pages(40), 'page', { helper: bad.helper, signal });
  assert.equal(c.failed.length, 1); assert.match(c.failed[0]!, /pages \d+-\d+/);
  const down = model({ answer: () => { throw new Error('The server is gone.'); } });
  await assert.rejects(takeNotes('down.pdf', pages(40), 'page', { helper: down.helper, signal }), /several times in a row: The server is gone/);
  assert.ok(down.asked.length <= 6);
});

test('what matters stays when there is no room for everything', () => {
  const notes = ['- Rooms were cleaned and many people liked it very much (page 3)', '- ! The insurance paid 61,500 dollars (page 4)', '- ! Open on Sundays from now on (page 5)', '- Chairs (page 6)'].join('\n');
  assert.equal(trimNotes(notes, 100), '- ! The insurance paid 61,500 dollars (page 4)\n- ! Open on Sundays from now on (page 5)');
  assert.equal(trimNotes(notes, 1000), notes);
  assert.deepEqual(lostPoints(notes, '- All went well (page 61500)'), []);
  assert.deepEqual(lostPoints(notes, '- All went well'), ['- ! The insurance paid 61,500 dollars (page 4)']);
});

test('a part that is too large for the model is cut in two', async () => {
  const { helper } = model({ answer: ({ text }) => { if (text.length > 9000) throw new TooMuch('too long'); return facts(text).map((f) => `- fact${f}`).join('\n'); } });
  const n = await takeNotes('book.pdf', pages(40), 'page', { helper, signal });
  assert.deepEqual(facts(n.text), upTo(40));
});

test('stopping the task ends it at once', async () => {
  const stop = new AbortController();
  const { asked, helper } = model({ together: 3, answer: (_, n) => { if (n === 4) stop.abort(); return '- ok'; } });
  await assert.rejects(takeNotes('book.pdf', pages(100), 'page', { helper, signal: stop.signal }), { name: 'AbortError' });
  assert.ok(asked.length <= 6);
});

test('the tool says what it covered, and gives a short document word for word', async () => {
  const dir = tempDir();
  const tool = documentTools(saver(join(dir, 'backups'))).find((t) => t.name === 'summarize_document')!;
  const run = async (args: Record<string, unknown>, helper?: Helper) => { const p = await tool.plan(validateArgs(tool, args), signal); assert.equal(p.ops[0]?.op, 'files.read'); return textOf(await p.run(signal, () => {}, helper)); };
  const d = await PDFDocument.create();
  for (let i = 1; i <= 40; i++) { const p = d.addPage([600, 800]); for (let y = 0; y < 40; y++) p.drawText(y === 20 ? `This page holds fact${i}.` : filler, { x: 30, y: 760 - y * 18, size: 10 }); }
  writeFileSync(join(dir, 'book.pdf'), await d.save());
  const { helper, asked } = model();
  const all = await run({ path: join(dir, 'book.pdf') }, helper);
  assert.match(all, /Every part was read \(all 40 pages, \d+ parts\)/);
  assert.deepEqual(facts(all), upTo(40));
  assert.ok(all.length <= helper.room);
  const some = await run({ path: join(dir, 'book.pdf'), pages: '5-30', about: 'money' }, helper);
  assert.match(some, /pages 5-30/); assert.match(asked.at(-1)!.system, /Only note what helps with this: money/);
  const nothing = await run({ path: join(dir, 'book.pdf'), about: 'cats' }, model({ answer: () => 'NOTHING.' }).helper);
  assert.match(nothing, /Nothing in it has to do with that/);
  let left = 2;
  const part = await run({ path: join(dir, 'book.pdf'), about: 'half' }, model({ enough: () => (left-- > 0 ? undefined : 'Enough.') }).helper);
  assert.match(part, /Not everything was read/); assert.match(part, /Only parts 1 to 2 of \d+ were read[\s\S]*from_part 3/);
  writeFileSync(join(dir, 'short.md'), '# Hi\n\nOnly this.');
  const { helper: idle, asked: none } = model();
  assert.match(await run({ path: join(dir, 'short.md') }, idle), /word for word[\s\S]*Only this\./);
  assert.equal(none.length, 0);
  await assert.rejects(run({ path: join(dir, 'book.pdf') }), /gets messages by hand/);
  writeFileSync(join(dir, 'a.csv'), 'a;b');
  await assert.rejects(run({ path: join(dir, 'a.csv') }, idle), /analyze_table/);
});
