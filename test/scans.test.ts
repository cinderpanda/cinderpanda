import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readWord } from '../src/core/docs/word.ts';
import { choose, type Reading } from '../src/core/ocr.ts';
import { addsText, layout, nonsense, Scans } from '../src/core/scans.ts';
import { documentTools } from '../src/core/tools/documents.ts';
import { saver } from '../src/core/tools/save.ts';
import type { Args } from '../src/core/tools/types.ts';
import { prose, scan, type Piece } from './fixtures/scans.ts';
import { tempDir, textOf } from './helpers.ts';

const signal = new AbortController().signal;
// Words as Windows gives them: 12 wide for each letter, 20 high.
const line = (x: number, y: number, text: string) => { let at = x; return text.split(' ').map((t) => { const w = { text: t, x: at, y, w: t.length * 12, h: 20 }; at += w.w + 10; return w; }); };
const reading = (language: string, ...lines: [number, number, string][]): Reading => ({ language, turned: 0, lines: lines.map(([x, y, t]) => line(x, y, t)) });

function place(look?: ConstructorParameters<typeof Scans>[1]) {
  const dir = tempDir();
  const at = (n: string) => join(dir, n);
  const scans = new Scans(at('scans'), look);
  const tools = documentTools(saver(at('backups')), { chat: 'c', scans });
  const said: string[] = [];
  const run = async (name: string, args: Args) => textOf(await (await tools.find((t) => t.name === name)!.plan(args, signal)).run(signal, (t) => said.push(t)));
  return { at, scans, said, run };
}

test('a table found column by column becomes rows again, columns of text stay apart', () => {
  assert.equal(layout(reading('en', [0, 0, 'Item'], [0, 30, 'tea'], [0, 60, 'Total'], [400, 1, 'Price'], [401, 31, '4.50'], [399, 62, '4.50'], [0, 140, 'Thank you'])), 'Item   Price\ntea   4.50\nTotal   4.50\n\nThank you');
  assert.equal(layout(reading('en', [46, 0, 'tea'], [0, 1, 'Big'])), 'Big tea', 'a word found later goes to its place');
  const left = ['the red panda lives', 'high up in trees', 'and it eats bamboo', 'all day'];
  const right = ['its fur is thick', 'and keeps it warm', 'when the snow falls', 'in winter'];
  const two = reading('en', [0, 0, 'A long heading that goes over both of the columns'], ...left.map((t, i): [number, number, string] => [0, 60 + i * 30, t]), ...right.map((t, i): [number, number, string] => [500, 60 + i * 30, t]));
  assert.equal(layout(two), `A long heading that goes over both of the columns\n\n${left.join('\n')}\n\n${right.join('\n')}`);
  assert.equal(layout({ language: '', turned: 0, lines: [] }), '');
});

test('the reader for the language of the text wins, and words only another one saw are added', () => {
  const en = reading('en-US', [0, 0, 'this is for you and it is the total'], [0, 40, 'Tea']);
  const pl = reading('pl', [0, 0, 'this is for you and ił is the total'], [0, 40, 'Tea'], [400, 40, '4.50']);
  assert.deepEqual(choose([pl, en]).lines.map((l) => l.map((w) => w.text).join(' ')), ['this is for you and it is the total', 'Tea', '4.50']);
  assert.equal(choose([reading('en-US', [0, 0, 'zamöwienie zloione w grudniu i nie jest']), reading('pl', [0, 0, 'zamówienie złożone w grudniu i się nie jest'])]).language, 'pl');
  assert.equal(choose([reading('en-US', [0, 0, 'E)LL abc']), reading('ja', [0, 0, '東京都渋谷区'])]).language, 'ja');
  assert.equal(choose([reading('pl', [0, 0, '2026-0417']), reading('en-US', [0, 0, '2026-0417'])]).language, 'pl', 'equal ones: the first language of the user');
});

test('scanned pages are read once, in order, and the rest says how to go on', async () => {
  const asked: number[] = [];
  let files: string[] = [];
  const p = place(async (f) => { files = f; asked.push(f.length); return f.map((x, i) => { assert.ok(readFileSync(x).length > 1000); return reading('en', [0, 0, `words number ${asked.length}.${i}`]); }); });
  const blank = { pieces: [] as Piece[], noise: false };
  writeFileSync(p.at('a.pdf'), await scan([{ text: 'Typed cover' }, ...Array.from({ length: 32 }, () => blank)]));
  const first = await p.run('read_document', { path: p.at('a.pdf') });
  assert.match(first, /Scanned: page 2-31\.[\s\S]*OCR/);
  assert.match(first, /Read on with pages 32-\./);
  assert.match(first, /\[Page 1\]\nTyped cover[\s\S]*\[Page 2, from OCR\]\nwords number 1\.0/);
  assert.ok(!first.includes('[Page 32') && p.said.includes('Reading scanned pages: 4 of 30 done'), p.said.join());
  assert.equal(asked.reduce((a, b) => a + b, 0), 30);
  await p.run('read_document', { path: p.at('a.pdf'), start_line: 4 });
  assert.equal(asked.reduce((a, b) => a + b, 0), 30, 'what is known is not read again');
  assert.match(await p.run('read_document', { path: p.at('a.pdf'), pages: '32-' }), /\[Page 33, from OCR\]/);
  assert.deepEqual(readdirSync(p.at('scans')), [], 'the pictures of the pages are gone');
  assert.ok(files.length);
});

test('when reading a scan fails, the typed pages still come and the reason is said', async () => {
  const p = place(async () => { throw new Error('Windows has no language installed for reading text in pictures.'); });
  writeFileSync(p.at('a.pdf'), await scan([{ text: 'Typed' }, { pieces: [[100, 100, 'x']] }]));
  assert.match(await p.run('read_document', { path: p.at('a.pdf') }), /Page 2 is probably a scan, but reading it failed: Windows has no language[\s\S]*Typed/);
  assert.deepEqual(readdirSync(p.at('scans')), []);
  writeFileSync(p.at('b.pdf'), await scan([{ pieces: [[100, 100, 'x']] }]));
  await assert.rejects(p.run('convert_document', { path: p.at('b.pdf'), save_as: p.at('b.docx') }), /is a scan, and reading it failed/);
});

test('Windows really reads tilted, sideways and stamped scans, and tables', { timeout: 120_000 }, async () => {
  const p = place();
  const letter = prose(150, 300, ['Dear Ms. Kowalska,', 'thank you for the order of 14 December. The total is 1284.50 euros', 'and it is due within 30 days.']);
  const table = [['Item', 'Price'], ['Green tea', '4.50'], ['Coffee beans', '103.20'], ['Total', '107.70']].flatMap((r, y) => r.map((t, x): Piece => [[150, 1100][x]!, 400 + y * 60, t]));
  writeFileSync(p.at('a.pdf'), await scan([{ pieces: letter, tilt: 2 }, { pieces: letter, turn: 90, stamp: 'Received 5 January' }, { pieces: table }, { pieces: [] }]));
  const said = await p.run('read_document', { path: p.at('a.pdf') });
  assert.equal(said.match(/The total is 1284\.50 euros/g)?.length, 2, said);
  assert.match(said, /Item {3}[Pp]rice\nGreen tea {3}4\.50\nCoffee beans {3}103\.20\nTotal {3}107\.70/);
  assert.match(said, /No text was found on page 4/);
  assert.match(said, /\[Page 2\]\nReceived 5 January\n\n\[In the pictures on this page, from OCR\]\nDear Ms\. Kowalska/, 'a few typed words on top don\'t hide the scan');
  await p.run('convert_document', { path: p.at('a.pdf'), save_as: p.at('a.docx') });
  assert.match(readWord(new Uint8Array(readFileSync(p.at('a.docx')))), /Green tea\s+4\.50\s*\n\s*Coffee beans/);
});

test('a number never lands in the row of another one, however the page lies', { timeout: 180_000 }, async () => {
  const p = place();
  const names = ['Milk', 'Bread roll', 'Salt', 'Honey', 'Green tea', 'Butter', 'Rice', 'Eggs', 'Orange juice', 'Cheese'];
  const price = (k: number, i: number) => (((i * 37 + k * 113) % 900) / 10 + 10).toFixed(2);
  const all = [0, 2.5, -4, 1].flatMap((tilt, a) => ([0, 90, 180] as const).map((turn, b) => ({ tilt, turn, k: a * 3 + b, rows: a === 3 ? 3 : 10 })));
  writeFileSync(p.at('t.pdf'), await scan(all.map(({ tilt, turn, k, rows }) => ({ tilt, turn, pieces: names.slice(0, rows).flatMap((n, i): Piece[] => [[150, 300 + i * 56, n], [1250, 300 + i * 56, price(k, i)]]) }))));
  const pages = (await p.run('read_document', { path: p.at('t.pdf') })).split(/\[Page \d+, from OCR\]\n/).slice(1);
  let right = 0;
  pages.forEach((text, k) => names.slice(0, all[k]!.rows).forEach((n, i) => {
    const row = text.split('\n').find((l) => l.includes(n));
    if (row?.includes(price(k, i))) right++;
    else assert.doesNotMatch(row ?? '', /\d+\.\d\d/, `page ${k + 1}, ${n}: "${row}" instead of ${price(k, i)}\n${text}`);
  }));
  const of = all.reduce((n, x) => n + x.rows, 0);
  assert.ok(right > of * 0.9, `${right} of ${of} rows are complete`);
});

test('pages recognition cannot read are named, and real text is never replaced by a misread copy', () => {
  const english = 'This agreement applies to each product that you acquire, whether it is new or used, in every country.';
  assert.deepEqual(nonsense(new Map([[1, english], [2, 'iB4JJ lool\u00f8c fro gE\u00eeA xQz hPa1 jJiY aPA tOU8 rR4k mIt7 lfr9 HkiP ffIlht OUx BjJ qWe4 zZx cVb5 nMk lKj hGf dSa']])), [2]);
  assert.deepEqual(nonsense(new Map([[1, english], [2, 'x 12']])), [], 'little text on a page of a readable document stays');
  assert.equal(addsText('SZKOLENIE NOWYCH\nPRACOWNIKÓW\nNazwisko osoby prowadzącej', 'SZKOLENIE NOWYCH\nPRACOWNIKÖW\nNazwisko osoby prowadzacej'), false);
  assert.equal(addsText('Received 5 January', english), true);
});
