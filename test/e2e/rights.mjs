// The Roblox Studio permissions in the real app: what is shown, and that nothing risky is allowed
// before its warning is accepted. Needs no Studio. Usage: node test/e2e/rights.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-rights-')) } });
const page = await app.firstWindow();
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const shot = async (n) => { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, `${n}.png`) }); };
const rules = () => page.evaluate(async () => (await window.cinderpanda.call('bootstrap')).ok.permissions.rules);
try {
  await settle(page);
  page.setDefaultTimeout(10_000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 900));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('dialog.settings > nav button', { hasText: 'Permissions' }).click();
  const now = page.locator('.rights');
  const group = (name) => now.locator(`.${name} li`).allInnerTexts();
  const row = (name) => page.locator('.ops .field', { hasText: name }).locator('select');
  await now.scrollIntoViewIfNeeded();
  assert.deepEqual(await group('asks'), ['Delete things in the place', 'Make things with Roblox\'s AI', 'Save the place', 'Upload to Roblox and change live games', 'Open and close places', 'Code Cinderpanda can\'t check, plugins and unknown tools']);
  assert.deepEqual(await group('never'), ['Change these permissions or ask Studio for more']);
  await shot('1-now');

  const risk = page.locator('dialog.risky');
  await row('Delete things').selectOption('allow');
  await risk.waitFor();
  const allow = risk.getByRole('button', { name: 'Allow' });
  assert.ok(await allow.isDisabled(), 'the warning has to be accepted first');
  assert.match(await risk.innerText(), /could delete the wrong thing[\s\S]*harmful or unwanted actions/);
  await shot('2-warning');
  await page.keyboard.press('Enter'); // the button in focus is Cancel
  await risk.waitFor({ state: 'detached' });
  assert.equal((await rules())['roblox.delete'], undefined);
  await row('Delete things').selectOption('allow');
  await risk.waitFor();
  await page.keyboard.press('Escape');
  await risk.waitFor({ state: 'detached' });
  assert.ok(await page.locator('dialog.settings').isVisible(), 'Escape closes only the warning');
  assert.equal(await row('Delete things').inputValue(), 'mode');
  assert.equal((await rules())['roblox.delete'], undefined);
  console.log('ok  the warning can be left without allowing anything');

  await row('Delete things').selectOption('allow');
  await risk.locator('input[type=checkbox]').check();
  await allow.click();
  await now.locator('.alone li', { hasText: 'Delete things' }).waitFor();
  assert.equal((await rules())['roblox.delete'], 'allow');
  await row('Save the place').selectOption('allow');
  await risk.waitFor();
  assert.ok(await allow.isDisabled(), 'every permission needs its own yes');
  await risk.getByRole('button', { name: 'Cancel' }).click();
  await row('Insert things').selectOption('off');
  await now.locator('.never li', { hasText: 'Insert things' }).waitFor();
  assert.equal(await risk.count(), 0, 'being stricter needs no warning');
  await shot('3-changed');
  const direct = await page.evaluate(async () => window.cinderpanda.call('savePermissions', { rules: { 'roblox.save': 'allow' } }));
  assert.match(direct.error, /accept the warning/);
  console.log('ok  allowing, forbidding, and the core insists on the warning too');

  await page.evaluate(() => window.cinderpanda.call('saveSettings', { language: 'de' }));
  await page.reload(); // the window reads the language when it starts
  await page.locator('.composer').waitFor();
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  await page.locator('dialog.settings > nav button', { hasText: 'Berechtigungen' }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(700, 760));
  await page.getByText('Was die KI in Studio gerade darf').waitFor();
  await now.scrollIntoViewIfNeeded();
  await shot('4-german-narrow');
  await page.locator('.ops .field', { hasText: 'Den Ort speichern' }).locator('select').selectOption('allow');
  await risk.waitFor();
  const box = await risk.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 700 && box.y >= 0 && box.y + box.height <= 760, 'fits a small window');
  await shot('5-german-warning');
  assert.deepEqual(problems, []);
  console.log('ok  another language, a small window, no errors');
} finally { await app.close(); }
