// Editing a message and asking for another answer, in the real app with a stand-in for Ollama.
// Usage: node test/e2e/versions.mjs <folder for screenshots>     (build first)
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
const asked = [];
const replies = []; // what the stand-in says next: pieces of text, or tool calls
const model = (name, vision) => ({ name, model: name, digest: name, size: 5e9, details: { parameter_size: '8B', quantization_level: 'Q4' }, vision });
const MODELS = [model('alpha:8b', true), model('beta:120b', false)];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', async () => {
    const json = (x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
    if (req.url === '/api/tags') return json({ models: MODELS });
    if (req.url === '/api/version') return json({ version: '99.0.0' });
    if (req.url === '/api/ps') return json({ models: MODELS });
    if (req.url === '/api/show') { const m = MODELS.find((x) => x.name === JSON.parse(body).model); return json({ capabilities: ['completion', 'tools', ...(m.vision ? ['vision'] : [])], model_info: { 'x.context_length': 32768 } }); }
    if (req.url !== '/api/chat') return json({});
    const r = JSON.parse(body);
    asked.push(r);
    const next = replies.shift() ?? { text: ['Fine.'] };
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    const say = (message, more = {}) => res.write(`${JSON.stringify({ model: r.model, message: { role: 'assistant', content: '', ...message }, done: false, ...more })}\n`);
    for (const t of next.text ?? []) { say({ content: t }); await new Promise((ok) => setTimeout(ok, next.ms ?? 5)); }
    if (next.calls) say({ tool_calls: next.calls.map(([name, args]) => ({ function: { name, arguments: args } })) });
    res.end(`${JSON.stringify({ model: r.model, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: 5, prompt_eval_count: 5 })}\n`);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const start = async () => {
  const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_OLLAMA: `http://127.0.0.1:${server.address().port}` } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  page.on('console', (m) => { if (m.type() === 'error') { console.error('CONSOLE', m.text()); process.exitCode = 1; } });
  page.setDefaultTimeout(15_000);
  await page.waitForFunction(() => !!window.cinderpanda);
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setContentSize(x, y), [w, h]);
  await size(1100, 820);
  return { app, page, size };
};
let { app, page, size } = await start();
const shot = async (n) => { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, `versions-${n}.png`) }); };
const idle = () => page.locator('.send.stop').waitFor({ state: 'detached', timeout: 60_000 });
const ask = async (text, answer) => { replies.push({ text: [answer] }); await page.getByLabel('Message Cinderpanda').fill(text); await page.keyboard.press('Enter'); await page.getByText(answer, { exact: true }).waitFor(); await idle(); };
const shown = async () => page.locator('.user p, .reply .prose').allInnerTexts();
const row = (text) => page.locator('.user-row').filter({ has: page.getByText(text, { exact: true }) });
const edit = async (text) => { await row(text).hover(); await row(text).getByRole('button', { name: 'Edit message' }).click(); };
const box = () => page.locator('.edit textarea');
const last = () => asked.at(-1).messages.filter((m) => m.role !== 'system').map((m) => m.content);

try {
  await settle(page);
  await page.evaluate(() => window.cinderpanda.call('saveSettings', { provider: 'ollama', model: 'alpha:8b', autoDepth: false, depth: 'simple' }));
  await page.reload();
  await ask('Name a tree', 'The oak.');
  await ask('How tall is it?', 'Thirty metres.');
  await ask('And how old?', 'A thousand years.');

  // Nothing happens until it is sent.
  await edit('Name a tree');
  assert.equal(await box().inputValue(), 'Name a tree');
  await page.getByText('The messages after this one move to the earlier version.').waitFor();
  await page.waitForTimeout(300);
  const at = await box().boundingBox();
  assert.ok(at.y > 50 && at.y + at.height < 700, `the editor can be seen: ${JSON.stringify(at)}`);
  await shot('1-edit');
  await box().fill('Name a flower');
  await page.keyboard.press('Escape');
  assert.deepEqual((await shown())[0], 'Name a tree');
  await edit('Name a tree');
  replies.push({ text: ['The ', 'rose.'], ms: 400 });
  await box().fill('Name a flower');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('please');
  await page.keyboard.press('Enter');
  await page.locator('.send.stop').waitFor();
  assert.equal(await page.getByRole('button', { name: /Edit message|Regenerate answer/ }).count(), 0, 'not while it works');
  await page.getByText('The rose.', { exact: true }).waitFor();
  await idle();
  assert.deepEqual(await shown(), ['Name a flower\nplease', 'The rose.']);
  assert.deepEqual(last(), ['Name a flower\nplease']);
  console.log('ok  an edited message starts over from there');

  const top = page.locator('.user-tools .versions');
  await top.getByText('2 / 2').waitFor();
  assert.ok(await top.getByRole('button', { name: 'Later version' }).isDisabled());
  await shot('2-edited');
  await top.getByRole('button', { name: 'Earlier version' }).click();
  await page.getByText('A thousand years.', { exact: true }).waitFor();
  assert.deepEqual(await shown(), ['Name a tree', 'The oak.', 'How tall is it?', 'Thirty metres.', 'And how old?', 'A thousand years.']);
  console.log('ok  the arrows bring the old version back, with everything after it');

  replies.push({ text: ['About 900 years.'] });
  await page.getByRole('button', { name: 'Regenerate answer' }).click();
  await page.getByText('About 900 years.', { exact: true }).waitFor();
  await idle();
  assert.deepEqual((await shown()).slice(-2), ['And how old?', 'About 900 years.']);
  assert.deepEqual(last(), ['Name a tree', 'The oak.', 'How tall is it?', 'Thirty metres.', 'And how old?']);
  await page.locator('.reply-foot .versions').last().getByText('2 / 2').waitFor();
  await shot('3-regenerated');
  await page.locator('.reply-foot .versions').last().getByRole('button', { name: 'Earlier version' }).click();
  await page.getByText('A thousand years.', { exact: true }).waitFor();
  console.log('ok  another answer to the same question, without its first one');

  // An answer that did something on this PC: it says so first.
  const file = join(profile, 'poem.txt').replaceAll('\\', '/');
  replies.push({ calls: [['write_file', { path: 'workspace/poem.lua', content: 'print("poem")' }]] }, { text: ['The poem is there.'] });
  await page.getByLabel('Message Cinderpanda').fill('Write a poem file');
  await page.keyboard.press('Enter');
  await page.getByText('The poem is there.', { exact: true }).waitFor();
  await idle();
  const tasks = await page.evaluate(async () => { const [c] = (await window.cinderpanda.call('conversations', {})).ok; return (await window.cinderpanda.call('messages', { conversationId: c.id })).ok.at(-1).task; });
  assert.ok(tasks.notes.changed.length, `${file}: ${JSON.stringify(tasks.steps.map((s) => [s.title, s.status, s.output]))}`);
  const n = asked.length;
  await page.getByRole('button', { name: 'Regenerate answer' }).click();
  await page.locator('.notice').getByText(/A new answer doesn't undo that/).waitFor();
  await shot('4-warning');
  assert.equal(asked.length, n);
  replies.push({ text: ['Here is another.'] });
  await page.locator('.notice').getByRole('button', { name: 'Regenerate answer' }).click();
  await page.getByText('Here is another.', { exact: true }).waitFor();
  await idle();
  assert.match(last().at(-1), /were run and not undone/);
  console.log('ok  it warns when an answer changed something, and the model is told');

  await app.close();
  ({ app, page, size } = await start());
  await page.locator('.chat-open').first().click();
  await page.getByText('Here is another.', { exact: true }).waitFor();
  assert.deepEqual((await shown()).slice(0, 2), ['Name a tree', 'The oak.']);
  console.log('ok  all of it is there after a restart');

  for (const id of ['de', 'pl', 'fr', 'es', 'pt', 'it', 'nl', 'ja', 'zh', 'ko']) {
    const w = JSON.parse(readFileSync(`src/ui/i18n/${id}.json`, 'utf8'));
    await page.evaluate((language) => window.cinderpanda.call('saveSettings', { language }), id);
    await size(1100, 820);
    await page.reload(); // starts with the list of chats open, because the window is wide
    await page.locator('.chat-open').first().click();
    await page.locator('.user-row').first().waitFor();
    await page.locator('.brand .icon').click();
    await size(480, 700);
    await page.locator('.user-row').first().hover();
    await page.locator('.user-row').first().getByRole('button', { name: w['Edit message'], exact: true }).click();
    await page.locator('.edit .primary').waitFor();
    const cut = await page.evaluate(() => [...document.querySelectorAll('.edit, .edit *, .reply-foot *, .user-tools *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth + 1 || (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 2)); }).map((e) => `${e.className} ${e.textContent.slice(0, 40)}`));
    assert.deepEqual(cut, [], id);
    if (id === 'de') await shot('5-narrow-de');
  }
  console.log('ok  nothing is cut off in a narrow window, in 10 languages');
} finally { await app.close().catch(() => {}); server.close(); }
