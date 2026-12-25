// Takes the pictures for the README, in an empty profile with a real model from Ollama. Usage: node scripts/screens.mjs [model] [--market: only the marketplace, needs no model] [--chat: only the first start and the chat]     (build first, writes docs/screens)
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { settle } from '../test/e2e/settle.mjs';
import { APP_EXE } from './brand.mjs';
import { RAW } from '../src/shared/official.ts';

const market = process.argv.includes('--market');
const model = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'qwen3.5:9b';
const out = 'docs/screens';
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-screens-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US', '--force-device-scale-factor=1.5'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_VERIFIED: RAW } });
const page = await app.firstWindow();
const call = (m, p = {}) => page.evaluate(async ([a, b]) => { const r = await window.cinderpanda.call(a, b); if (r.error) throw new Error(r.error); return r.ok; }, [m, p]);
const shot = async (n) => { await page.mouse.move(2, 2); await wait(500); await page.screenshot({ path: join(out, `${n}.png`) }); console.log('ok', n); };
const ask = async (text) => { await page.getByLabel('Message Cinderpanda').fill(text); await page.keyboard.press('Enter'); };
const idle = () => page.locator('.send.stop').waitFor({ state: 'detached', timeout: 90_000 });
let program;
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 760));
  await page.locator('.launch-go').waitFor(); // the very first start
  await wait(900);
  await shot('welcome');
  await settle(page);
  await call('saveSettings', { provider: 'ollama', model, autoDepth: false, depth: 'simple', theme: 'dark', appearance: { ...(await call('bootstrap')).settings.appearance, dark: 'graphite' } });
  await page.reload();
  if (!market) {
  // A model answers differently each time. The picture needs a table with three rows, all of it in view.
  for (let i = 1; ; i++) {
    await ask('Plan a cozy rainy Sunday for me as a small table with three rows: time, plan, mood. Then add a tip of at most eight words.');
    await wait(1500); await idle();
    if (await page.locator('.prose tbody tr').count() === 3 && !(await page.locator('.editor').count()) && await page.locator('.thread').evaluate((e) => e.scrollHeight <= e.clientHeight && !e.innerText.includes('\u2014'))) break;
    if (i === 5) throw new Error('no table after five tries');
    for (const c of (await call('bootstrap')).conversations) await call('remove', { conversationId: c.id });
    await page.reload();
    await page.locator('.composer').waitFor();
  }
  await shot('chat');
  if (process.argv.includes('--chat')) { await app.close(); process.exit(); }

  await page.getByRole('button', { name: 'New chat' }).first().click();
  await ask('Write a small Python script with about 30 lines that keeps a to-do list in a JSON file: add, list and finish. Only show me the code here, save nothing on my PC.');
  await page.locator('.editor').first().waitFor({ timeout: 90_000 });
  await idle(); await shot('code');
  await page.getByRole('button', { name: 'Hide', exact: true }).click(); // the plan gets the whole width

  }
  while (!(await call('market')).listings.some((l) => l.name === 'remote-control')) await new Promise((r) => setTimeout(r, 500)); // it comes from GitHub
  await call('installSkill', { name: 'remote-control' });
  await call('useOwnSkill', { name: 'remote-control', on: true, accepted: true });
  if (!market) {
  const file = join(profile, 'state');
  program = spawn(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', 'test/e2e/workshop.ps1', file], { stdio: 'ignore' });
  await wait(2500);
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await ask('Use Remote Control. In Panda Workshop, add 3 large lamps with home delivery and gift wrap to the shopping list.');
  await page.locator('.approval .plan-steps').waitFor({ timeout: 90_000 });
  await page.locator('.approval').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await shot('remote-plan');
  await page.locator('.send.stop').click(); // nothing is approved here
  await idle();

  }
  await page.locator('[data-tour=settings]').click();
  await page.locator('[data-tour=page-market]').click();
  await page.locator('.market .shop-row', { hasText: 'Remote Control' }).waitFor();
  await shot('marketplace');
  await page.locator('.market .shop-row', { hasText: 'Remote Control' }).click();
  await page.locator('.market .model-details').getByRole('heading', { name: 'Remote Control' }).waitFor();
  await wait(9000); // the preview moves, this is its last part
  await shot('skill');
  await page.keyboard.press('Escape');
  for (const [name, n] of [['permissions', 'permissions'], ['theme', 'themes']]) { await page.locator(`[data-tour=page-${name}]`).click(); await wait(400); await shot(n); }
  await page.keyboard.press('Escape');
} catch (e) { console.error('FAILED', e); await page.screenshot({ path: join(profile, 'failed.png') }).catch(() => {}); console.error(join(profile, 'failed.png')); process.exitCode = 1; } finally { program?.kill(); }

await app.close().catch(() => {});
