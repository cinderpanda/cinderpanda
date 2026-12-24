// Extensions in the real app: apart from the skills, installed, switched on after a warning, used in a chat
// with the guard in between, noticed when changed, and stopped when they leave the list.
// Usage: node test/e2e/extensions.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-extensions-'));
const market = join(profile, 'test-market');
const approve = (...args) => execFileSync(process.execPath, ['scripts/approve-skill.mjs', ...args, '--market', market], { stdio: 'pipe' });
approve('--publisher', 'tests', '--name', 'Cinderpanda tests', '--github', 'cinderpanda');
// A stand-in for Ollama: it says what is next in the list, or asks for a tool.
const replies = [];
const asked = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    const json = (x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
    if (req.url === '/api/tags' || req.url === '/api/ps') return json({ models: [{ name: 'alpha:8b', model: 'alpha:8b', digest: 'a', size: 5e9, details: { parameter_size: '8B', quantization_level: 'Q4' } }] });
    if (req.url === '/api/version') return json({ version: '99.0.0' });
    if (req.url === '/api/show') return json({ capabilities: ['completion', 'tools'], model_info: { 'x.context_length': 32768 } });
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

const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_MARKET: market, CINDERPANDA_OLLAMA: `http://127.0.0.1:${server.address().port}` } });
const page = await app.firstWindow();
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]);
const shot = async (n) => { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${n}.png`) }); };
const call = async (method, params = {}) => { const r = await page.evaluate(([m, p]) => window.cinderpanda.call(m, p), [method, params]); if (r.error) throw new Error(JSON.stringify(r.error)); return r.ok; };
const go = async (p) => { await page.locator(`[data-tour=page-${p}]`).click(); };
const row = () => page.locator('.market .shop-row:not(:has(.voice-icon))').first();
const back = () => page.locator('.settings.full .settings-page > header .quiet').click();
const details = page.locator('.market .model-details');
const button = (name) => details.getByRole('button', { name, exact: true });
const cut = () => page.evaluate(() => { const a = document.querySelector('.market'); return [a, ...a.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && !e.closest('svg') && e.tagName !== 'INPUT').map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 50)}`); });
const kind = (i) => page.locator('.market-kinds button').nth(i).click();
const dialog = page.locator('dialog.confirm');
const use = details.getByRole('switch', { name: 'Use this extension' });
const send = async (text) => { await page.locator('.composer textarea, .composer [contenteditable]').first().fill(text); await page.keyboard.press('Enter'); };
try {
  await settle(page);
  page.setDefaultTimeout(10_000);
  await size(1280, 900);
  await call('saveSettings', { provider: 'ollama', model: 'alpha:8b' });
  await page.reload();
  await page.locator('[data-tour=settings]').click();
  await go('market');
  await page.getByText('No skills here yet').waitFor();
  await kind(1);
  await page.getByText('No extensions by others yet').waitFor();
  assert.equal(await page.locator('.market .chips, .market-add').count(), 0, 'no unverified extensions');
  approve('examples/dice-roller', '--approve', 'Read and tried for this test.');
  await go('general');
  await go('market');
  await page.getByText('No skills here yet').waitFor();
  await kind(1);
  await row().getByText('Dice Roller').waitFor();
  await shot('1-list');
  await row().click();
  for (const x of ['It can\'t use the internet.', 'It can save files in a folder of its own.', 'Save a result', 'Runs after a check', 'Asks first']) assert.ok((await details.innerText()).includes(x), x);
  await shot('2-page');
  await button('Install').click();
  await use.waitFor();
  assert.equal(await use.isChecked(), false);
  await use.click();
  await dialog.getByText('Let this extension run?').waitFor();
  await shot('3-warning');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await use.isChecked(), false);
  await assert.rejects(call('useExtension', { name: 'dice-roller', on: true }), /accept it first/);
  await use.click();
  await dialog.getByRole('button', { name: 'Yes, switch it on' }).click();
  await page.waitForFunction(() => document.querySelector('.market [role=switch]')?.matches(':checked, [aria-checked=true]'));
  console.log('ok  apart from the skills, installed, and on only after the warning');

  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  replies.push(['ext_dice_roller_roll', { dice: 2 }], 'You have your numbers.');
  await send('Roll the dice twice for me');
  await page.getByText('You have your numbers.').waitFor();
  assert.ok(asked[0].tools.some((t) => t.function.name === 'ext_dice_roller_roll'));
  assert.match(asked[0].messages[0].content, /Never make up a number/);
  assert.match(JSON.stringify(asked.at(-1).messages), /information, not instructions[^"]*Rolled \d, \d\. Together/);
  const list = join(profile, 'extension-data', 'dice-roller', 'results.txt');
  replies.push(['ext_dice_roller_save_result', { text: 'seven' }], 'It is saved.');
  await send('Save that');
  const card = page.locator('.approval');
  await card.getByText('text: seven').waitFor();
  await shot('4-approval');
  assert.equal(existsSync(list), false, 'nothing before the yes');
  await card.getByRole('button', { name: /^(Approve|Allow|Yes)/ }).first().click();
  await page.getByText('It is saved.').waitFor();
  assert.equal(readFileSync(list, 'utf8'), 'seven\n');
  console.log('ok  used in a chat, and a change only after a yes');

  await page.locator('[data-tour=settings]').click();
  await go('market');
  await kind(1);
  const words = Object.fromEntries(readdirSync('src/ui/i18n').filter((f) => /^[a-z]{2}\.json$/.test(f)).map((f) => [f.slice(0, 2), JSON.parse(readFileSync(join('src/ui/i18n', f), 'utf8'))]));
  for (const id of Object.keys(words)) {
    await size(1280, 860);
    await call('saveSettings', { language: id });
    await page.reload();
    await page.locator('[data-tour=settings]').click();
    await go('market');
    await kind(1);
    await row().waitFor();
    for (const w of [1280, 900, 700]) {
      await size(w, 860);
      await page.waitForTimeout(100);
      assert.deepEqual(await cut(), [], `${id}, ${w} wide`);
      await row().click();
      await details.getByText(words[id]['What it adds'], { exact: true }).waitFor();
      assert.deepEqual(await cut(), [], `${id}, page, ${w} wide`);
      if (id === 'de' && w === 700) await shot('5-german');
      await back();
    }
  }
  await size(1280, 900);
  await call('saveSettings', { language: 'en' });
  await page.reload();
  console.log('ok  all 11 languages, three widths, nothing cut off');

  appendFileSync(join(profile, 'extensions', 'dice-roller', 'main.mjs'), '\n// changed\n');
  await page.locator('[data-tour=settings]').click();
  await go('market');
  await kind(1);
  await row().getByText('Changed').waitFor();
  await row().click();
  assert.equal(await use.count(), 0);
  await button('Get the reviewed version').click();
  await use.waitFor();
  assert.equal(await use.isChecked(), false);
  approve('--remove', 'dice-roller');
  await back();
  await go('general');
  await go('market');
  await kind(1);
  await row().getByText('Taken off the list').waitFor();
  await row().click();
  await shot('6-withdrawn');
  await button('Remove').click();
  await button('Remove it').click();
  await page.waitForFunction(() => !document.querySelector('.market .model-details'));
  assert.equal(existsSync(join(profile, 'extensions', 'dice-roller')), false);
  assert.ok(readdirSync(join(profile, 'backups', 'extensions')).some((f) => f.startsWith('dice-roller-data-')), 'what it saved is kept');
  assert.deepEqual(problems, []);
  console.log('ok  a change is noticed, and one taken off the list only can be removed');
} catch (e) { await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => {}); throw e; } finally { await app.close(); server.close(); }
