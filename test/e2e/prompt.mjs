// The system prompt setting in the real app: chosen on the Models page, kept after a restart, and readable
// in every language. Sends nothing anywhere. Usage: node test/e2e/prompt.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-prompt-'));
const problems = [];
const start = async () => {
  const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile } });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  return { app, page };
};
let { app, page } = await start();
const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]);
const shot = async (n) => { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${n}.png`) }); };
const call = async (method, params = {}) => { const r = await page.evaluate(([m, p]) => window.cinderpanda.call(m, p), [method, params]); if (r.error) throw new Error(JSON.stringify(r.error)); return r.ok; };
const open = async (name) => { await page.locator('[data-tour=settings]').click(); await page.locator(`[data-tour=page-${name}]`).click(); };
const choices = () => page.locator('.prompt-mode [role=radio]');
const chosen = () => choices().evaluateAll((l) => l.findIndex((b) => b.getAttribute('aria-checked') === 'true'));
const cut = (root) => page.evaluate((r) => { const a = document.querySelector(r); return [a, ...a.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && !e.closest('svg') && e.tagName !== 'INPUT').map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 50)}`); }, root);
const HINT = 'Not sent at the moment, because of the system prompt chosen in Settings, Models.';
try {
  await settle(page);
  await size(1280, 900);
  await open('models');
  await choices().first().waitFor();
  assert.deepEqual(await choices().allInnerTexts(), ['Persona + Skills', 'Skills Only', 'No Prompt']);
  assert.equal(await chosen(), 0);
  await shot('1-default');
  await choices().nth(2).click();
  await page.locator('.prompt-mode').getByText('Useful for local models.').waitFor();
  assert.equal((await call('bootstrap')).settings.systemPrompt, 'none');
  await shot('2-none');
  for (const name of ['general', 'memory']) { await page.locator(`[data-tour=page-${name}]`).click(); await page.getByText(HINT).waitFor(); await shot(`3-${name}`); }
  console.log('ok  three choices, and the pages about instructions and memory say when they are not sent');

  await app.close();
  ({ app, page } = await start());
  await page.locator('.composer').waitFor();
  await size(1280, 900);
  await open('models');
  await choices().first().waitFor();
  assert.equal(await chosen(), 2);
  await choices().first().click();
  await page.locator('[data-tour=page-general]').click();
  assert.equal(await page.getByText(HINT).count(), 0);
  console.log('ok  kept after a restart, and back to the default');

  const words = Object.fromEntries(readdirSync('src/ui/i18n').filter((f) => /^[a-z]{2}\.json$/.test(f)).map((f) => [f.slice(0, 2), JSON.parse(readFileSync(join('src/ui/i18n', f), 'utf8'))]));
  for (const id of Object.keys(words)) {
    await size(1280, 900);
    // A website and no prompt: the longest note there is.
    await call('saveSettings', { language: id, systemPrompt: 'none', provider: 'relay', model: 'deepseek' });
    await page.reload();
    await open('models');
    await page.locator('.prompt-mode').getByText(words[id]['Websites still get the rules for tools and replies.']).waitFor();
    for (const w of [1280, 900, 700, 480]) {
      await size(w, 760);
      await page.waitForTimeout(120);
      assert.deepEqual(await cut('.prompt-mode'), [], `${id}, ${w} wide`);
      const list = await page.locator('.models-split').boundingBox();
      if (w > 760) assert.ok(list.height > 250, `${id}, ${w} wide: only ${list.height} left for the models`);
      assert.deepEqual(await cut('.models-list'), [], `${id}, ${w} wide, list`);
      if (id === 'de' && w !== 1280) await shot(`4-german-${w}`);
    }
  }
  assert.deepEqual(problems, []);
  console.log('ok  all 11 languages, four widths, nothing cut off');
} finally { await app.close(); }
