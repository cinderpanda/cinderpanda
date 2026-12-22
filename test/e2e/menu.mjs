// The model menu must be fully visible wherever the message box is. Usage: node test/e2e/menu.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const app = await _electron.launch({ executablePath: electronPath, args: ['.'], env: { ...process.env, CINDERPANDA_PROFILE: mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-')) } });
const page = await app.firstWindow();
const button = page.locator('[data-tour=model] .picker-button');
async function check(name, w, h) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  await page.waitForTimeout(400);
  if (await page.locator('.scrim').isVisible()) await page.mouse.click(w - 10, h / 2);
  await page.waitForTimeout(300);
  await button.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, `menu-${name}.png`) });
  const r = await page.evaluate(() => {
    const m = document.querySelector('.menu').getBoundingClientRect(); const main = document.querySelector('main').getBoundingClientRect(); const b = document.querySelector('[data-tour=model] .picker-button').getBoundingClientRect();
    const seen = [...document.querySelectorAll('.menu-foot button, .menu [aria-checked=true][role=menuitemradio]')].every((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
    return { top: m.top, bottom: m.bottom, left: m.left, right: m.right, height: m.height, main: main.right, window: innerHeight, covers: m.top < b.bottom && m.bottom > b.top, seen };
  });
  console.log(' ', name, JSON.stringify(r));
  assert.ok(r.top >= 0 && r.bottom <= r.window && r.left >= 0 && r.right <= r.main + 1, `${name}: inside the chat area`);
  assert.ok(!r.covers && r.seen && r.height > 150, `${name}: the chosen model and "All models" are visible`);
  await page.keyboard.press('Escape');
  await page.locator('.menu').waitFor({ state: 'detached' });
}
try {
  await settle(page);
  await page.getByText('What are we working on?').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-tour=model] .picker-button').textContent.length > 3);
  for (const [w, h] of [[1280, 820], [1000, 650], [1280, 560], [1900, 1000], [430, 760]]) await check(`start-${w}x${h}`, w, h);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 820));
  await page.getByRole('button', { name: "Open Cinderpanda's browser" }).click();
  await check('start-with-browser', 1280, 820);
  await page.getByRole('button', { name: 'Hide the browser' }).click();
  await button.click();
  await page.getByRole('menuitemradio', { name: 'DeepSeek' }).click();
  await page.getByRole('button', { name: 'Without a key: paste and copy by hand' }).click();
  assert.match(await button.innerText(), /DeepSeek/);
  await page.getByLabel('Message Cinderpanda').fill('Hello');
  await page.keyboard.press('Enter');
  await page.locator('.relay').waitFor();
  for (const [w, h] of [[1280, 820], [1000, 560]]) await check(`running-task-${w}x${h}`, w, h);
  await button.click();
  await page.mouse.click(700, 60);
  await page.locator('.menu').waitFor({ state: 'detached' });
  console.log('  ok');
} catch (e) { console.error('FAILED', e); process.exitCode = 1; } finally { await app.close().catch(() => {}); }
