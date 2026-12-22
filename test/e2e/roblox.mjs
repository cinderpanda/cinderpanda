// Needs Roblox Studio open with a practice place that has ServerScriptService.Greeter, and nothing else open in Studio.
// Usage: node test/e2e/roblox.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const shots = process.argv[2];
const app = await _electron.launch({ executablePath: electronPath, args: ['.'], colorScheme: 'no-override', env: { ...process.env, CINDERPANDA_PROFILE: mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-')) } });
const page = await app.firstWindow();
const poses = new Set();
const watch = setInterval(() => { page.locator('.perch svg').getAttribute('class', { timeout: 500 }).then((c) => poses.add(/pose-(\w+)/.exec(c)[1]), () => {}); }, 150);
const shot = (n) => page.screenshot({ path: join(shots, n + '.png') });
const ask = async (t) => { await page.getByLabel('Message Cinderpanda').fill(t); await page.keyboard.press('Enter'); await page.locator('.send.stop').waitFor(); };
const finish = async (allow) => {
  for (;;) {
    const r = await Promise.race([page.locator('.send.stop').waitFor({ state: 'detached', timeout: 240_000 }).then(() => 'done'), page.locator('.approval button.primary:enabled').waitFor({ timeout: 240_000 }).then(() => 'ask')]);
    if (r === 'done') return;
    console.log('  approval:', (await page.locator('.approval').innerText()).replace(/\s+/g, ' ').slice(0, 260));
    await shot('r-approval');
    await page.locator('.approval').getByRole('button', { name: allow ? 'Approve once' : 'Reject' }).click();
    await page.waitForTimeout(500);
  }
};
const last = () => page.locator('article.reply').last();
try {
  await settle(page);
  const { connections } = await page.evaluate(() => window.cinderpanda.call('connections', { retry: true })).then((r) => r.ok);
  assert.equal(connections[0].places.length, 1);
  assert.match(connections[0].places[0].name, /practice/i, 'only a practice place may be open');
  for (const q of ['are you able to connect with roblox studio?', 'What does the Greeter script in ServerScriptService do? Read it first.', 'Change the message in the Greeter script to "Welcome to my game"']) {
    await ask(q); await finish(true);
    console.log('\n>', q, '\n', (await last().locator('.prose').allInnerTexts()).join('\n'));
    await last().locator('.activity-bar').click().catch(() => {});
    console.log('  steps:', await last().locator('.step-title').allInnerTexts());
  }
  await shot('r-chat');
  console.log('poses seen:', [...poses].join(', '));
} finally { clearInterval(watch); await app.close(); }
