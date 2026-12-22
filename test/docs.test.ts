import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8 } from 'fflate';
import { editSheets, makeCsv, makeSheets, readCsv, readSheets, typed } from '../src/core/docs/sheets.ts';
import { editSlides, makeSlides, readSlides } from '../src/core/docs/slides.ts';
import { analyze } from '../src/core/docs/table.ts';
import { editWord, makeWord, readWord } from '../src/core/docs/word.ts';
import { unzip, zip } from '../src/core/docs/zip.ts';

const MD = '# Zażółć gęślą\n\nFirst **bold** text.\n\n- one\n- two\n\n| A | B |\n| --- | --- |\n| x | 1 |\n';

test('a Word file can be made, read and changed', () => {
  const made = makeWord(MD, 'Title');
  const text = readWord(made);
  for (const part of ['# Zażółć gęślą', 'First bold text.', '- one\n- two', '| x | 1 |']) assert.ok(text.includes(part), part);
  const next = editWord(made, [{ find: 'First bold', replace: 'Second & last' }], { markdown: '## More\n\n1. step' });
  const after = readWord(next.data);
  assert.ok(after.includes('Second & last text.') && after.includes('## More') && after.includes('- step'));
  assert.throws(() => editWord(made, [{ find: 'nowhere', replace: '' }]), /is not in the document/);
  assert.throws(() => readWord(new Uint8Array([1, 2, 3])), /damaged/);
});

test('a presentation can be made, read and changed', () => {
  const made = makeSlides('# Cover\n\nBy me\n\n## Plan\n\n- one\n- two\n', 'Title');
  assert.match(readSlides(made), /Slide 1: Cover[\s\S]*Slide 2: Plan[\s\S]*- two/);
  const next = readSlides(editSlides(made, [{ find: 'two', replace: 'three' }], '## Extra\n\n- new').data);
  assert.ok(next.includes('- three') && next.includes('Slide 3: Extra'));
});

test('a spreadsheet keeps numbers, dates and formulas, and refuses formulas that reach outside', () => {
  const made = makeSheets([{ name: 'Costs', rows: [['Item', 'Price', 'Day'], ['Tea', 4.5, '2026-12-18'], ['Sum', '=SUM(B2:B2)', null]] }], 'Title');
  const [sheet] = readSheets(made);
  assert.deepEqual(sheet!.rows, [['Item', 'Price', 'Day'], ['Tea', 4.5, '2026-12-18'], ['Sum', '=SUM(B2:B2)']]);
  const next = editSheets(made, { set: [{ cell: 'B2', value: 6 }], append: { rows: [['Cake', 9, '2026-12-19']] }, add: { name: 'New', rows: [['a', '2026-01-02']] } });
  const sheets = readSheets(next.data);
  assert.equal(sheets[0]!.rows[1]![1], 6);
  assert.deepEqual(sheets[0]!.rows[3], ['Cake', 9, '2026-12-19']);
  assert.deepEqual(sheets[1]!.rows, [['a', '2026-01-02']]);
  assert.throws(() => makeSheets([{ name: 'x', rows: [['=WEBSERVICE("https://a.b")']] }], 't'), /reach outside/);
  // Text that comes from another file never turns into a formula.
  assert.equal(readSheets(makeSheets([{ name: 'x', rows: [['=1+1']] }], 't', false))[0]!.formulas, 0);
});

test('CSV is read whatever its separator, and written so that Excel runs nothing from it', () => {
  const rows = readCsv(new TextEncoder().encode('a;b\n"x;1";2,5\n007;12\n'));
  assert.deepEqual(rows, [['a', 'b'], ['x;1', '2,5'], ['007', '12']]);
  assert.deepEqual(typed(rows)[2], ['007', 12]);
  assert.ok(new TextDecoder().decode(makeCsv([['=cmd()']])).includes("'=cmd()"));
});

test('sums, groups and filters are exact', () => {
  const rows = [['Who', 'Paid'], ['Ala', '1 234,50 zł'], ['Ola', '10,25 zł'], ['Ala', '0,25 zł']];
  assert.match(analyze(rows, {}), /Paid: 3 numbers\. Sum 1245, average 415, median 10\.25/);
  assert.match(analyze(rows, { group_by: 'Who' }), /\| Ala \| 2 \| 1234\.75 \|/);
  assert.match(analyze(rows, { where: [{ column: 'Paid', is: '>', value: 5 }] }), /^2 rows of 3/);
  assert.throws(() => analyze(rows, { group_by: 'Nope' }), /no column called/);
});

test('headings of a template count by their level, whatever they are called', () => {
  const parts = unzip(makeWord('# Report\n\nText.\n\n## Part\n\nMore.', 'Report'));
  const styles = strFromU8(parts['word/styles.xml']!).replace(/<w:name w:val="heading (\d)"\/>/g, (_, n) => `<w:name w:val="nag\u0142\u00f3wek ${n}"/>`);
  for (const n of [1, 2]) assert.match(styles, new RegExp(`w:styleId="Heading${n}"[\\s\\S]*?w:outlineLvl w:val="${n - 1}"`));
  parts['word/styles.xml'] = strToU8(styles);
  assert.equal(readWord(zip(parts)).trim(), '# Report\n\nText.\n\n## Part\n\nMore.');
});

test('a very wide table with mostly empty cells can be read', () => {
  const rows = readCsv(new TextEncoder().encode(Array.from({ length: 300 }, (_, i) => `${i},x${','.repeat(5000)}`).join('\n')));
  assert.equal(rows.length, 300);
  assert.equal(rows[299]![1], 'x');
});
