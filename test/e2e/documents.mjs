// The document tools in the real app: the built PDF thread, the approval cards and the saved files.
// Usage: node test/e2e/documents.mjs <folder for screenshots>          with a stand-in for the model
//        node test/e2e/documents.mjs <folder> qwen3.5:9b               with a real model in Ollama
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { APP_EXE as electronPath } from '../../scripts/brand.mjs';
import { _electron } from 'playwright-core';
import { readSheets } from '../../src/core/docs/sheets.ts';
import { readWord } from '../../src/core/docs/word.ts';
import { prose, scan } from '../fixtures/scans.ts';
import { settle } from './settle.mjs';

const [, , shots, real] = process.argv;
mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-docs-'));
const at = (n) => join(work, n);
const pdf = await PDFDocument.create();
for (const w of ['Offer for Ms. Kowalska', 'Total: 480 euros, valid until 31 January', 'Terms and conditions']) pdf.addPage([400, 600]).drawText(w, { x: 40, y: 500, size: 16 });
const field = pdf.getForm().createTextField('Customer name');
field.addToPage(pdf.getPage(0), { x: 40, y: 400, width: 200, height: 24 });
writeFileSync(at('offer.pdf'), await pdf.save());

const replies = []; // what the stand-in says next: a text or tool calls
const asked = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    const json = (x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
    const models = [{ name: 'alpha:8b', model: 'alpha:8b', digest: 'a', size: 5e9, details: { parameter_size: '8B', quantization_level: 'Q4' } }];
    if (req.url === '/api/tags' || req.url === '/api/ps') return json({ models });
    if (req.url === '/api/version') return json({ version: '99.0.0' });
    if (req.url === '/api/show') return json({ capabilities: ['completion', 'tools'], model_info: { 'x.context_length': 32768 } });
    if (req.url !== '/api/chat') return json({});
    asked.push(JSON.parse(body));
    const next = replies.shift() ?? 'Done.';
    const message = { role: 'assistant', content: typeof next === 'string' ? next : '', ...(typeof next === 'string' ? {} : { tool_calls: [{ function: { name: next[0], arguments: next[1] } }] }) };
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.end(`${JSON.stringify({ model: 'alpha:8b', message, done: false })}\n${JSON.stringify({ model: 'alpha:8b', message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: 5, prompt_eval_count: 5 })}\n`);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-')), ...(real ? {} : { CINDERPANDA_OLLAMA: `http://127.0.0.1:${server.address().port}` }) } });
const page = await app.firstWindow();
const call = (method, params = {}) => page.evaluate(async ([m, p]) => { const r = await window.cinderpanda.call(m, p); if (r.error) throw new Error(r.error); return r.ok; }, [method, params]);
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
let chat;
let cards = 0;
async function speak(language) {
  await call('saveSettings', { language });
  await page.reload();
  await page.locator('.chat-open').first().click();
  await page.locator('.approval').waitFor();
  await page.waitForTimeout(400);
}
const SPOKEN = ['pl', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'ja', 'zh', 'ko'];
// Sends a message and says yes to every card, after looking at it.
async function ask(text, steps = []) {
  replies.push(...steps);
  const t = Date.now();
  const sent = await call('send', { conversationId: chat, text, provider: 'ollama', model: real ?? 'alpha:8b' });
  if (chat !== sent.conversationId) { chat = sent.conversationId; await page.locator('.chat-open').first().click(); }
  for (;;) {
    await page.waitForTimeout(250);
    const card = page.locator('.approval');
    if (await card.count()) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(shots, `card-${++cards}.png`) });
      // Cinderpanda's own words on the card are in the language of the interface too. The panel closes with the reload, so only before it is used.
      if (!real && !await page.locator('.panel-switch').count()) {
        const own = () => card.locator('h3, .card-note, .card-small, .facts dt, .facts dd p, .row button').allInnerTexts();
        const english = await own();
        await speak(SPOKEN[cards % SPOKEN.length]);
        const same = (await own()).filter((x) => english.includes(x) && /[a-z]{3}/i.test(x));
        await page.screenshot({ path: join(shots, `card-${cards}-${SPOKEN[cards % SPOKEN.length]}.png`) });
        await speak('en');
        if (same.length) throw new Error(`Still English on a card: ${same.join(' / ')}`);
      }
      await card.getByRole('button', { name: /^(Allow once|Allow|Approve|Yes)/ }).first().click();
      await page.waitForTimeout(400);
      continue;
    }
    const m = (await call('messages', { conversationId: chat })).at(-1);
    if (m.task && ['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'].includes(m.task.state)) {
      console.log(`\n${Math.round((Date.now() - t) / 1000)} s, ${m.task.state}: ${text.replaceAll(work, '').slice(0, 110)}`);
      for (const s of m.task.steps.filter((s) => s.kind !== 'thinking')) console.log(`  ${s.status === 'ok' ? '-' : 'x'} ${s.title}${s.status === 'ok' ? '' : `: ${s.output?.slice(0, 250)}`}`);
      console.log('  answer:', (m.task.error ?? m.content).replace(/\s+/g, ' ').slice(0, 350));
      assert.equal(m.task.state, 'COMPLETED');
      return m;
    }
  }
}
try {
  await settle(page);
  const read = await ask(`Read ${at('offer.pdf')} and tell me the total and until when it is valid.`, [['read_document', { path: at('offer.pdf') }], 'It is 480 euros, valid until 31 January.']);
  assert.match(read.content, /480[\s\S]*31/);
  if (!real) assert.match(JSON.stringify(asked.at(-1).messages), /Total: 480 euros[\s\S]*Terms and conditions/, 'the built PDF thread really read it');
  await ask(`Fill in the customer name "Anna Żak" in that PDF and save it as ${at('filled.pdf')}.`, [['fill_pdf_form', { path: at('offer.pdf'), values: { 'Customer name': 'Anna Żak' }, save_as: at('filled.pdf') }], 'Saved.']);
  assert.equal((await PDFDocument.load(readFileSync(at('filled.pdf')))).getForm().getTextField('Customer name').getText(), 'Anna Żak');
  await ask(`Take the last page out of ${at('filled.pdf')}. Change that file itself.`, [['pdf_pages', { path: at('filled.pdf'), remove: 'last' }], 'Done.']);
  assert.equal((await PDFDocument.load(readFileSync(at('filled.pdf')))).getPageCount(), 2);
  await ask(`Create an Excel file ${at('costs.xlsx')} with the columns Item and Price: Tea 4.50, Cake 9.00, Coffee 3.20, and a row with the total as a formula.`, [['create_document', { path: at('costs.xlsx'), sheets: [{ name: 'Costs', rows: [['Item', 'Price'], ['Tea', 4.5], ['Cake', 9], ['Coffee', 3.2], ['Total', '=SUM(B2:B4)']] }] }], 'Created.']);
  const rows = readSheets(new Uint8Array(readFileSync(at('costs.xlsx'))))[0].rows;
  assert.ok(rows.some((r) => r[0] === 'Cake' && r[1] === 9) && /=\s*SUM\(/i.test(String(rows.at(-1)[1])), JSON.stringify(rows));
  await ask(`Create a Word file ${at('letter.docx')}: a short thank-you letter to Anna for her order of tea.`, [['create_document', { path: at('letter.docx'), content: 'Dear Anna,\n\nthank you for your order of tea.' }], 'Created.']);
  await ask(`In ${at('letter.docx')} change Anna to Maria everywhere.`, [['read_document', { path: at('letter.docx') }], ['change_document', { path: at('letter.docx'), replace: [{ find: 'Anna', replace: 'Maria', every: true }] }], 'Changed.']);
  const letter = readWord(new Uint8Array(readFileSync(at('letter.docx'))));
  assert.ok(letter.includes('Maria') && !letter.includes('Anna'), letter);
  assert.ok(existsSync(at('offer.pdf')) && (await PDFDocument.load(readFileSync(at('offer.pdf')))).getPageCount() === 3, 'the original stays');
  // ---- a scan ----
  const bill = [['Item', 'Price'], ['Green tea', '14.50'], ['Coffee beans', '103.20'], ['Total', '117.70']].flatMap((r, y) => r.map((t, x) => [[150, 1100][x], 600 + y * 60, t, 30]));
  writeFileSync(at('scan.pdf'), await scan([{ tilt: 2, pieces: [...prose(150, 300, ['Invoice number 5521 from 3 March', 'Please pay within 14 days to Thomas Berger.']), ...bill] }]));
  const bought = await ask(`What does ${at('scan.pdf')} say? Who gets the money, how much is it, and what did the coffee beans cost?`, [['read_document', { path: at('scan.pdf') }], 'Thomas Berger gets 117.70, and the coffee beans cost 103.20. This comes from text recognition.']);
  assert.match(bought.content, /Berger/); assert.match(bought.content, /117[.,]70/); assert.match(bought.content, /103[.,]20/);
  if (!real) assert.match(JSON.stringify(asked.at(-1).messages), /from OCR\][\s\S]*Coffee beans   103\.20/, 'the built app really read the picture');
  else assert.match(bought.content, /OCR|recogni|scan/i, 'it says where the text comes from');
  // ---- a PDF out of another document, and on the right side ----
  await ask(`Make a PDF of ${at('letter.docx')}, save it as ${at('letter.pdf')} and open it.`, [['convert_document', { path: at('letter.docx'), save_as: at('letter.pdf') }], ['show_document', { path: at('letter.pdf') }], 'It is open beside the chat.']);
  assert.equal(readFileSync(at('letter.pdf')).subarray(0, 5).toString(), '%PDF-');
  await page.locator('.doc-page img').first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(shots, 'panel.png') });
  assert.ok(await page.locator('.doc-page img').first().evaluate((i) => i.complete && i.naturalWidth > 300));
  if (!real) {
    const long = Array.from({ length: 60 }, (_, i) => `## Part ${i + 1}\n\n${'Zażółć gęślą jaźń, 日本語 and more words. '.repeat(25)}`).join('\n\n');
    await ask('Make a long PDF and open it at page 9.', [['create_document', { path: at('long.pdf'), content: `# Long\n\n${long}\n\n| A | B |\n| --- | --- |\n| x | 1 |` }], ['show_document', { path: at('long.pdf'), page: 9 }], 'Open.']);
    await page.locator('[data-page="9"] img').waitFor({ timeout: 20_000 });
    assert.match(await page.locator('.doc-bar').innerText(), /Page 9 of \d\d/);
    const top = () => page.evaluate(() => Math.round(document.querySelector('[data-page="9"]').getBoundingClientRect().top - document.querySelector('.doc-pages').getBoundingClientRect().top));
    assert.ok(Math.abs(await top() - 12) <= 2, `page 9 starts at the top, not at ${await top()}`);
    await page.screenshot({ path: join(shots, 'long.png') });
    const { PDFDocument: P } = await import('@cantoo/pdf-lib');
    const made = await P.load(readFileSync(at('long.pdf')));
    assert.ok(made.getPageCount() > 15 && made.getTitle() === 'long');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.locator('.doc-pages').evaluate((x) => { x.scrollTop = x.scrollHeight; });
    await page.locator(`[data-page="${made.getPageCount()}"] img`).waitFor({ timeout: 20_000 });
    // It shows the newest version after a change, and the other one is still open.
    await ask('Keep only page 1 of it.', [['pdf_pages', { path: at('long.pdf'), keep: '1' }], 'Done.']);
    await page.getByText('Page 1 of 1', { exact: true }).waitFor({ timeout: 10_000 });
    await page.getByRole('tab', { name: 'letter.pdf' }).click();
    await page.getByRole('button', { name: 'Close letter.pdf' }).click();
    assert.equal(await page.locator('.doc-panel .browser-tab').count(), 1);
    await page.locator('.doc-page img').waitFor({ timeout: 10_000 });
    await page.screenshot({ path: join(shots, 'changed.png') });
    assert.deepEqual(problems, []);
  }
  assert.ok(cards >= 4, `every change was asked for (${cards} cards)`);
  console.log('\nAll good.', cards, 'cards.', readdirSync(work).join(', '));
} catch (e) { console.error(e); await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => {}); process.exitCode = 1; } finally { await app.close(); server.close(); }
