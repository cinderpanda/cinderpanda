import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Images } from '../src/core/images.ts';
import { pictureTools } from '../src/core/tools/pictures.ts';
import { arrange, paint, worthCombining } from '../src/shared/sheet.ts';
import { tempDir, textOf } from './helpers.ts';

const full = { width: 1920, height: 1080 };
const same = (n: number, s = full) => Array.from({ length: n }, () => s);

test('four screenshots become two by two, and nothing overlaps', () => {
  const s = worthCombining(same(4))!;
  assert.deepEqual([s.columns, s.rows], [2, 2]);
  assert.ok(s.width <= 2400 && s.scale >= 0.6);
  for (const [i, a] of s.cells.entries()) {
    assert.ok(a.x + a.width <= s.width && a.y + a.height <= s.height);
    for (const b of s.cells.slice(i + 1)) assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
  }
  assert.ok(worthCombining(same(3, { width: 390, height: 844 }))!.columns === 3); // phones stand next to each other
});

test('pictures stay apart when text would get too small', () => {
  assert.equal(worthCombining(same(1)), undefined);
  assert.equal(worthCombining(same(9)), undefined);
  assert.ok(arrange(same(9))); // the user or the model can still ask for it
  assert.ok(worthCombining(same(6, { width: 700, height: 400 })));
});

test('the pictures and their numbers land in their places', () => {
  const s = arrange(same(2, { width: 20, height: 10 }))!;
  const bits = (v: number) => ({ bits: new Uint8Array(20 * 10 * 4).fill(v), width: 20, height: 10 });
  const out = paint(s, [bits(1), bits(2)]);
  const at = (x: number, y: number) => out[(y * s.width + x) * 4];
  assert.deepEqual(s.cells.map((c) => [at(c.x, c.y), at(c.x + 19, c.y + 9)]), [[1, 1], [2, 2]]);
  assert.equal(at(0, 0), 0xf2);
  assert.ok(Array.from({ length: 20 }, (_, i) => at(s.cells[0].x + i, s.cells[0].y - 20)).includes(0x18));
});

test('attached together, they reach a model as one picture, and each can still be looked at alone', async () => {
  const png = (w: number, h: number) => { const b = Buffer.alloc(40); b.writeUInt32BE(0x89504e47, 0); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  let drawn = 0;
  const images = new Images(tempDir(), async () => '', async (list) => { drawn++; assert.equal(list.length, 4); return png(2400, 1400); });
  const four = await Promise.all([1, 2, 3, 4].map((n) => images.save(`${n}.png`, png(1920, 1080))));
  const entries = [{ seq: 1, entry: { role: 'user' as const, content: 'Compare', images: four } }];
  const got = (await images.forModel(entries, 'see')).entries[0].entry as { content: string; pictures: string[] };
  assert.equal(got.pictures.length, 1);
  assert.match(got.content, /These 4 pictures are shown as one, 2 x 2.*1 "1\.png".*4 "4\.png"/);
  await images.forModel(entries, 'see');
  assert.equal(drawn, 1, 'made once, then reused');
  const apart = new Images(tempDir(), async () => '');
  const own = await Promise.all([1, 2, 3, 4].map((n) => apart.save(`${n}.png`, png(1920, 1080))));
  assert.equal(((await apart.forModel([{ seq: 1, entry: { role: 'user', content: '', images: own } }], 'see')).entries[0].entry as { pictures: string[] }).pictures.length, 4);

  const [combine, alone] = pictureTools(images, four);
  const p = await alone.plan({ picture: '3' });
  assert.deepEqual(((await p.run(new AbortController().signal, () => {})) as { images: unknown[] }).images, [four[2]]);
  await assert.rejects(async () => alone.plan({ picture: 'x' }), /no picture "x"/);
  const c = await combine.plan({ pictures: ['1', '2', '3', '4.png'] });
  assert.equal(c.inside, true);
  assert.match(textOf(await c.run(new AbortController().signal, () => {})), /2 x 2/);
  assert.equal((await combine.plan({ paths: ['C:\\a.png', 'C:\\b.png'] })).ops.length, 2); // files go past the guard
  assert.ok(readFileSync('skills/screenshots/SKILL.md', 'utf8').includes('connection: pictures'));
});
