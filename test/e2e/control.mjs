// Locked models, plans, websites that need a key, thinking levels, memory, and the use of this PC,
// in the real app with a throwaway profile. The cloud account is made up and written straight into
// the profile: nothing is sent to any provider. With a model name, a real local model answers too.
// Usage: node test/e2e/control.mjs <folder for screenshots> [local model, for example qwen3.5:9b]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { acceptTerms, settle } from './settle.mjs';

const [shots, local] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
let app;
let page;
const start = async () => {
  app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await acceptTerms(page);
  await page.locator('.composer').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 860));
};
const shot = (n) => page.waitForTimeout(250).then(() => page.screenshot({ path: join(shots, `control-${n}.png`) }));
const call = async (method, args = {}) => { const r = await page.evaluate(([m, a]) => window.cinderpanda.call(m, a), [method, args]); if ('error' in r) throw new Error(r.error); return r.ok; };
const ok = (s) => console.log('ok', s);
const close = () => page.getByRole('button', { name: 'Close settings' }).click();
const menu = page => page.locator('[data-tour=model] .picker-button').first();
try {
  await start();
  await settle(page);
  await app.close();
  const file = [join(profile, 'data', 'cinderpanda.db'), join(profile, 'cinderpanda.db')].find((f) => { try { new DatabaseSync(f, { readOnly: true }).close(); return true; } catch { return false; } });
  const db = new DatabaseSync(file);
  const at = Date.now();
  const model = (id, label, efforts, access) => ({ id, label, tools: true, vision: true, efforts, sure: true, access });
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('connections', JSON.stringify([{
    id: 'cloud-standin-0001', provider: 'gemini', label: 'Google Gemini', base: 'http://127.0.0.1:9', protocol: 'chat', local: true, ending: 'WXYZ', addedAt: at, checkedAt: at, ok: true, detail: 'Connected',
    tier: { level: 'free', why: 'Worked out from which models Google Gemini refused.' }, shown: ['open-low', 'neon'],
    models: [model('open-low', 'Stand-in Low', ['low'], { open: true, at }), model('neon', 'Stand-in Neon', ['low', 'high'], { open: false, at, kind: 'plan' })],
  }]));
  db.close();
  await start();

  // A locked model is listed, explains itself and can't be chosen.
  await menu(page).click();
  await page.getByRole('button', { name: /Stand-in Neon/ }).waitFor(); // the list is there, and with it the model's proper name on the button
  const before = await menu(page).innerText();
  await page.getByRole('button', { name: /Stand-in Neon/ }).click();
  await page.getByText(/does not offer this model on the plan of your key/).waitFor();
  await shot('1-locked');
  assert.equal(await menu(page).innerText(), before);
  await assert.rejects(() => call('send', { text: 'hi', provider: 'cloud-standin-0001', model: 'neon', depth: 'medium' }), /Locked/);
  assert.equal((await call('conversations')).length, 0, 'nothing was saved or sent');
  ok('a locked model explains itself, and a message to it is stopped before it is sent');

  // Only the levels a model has.
  await page.getByRole('menuitemradio', { name: /Stand-in Low/ }).click();
  await page.locator('.think-button').click();
  assert.deepEqual(await page.locator('.think-menu [role=radio] b').allInnerTexts(), ['Simple']);
  assert.equal(await page.locator('.think-menu [role=radio] em').innerText(), 'low');
  await shot('2-only-low');
  await page.keyboard.press('Escape');
  ok('a model with only "low" shows Simple, and says that it is low');

  // A website leads to its key, and goes on by hand only if the user says so.
  await menu(page).click();
  await page.getByRole('menuitemradio', { name: /Gemini/ }).last().click();
  assert.match(await menu(page).innerText(), /Stand-in Low/, 'with a key, the website entry uses it');
  await menu(page).click();
  await page.getByRole('menuitemradio', { name: /DeepSeek/ }).click();
  await page.getByText('DeepSeek needs an API key to work inside Cinderpanda').waitFor();
  assert.equal(await page.getByRole('radio', { name: 'DeepSeek' }).getAttribute('aria-checked'), 'true');
  await shot('3-website-key');
  await page.getByLabel('API key', { exact: true }).fill('sk-ant-api03-madeupmadeupmadeup');
  await page.getByText('This is a key from Anthropic.').waitFor();
  await page.getByRole('button', { name: 'Without a key: paste and copy by hand' }).click();
  assert.match(await menu(page).innerText(), /DeepSeek/);
  await page.locator('.think-button').click();
  await shot('4-website-thinking');
  await page.keyboard.press('Escape');
  ok('a website leads to its key settings, and by hand still works');

  // The plan and the lock on the keys page.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'API keys' }).click();
  await page.getByText('Free plan').waitFor();
  await page.getByText(/Models in the menu/).click();
  await page.getByRole('button', { name: 'Why?' }).click();
  await shot('5-plan');
  ok('the plan of the key and the reason for a lock are on the keys page');

  // Memory: add, change, delete, switch off.
  await page.getByRole('button', { name: 'Memory', exact: true }).click();
  await page.getByRole('button', { name: 'Add a memory' }).click();
  await page.getByLabel('What to remember').fill('Keep answers under two sentences');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Add a memory' }).click();
  await page.getByLabel('What to remember').fill('key sk-or-v1-0123456789abcdef0123456789abcdef');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Keys and passwords are never remembered.').waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: /^Change: Keep answers/ }).click();
  await page.getByLabel('What to remember').fill('Keep answers to one sentence');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Keep answers to one sentence').waitFor();
  await shot('6-memory');
  ok('memories can be added and changed, and a key is refused');
  await page.getByRole('button', { name: 'General' }).click();
  await page.getByText('While a model works').scrollIntoViewIfNeeded();
  await shot('7-general');
  await close();

  if (local) {
    await page.evaluate(() => window.cinderpanda.call('saveSettings', { reasoning: true }));
    await page.reload();
    await page.locator('.composer').waitFor();
    const ask = async (text, depth) => {
      await page.evaluate(([model, depth]) => window.cinderpanda.call('saveSettings', { provider: 'ollama', model, depth }), [local, depth]);
      await page.reload();
      await page.locator('.composer').waitFor();
      await page.waitForFunction(() => document.querySelector('[data-tour=model] .picker-button').textContent.length > 3);
      await page.getByLabel('Message Cinderpanda').fill(text);
      await page.keyboard.press('Enter');
      await page.getByRole('timer').waitFor();
    };
    const labels = new Set();
    await ask('I build a Roblox game called Lava Tower. Please remember that. Then write three short paragraphs about volcanoes.', 'none');
    let seen = false;
    for (;;) {
      if (!await page.getByRole('timer').count()) break;
      labels.add(await page.locator('.activity-label').last().innerText().catch(() => ''));
      if (!seen && /\d tokens\/s/.test(await page.locator('.meter-button.live').innerText().catch(() => '')) && /GPU ?\d/.test((await page.locator('.meter-button.live').innerText()).replace(/\s+/g, ' '))) {
        seen = true;
        console.log('   meter:', (await page.locator('.meter-button').innerText()).replace(/\s+/g, ' '));
        await page.locator('.meter-button').click();
        await shot('8-meter');
        await page.keyboard.press('Escape');
      }
      await page.waitForTimeout(150);
    }
    console.log('   status lines in No Think:', [...labels].filter(Boolean).join(' | '));
    assert.ok(seen, 'the use of this PC was shown while the model answered');
    assert.ok(![...labels].some((l) => /Thinking/.test(l)), 'No Think never says it is thinking');
    assert.equal(await page.locator('.reasoning').count(), 0);
    console.log('   remembered:', JSON.stringify((await call('memories')).map((m) => m.text)));
    await page.locator('.meter-button').click();
    await shot('9-totals');
    console.log('   totals:', (await page.locator('.meter-menu').innerText()).replace(/\s+/g, ' '));
    await page.keyboard.press('Escape');
    ok('No Think shows no thinking, and the chat adds up what it used');

    await ask('Is 91 a prime number? One sentence.', 'medium');
    await page.getByRole('timer').waitFor({ state: 'detached', timeout: 280_000 });
    await page.getByRole('button', { name: 'How the model got there' }).click();
    await shot('10-reasoning');
    ok('with the setting on, the model\'s notes are in a closed section');
  }
} catch (e) { console.error('FAILED', e); await shot('failed').catch(() => {}); process.exitCode = 1; } finally { await app?.close().catch(() => {}); }
