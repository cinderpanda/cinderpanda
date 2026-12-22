// Follows the guide about own skills in the real app, with the example as it stands on the page.
// Usage: node test/e2e/skill-guide.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-skill-'));
const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile } });
const page = await app.firstWindow();
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]);
const shot = async (n) => { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${n}.png`) }); };
const article = page.locator('.guides article');
const open = async (n) => { await page.locator('.guides nav button').nth(n).click(); await article.locator('h3').first().waitFor(); };
const cut = () => page.evaluate(() => { const a = document.querySelector('.guides article'); return [a, ...a.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => `${e.tagName} ${e.textContent.slice(0, 50)}`); });
try {
  await settle(page);
  page.setDefaultTimeout(10_000);
  await size(1280, 900);
  await page.locator('[data-tour=settings]').click();
  await page.locator('[data-tour=page-guides]').click();
  const names = await page.locator('.guides nav button').allInnerTexts();
  const [create, pro, submit] = ['Create a skill', 'Make a professional skill', 'Submit a skill'].map((n) => names.indexOf(n));
  assert.ok(create > 0 && pro === create + 1 && submit === pro + 1);
  await open(create);
  await shot('1-create');
  const example = await article.locator('.sample pre').first().innerText();
  await article.locator('.sample').first().scrollIntoViewIfNeeded();
  await shot('2-example');

  // Steps 1 to 3, as a person would do them.
  mkdirSync(join(profile, 'skills', 'meeting-notes'), { recursive: true });
  writeFileSync(join(profile, 'skills', 'meeting-notes', 'SKILL.md'), example);
  await article.getByRole('button', { name: 'Open Connections' }).click();
  const mine = page.locator('.skills li', { hasText: 'meeting-notes' });
  await mine.getByText('What it says').click();
  await mine.getByText('Never make one up').waitFor();
  const on = async () => (await page.evaluate(() => window.cinderpanda.call('connections', {}))).ok.skills.find((s) => s.name === 'meeting-notes').on;
  assert.equal(await on(), false);
  await mine.getByRole('switch', { name: 'Use this skill' }).click();
  await page.waitForTimeout(300);
  assert.equal(await on(), true);
  writeFileSync(join(profile, 'skills', 'meeting-notes', 'SKILL.md'), `${example}\nMore.`);
  assert.equal(await on(), false);
  console.log('ok  the steps of the guide lead to a working skill');

  await page.locator('[data-tour=page-guides]').click();
  await open(create);
  const ban = () => article.locator('.notice.ban').getByText('Illegal skills are banned, and so are their authors.').waitFor();
  await ban();
  await article.getByRole('button', { name: 'Next: make a professional skill' }).click();
  await ban();
  assert.match(await article.innerText(), /What is not allowed/);
  await article.locator('h4', { hasText: 'What makes the difference' }).waitFor();
  await shot('3-pro');
  await article.locator('.notice.ban').scrollIntoViewIfNeeded();
  await shot('3-pro-end');
  await article.getByRole('button', { name: 'Next: submit a skill' }).click();
  await ban();
  assert.match(await article.locator('.notice').first().innerText(), /not open yet/);
  assert.match(await article.innerText(), /no guarantee that the skill is safe/);
  assert.equal(await article.locator('a').count(), 0, 'no address to send anything to');
  await shot('3-submit');

  const words = Object.fromEntries(readdirSync('src/ui/i18n').filter((f) => /^[a-z]{2}\.json$/.test(f)).map((f) => [f.slice(0, 2), JSON.parse(readFileSync(join('src/ui/i18n', f), 'utf8'))]));
  for (const id of Object.keys(words)) {
    await size(1280, 900);
    await page.evaluate((language) => window.cinderpanda.call('saveSettings', { language }), id);
    await page.reload();
    await page.locator('[data-tour=settings]').click();
    await page.locator('[data-tour=page-guides]').click();
    for (const w of [1280, 700]) {
      await size(w, 860);
      for (const [n, key] of [[create, 'Create a skill'], [pro, 'Make a professional skill'], [submit, 'Submit a skill']]) {
        await open(n);
        assert.equal(await article.locator('h3').innerText(), words[id][key]);
        await page.waitForTimeout(100);
        assert.deepEqual(await cut(), [], `${id}, ${w} wide: ${key}`);
        if (id === 'de' && w === 700) await shot(`4-german-${n === create ? 'create' : n === pro ? 'pro' : 'submit'}`);
      }
    }
  }
  assert.deepEqual(problems, []);
  console.log('ok  all three pages in all 11 languages, wide and narrow, nothing cut off');
} finally { await app.close(); }
