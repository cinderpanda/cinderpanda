// Attaching documents in the real window: the chips, the message, the approval card, the PDF beside the chat.
// Usage: node test/e2e/attach.mjs <folder for screenshots>              with a stand-in for the model
//        node test/e2e/attach.mjs <folder> qwen3.5:9b                   with a real model in Ollama
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { APP_EXE as electronPath } from '../../scripts/brand.mjs';
import { _electron } from 'playwright-core';
import { makeSheets } from '../../src/core/docs/sheets.ts';
import { makeSlides } from '../../src/core/docs/slides.ts';
import { makeWord, readWord } from '../../src/core/docs/word.ts';
import { prose, scan } from '../fixtures/scans.ts';
import { settle } from './settle.mjs';

const [, , shots, real] = process.argv;
mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-attach-'));
const at = (n) => join(work, n);
const pdf = await PDFDocument.create();
for (const w of ['Offer for Ms. Kowalska', 'Total: 480 euros, valid until 31 January']) pdf.addPage([400, 600]).drawText(w, { x: 40, y: 500, size: 16 });
writeFileSync(at('offer.pdf'), await pdf.save());
writeFileSync(at('letter.docx'), makeWord('Dear Anna,\n\nyour parcel arrives on Monday.', 'Letter'));
writeFileSync(at('costs.xlsx'), makeSheets([{ name: 'May', rows: [['Item', 'Price'], ...Array.from({ length: 1500 }, (_, i) => [`Item ${i + 1}`, i + 1])] }], 'Costs'));
writeFileSync(at('talk.pptx'), makeSlides('# Our year\n\n## Sales\n\n- Up by 12 percent', 'Talk'));
writeFileSync(at('scan.pdf'), await scan([{ tilt: 1, pieces: prose(150, 300, ['Invoice number 5521 from 3 March', 'Please pay 117.70 to Thomas Berger.']) }]));
writeFileSync(at('old.doc'), 'not readable');
writeFileSync(at('broken.docx'), 'not readable');

const replies = [];
const asked = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    const json = (x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
    const models = ['alpha:8b', 'plain:8b'].map((name) => ({ name, model: name, digest: name, size: 5e9, details: { parameter_size: '8B', quantization_level: 'Q4' } }));
    if (req.url === '/api/tags' || req.url === '/api/ps') return json({ models });
    if (req.url === '/api/version') return json({ version: '99.0.0' });
    if (req.url === '/api/show') return json({ capabilities: body.includes('plain') ? ['completion'] : ['completion', 'tools'], model_info: { 'x.context_length': 32768 } });
    if (req.url !== '/api/chat') return json({});
    const q = JSON.parse(body);
    asked.push(q);
    const next = replies.shift() ?? 'Done.';
    const message = { role: 'assistant', content: typeof next === 'string' ? next : '', ...(typeof next === 'string' ? {} : { tool_calls: [{ function: { name: next[0], arguments: next[1] } }] }) };
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.end(`${JSON.stringify({ model: q.model, message, done: false })}\n${JSON.stringify({ model: q.model, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: 5, prompt_eval_count: 50 })}\n`);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-')), ...(real ? {} : { CINDERPANDA_OLLAMA: `http://127.0.0.1:${server.address().port}` }) } });
const page = await app.firstWindow();
const call = (method, params = {}) => page.evaluate(async ([m, p]) => { const r = await window.cinderpanda.call(m, p); if (r.error) throw new Error(r.error); return r.ok; }, [method, params]);
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const shot = (n) => page.screenshot({ path: join(shots, `${n}.png`) });
const chip = (name) => page.locator('.attached .file-chip', { hasText: name });
const pick = (...names) => page.locator('.composer input[type=file]').setInputFiles(names.map(at));
const use = async (model) => { await call('saveSettings', { provider: 'ollama', model }); await page.reload(); await page.locator('.composer textarea').waitFor(); };
let cards = 0;

// Writes the message and sends it like a person would, then waits for the answer.
async function send(text, steps = []) {
  replies.push(...steps);
  const t = Date.now();
  const before = await page.locator('.user-row').count();
  await page.locator('.composer textarea').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
  await page.locator('.user-row').nth(before).waitFor();
  const id = (await call('bootstrap')).conversations[0].id;
  for (;;) {
    await page.waitForTimeout(250);
    const card = page.locator('.approval');
    if (await card.count()) {
      await page.waitForTimeout(400);
      await shot(`card-${++cards}`);
      await card.getByRole('button', { name: /^(Allow once|Allow|Approve|Yes)/ }).first().click();
      await page.waitForTimeout(400);
      continue;
    }
    const m = (await call('messages', { conversationId: id })).at(-1);
    if (!m.task || !['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'].includes(m.task.state)) continue;
    console.log(`\n${Math.round((Date.now() - t) / 1000)} s, ${m.task.state}: ${text}`);
    for (const s of m.task.steps.filter((s) => s.kind !== 'thinking')) console.log(`  ${s.status === 'ok' ? '-' : 'x'} ${s.title}${s.status === 'ok' ? '' : `: ${s.output?.slice(0, 250)}`}`);
    console.log('  answer:', (m.task.error ?? m.content).replace(/\s+/g, ' ').slice(0, 350));
    assert.equal(m.task.state, 'COMPLETED');
    return m;
  }
}
const sent = () => asked.at(-1).messages.filter((m) => m.role === 'user').at(-1).content;

try {
  await settle(page);
  await use(real ?? 'alpha:8b');
  await pick('offer.pdf', 'letter.docx', 'costs.xlsx', 'talk.pptx', 'old.doc', 'broken.docx');
  for (const [name, says] of [['offer.pdf', 'PDF · Pages: 2'], ['letter.docx', 'Word · '], ['costs.xlsx', 'Excel · Sheets: 1'], ['talk.pptx', 'PowerPoint · Slides: 2']]) {
    await chip(name).waitFor({ timeout: 15_000 });
    assert.ok((await chip(name).innerText()).includes(says), await chip(name).innerText());
  }
  await page.locator('.composer-note.problem').waitFor();
  const told = await page.locator('.composer-note.problem').innerText();
  assert.match(told, /old\.doc is in an older format/); assert.match(told, /broken\.docx can't be attached/);
  await shot('chips');
  await page.getByRole('button', { name: 'Remove costs.xlsx' }).click();
  const read = await send('What is the total in the offer, and by how much did sales go up in the talk?', ['480 euros, and up by 12 percent.']);
  assert.match(read.content, /480/); assert.match(read.content, /12/);
  if (!real) { for (const x of ['Total: 480 euros', 'your parcel arrives', 'Up by 12 percent', 'attached/offer.pdf']) assert.ok(sent().includes(x), x); assert.ok(!sent().includes(work) && !sent().includes('Item 5')); }
  await shot('message');
  await page.getByTitle('Show offer.pdf').click();
  await page.locator('.doc-page img').first().waitFor({ timeout: 20_000 });
  await shot('panel');

  await send('In the attached letter change Anna to Maria.', [['change_document', { path: 'attached/letter.docx', replace: [{ find: 'Anna', replace: 'Maria' }] }], 'Changed.']);
  assert.ok(readWord(new Uint8Array(readFileSync(at('letter.docx')))).includes('Maria'), 'the original was changed');
  assert.ok(cards >= 1, 'a change was asked for');

  await pick('costs.xlsx');
  await chip('costs.xlsx').waitFor();
  const sum = await send('What is the sum of all prices in this table?', [['analyze_table', { path: 'attached/costs.xlsx' }], '1125750']);
  assert.match(sum.content.replace(/[\s.,\u00a0\u202f]/g, ''), /1125750/);
  if (!real) assert.match(JSON.stringify(asked.at(-1).messages), /1,?125,?750/, 'the tool worked it out');

  await pick('scan.pdf');
  await chip('scan.pdf').waitFor({ timeout: 40_000 });
  assert.match(await chip('scan.pdf').innerText(), /Scanned PDF/);
  const bill = await send('Who gets the money in this invoice, and how much?', ['Thomas Berger gets 117.70. This was read with OCR.']);
  assert.match(bill.content, /Berger/); assert.match(bill.content, /117[.,]70/);

  if (!real) {
    // A model that can't use tools can't read on, so it gets more of the text at once.
    await use('plain:8b');
    await pick('costs.xlsx');
    await chip('costs.xlsx').waitFor();
    await send('What is the last item?', ['Item 1500']);
    assert.ok(!asked.at(-1).tools?.length && sent().startsWith('What is the last item?') && sent().length > 14_000, `${sent().length} characters`);
    assert.deepEqual(problems, []);
  }
  console.log('\nAll good.', cards, 'cards.');
} catch (e) { console.error(e); await shot('failed').catch(() => {}); process.exitCode = 1; } finally { await app.close(); server.close(); }
