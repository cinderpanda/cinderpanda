import assert from 'node:assert/strict';
import { test } from 'node:test';
import { degrees, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFRef, StandardFonts } from '@cantoo/pdf-lib';
import { pagesOf, pdf } from '../src/core/docs/pdf.ts';

const N = PDFName.of;
// A PDF with one line on each page, a link from page 1 to the last one, and a bookmark for each page.
async function make(words: string[], turn: number[] = []): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = words.map((w, i) => { const p = doc.addPage([400, 600]); p.drawText(w, { x: 50, y: 500, size: 20, font }); p.setRotation(degrees(turn[i] ?? 0)); return p; });
  const { context } = doc;
  pages[0]!.node.addAnnot(context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], Dest: [pages.at(-1)!.ref, 'Fit'] } as never)));
  const items = pages.map(() => context.nextRef());
  const root = context.register(context.obj({ Type: 'Outlines', First: items[0]!, Last: items.at(-1)!, Count: items.length }));
  items.forEach((r, i) => {
    const d = context.obj({ Parent: root, Dest: [pages[i]!.ref, 'Fit'] } as never) as unknown as PDFDict;
    d.set(N('Title'), PDFHexString.fromText(`Mark ${words[i]}`));
    if (items[i - 1]) d.set(N('Prev'), items[i - 1]!);
    if (items[i + 1]) d.set(N('Next'), items[i + 1]!);
    context.assign(r, d);
  });
  doc.catalog.set(N('Outlines'), root);
  return doc;
}
const texts = async (data: Uint8Array) => (await pdf('read', { data })).read.map((p) => p.text);
function marks(doc: PDFDocument): string[] {
  const out: string[] = [];
  const root = doc.catalog.lookupMaybe(N('Outlines'), PDFDict);
  for (let r = root?.get(N('First')); r;) { const d = doc.context.lookup(r as PDFRef, PDFDict); out.push(d.lookup(N('Title'), PDFHexString).decodeText()); r = d.get(N('Next')); }
  return out;
}

test('pages are written like people write them', () => {
  assert.deepEqual(pagesOf('1-3, 5, 8-', 9), [1, 2, 3, 5, 8, 9]);
  assert.deepEqual(pagesOf('last, 3-1; even', 4), [4, 3, 2, 1]);
  assert.throws(() => pagesOf('7', 4), /There is no page 7/);
  assert.throws(() => pagesOf('two', 4), /is not a page/);
  assert.throws(() => pagesOf(' ', 4), /Say which pages/);
});

test('a PDF is read page by page, with words and lines as they stand', async () => {
  const doc = await make(['Alpha one', '', 'Gamma three']);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.getPage(0).drawText('second line', { x: 50, y: 476, size: 20, font });
  doc.getPage(0).drawText('far', { x: 250, y: 476, size: 20, font });
  const data = await doc.save();
  const got = await pdf('read', { data });
  assert.deepEqual(got.read.map((p) => p.text), ['Alpha one\nsecond line   far', '', 'Gamma three']);
  assert.deepEqual([got.pages, got.empty, got.signed], [3, [2], false]);
  const some = await pdf('read', { data, max: 12 });
  assert.deepEqual([some.read.length, some.next], [1, 2]);
  assert.equal(data[0], 0x25); // the caller keeps its copy
});

test('pages are taken out, ordered and turned, and nothing of the others stays in the file', async () => {
  const data = await (await make(['Alpha', 'Secret', 'Gamma', 'Delta'], [0, 0, 90])).save();
  const out = await pdf('arrange', { data, pages: [{ page: 3, turn: 90 }, { page: 1 }] });
  assert.deepEqual(await texts(out.data), ['Gamma', 'Alpha']);
  const doc = await PDFDocument.load(out.data);
  assert.deepEqual(doc.getPages().map((p) => p.getRotation().angle), [180, 0]);
  assert.deepEqual(marks(doc), ['Mark Alpha', 'Mark Gamma']);
  assert.equal(doc.getPage(1).node.Annots()!.size(), 0); // its link led to a page that is gone
  assert.equal(doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(N('Type')) === N('Page')).length, 2);
  const kept = await PDFDocument.load((await pdf('arrange', { data, pages: [{ page: 4 }, { page: 1 }] })).data);
  const link = kept.getPage(1).node.Annots()!.lookup(0, PDFDict);
  assert.equal(link.lookup(N('Dest'), PDFArray).get(0), kept.getPage(0).ref);
  await assert.rejects(pdf('arrange', { data, pages: [] }), /at least one page/);
  await assert.rejects(pdf('arrange', { data, pages: [{ page: 1 }, { page: 1 }] }), /only once/);
  await assert.rejects(pdf('arrange', { data, pages: [{ page: 1, turn: 45 }] }), /90, 180 or 270/);
});

test('a PDF is split, and files are put together with their links, bookmarks and forms', async () => {
  const a = await make(['A1', 'A2', 'A3']);
  a.getForm().createTextField('name').addToPage(a.getPage(0));
  a.getForm().getTextField('name').setText('Ala');
  const b = await make(['B1', 'B2'], [270]);
  b.getForm().createTextField('name').addToPage(b.getPage(1));
  const data = await a.save();
  assert.deepEqual(await Promise.all((await pdf('split', { data, groups: [[1], [3, 2]] })).map((p) => texts(p.data))), [['A1'], ['A3', 'A2']]);
  const out = await pdf('merge', { parts: [{ name: 'First.pdf', data }, { name: 'Second.pdf', data: await b.save(), pages: [2, 1] }, { name: 'Again', data }] });
  const got = await pdf('read', { data: out.data });
  assert.deepEqual(got.read.map((p) => p.text), ['A1', 'A2', 'A3', 'B2', 'B1', 'A1', 'A2', 'A3']);
  assert.deepEqual(got.fields.map((f) => [f.name, f.value, f.page]), [['name', 'Ala', 1], ['name 2', undefined, 4], ['name 3', 'Ala', 6]]);
  const doc = await PDFDocument.load(out.data);
  assert.deepEqual(marks(doc), ['First', 'Second', 'Again']);
  assert.equal(doc.getPage(4).getRotation().angle, 270);
  assert.equal(doc.getPage(5).node.Annots()!.lookup(0, PDFDict).lookup(N('Dest'), PDFArray).get(0), doc.getPage(7).ref);
});

test('a page that is taken out takes its form fields along', async () => {
  const doc = await make(['One', 'Two']);
  for (const i of [0, 1]) { const f = doc.getForm().createTextField(`group.f${i}`); f.setText(`typed ${i}`); f.addToPage(doc.getPage(i)); }
  const out = await pdf('arrange', { data: await doc.save(), pages: [{ page: 1 }] });
  assert.deepEqual((await pdf('read', { data: out.data })).fields.map((f) => [f.name, f.value]), [['group.f0', 'typed 0']]);
});

test('stamps stand where people see them, also on turned pages and in other alphabets', async () => {
  const data = await (await make(['a', 'b', 'c', 'd'], [0, 90, 180, 270])).save();
  const out = await pdf('stamp', { data, stamps: [{ text: 'Strona {page} z {pages} żółć', place: 'bottom-right' }, { text: 'ПРОЕКТ', place: 'center', pages: [2] }] });
  const got = await texts(out.data);
  assert.ok(got.every((t, i) => t.includes(`Strona ${i + 1} z 4 żółć`)), got.join('|'));
  assert.ok(got[1]!.includes('ПРОЕКТ') && !got[0]!.includes('ПРОЕКТ'));
  await assert.rejects(pdf('stamp', { data, stamps: [{ text: 'x', color: 'nice' }] }), /is not a color/);
  await assert.rejects(pdf('stamp', { data, stamps: [{ image: new Uint8Array([1, 2, 3]) }] }), /PNG and JPEG/);
});

test('text is highlighted exactly where it stands, and notes can be read again', async () => {
  const doc = await make(['Pay the full amount today', 'other amount'], [90]);
  const data = await doc.save();
  const out = await pdf('mark', { data, marks: [{ kind: 'highlight', find: 'FULL  amount', note: 'Check this: zł' }, { kind: 'note', page: 2, note: 'Second' }], by: 'Ania' });
  assert.equal(out.marked, 2);
  const quad = (await PDFDocument.load(out.data)).getPage(0).node.Annots()!.lookup(1, PDFDict).lookup(N('QuadPoints'), PDFArray).asArray().map((v) => (v as PDFNumber).asNumber());
  // From the widths of Helvetica: "Pay the " ends at 123.4, "full amount" at 221.2.
  assert.ok(Math.abs(quad[0]! - 123.4) < 1 && Math.abs(quad[2]! - 221.2) < 1 && quad[5]! < 500 && quad[1]! > 512, quad.join());
  assert.deepEqual((await pdf('read', { data: out.data })).notes, [{ page: 1, kind: 'highlight', by: 'Ania', text: 'Check this: zł' }, { page: 2, kind: 'note', by: 'Ania', text: 'Second' }]);
  await assert.rejects(pdf('mark', { data, marks: [{ kind: 'underline', find: 'amount' }] }), /2 times/);
  assert.equal((await pdf('mark', { data, marks: [{ kind: 'underline', find: 'amount', every: true }] })).marked, 2);
  await assert.rejects(pdf('mark', { data, marks: [{ kind: 'strike', find: 'nowhere' }] }), /not in the document/);
});

test('a form is read and filled, checked against what it allows, and can be made final', async () => {
  const doc = await make(['Form']);
  const form = doc.getForm();
  const page = doc.getPage(0);
  const name = form.createTextField('name'); name.setMaxLength(12); name.addToPage(page, { x: 50, y: 400, width: 200, height: 24 });
  const pin = form.createTextField('pin'); pin.enablePassword(); pin.setText('1234'); pin.addToPage(page, { x: 50, y: 370, width: 90, height: 20 });
  form.createCheckBox('agree').addToPage(page, { x: 50, y: 340 });
  const size = form.createRadioGroup('size'); size.addOptionToPage('Small', page, { x: 50, y: 280 }); size.addOptionToPage('Large', page, { x: 120, y: 280 });
  const land = form.createDropdown('land'); land.addOptions(['x']); land.addToPage(page, { x: 50, y: 200, width: 200, height: 24 });
  land.acroField.setOptions([{ value: PDFHexString.fromText('PL'), display: PDFHexString.fromText('Polska') }, { value: PDFHexString.fromText('DE'), display: PDFHexString.fromText('Niemcy') }]);
  const fixed = form.createTextField('fixed'); fixed.enableReadOnly(); fixed.addToPage(page, { x: 50, y: 160, width: 90, height: 20 });
  const data = await doc.save();
  const before = (await pdf('read', { data })).fields;
  assert.deepEqual(before.map((f) => [f.name, f.type]), [['name', 'text'], ['pin', 'text'], ['agree', 'checkbox'], ['size', 'choice'], ['land', 'choice'], ['fixed', 'text']]);
  assert.deepEqual([before[0]!.max, before[1]!.value, before[3]!.options, before[4]!.options, before[5]!.locked], [12, undefined, ['Small', 'Large'], ['Polska', 'Niemcy'], true]);
  const values = { name: 'Żółć Ωмя', agree: true, size: 'large', land: 'Niemcy' };
  const out = await pdf('fill', { data, values });
  assert.deepEqual((await pdf('read', { data: out.data })).fields.slice(0, 5).map((f) => f.value), ['Żółć Ωмя', undefined, true, 'Large', 'Niemcy']);
  assert.equal((await PDFDocument.load(out.data)).getForm().getDropdown('land').acroField.getValues()[0]!.decodeText(), 'DE');
  const final = await pdf('read', { data: (await pdf('fill', { data, values, flatten: true })).data });
  assert.equal(final.fields.length, 0);
  assert.ok(final.read[0]!.text.includes('Żółć Ωмя') && final.read[0]!.text.includes('Niemcy'), final.read[0]!.text);
  await assert.rejects(pdf('fill', { data, values: { name: 'much too long for this' } }), /takes 12 characters/);
  await assert.rejects(pdf('fill', { data, values: { land: 'Mars' } }), /It has: Polska, Niemcy/);
  await assert.rejects(pdf('fill', { data, values: { fixed: 'x' } }), /locked/);
  await assert.rejects(pdf('fill', { data, values: { nope: 'x' } }), /no field called/);
});

test('pages are drawn as pictures, as wide as asked', async () => {
  const data = await (await make(['Alpha', 'Beta'], [0, 90])).save();
  const { pages, images } = await pdf('draw', { data, pages: [1, 2], width: 800 });
  assert.equal(pages, 2);
  assert.deepEqual(images.map((i) => [i.page, i.width, i.height]), [[1, 800, 1200], [2, 800, 533]]);
  assert.ok(images.every((i) => Buffer.from(i.data.subarray(8, 12)).toString() === 'WEBP' && i.data.length > 500));
});

test('locked, broken and endless files are refused in plain words', async () => {
  const doc = await make(['Top secret']);
  doc.encrypt({ userPassword: 'abc', ownerPassword: 'def' });
  const locked = await doc.save();
  await assert.rejects(pdf('read', { data: locked }), /locked/);
  await assert.rejects(pdf('arrange', { data: locked, pages: [{ page: 1 }] }), /locked/);
  await assert.rejects(pdf('merge', { parts: [{ name: 'L.pdf', data: locked }, { name: 'x', data: locked }] }), /L\.pdf: This PDF is locked/);
  await assert.rejects(pdf('read', { data: new TextEncoder().encode('not a pdf') }), /not a PDF/);
  await assert.rejects(pdf('arrange', { data: new Uint8Array([1, 2, 3]), pages: [{ page: 1 }] }), /not a PDF/);
  const data = await (await make(['x'])).save();
  await assert.rejects(pdf('read', { data }, { ms: 1 }), /took too long/);
  const stop = new AbortController();
  const run = pdf('read', { data }, { signal: stop.signal });
  stop.abort();
  await assert.rejects(run, /Cancelled/);
});
