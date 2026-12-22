// The browser and pictures with a real local model (qwen3.5:4b in Ollama), in a throwaway profile.
// Usage: node test/e2e/model.mjs <folder for screenshots>. Small models vary, so a failure here can be the model.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
let pressed = 0;
const site = createServer((req, res) => {
  if (req.url === '/pressed') { pressed++; return res.end('ok'); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>Bamboo counter</title><body style="font:20px sans-serif;padding:30px"><h1>Bamboo counter</h1><p id="n">Bamboo: 0</p><button onclick="fetch('/pressed');document.getElementById('n').textContent='Bamboo: 37'">Collect bamboo</button>`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const app = await _electron.launch({ executablePath: electronPath, args: ['.'], env: { ...process.env, CINDERPANDA_PROFILE: mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-')) } });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1500, 900));
const send = async (t) => { await page.getByLabel('Message Cinderpanda').fill(t); await page.keyboard.press('Enter'); await page.locator('.send.stop').waitFor(); };
const finish = async () => {
  const card = page.locator('.approval');
  const asked = [];
  for (const end = Date.now() + 240_000; Date.now() < end;) {
    if (!(await page.locator('.send.stop').count())) return asked;
    if (await card.count()) { asked.push(await card.locator('h3').innerText()); await card.getByRole('button', { name: 'Approve once' }).click(); }
    await page.waitForTimeout(250);
  }
  throw new Error('The model took too long.');
};
const answer = () => page.locator('article.reply').last().locator('.prose').last().innerText();
try {
  await settle(page);
  await page.getByText('What are we working on?').waitFor();
  const png = await page.evaluate(async () => {
    const c = new OffscreenCanvas(500, 300); const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 500, 300); x.fillStyle = '#e02020'; x.beginPath(); x.arc(130, 150, 80, 0, 7); x.fill(); x.fillStyle = '#2040e0'; x.fillRect(290, 70, 160, 160);
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())];
  });
  await page.locator('input[type=file]').setInputFiles({ name: 'shapes.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.locator('.attached .picture img').waitFor();
  await send('Which two shapes are in this picture, and which colours do they have?');
  await finish();
  const a = await answer();
  console.log('vision:', a.replace(/\s+/g, ' '));
  assert.match(a, /red/i); assert.match(a, /circle/i); assert.match(a, /blue/i); assert.match(a, /square|rectangle/i);
  await page.screenshot({ path: join(shots, 'model-vision.png') });

  await page.keyboard.press('Control+n');
  await send(`Open http://127.0.0.1:${site.address().port}/ in your browser, press the button there and tell me how much bamboo it shows afterwards.`);
  const asked = await finish();
  const b = await answer();
  console.log('browser:', b.replace(/\s+/g, ' '), '| asked:', asked.join(', '), '| pressed on the site:', pressed);
  await page.locator('.activity-bar').last().click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(shots, 'model-browser.png') });
  assert.ok(pressed >= 1, 'the button was really pressed');
  assert.match(b, /37/);
} catch (e) { await page.screenshot({ path: join(shots, 'model-failure.png') }).catch(() => {}); console.error('FAILED', e); process.exitCode = 1; } finally { await app.close().catch(() => {}); site.close(); site.closeAllConnections(); }
