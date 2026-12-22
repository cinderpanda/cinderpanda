// Work that goes on: background jobs beside a chat, and the tray when the window is closed. In the
// real app with a stand-in for Ollama. The scripts are real, and only count and wait.
// Usage: node test/e2e/background.mjs <folder for screenshots>     (build first)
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
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 820));
  return { app, page };
};
let { app, page } = await start();
const shot = async (n) => { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, `background-${n}.png`) }); };
const idle = () => page.locator('.send.stop').waitFor({ state: 'detached', timeout: 60_000 });
const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
const tray = () => app.evaluate(() => !!globalThis.cinderpandaBackground.tray);
const closeWindow = () => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
const call = (method, params) => page.evaluate(async ([m, p]) => { const r = await window.cinderpanda.call(m, p); if (r.error) throw new Error(r.error); return r.ok; }, [method, params]);
const until = async (ok, what) => { for (let i = 0; i < 150; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`waited too long: ${what}`); };
const job = (reason, script) => ({ calls: [['run_powershell', { reason, script, background: true }]] });
const box = () => page.getByLabel('Message Cinderpanda');
const row = (title) => page.locator('.jobs li').filter({ hasText: title });

try {
  await settle(page);
  await call('saveSettings', { provider: 'ollama', model: 'alpha:8b', autoDepth: false, depth: 'simple' });
  await page.reload();

  // A job that runs until it is stopped. The card says that it goes on in the background.
  replies.push(job('Watch the clock', 'while ($true) { "tick"; Start-Sleep -Milliseconds 400 }'), { text: ['It is running.'] });
  await box().fill('Watch the clock');
  await page.keyboard.press('Enter');
  await Promise.race([page.getByText('It is running.', { exact: true }).waitFor(), page.locator('.approval, .card').first().waitFor()]);
  if (!(await page.getByText('It is running.', { exact: true }).count())) {
    await page.getByText('Cinderpanda wants to run this PowerShell script in the background.').waitFor();
    await shot('1-approval');
    await page.getByRole('button', { name: /^Allow once|^Run once|^Allow$|^Approve/ }).first().click();
  }
  await page.getByText('It is running.', { exact: true }).waitFor();
  await idle();
  await row('Watch the clock').getByText(/Running in the background/).waitFor();
  await row('Watch the clock').locator('summary').click();
  await row('Watch the clock').locator('pre').first().filter({ hasText: /tick\s+tick/ }).waitFor();
  await page.locator('.chat .working').waitFor({ state: 'attached' });
  await shot('2-running');
  replies.push({ text: ['Still here.'] });
  await box().fill('Are you there?');
  await page.keyboard.press('Enter');
  await page.getByText('Still here.', { exact: true }).waitFor();
  await idle();
  console.log('ok  a job runs beside the chat, and the chat goes on');

  // The window can go, the work stays.
  assert.equal(await tray(), false);
  await closeWindow();
  await until(async () => !(await visible()) && (await tray()), 'the tray');
  const [chat] = await call('conversations', {});
  assert.equal((await call('jobs', { conversationId: chat.id }))[0].state, 'running');
  await app.evaluate(() => globalThis.cinderpandaBackground.tray.emit('click'));
  await until(async () => (await visible()) && !(await tray()), 'the window');
  console.log('ok  closing the window while something runs moves it to the tray, and a click brings it back');

  await row('Watch the clock').getByRole('button', { name: 'Stop' }).click();
  await row('Watch the clock').getByText(/^Stopped/).waitFor();
  await page.locator('.chat .working').waitFor({ state: 'detached' });
  await row('Watch the clock').getByRole('button', { name: 'Dismiss' }).click();
  await row('Watch the clock').waitFor({ state: 'detached' });

  // The end reaches the model.
  replies.push(job('Count to three', 'Start-Sleep -Seconds 1; "counted to three"'), { text: ['Counting.'] });
  await box().fill('Count');
  await page.keyboard.press('Enter');
  await row('Count to three').getByText(/^Finished/).waitFor();
  await idle();
  await shot('3-finished');
  replies.push({ text: ['It counted to three.'] });
  await page.getByRole('button', { name: 'Go on with the result' }).click();
  await page.getByText('It counted to three.', { exact: true }).waitFor();
  await idle();
  assert.ok(asked.at(-1).messages.some((m) => /Background job 2[\s\S]*has finished[\s\S]*counted to three/.test(m.content)));
  assert.equal(await page.locator('.jobs li').count(), 0);
  console.log('ok  stop, dismiss, and going on with a result');

  // Always in the tray, and awake while something runs.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('When I close the window').selectOption('always');
  await page.getByLabel('Keep this PC awake while something runs').click();
  await until(() => page.getByLabel('Keep this PC awake while something runs').isChecked(), 'the switch');
  await until(tray, 'the icon');
  await page.getByLabel('When I close the window').scrollIntoViewIfNeeded();
  await shot('4-settings');
  const awake = () => app.evaluate(() => globalThis.cinderpandaBackground.blocker !== undefined);
  assert.equal(await awake(), false);
  await page.keyboard.press('Escape');
  replies.push(job('Run on', 'while ($true) { Start-Sleep -Milliseconds 200 }'), { text: ['Running on.'] });
  await box().fill('Run on');
  await page.keyboard.press('Enter');
  await page.getByText('Running on.', { exact: true }).waitFor();
  await until(awake, 'staying awake');
  await call('stopWork');
  await until(async () => !(await awake()), 'sleeping again');
  await closeWindow();
  await until(async () => !(await visible()), 'hidden');
  await app.evaluate(({ app: a }) => { a.emit('second-instance'); });
  await until(visible, 'starting it again shows the window');
  console.log('ok  always in the tray, awake only while something runs');

  for (const id of ['de', 'pl', 'fr', 'es', 'pt', 'it', 'nl', 'ja', 'zh', 'ko']) {
    const w = JSON.parse(readFileSync(`src/ui/i18n/${id}.json`, 'utf8'));
    await call('saveSettings', { language: id });
    await page.reload();
    await until(() => app.evaluate((_, text) => globalThis.cinderpandaBackground.around.words.trayOpen === text, w['Open Cinderpanda']), `tray in ${id}`);
    await page.locator('.side-settings').last().click();
    await page.getByLabel(w['When I close the window']).scrollIntoViewIfNeeded();
    const cut = await page.evaluate(() => [...document.querySelectorAll('.settings-page *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).length);
    assert.equal(cut, 0, id);
  }
  console.log('ok  the tray speaks all languages');

  // Quitting stops the work, also when the window would stay.
  await call('saveSettings', { language: 'en' });
  await page.reload();
  replies.push(job('Left over', 'while ($true) { Start-Sleep -Milliseconds 200 }'), { text: ['Left running.'] });
  await box().fill('Leave it');
  await page.keyboard.press('Enter');
  await page.getByText('Left running.', { exact: true }).waitFor();
  await idle();
  await app.close();
  ({ app, page } = await start());
  await page.locator('.chat-open').first().click();
  await row('Left over').getByText(/^Cut off when Cinderpanda closed/).waitFor();
  await shot('5-cut-off');
  assert.equal(await page.locator('.working').count(), 0);

  // The old way: closing quits.
  await call('saveSettings', { closing: 'never' });
  const gone = new Promise((r) => app.process().once('exit', r));
  await closeWindow().catch(() => {});
  await Promise.race([gone, new Promise((_, no) => setTimeout(() => no(new Error('it did not quit')), 15_000))]);
  console.log('ok  quitting stops everything, and the chat says so');
} finally { await app.close().catch(() => {}); server.close(); }
