// A long document in the real app: attached, read to the last page, and summarized.
// Usage: node test/e2e/summary.mjs <folder for screenshots>              with a stand-in for the model
//        node test/e2e/summary.mjs <folder> qwen3.5:9b                   with a real model in Ollama
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const [, , shots, real] = process.argv;
mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-sum-'));
const at = (n) => join(work, n);

// A report of 60 pages. Most of it is ordinary text, and the facts that count stand far apart.
const FACTS = {
  2: 'This is the yearly report of the Greenfield Community Library for 2031, written by its director Helen Marsh.',
  9: 'The number of visitors rose to 84,310, which is 17 percent more than in the year before.',
  18: 'A burst pipe flooded the basement on 14 February and destroyed 2,460 books.',
  27: 'The insurance paid 61,500 dollars for the damage. The library had asked for 78,000 dollars.',
  36: 'The board decided to open on Sundays from 1 September, with two new part-time employees.',
  45: 'The lease of the branch in Mill Street ends on 30 June 2033 and will not be renewed.',
  54: 'The library ended the year with a loss of 12,900 dollars, because heating cost twice as much as planned.',
  59: 'The director asks the city council for an extra 40,000 dollars before 15 March 2032.',
};
const ROOMS = ['reading room', 'children\'s corner', 'music section', 'map archive', 'front desk', 'quiet study area', 'magazine shelves', 'workshop'];
const DOES = ['was cleaned and painted', 'got new lamps', 'was used by school classes', 'was rearranged by volunteers', 'stayed as it was', 'received donated chairs', 'was open as usual'];
const THEN = ['Visitors said they liked it.', 'Nothing else changed there.', 'The staff wrote a short note about it.', 'More is planned for later.', 'It went without trouble.'];
const doc = await PDFDocument.create();
let seed = 7;
const any = (l) => l[(seed = (seed * 48271) % 2147483647) % l.length];
for (let i = 1; i <= 60; i++) {
  const page = doc.addPage([595, 842]);
  page.drawText(`Yearly report, page ${i}`, { x: 50, y: 800, size: 9 });
  for (let y = 0; y < 34; y++) {
    const text = y === 15 && FACTS[i] ? FACTS[i] : `The ${any(ROOMS)} ${any(DOES)}. ${any(THEN)}`;
    const words = text.match(/.{1,95}(\s|$)/g);
    words.forEach((w, k) => page.drawText(w.trim(), { x: 50, y: 770 - y * 22 - k * 10, size: 9 }));
  }
}
writeFileSync(at('report.pdf'), await doc.save());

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
    const q = JSON.parse(body);
    asked.push(q);
    const text = q.messages.at(-1).content;
    const notes = /You take notes/.test(q.messages[0].content);
    const call = !notes && !q.messages.some((m) => m.role === 'tool') && text.startsWith('[Automatic note'); // it takes the beginning for everything until it is told
    const known = Object.entries(FACTS).filter(([, f]) => text.replace(/\s+/g, ' ').includes(f));
    const content = notes ? known.map(([p, f]) => `- ${f} (page ${p})`).join('\n') || '- Rooms were kept in order.' : call ? '' : 'The library had a hard year.';
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.end(`${JSON.stringify({ model: 'alpha:8b', message: { role: 'assistant', content, ...(call ? { tool_calls: [{ function: { name: 'summarize_document', arguments: { path: 'attached/report.pdf' } } }] } : {}) }, done: false })}\n${JSON.stringify({ model: 'alpha:8b', message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: 5, prompt_eval_count: 50 })}\n`);
    }, notes ? 250 : 0);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-')), ...(real ? {} : { CINDERPANDA_OLLAMA: `http://127.0.0.1:${server.address().port}` }) } });
const page = await app.firstWindow();
const call = (method, params = {}) => page.evaluate(async ([m, p]) => { const r = await window.cinderpanda.call(m, p); if (r.error) throw new Error(r.error); return r.ok; }, [method, params]);
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));

let seen = '';
async function send(text, shot) {
  const before = await page.locator('.user-row').count();
  const t = Date.now();
  await page.locator('.composer textarea').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
  await page.locator('.user-row').nth(before).waitFor();
  const id = (await call('bootstrap')).conversations[0].id;
  for (;;) {
    await page.waitForTimeout(200);
    const m = (await call('messages', { conversationId: id })).at(-1);
    const now = await page.locator('.activity-label').last().innerText().catch(() => '');
    if (/ · /.test(now)) { seen = now; if (/Read [2-9]/.test(now) && shot) { await page.screenshot({ path: join(shots, `${shot}.png`) }); shot = ''; } }
    if (!m.task || !['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'].includes(m.task.state)) continue;
    console.log(`\n${Math.round((Date.now() - t) / 1000)} s, ${m.task.state}: ${text}`);
    for (const s of m.task.steps.filter((s) => s.kind !== 'thinking')) console.log(`  ${s.status === 'ok' ? '-' : 'x'} ${s.title}: ${s.output?.slice(0, real && s.title.startsWith('Summ') ? 6000 : 200)}`);
    console.log('  answer:', m.task.error ?? m.content, '\n  last progress:', seen.slice(0, 100));
    assert.equal(m.task.state, 'COMPLETED');
    return m;
  }
}
const KEYS = { visitors: /84[,.\s]?310/, flood: /2[,.\s]?460|flood|pipe/i, insurance: /61[,.\s]?500/, Sundays: /Sunday/i, lease: /Mill Street/, loss: /12[,.\s]?900/, request: /40[,.\s]?000/ };
try {
  await settle(page);
  await call('saveSettings', { provider: 'ollama', model: real ?? 'alpha:8b' });
  await page.reload();
  await page.locator('.composer input[type=file]').waitFor({ state: 'attached' });
  await page.locator('.composer input[type=file]').setInputFiles([at('report.pdf')]);
  await page.locator('.attached .file-chip', { hasText: 'Pages: 60' }).waitFor({ timeout: 15_000 });
  const m = await send('Summarize this report.', 'progress');
  const step = m.task.steps.find((s) => s.title === 'Summarizing report.pdf');
  assert.ok(step?.status === 'ok', 'it went through the document');
  assert.match(step.output, /Every part was read \(all 60 pages/);
  const missing = (text) => Object.entries(KEYS).filter(([, re]) => !re.test(text)).map(([k]) => k);
  console.log('\nmissing in the notes:', missing(step.output).join(', ') || 'nothing', '| missing in the answer:', missing(m.content).join(', ') || 'nothing');
  assert.deepEqual(missing(step.output), []);
  if (real) assert.ok(missing(m.content).length <= 1);
  await page.screenshot({ path: join(shots, 'answer.png') });
  if (!real) {
    assert.ok(m.task.steps.some((s) => s.title === 'Asked the model to read the whole document'));
    assert.match(seen, /Summarizing report\.pdf · Read \d+ of \d+ parts/);
    const notes = asked.filter((q) => /You take notes/.test(q.messages[0].content));
    assert.ok(notes.length > 5 && notes.every((q) => !q.tools?.length && q.messages.length === 2), 'requests of their own, without tools');
    assert.ok(new Set(asked.map((q) => q.options.num_ctx)).size === 1, 'the model is not loaded again');
    assert.deepEqual(problems, []);
  }
  console.log('\nAll good.');
} catch (e) { console.error(e); await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => {}); process.exitCode = 1; } finally { await app.close(); server.close(); }
