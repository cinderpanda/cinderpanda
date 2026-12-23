// Unverified skills in the real app, with a stand-in for GitHub: warning, errors, listing, installing, removing.
// Usage: node test/e2e/community.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { fakeGitHub } from '../fixtures/fake-github.mjs';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-community-'));
const sample = Object.fromEntries(readdirSync('test/fixtures/market/meeting-notes').map((f) => [f, readFileSync(join('test/fixtures/market/meeting-notes', f))]));
sample['SKILL.md'] = Buffer.from(sample['SKILL.md'].toString('utf8').replace('Cinderpanda tests', 'Ann')); // nobody else may use the name Cinderpanda
const { LICENSE: _none, ...unfinished } = sample;
const repos = { 'ann/notes': { ...sample, 'install.ps1': 'harm' }, 'ann/unfinished': { ...unfinished, 'SKILL.md': sample['SKILL.md'].toString('utf8').replace('version: 1.0.0\n', '') } };
const github = await fakeGitHub(repos);
const start = async () => {
  const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_MARKET: join(profile, 'none'), CINDERPANDA_GITHUB: github.base } });
  const page = await app.firstWindow();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  return { app, page };
};
const problems = [];
let { app, page } = await start();
const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]);
const shot = async (n) => { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${n}.png`) }); };
const call = async (method, params = {}) => { const r = await page.evaluate(([m, p]) => window.cinderpanda.call(m, p), [method, params]); if (r.error) throw new Error(JSON.stringify(r.error)); return r.ok; };
const market = async () => { await page.locator('[data-tour=settings]').click(); await page.locator('[data-tour=page-market]').click(); await page.locator('.market').waitFor(); };
const tab = (n) => page.locator('.market .chips button').nth(n).click();
const dialog = () => page.locator('dialog.critical');
const row = () => page.locator('.market .shop-row').first();
const back = () => page.locator('.settings.full .settings-page > header .quiet').click();
const details = () => page.locator('.market .model-details');
const cut = (root) => page.evaluate((r) => { const a = document.querySelector(r); return [a, ...a.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && !e.closest('svg') && e.tagName !== 'INPUT').map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 50)}`); }, root);
try {
  await settle(page);
  page.setDefaultTimeout(10_000);
  await size(1280, 900);
  await market();
  assert.equal(await page.locator('.unverified-banner').count(), 0);
  await tab(1);
  await page.locator('.market-compare').waitFor();
  await shot('1-compare');
  await page.getByRole('button', { name: 'Add from GitHub' }).click();
  const go = dialog().getByRole('button', { name: 'Load and check' });
  const link = dialog().locator('.market-link input');
  await link.fill('https://github.com/ann/unfinished');
  assert.equal(await go.isDisabled(), true, 'nothing goes on without the tick');
  await link.press('Enter');
  await page.waitForTimeout(200);
  assert.equal(github.asked.length, 0);
  await shot('2-warning');
  await dialog().getByRole('checkbox').check();
  await go.click();
  await dialog().getByText('LICENSE is missing or empty.').waitFor();
  await dialog().getByText('version in SKILL.md is missing or not three numbers such as 1.0.0.').waitFor();
  await shot('3-problems');
  await link.fill('https://evil.test/x');
  await go.click();
  await dialog().getByText('Only links that start with https://github.com/ work here.').waitFor();
  assert.equal((await call('market')).unverified.length, 0);
  console.log('ok  no way past the warning, and each problem is named');

  await link.fill('https://github.com/ann/notes');
  await go.click();
  await details().locator('.unverified-banner').waitFor();
  const text = await details().innerText();
  for (const x of ['UNVERIFIED', 'USE AT YOUR OWN RISK', 'https://github.com/ann/notes', 'Never make one up', 'did not load: 1', 'Create and change files']) assert.ok(text.includes(x), x);
  assert.ok(!/Verified by Cinderpanda|exactly the files that were reviewed/.test(text), 'it never looks reviewed');
  assert.ok(await details().evaluate((d) => d.firstElementChild.classList.contains('unverified-banner')), 'the banner comes first');
  await shot('4-listing');
  await back();
  await tab(0);
  assert.equal(await page.locator('.market .shop-row').count(), 0, 'not among the verified ones');
  await tab(1);
  await row().click();
  await details().getByRole('button', { name: 'Install at your own risk' }).click();
  const install = dialog().getByRole('button', { name: 'Install anyway' });
  assert.equal(await install.isDisabled(), true);
  assert.equal(await dialog().getByRole('button', { name: 'Cancel' }).evaluate((b) => b === document.activeElement), true);
  await shot('5-install');
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });
  assert.equal(existsSync(join(profile, 'skills', 'meeting-notes')), false);
  await details().getByRole('button', { name: 'Install at your own risk' }).click();
  await dialog().getByRole('checkbox').check();
  await install.click();
  const use = details().getByRole('switch', { name: 'Use this skill' });
  await use.waitFor();
  assert.equal(await use.isChecked(), false);
  assert.ok(!existsSync(join(profile, 'skills', 'meeting-notes', 'install.ps1')));
  await back();
  await page.locator('[data-tour=page-connections]').click();
  await page.locator('.skills li', { hasText: 'meeting-notes' }).getByText('Unverified, from https://github.com/ann/notes').waitFor();
  console.log('ok  listed apart, installed only after a second warning, and still off');

  await app.close();
  ({ app, page } = await start());
  page.setDefaultTimeout(10_000);
  await page.locator('.composer').waitFor();
  await size(1280, 900);
  await market();
  await tab(1);
  await row().click();
  await details().locator('.unverified-banner').waitFor();
  assert.equal(await details().getByRole('button', { name: 'Remove', exact: true }).count(), 1);
  console.log('ok  after a restart an installed one still carries the warning');

  await call('removeUnverified', { id: 'installed:meeting-notes' });
  assert.ok((await call('checkRepo', { url: 'https://github.com/ann/notes', accepted: true })).id);
  const words = Object.fromEntries(readdirSync('src/ui/i18n').filter((f) => /^[a-z]{2}\.json$/.test(f)).map((f) => [f.slice(0, 2), JSON.parse(readFileSync(join('src/ui/i18n', f), 'utf8'))]));
  for (const id of Object.keys(words)) {
    await size(1280, 900);
    await call('saveSettings', { language: id });
    await page.reload();
    await market();
    await tab(1);
    await row().waitFor();
    await page.locator('.market-more summary').click();
    for (const w of [1280, 900, 700]) {
      await size(w, 860);
      await page.waitForTimeout(120);
      assert.deepEqual(await cut('.market'), [], `${id}, ${w} wide`);
      if (id === 'de' && w === 900) await shot('6-german');
      await row().click();
      await details().getByText(words[id].UNVERIFIED, { exact: true }).waitFor();
      assert.deepEqual(await cut('.market'), [], `${id}, page, ${w} wide`);
      await back();
    }
    await page.locator('.market-add').click();
    await dialog().waitFor();
    assert.deepEqual(await cut('dialog.critical'), [], `${id}, warning`);
    if (id === 'pl') await shot('7-polish-warning');
    await page.keyboard.press('Escape');
  }
  assert.deepEqual(problems, []);
  console.log('ok  all 11 languages, three widths, nothing cut off');
} finally { await app.close(); github.close(); }
