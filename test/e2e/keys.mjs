// API keys, the thinking bar, the timer and screenshots of them, against a stand-in server on this
// PC and a made-up key. Usage: node test/e2e/keys.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { acceptTerms, settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const KEY = 'standin-key-0123456789abcdef-WXYZ'; // made up
const asked = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', async () => {
    if (req.headers.authorization !== `Bearer ${KEY}`) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: `Incorrect API key provided: ${String(req.headers.authorization).slice(7)}` } })); }
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'gpt-oss-120b' }, { id: 'qwen3-32b' }, { id: 'plain-chat-1' }] })); }
    asked.push(JSON.parse(body));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const say = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    say({ role: 'assistant', reasoning_content: 'SECRET THOUGHT' });
    await new Promise((r) => setTimeout(r, 2300));
    say({ content: 'The stand-in server says hello.' });
    say({}, 'stop');
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/v1`;
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
const start = async () => {
  const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await acceptTerms(page);
  await page.locator('.composer').waitFor();
  return { app, page };
};
const shot = (page, n) => page.screenshot({ path: join(shots, `keys-${n}.png`) });
let { app, page } = await start();
await settle(page);
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 860));
  await page.locator('[data-tour=model] .picker-button').first().click();
  await page.getByRole('button', { name: 'Add an API key' }).click();
  const key = page.getByLabel('API key', { exact: true });
  await key.fill('sk-ant-api03-madeupmadeupmadeup');
  await page.getByText('This is a key from Anthropic.').waitFor();
  await shot(page, '1-detected');
  await key.fill('sk-0123456789abcdef0123456789abcdef');
  await page.getByText(/This could be from OpenAI, DeepSeek/).waitFor();
  await shot(page, '2-unclear');
  await key.fill('wrong-key-0000000000');
  await page.getByText(/doesn't know this kind of key/).waitFor();
  await page.getByRole('radio', { name: 'Another service' }).click();
  await page.getByLabel('Name').fill('Stand-in');
  await page.getByLabel('Address').fill(base);
  await page.getByRole('button', { name: 'Test and save' }).click();
  await page.locator('.add-key .problem').waitFor();
  console.log('   own PC not allowed yet:', await page.locator('.add-key .problem').innerText());
  await page.getByLabel(/on my own PC or network/).check();
  await page.getByRole('button', { name: 'Test and save' }).click();
  await page.locator('.add-key .problem').waitFor();
  const refused = await page.locator('.add-key .problem').innerText();
  console.log('   wrong key:', refused);
  assert.doesNotMatch(refused, /wrong-key-0000/);
  await key.fill(KEY);
  await shot(page, '3-custom');
  await page.getByRole('button', { name: 'Test and save' }).click();
  await page.getByText('Key ending in WXYZ').waitFor();
  await page.getByText(/Models in the menu/).click();
  await page.waitForTimeout(300);
  await shot(page, '4-connected');
  const row = page.locator('.cloud-models li', { hasText: 'GPT OSS 120b' });
  if (!await row.getByRole('checkbox').isChecked()) await row.getByRole('checkbox').check();
  await row.getByRole('button', { name: 'Use' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  assert.match(await page.locator('[data-tour=model] .picker-button').innerText(), /GPT OSS 120b/);

  // The key is nowhere in the files except encrypted, and nowhere in the window.
  const files = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); try { return statSync(p).isDirectory() ? files(p) : [p]; } catch { return []; } });
  for (const f of files(profile)) { let data; try { data = readFileSync(f); } catch { continue; } assert.ok(!data.includes(KEY) && !data.includes(Buffer.from(KEY, 'utf16le')), `the key is readable in ${f}`); }
  assert.ok(!(await page.content()).includes(KEY));
  assert.ok(!JSON.stringify(await page.evaluate(() => window.cinderpanda.call('cloud'))).includes(KEY));
  console.log('ok key is stored encrypted and not in the window');

  const think = page.locator('.think-button');
  await think.click();
  assert.deepEqual(await page.locator('.think-menu [role=radio] b').allInnerTexts(), ['Automatic', 'Simple', 'Medium', 'High'], 'only what this model has');
  await page.keyboard.press('Escape');
  for (const [name, effort] of [['Automatic', 'low'], ['Simple', 'low'], ['Medium', 'medium'], ['High', 'high']]) {
    await think.click();
    await page.locator('.think-menu').getByRole('radio', { name: new RegExp(`^${name}`) }).click();
    if (name === 'High') { await page.waitForTimeout(200); await shot(page, '5-think-menu'); }
    await page.keyboard.press('Escape');
    const n = asked.length;
    await page.getByLabel('Message Cinderpanda').fill(`Hello in ${name}`);
    await page.keyboard.press('Enter');
    await page.getByRole('timer').waitFor();
    await page.waitForFunction(() => document.querySelector('[role=timer]')?.textContent === '00:02');
    if (name === 'High') await shot(page, '6-timer');
    await page.getByRole('timer').waitFor({ state: 'detached' });
    assert.match(await page.locator('.activity-label').last().innerText(), /Completed in 00:0\d/);
    console.log(`   ${name}:`, JSON.stringify({ reasoning_effort: asked[n].reasoning_effort }), await page.locator('.activity-bar').last().innerText().then((x) => x.replace(/\s+/g, ' ')));
    if (effort) assert.equal(asked[n].reasoning_effort, effort);
  }
  await page.locator('.activity-bar').last().click();
  await page.locator('.timeline .step-head').last().click();
  await page.waitForTimeout(200);
  await shot(page, '7-activity');
  assert.ok(!(await page.content()).includes('SECRET THOUGHT'), 'what the model thought is never shown');
  await page.getByLabel('Message Cinderpanda').fill('my key is sk-or-v1-0123456789abcdef0123456789abcdef');
  await page.getByText(/looks like an API key/).waitFor();
  await page.getByRole('button', { name: /Take it out/ }).click();
  await page.locator('.key-card').waitFor();
  await page.getByRole('button', { name: 'Close settings' }).click();
  assert.doesNotMatch(await page.getByLabel('Message Cinderpanda').inputValue(), /sk-or/);

  await app.close();
  ({ app, page } = await start());
  await page.waitForFunction(() => /High/.test(document.querySelector('.think-button')?.textContent));
  console.log('ok the mode survives a restart');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'API keys' }).click();
  await page.getByRole('button', { name: 'Test again' }).click();
  await page.getByText('Connected', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.locator('.add-key').waitFor();
  assert.doesNotMatch(readFileSync(join(profile, 'keys.json'), 'utf8'), /cloud-/);
  console.log('ok a saved key works after a restart and can be removed');
} catch (e) { console.error('FAILED', e); await shot(page, 'failed').catch(() => {}); process.exitCode = 1; } finally { await app.close().catch(() => {}); server.close(); }
