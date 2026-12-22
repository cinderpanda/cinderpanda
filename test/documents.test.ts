import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makeSheets, readSheets } from '../src/core/docs/sheets.ts';
import { readSlides } from '../src/core/docs/slides.ts';
import { makeWord, readWord } from '../src/core/docs/word.ts';
import { Guard } from '../src/core/guard/guard.ts';
import { Skills } from '../src/core/skills.ts';
import { Toolbox } from '../src/core/toolbox.ts';
import { documentTools } from '../src/core/tools/documents.ts';
import { saver } from '../src/core/tools/save.ts';
import { validateArgs } from '../src/core/tools/validate.ts';
import { DEFAULT_PERMISSIONS } from '../src/shared/permissions.ts';
import { Viewer } from '../src/core/viewer.ts';
import type { CoreEvent } from '../src/shared/types.ts';
import { tempDir, textOf } from './helpers.ts';

const signal = new AbortController().signal;
function place() {
  const dir = tempDir();
  const at = (name: string) => join(dir, name);
  const events: CoreEvent[] = [];
  const pages: { html: string; landscape?: boolean }[] = []; // what would be printed
  const viewer = new Viewer((e) => events.push(e));
  const tools = documentTools(saver(at('backups')), { chat: 'c', viewer, print: async (html, o) => { pages.push({ html, ...o }); return makePdf(['printed']); } });
  const plan = (name: string, args: Record<string, unknown>) => { const t = tools.find((x) => x.name === name)!; return t.plan(validateArgs(t, args), signal); };
  const run = async (name: string, args: Record<string, unknown>) => textOf(await (await plan(name, args)).run(signal, () => {}));
  const bytes = (name: string) => new Uint8Array(readFileSync(at(name)));
  return { dir, at, events, pages, viewer, plan, run, bytes, backups: () => (existsSync(at('backups')) ? readdirSync(at('backups')) : []) };
}
async function makePdf(words: string[], form = false) {
  const doc = await PDFDocument.create();
  for (const w of words) doc.addPage([400, 600]).drawText(w, { x: 50, y: 500, size: 20 });
  if (form) { const f = doc.getForm().createTextField('Name'); f.addToPage(doc.getPage(0), { x: 50, y: 300, width: 200, height: 24 }); }
  return doc.save();
}

test('documents are created, read and changed, and the old version is kept', async () => {
  const p = place();
  const made = await p.plan('create_document', { path: p.at('a.docx'), content: '# Plan\n\nMeet on Monday.\n\n- one' });
  assert.deepEqual(made.ops.map((o) => [o.op, o.path]), [['files.write', p.at('a.docx')]]);
  assert.ok(!existsSync(p.at('a.docx')), 'nothing is written before approval');
  await made.run(signal, () => {});
  assert.match(await p.run('read_document', { path: p.at('a.docx') }), /a\.docx, lines 1-\d+ of \d+\n# Plan[\s\S]*Meet on Monday/);
  const edit = await p.plan('change_document', { path: p.at('a.docx'), replace: [{ find: 'Monday', replace: 'Friday' }], add: '## Later' });
  assert.equal(edit.show.previewKind, 'diff');
  assert.ok(edit.show.preview.includes('- Monday\n+ Friday\n+ ## Later') && edit.show.caution);
  assert.match(textOf(await edit.run(signal, () => {})), /Replaced "Monday" once[\s\S]*previous version is saved/);
  assert.match(readWord(p.bytes('a.docx')), /Meet on Friday[\s\S]*## Later/);
  assert.match(readWord(new Uint8Array(readFileSync(join(p.at('backups'), p.backups()[0]!)))), /Monday/);
  await p.run('create_document', { path: p.at('s.pptx'), content: '# Cover\n\n## One\n\n- point' });
  await p.run('change_document', { path: p.at('s.pptx'), add: '## Two\n\n- more', save_as: p.at('t.pptx') });
  assert.ok(!readSlides(p.bytes('s.pptx')).includes('Two') && readSlides(p.bytes('t.pptx')).includes('Two'));
});

test('a file that changed since the user approved is not overwritten', async () => {
  const p = place();
  writeFileSync(p.at('a.docx'), makeWord('one', 't'));
  const edit = await p.plan('change_document', { path: p.at('a.docx'), replace: [{ find: 'one', replace: 'two' }] });
  const fresh = await p.plan('create_document', { path: p.at('new.docx'), content: 'x' });
  writeFileSync(p.at('a.docx'), makeWord('one and only', 't'));
  writeFileSync(p.at('new.docx'), 'mine');
  for (const plan of [edit, fresh]) await assert.rejects(async () => plan.run(signal, () => {}), /changed after this was prepared/);
  assert.match(readWord(p.bytes('a.docx')), /one and only/);
  assert.equal(readFileSync(p.at('new.docx'), 'utf8'), 'mine');
});

test('every file is named for the guard, and what is in a file is told only with permission to read', async () => {
  const p = place();
  writeFileSync(p.at('a.docx'), makeWord('secret plan', 't'));
  const wrong = await p.plan('change_document', { path: p.at('a.docx'), replace: [{ find: 'nowhere', replace: 'x' }] });
  assert.deepEqual(wrong.ops.map((o) => o.op), ['files.read']);
  await assert.rejects(async () => wrong.run(signal, () => {}), /not in the document/);
  const copy = await p.plan('convert_document', { path: p.at('a.docx'), save_as: p.at('b.md') });
  assert.deepEqual(copy.ops.map((o) => [o.op, o.path]), [['files.read', p.at('a.docx')], ['files.write', p.at('b.md')]]);
  assert.equal(copy.grant, undefined); // "allow changes here" must not stand for reading somewhere else
  const guard = new Guard(() => DEFAULT_PERMISSIONS, { dataDir: p.at('data'), appDir: p.at('app') });
  assert.equal(guard.check(copy.ops).decision, 'ask');
  const inside = await p.plan('create_document', { path: p.at('data/x.docx'), content: 'x' });
  assert.equal(guard.check(inside.ops).decision, 'block');
});

test('macros, old formats, text files and formulas that reach outside are refused', async () => {
  const p = place();
  for (const [args, said] of [[{ path: p.at('a.xlsm'), cells: [{ cell: 'A1', value: 1 }] }, /macros/], [{ path: p.at('a.doc'), add: 'x' }, /save it as \.docx/], [{ path: p.at('a.csv'), add: 'x' }, /edit_file/], [{ path: p.at('a.pdf'), add: 'x' }, /can't be rewritten/], [{ path: p.at('a.docx') }, /Say what to change/]] as const) await assert.rejects(async () => p.plan('change_document', args), said);
  await assert.rejects(async () => p.plan('create_document', { path: p.at('a.xlsx'), sheets: [{ name: 'x', rows: [['=WEBSERVICE("https://a.b")']] }] }), /reach outside/);
  await assert.rejects(async () => p.plan('create_document', { path: p.at('a.exe'), content: 'x' }), /works with/);
});

test('a spreadsheet is made, shown with its cell names, changed and worked out', async () => {
  const p = place();
  await p.run('create_document', { path: p.at('c.xlsx'), sheets: [{ name: 'Costs', rows: [['Item', 'Price'], ['Tea', '4.5'], ['Cake', 9]] }] });
  assert.match(await p.run('read_document', { path: p.at('c.xlsx') }), /Sheet "Costs": 3 rows, 2 columns[\s\S]*\| A \| B \|[\s\S]*\| 2 \| Tea \| 4\.5 \|/);
  await p.run('change_document', { path: p.at('c.xlsx'), cells: [{ cell: 'B3', value: 10 }], rows: [['Sum', '=SUM(B2:B3)']] });
  assert.deepEqual(readSheets(p.bytes('c.xlsx'))[0]!.rows.slice(2), [['Cake', 10], ['Sum', '=SUM(B2:B3)']]);
  assert.match(await p.run('analyze_table', { path: p.at('c.xlsx'), columns: ['Price'], where: [{ column: 'Item', is: '!=', value: 'Sum' }] }), /Sum 14\.5/);
});

test('a document becomes another kind of file, and what is lost is said', async () => {
  const p = place();
  writeFileSync(p.at('a.docx'), makeWord('# Head\n\nText\n\n| A | B |\n| --- | --- |\n| x | 7 |', 't'));
  assert.match(await p.run('convert_document', { path: p.at('a.docx'), save_as: p.at('a.xlsx') }), /Tell the user: .*Only the tables/);
  assert.deepEqual(readSheets(p.bytes('a.xlsx'))[0]!.rows, [['A', 'B'], ['x', 7]]);
  writeFileSync(p.at('two.xlsx'), makeSheets([{ name: 'One', rows: [['a'], [1]] }, { name: 'Two', rows: [['b']] }], 't'));
  assert.match(await p.run('convert_document', { path: p.at('two.xlsx'), save_as: p.at('one.csv') }), /Left out: the sheet Two/);
  // Text from another file stays text, also when it looks like a formula or like Markdown.
  writeFileSync(p.at('x.csv'), 'a,b\n=1+1,2\n');
  await p.run('convert_document', { path: p.at('x.csv'), save_as: p.at('x.xlsx') });
  assert.equal(readSheets(p.bytes('x.xlsx'))[0]!.formulas, 0);
  writeFileSync(p.at('p.pdf'), await makePdf(['Use *this* <b> and # that', 'Second']));
  assert.match(await p.run('convert_document', { path: p.at('p.pdf'), save_as: p.at('p.docx') }), /Only the text was taken over/);
  assert.match(readWord(p.bytes('p.docx')), /Use \*this\* <b> and # that\n+Second/);
});

test('PDF files: pages, splitting, merging, marks and forms', async () => {
  const p = place();
  writeFileSync(p.at('a.pdf'), await makePdf(['Alpha', 'Beta', 'Gamma'], true));
  assert.match(await p.run('read_document', { path: p.at('a.pdf') }), /PDF with 3 pages[\s\S]*- "Name" \(text, page 1\)[\s\S]*\[Page 3\]\nGamma/);
  assert.match(await p.run('read_document', { path: p.at('a.pdf'), pages: '2' }), /\[Page 2\]\nBeta$/);
  assert.match(await p.run('pdf_pages', { path: p.at('a.pdf'), remove: '2', save_as: p.at('b.pdf') }), /2 of 3 pages/);
  await assert.rejects(p.run('pdf_pages', { path: p.at('a.pdf'), keep: '9' }), /no page 9/);
  assert.match(await p.run('pdf_pages', { path: p.at('a.pdf'), split: ['1', '2-'] }), /Split into 2 files/);
  assert.match(await p.run('read_document', { path: p.at('a part 2.pdf') }), /2 pages[\s\S]*Beta[\s\S]*Gamma/);
  assert.match(await p.run('merge_pdfs', { files: [p.at('b.pdf'), { path: p.at('a.pdf'), pages: '2' }], save_as: p.at('m.pdf') }), /has 3 pages/);
  const mark = await p.plan('mark_pdf', { path: p.at('a.pdf'), marks: [{ kind: 'highlight', find: 'beta', note: 'why?' }], stamps: [{ text: 'Page {page}', place: 'bottom' }, { text: 'Page {page}', place: 'bottom' }] });
  assert.match(mark.show.preview, /highlight "beta": why\?\nstamp "Page \{page\}", bottom, every page$/);
  await mark.run(signal, () => {});
  assert.match(await p.run('mark_pdf', { path: p.at('m.pdf'), keep: '2-3', stamps: [{ text: 'Copy', place: 'bottom' }], save_as: p.at('copy.pdf') }), /Pages taken out: 1\. 1 stamp added/);
  const copy = await p.run('read_document', { path: p.at('copy.pdf') });
  assert.match(copy, /PDF with 2 pages/); assert.equal(copy.match(/Copy/g)?.length, 2);
  await p.run('fill_pdf_form', { path: p.at('a.pdf'), values: { Name: 'Zoë' } });
  assert.match(await p.run('read_document', { path: p.at('a.pdf') }), /= "Zoë"[\s\S]*page 2, highlight by Cinderpanda: why\?[\s\S]*Page 3/);
  assert.equal(p.backups().length, 2);
});

test('a PDF is made out of other documents, with nothing from them that could run', async () => {
  const p = place();
  await p.run('create_document', { path: p.at('a.pdf'), content: '# Head\n\nHi <script>alert(1)</script> [x](javascript:alert(1)) ![p](https://a.b/c.png)' });
  assert.ok(p.pages[0]!.html.includes('<h1>Head</h1>') && !/<script|javascript:|https:/.test(p.pages[0]!.html), p.pages[0]!.html);
  writeFileSync(p.at('t.txt'), 'One street\nTown\n\n# not a heading');
  await p.run('convert_document', { path: p.at('t.txt'), save_as: p.at('t.pdf') });
  assert.ok(p.pages[1]!.html.includes('<p>One street<br>Town</p>\n<p># not a heading</p>'), p.pages[1]!.html);
  writeFileSync(p.at('w.xlsx'), makeSheets([{ name: 'Wide', rows: [Array.from({ length: 10 }, (_, i) => `c${i}`)] }], 't'));
  assert.match(await p.run('convert_document', { path: p.at('w.xlsx'), save_as: p.at('w.pdf') }), /Formulas became/);
  assert.equal(p.pages[2]!.landscape, true);
  writeFileSync(p.at('big.csv'), Array.from({ length: 60_000 }, () => 'a,b').join('\n'));
  await assert.rejects(p.run('convert_document', { path: p.at('big.csv'), save_as: p.at('big.pdf') }), /too large for a PDF/);
});

test('a PDF opens beside the chat only through a tool, and follows changes', async () => {
  const p = place();
  writeFileSync(p.at('a.pdf'), await makePdf(['Alpha', 'Beta']));
  const plan = await p.plan('show_document', { path: p.at('a.pdf'), page: 9 });
  assert.deepEqual(plan.ops, [{ op: 'files.read', path: p.at('a.pdf') }]);
  await plan.run(signal, () => {});
  const shown = p.events[0] as Extract<CoreEvent, { type: 'document' }>;
  assert.deepEqual([shown.show, shown.page, shown.document.pages, Object.keys(shown.document).includes('path')], [true, 2, 2, false]);
  assert.equal((await p.viewer.pictures(shown.document.id, [1, 5], 400)).length, 1);
  await p.run('pdf_pages', { path: p.at('a.pdf'), remove: '2' });
  for (let i = 0; i < 100 && p.events.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([p.viewer.list('c')[0]!.pages, p.viewer.list('c')[0]!.version, p.viewer.list('other').length], [1, 2, 0]);
  await assert.rejects(p.viewer.pictures('nope', [1], 400), /not open/);
});

test('the tools come along only when a chat is about documents', async () => {
  const skills = new Skills('skills', tempDir());
  const box = new Toolbox([], skills, {} as never, undefined, undefined, { documents: () => documentTools(saver(tempDir())) });
  const names = async (content: string) => (await box.for('c', [{ role: 'user', content }])).tools.map((t) => t.name);
  assert.deepEqual(await names('Hello, how are you?'), ['use_skill']);
  for (const said of ['Read report.docx', 'Sum up this PDF', 'Zrób arkusz z kosztami']) assert.ok((await names(said)).includes('read_document'), said);
});
