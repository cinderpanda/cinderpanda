// The first start and the tour, in the real app. Downloads nothing and changes no model.
// Usage: node test/e2e/welcome.mjs <folder for screenshots> [language]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { acceptTerms } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
const start = async () => {
  const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  page.setDefaultTimeout(15_000);
  await acceptTerms(page);
  await page.locator('.composer').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 860));
  return { app, page };
};
const shot = (page, n) => page.screenshot({ path: join(shots, `welcome-${n}.png`) });
const call = async (page, method, arg) => { const r = await page.evaluate(([x, y]) => window.cinderpanda.call(x, y), [method, arg]); if (!r || 'error' in r) throw new Error(`${method}: ${r?.error}`); return r.ok; };
let { app, page } = await start();
const welcome = () => page.locator('.welcome-dialog');
const next = () => welcome().locator('footer .primary').click();
const walk = async (name, n, shoot = []) => {
  for (let i = 1; i <= n; i++) {
    await page.locator('.tour-step').getByText(`${i} of ${n}`, { exact: true }).waitFor();
    await page.waitForTimeout(350);
    const title = await page.locator('.tour-card h3').innerText();
    const lit = await page.locator('.tour-light:not(.none)').count();
    const card = await page.locator('.tour-card').boundingBox();
    const size = await page.evaluate(() => [innerWidth, innerHeight]);
    assert.ok(card.x >= 0 && card.y >= 0 && card.x + card.width <= size[0] + 1 && card.y + card.height <= size[1] + 1, `${title}: the card is cut off`);
    console.log(`   ${i}. ${title}${lit ? '' : '  (nothing highlighted)'}`);
    if (!lit) assert.match(title, /See what/);
    if (shoot === true || shoot.includes(i)) await shot(page, `${name}-${String(i).padStart(2, '0')}`);
    if (i < n) await page.keyboard.press('ArrowRight');
  }
};
try {
  await welcome().waitFor();
  await page.waitForTimeout(400);
  // The launch said hello and asked for the language, so this goes on with the model.
  await welcome().getByRole('heading', { name: 'How should I think?' }).waitFor();
  assert.equal(await welcome().getByRole('button', { name: 'Back' }).count(), 0, 'nothing to go back to');
  await shot(page, '2-how');
  await welcome().getByText('A model on this PC').click();
  await welcome().locator('.picks li').first().waitFor();
  await page.waitForTimeout(300);
  const before = await call(page, 'library');
  console.log('   suggested:', (await welcome().locator('.picks b').allInnerTexts()).join(', '));
  const ask = welcome().locator('.pick button:has(.lucide-download)').first();
  if (await ask.count()) { await ask.click(); await welcome().locator('.picks .notice').waitFor(); console.log('   asks first:', await welcome().locator('.picks .notice p').innerText()); }
  await shot(page, '3-local');
  if (await ask.count() || await welcome().locator('.picks .notice').count()) await welcome().getByRole('button', { name: 'Not now' }).click();
  const now = await call(page, 'library');
  assert.ok(Array.isArray(now.downloads) && now.cards.length > 0, 'the list is real');
  assert.deepEqual(now.downloads, [], 'nothing is downloading');
  assert.deepEqual(now.cards.filter((c) => c.ready).map((c) => c.model), before.cards.filter((c) => c.ready).map((c) => c.model), 'nothing was downloaded');
  await welcome().getByRole('button', { name: 'Back' }).click();
  await welcome().getByText('My own API key').click();
  await welcome().locator('.add-key').waitFor();
  await shot(page, '4-key');
  await next();
  await welcome().locator('.theme-pick').first().waitFor();
  await shot(page, '5-look');
  // Three themes to begin with. Nothing is chosen for the user, and a choice shows at once.
  const pick = (name) => welcome().getByRole('radio', { name });
  const dark = () => page.evaluate(() => { const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number); return r + g + b < 380; });
  assert.deepEqual(await welcome().locator('.theme-label').allInnerTexts(), ['Cinder Day', 'Cinder Night', 'Graphite']);
  assert.equal(await welcome().locator('.theme-pick[aria-checked=true]').count(), 0);
  assert.match(await pick('Graphite').innerText(), /Recommended/);
  assert.equal(await welcome().locator('.best').count(), 1);
  for (const [name, theme, id] of [['Graphite', 'dark', 'graphite'], ['Cinder Day', 'light', 'cinder-day'], ['Cinder Night', 'dark', 'cinder-night'], ['Graphite', 'dark', 'graphite']]) {
    await pick(name).click();
    await welcome().locator('.theme-pick[aria-checked=true]').filter({ hasText: name }).waitFor();
    const { settings } = await call(page, 'bootstrap');
    assert.deepEqual([settings.theme, settings.appearance[theme]], [theme, id]);
    await page.waitForTimeout(300);
    assert.equal(await dark(), theme === 'dark', name);
  }
  await shot(page, '5-graphite');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(440, 700));
  await page.waitForTimeout(300);
  await shot(page, '5-narrow');
  assert.ok(await welcome().evaluate((d) => [...d.querySelectorAll('.theme-pick, .theme-pick *')].every((e) => e.getBoundingClientRect().right <= innerWidth && e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline')), 'nothing is cut off');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 860));
  console.log('ok the theme question');
  await next();
  await shot(page, '6-end');
  await next();
  await page.locator('.tour-card').waitFor();
  await walk('tour', 21, true);
  await page.keyboard.press('ArrowLeft');
  await page.locator('.tour-step').getByText('20 of 21').waitFor();
  await page.getByRole('button', { name: 'Start the tour again' }).click();
  await page.locator('.tour-step').getByText('1 of 21').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.tour').waitFor({ state: 'detached' });
  assert.equal(await page.locator('dialog.settings[open]').count(), 0, 'the settings close with the tour');
  console.log('ok first start, tour, back, again, escape');

  await app.close();
  ({ app, page } = await start());
  await page.waitForTimeout(700);
  assert.equal(await welcome().count(), 0, 'it comes only once');
  { const { settings } = await call(page, 'bootstrap'); assert.deepEqual([settings.theme, settings.appearance.dark], ['dark', 'graphite'], 'the theme stays'); }
  // Played again, it starts with the greeting as before.
  await call(page, 'saveSettings', { tour: { welcomed: true, again: true } });
  await page.reload();
  await welcome().getByRole('heading', { name: 'Hi, I\'m Cinderpanda' }).waitFor();
  await page.waitForTimeout(400);
  await shot(page, '1-hello');
  await next();
  await welcome().getByRole('heading', { name: 'How should I think?' }).waitFor();
  await welcome().getByRole('button', { name: 'Back' }).click();
  await welcome().getByRole('heading', { name: 'Hi, I\'m Cinderpanda' }).waitFor();
  await call(page, 'saveSettings', { tour: { welcomed: true, again: false } });
  await page.reload();
  await page.locator('.composer').waitFor();
  console.log('ok played again with the greeting');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('dialog.settings').getByRole('button', { name: 'General' }).click();
  await page.waitForTimeout(300);
  await shot(page, '7-settings');
  await page.getByRole('button', { name: 'While Cinderpanda works' }).click();
  await walk('part', 3);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.locator('.tour').waitFor({ state: 'detached' });
  console.log('ok one part of the tour');
} catch (e) { console.error('FAILED', e); await shot(page, 'failed').catch(() => {}); process.exitCode = 1; } finally { await app.close().catch(() => {}); }
