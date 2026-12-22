// The skills file-organizer, pc-helper and research in the real app.
// Usage: node test/e2e/skills.mjs <folder for screenshots>              with a stand-in for the model
//        node test/e2e/skills.mjs <folder> qwen3.5:9b [web]             with a real model in Ollama, "web" also does research online, "only" does nothing else
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const [, , shots, real, web] = process.argv;
mkdirSync(shots, { recursive: true });
const work = join(mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-files-')), 'Mess');
mkdirSync(work);
const at = (...n) => join(work, ...n);
for (const [n, text] of Object.entries({ 'IMG_1.jpg': 'one', 'IMG_2.jpg': 'two', 'IMG_2 (1).jpg': 'two', 'invoice.pdf': 'i', 'song.mp3': 's', 'setup.zip': 'z', 'keep.lnk': 'l' })) writeFileSync(at(n), text);
const all = () => readdirSync(work, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(work.length + 1).replaceAll('\\', '/')).sort();
const before = all();

const replies = [];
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
let chat;
let cards = 0;
async function ask(text, steps = [], fresh = false) {
  if (fresh) chat = undefined;
  replies.push(...steps);
  const t = Date.now();
  const sent = await call('send', { conversationId: chat, text, provider: 'ollama', model: real ?? 'alpha:8b' });
  if (chat !== sent.conversationId) { chat = sent.conversationId; await page.waitForTimeout(500); await page.locator('.chat-open').first().click(); }
  for (;;) {
    await page.waitForTimeout(250);
    const card = page.locator('.approval');
    if (await card.count()) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(shots, `card-${++cards}.png`) });
      await card.getByRole('button', { name: /^(Allow once|Allow|Approve|Yes)/ }).first().click();
      await page.waitForTimeout(400);
      continue;
    }
    const m = (await call('messages', { conversationId: chat })).at(-1);
    if (m.task && ['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'].includes(m.task.state)) {
      console.log(`\n${Math.round((Date.now() - t) / 1000)} s, ${m.task.state}: ${text.replaceAll(work, 'Mess').slice(0, 110)}`);
      for (const s of m.task.steps.filter((s) => s.kind !== 'thinking')) console.log(`  ${s.status === 'ok' ? '-' : 'x'} ${s.title}${s.status === 'ok' ? '' : `: ${s.output?.slice(0, 250)}`}`);
      console.log('  answer:', (m.task.error ?? m.content).slice(0, 1800));
      assert.equal(m.task.state, 'COMPLETED');
      return m;
    }
  }
}
const did = (m, title) => assert.ok(m.task.steps.some((s) => s.status === 'ok' && title.test(s.title)), `a step like ${title}`);
try {
  await settle(page);
  if (web !== 'only') {
  await ask(`Tidy up my folder ${work}`, [['folder_overview', { folder: work }], ['organize_folder', { folder: work, by: 'type' }], 'Sorted.']);
  const sorted = all();
  console.log('  now:', sorted.join(', '));
  assert.ok(sorted.length === before.length && sorted.includes('keep.lnk') && sorted.filter((f) => f.includes('/')).length === 6, 'six files went into folders, nothing got lost');
  await ask('Undo that please.', [['undo_moves', {}], 'Undone.']);
  assert.deepEqual(all(), before, 'everything is where it was');
  await ask(`Are there duplicate files in ${work}? Move the extra ones away.`, [['find_duplicates', { folder: work }], ['move_duplicates', { folder: work }], 'Moved one.']);
  assert.ok(existsSync(at('IMG_2.jpg')) && !existsSync(at('IMG_2 (1).jpg')) && all().length === before.length, all().join());
  const pc = await ask('Why is my PC so slow? Check it.', [['check_pc', {}], ['startup_programs', {}], 'Nothing stands out.'], true);
  did(pc, /Checking how this PC is doing/);
  if (!real) {
    const names = asked.at(-1).tools.map((x) => x.function.name);
    for (const n of ['check_pc', 'startup_programs', 'folder_overview', 'list_processes', 'get_system_info']) assert.ok(names.includes(n), `${n} is there`);
    assert.match(JSON.stringify(asked.at(-1).messages), /Memory: [\s\S]*Starts when the user signs in/);
  }
  }
  if (web) {
    const m = await ask('Research with sources: which is the newest LTS version of Node.js, and until when does it get updates?', [], true);
    did(m, /Searching the web|Opening/);
    assert.match(m.content, /https?:\/\//, 'the answer has links');
    await page.screenshot({ path: join(shots, 'research.png') });
  }
  console.log('\nAll good.', cards, 'cards.');
} catch (e) { console.error(e); await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => {}); process.exitCode = 1; } finally { await app.close(); server.close(); }
