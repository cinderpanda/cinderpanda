// Takes the pictures for the README, in an empty profile with a real model from Ollama. Usage: node scripts/screens.mjs [model]     (build first, writes docs/screens)
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { settle } from '../test/e2e/settle.mjs';
import { APP_EXE } from './brand.mjs';

const model = process.argv[2] ?? 'qwen3.5:9b';
const out = 'docs/screens';
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-screens-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US', '--force-device-scale-factor=1.5'], env: { ...process.env, CINDERPANDA_PROFILE: profile } });
const page = await app.firstWindow();
const call = (m, p = {}) => page.evaluate(async ([a, b]) => { const r = await window.cinderpanda.call(a, b); if (r.error) throw new Error(r.error); return r.ok; }, [m, p]);
const shot = async (n) => { await page.mouse.move(2, 2); await wait(500); await page.screenshot({ path: join(out, `${n}.png`) }); console.log('ok', n); };
const ask = async (text) => { await page.getByLabel('Message Cinderpanda').fill(text); await page.keyboard.press('Enter'); };
const idle = () => page.locator('.send.stop').waitFor({ state: 'detached', timeout: 90_000 });
let program;
try {
  await settle(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 760));
  await call('saveSettings', { provider: 'ollama', model, autoDepth: false, depth: 'simple', theme: 'dark', appearance: { ...(await call('bootstrap')).settings.appearance, dark: 'graphite' } });
  await page.reload();
  await ask('Plan a cozy rainy Sunday for me as a small table with four rows: time, plan, mood. Then add one short tip.');
  await wait(1500); await idle(); await shot('chat');

  await page.getByRole('button', { name: 'New chat' }).first().click();
  await ask('Write a small Python script with about 30 lines that keeps a to-do list in a JSON file: add, list and finish. Only show me the code here, save nothing on my PC.');
  await page.locator('.editor').first().waitFor({ timeout: 90_000 });
  await idle(); await shot('code');

  await call('installSkill', { name: 'remote-control' });
  await call('useOwnSkill', { name: 'remote-control', on: true, accepted: true });
  const file = join(profile, 'state');
  program = spawn(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', 'test/e2e/workshop.ps1', file], { stdio: 'ignore' });
  await wait(2500);
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await ask('Use Remote Control. In Panda Workshop, add 3 large lamps with home delivery and gift wrap to the shopping list.');
  await page.locator('.approval .plan-steps').waitFor({ timeout: 90_000 });
  await shot('remote-plan');
  await page.locator('.send.stop').click(); // nothing is approved here
  await idle();

  await page.locator('[data-tour=settings]').click();
  await page.locator('[data-tour=page-market]').click();
  await page.locator('.market .model-details').getByRole('heading', { name: 'Remote Control' }).waitFor();
  await shot('marketplace');
  for (const [name, n] of [['permissions', 'permissions'], ['theme', 'themes']]) { await page.locator(`[data-tour=page-${name}]`).click(); await wait(400); await shot(n); }
  await page.keyboard.press('Escape');
} catch (e) { console.error('FAILED', e); await page.screenshot({ path: join(profile, 'failed.png') }).catch(() => {}); console.error(join(profile, 'failed.png')); process.exitCode = 1; } finally { program?.kill(); }

await app.close().catch(() => {});
