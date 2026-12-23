// The marketplace in the real app, with a marketplace of its own: look, install, switch on, change, repair, remove.
// Usage: node test/e2e/market.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-market-'));
const market = join(profile, 'test-market');
const approve = (...args) => execFileSync(process.execPath, ['scripts/approve-skill.mjs', ...args, '--market', market], { stdio: 'pipe' });
approve('--publisher', 'tests', '--name', 'Cinderpanda tests', '--github', 'cinderpanda');
const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_MARKET: market } });
const page = await app.firstWindow();
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]);
const shot = async (n) => { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${n}.png`) }); };
const call = async (method, params = {}) => { const r = await page.evaluate(([m, p]) => window.cinderpanda.call(m, p), [method, params]); if (r.error) throw new Error(JSON.stringify(r.error)); return r.ok; };
const go = async (p) => { await page.locator(`[data-tour=page-${p}]`).click(); };
const row = () => page.locator('.market .shop-row').first();
const back = () => page.locator('.settings.full .settings-page > header .quiet').click();
const details = page.locator('.market .model-details');
const button = (name) => details.getByRole('button', { name, exact: true });
const cut = () => page.evaluate(() => { const a = document.querySelector('.market'); return [a, ...a.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && !e.closest('svg') && e.tagName !== 'INPUT').map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 50)}`); });
try {
  await settle(page);
  page.setDefaultTimeout(10_000);
  await size(1280, 900);
  await page.locator('[data-tour=settings]').click();
  await go('market');
  await page.getByText('No skills here yet').waitFor();
  await shot('1-empty');
  await page.locator('.market-empty button').click();
  await page.locator('.guides article h3', { hasText: 'Create a skill' }).waitFor();
  console.log('ok  an empty marketplace says so and leads to the guide');

  approve('test/fixtures/market/meeting-notes', '--approve', 'Read and tried for this test.');
  await go('market');
  assert.deepEqual([await row().locator('b').innerText(), await row().locator('.shop-price').innerText(), await row().locator('.skill-icon').count(), await row().getAttribute('aria-current')], ['meeting-notes', 'Free', 1, 'true']);
  const colour = (l) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
  assert.notEqual(await colour(row()), await colour(page.locator('.settings-page')), 'the picked one has a background of its own');
  await shot('1-list');
  await row().click();
  await details.locator('.verified').waitFor();
  assert.equal(await page.locator('.settings nav').isVisible(), false, 'it fills the window');
  await page.keyboard.press('Escape');
  await row().waitFor();
  assert.equal(await row().evaluate((e) => e === document.activeElement), true, 'Esc goes back, and the keyboard goes on from there');
  await page.keyboard.press('Enter');
  await details.locator('.verified').waitFor();
  const text = await details.innerText();
  for (const x of ['Verified by Cinderpanda: version 1.0.0', 'Cinderpanda tests', 'no guarantee that the skill is safe', 'Create and change files', 'Read and tried for this test.', 'already on this PC']) assert.ok(text.includes(x), x);
  assert.ok(await details.locator('img').evaluate((i) => i.complete && i.naturalWidth === 960), 'the picture is shown');
  assert.equal(await details.getByRole('switch').count(), 0);
  await shot('2-listing');

  await button('Install').click();
  const use = details.getByRole('switch', { name: 'Use this skill' });
  await use.waitFor();
  assert.equal(await use.isChecked(), false, 'installed, but off');
  assert.ok(existsSync(join(profile, 'skills', 'meeting-notes', 'SKILL.md')));
  await use.click();
  await page.waitForTimeout(300);
  assert.equal((await call('market')).listings[0].on, true);
  await shot('3-installed');
  await back();
  await row().getByText('Installed').waitFor();
  await go('connections');
  await page.locator('.skills li', { hasText: 'meeting-notes' }).getByText('verified version 1.0.0').waitFor();
  console.log('ok  look, install, and only then switch on');

  appendFileSync(join(profile, 'skills', 'meeting-notes', 'SKILL.md'), '\nMore.');
  await page.getByRole('button', { name: 'Open the marketplace' }).click();
  await row().click();
  await details.getByText('no longer the version that was reviewed').waitFor();
  assert.equal(await use.isChecked(), false);
  await shot('4-changed');
  await button('Get the reviewed version').click();
  await details.locator('.fit-line').waitFor({ state: 'detached' });
  await button('Remove').click();
  await button('Remove it').click();
  await button('Install').waitFor();
  assert.equal(readdirSync(join(profile, 'backups', 'skills')).length, 2, 'both went to the backups');
  console.log('ok  a changed file is noticed, repaired and removed, with a backup');

  await call('installSkill', { name: 'meeting-notes' });
  appendFileSync(join(profile, 'skills', 'meeting-notes', 'SKILL.md'), '\nMore.');
  const words = Object.fromEntries(readdirSync('src/ui/i18n').filter((f) => /^[a-z]{2}\.json$/.test(f)).map((f) => [f.slice(0, 2), JSON.parse(readFileSync(join('src/ui/i18n', f), 'utf8'))]));
  for (const id of Object.keys(words)) {
    await size(1280, 900);
    await call('saveSettings', { language: id });
    await page.reload();
    await page.locator('[data-tour=settings]').click();
    await go('market');
    await row().waitFor();
    for (const w of [1280, 900, 700]) {
      await size(w, 860);
      await page.waitForTimeout(150);
      assert.deepEqual(await cut(), [], `${id}, ${w} wide`);
      await row().click();
      await button(words[id]['Get the reviewed version']).waitFor();
      assert.deepEqual(await cut(), [], `${id}, page, ${w} wide`);
      if (id === 'de' && w !== 1280) await shot(`5-german-${w}`);
      await back();
    }
  }
  assert.deepEqual(problems, []);
  console.log('ok  all 11 languages, three widths, nothing cut off');
} finally { await app.close(); }
