// Drives the real app with a throwaway profile. Usage: node test/e2e/app.mjs <folder for screenshots>
// Uses the real clipboard for relay mode and puts its text back afterwards.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_EXE as electronPath } from '../../scripts/brand.mjs';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
const work = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-notes-')); // not inside the profile, which no tool may touch
writeFileSync(join(work, 'todo.txt'), 'buy milk\ncall Ania\n');

const start = () => _electron.launch({ executablePath: electronPath, args: ['.'], colorScheme: 'no-override', env: { ...process.env, CINDERPANDA_PROFILE: profile } });
// Says why a page ended, if one does.
const launch = async () => { const a = await start(); await a.evaluate(({ app: x }) => { x.on('render-process-gone', (_e, wc, d) => console.log(`page ended: ${d.reason} ${d.exitCode} ${wc.getURL().split('/').at(-1)}`)); x.on('child-process-gone', (_e, d) => console.log(`page ended: ${d.type} ${d.reason} ${d.exitCode}`)); }); a.process().stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (l.startsWith('page ended')) console.log(`    ${l.trim()}`); }); return a; };
let app = await launch();
let page = await app.firstWindow();
const problems = [];
const watch = () => { page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e))); };
watch();
const shot = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, name + '.png') }); console.log('  ok', name); };
const clip = { read: () => app.evaluate(({ clipboard }) => clipboard.readText()), write: (t) => app.evaluate(({ clipboard }, t) => clipboard.writeText(t), t) };
const saved = await clip.read();
const ask = async (t) => { await page.getByLabel('Message Cinderpanda').fill(t); await page.keyboard.press('Enter'); };
const pick = async (name) => { await page.locator('[data-tour=model] .picker-button').click(); await page.getByRole('menuitemradio', { name }).click(); await page.getByRole('button', { name: 'Without a key: paste and copy by hand' }).click(); }; // websites explain the key first
const pose = (name, ms = 60_000) => page.locator(`.perch .pose-${name}`).waitFor({ timeout: ms });
const idle = (ms = 240_000) => page.locator('.send.stop').waitFor({ state: 'detached', timeout: ms });

try {
  await settle(page);
  await page.getByText('What are we working on?').waitFor();
  await page.evaluate(() => window.cinderpanda.call('saveSettings', { theme: 'dark', autoDepth: false }));
  await pose('idle');
  await shot('1-welcome-dark');
  await page.locator('[data-tour=model] .picker-button').click();
  await shot('2-model-menu');
  await page.keyboard.press('Escape');

  // Local model, real tool
  await ask('How much free space do I have on drive C?');
  await page.locator('.send.stop').waitFor();
  await pose('thinking');
  await shot('3-thinking');
  await idle();
  await pose('completed');
  await page.locator('.activity-bar').click();
  await shot('3-local-answer');

  // Relay over three rounds: a read, then a script, then the answer
  await page.keyboard.press('Control+n');
  await pick('DeepSeek');
  await ask('Read my todo list and add "learn Luau" to it');
  await page.getByRole('button', { name: /Copy and open DeepSeek/ }).waitFor();
  await pose('waiting');
  await shot('4-relay-start');
  await page.getByRole('button', { name: /Copy and open DeepSeek/ }).click();
  await page.getByText('Message copied').waitFor();
  const code = (t) => /Reply code: (\w{5})/.exec(t)[1];
  const first = await clip.read();
  assert.match(first, /You are Cinderpanda/);
  await clip.write('something private I copied');
  await page.waitForTimeout(900);
  assert.ok(await page.getByText('Message copied').isVisible(), 'unrelated text is ignored');
  await clip.write(`I'll look at the list first.\n\n\`\`\`\`\n@tool read_file\n@arg path\n${join(work, 'todo.txt')}\n@end\n\`\`\`\`\n\n[cinderpanda:${code(first)}:continue]`);
  await page.locator('.approval').waitFor();
  await shot('5-approval-read');
  await page.getByRole('button', { name: 'Approve once' }).click();
  await page.getByText('Message copied').waitFor(); // the next message was put on the clipboard by itself
  const second = await clip.read();
  assert.match(second, /call Ania/);
  assert.doesNotMatch(second, /You are Cinderpanda/);
  await clip.write(`\`\`\`\`\n@tool edit_file\n@arg path\n${join(work, 'todo.txt')}\n@arg find\ncall Ania\n@arg replace\ncall Ania\nlearn Luau\n@end\n@tool run_powershell\n@arg reason\nCount the items in the list\n@arg script\n$items = Get-Content '${join(work, 'todo.txt')}'\n"$($items.Count) items"\n@end\n\`\`\`\`\n[cinderpanda:${code(second)}:continue]`);
  await page.getByText('Editing todo.txt').last().waitFor();
  await page.locator('.approval').waitFor();
  await shot('6-approval-edit');
  assert.equal(readFileSync(join(work, 'todo.txt'), 'utf8'), 'buy milk\ncall Ania\n', 'nothing is written before approval');
  await page.getByRole('button', { name: 'Approve once' }).click();
  await page.locator('.approval', { hasText: 'Count the items' }).waitFor();
  await shot('7-approval-script');
  await page.getByRole('button', { name: 'Approve once' }).click();
  await page.getByText('Message copied').waitFor();
  const third = await clip.read();
  assert.match(third, /3 items/);
  await clip.write(`Done. **learn Luau** is now on your list, which has 3 items:\n\n1. Buy milk\n2. Call Ania\n3. Learn Luau\n\nYou can check it yourself:\n\n\`\`\`powershell\n# Show the list\nGet-Content "todo.txt" | Select-Object -First 3\n\`\`\`\n\n[cinderpanda:${code(third)}:done]`);
  await page.getByText('is now on your list').waitFor();
  assert.equal(await page.locator('article.reply').count(), 1, 'three rounds, one reply');
  assert.equal(readFileSync(join(work, 'todo.txt'), 'utf8'), 'buy milk\ncall Ania\nlearn Luau\n');
  await page.locator('.activity-bar').click();
  await page.locator('.step-head', { hasText: 'Count the items' }).click();
  await shot('8-relay-finished');

  // Stop, close in the middle, reopen
  await ask('One more thing');
  await page.locator('.relay').waitFor();
  await app.close();
  app = await launch();
  page = await app.firstWindow();
  watch();
  await page.locator('.chat-open', { hasText: 'Read my todo list' }).click();
  await page.getByText('Cinderpanda closed before this was finished.').waitFor();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.locator('.relay').waitFor();
  // Hand the running task from the website to the local model: same reply, same history
  await page.locator('[data-tour=model] .picker-button').click();
  await shot('9-switch-menu');
  await page.getByRole('menuitemradio', { name: /Qwen 3\.5 4B/ }).click();
  await page.locator('.relay').waitFor({ state: 'detached' });
  await idle();
  assert.equal(await page.locator('article.reply').count(), 2);
  await page.locator('.activity-bar').last().click();
  await page.getByText('Qwen 3.5 4B took over from DeepSeek').waitFor();
  await shot('9-switched');
  await ask('Which word did you add to my todo list? Answer with just the words.');
  await page.locator('.send.stop').waitFor();
  await idle();
  assert.match(await page.locator('article.reply').last().innerText(), /luau/i, 'the local model knows what happened through DeepSeek');
  await page.evaluate(() => window.cinderpanda.call('saveSettings', { theme: 'light' }));
  await page.reload(); // settings changed from outside the window
  await page.locator('.chat-open', { hasText: 'Read my todo list' }).click();
  await page.locator('article.reply').first().waitFor();
  await page.locator('.thread').evaluate((e) => { e.scrollTop = 0; });
  await page.waitForTimeout(900);
  await shot('10-light');
  await page.getByPlaceholder('Search chats').fill('drive');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.chat').count(), 1);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await shot('11-general');
  const tab = (name) => page.locator('.settings nav button', { hasText: name }).click();
  await tab('Models');
  await page.locator('.model-row').first().waitFor();
  await shot('12-models');
  await page.locator('.model-row', { hasText: 'MiMo 2.6' }).click();
  await page.getByRole('radio', { name: 'Coding' }).click();
  await shot('13-models-coding');
  await tab('Connections');
  await page.locator('.connection .checks').waitFor();
  await page.waitForTimeout(1500);
  await shot('14-connections');
  await tab('Fonts');
  await page.getByRole('option', { name: 'Literata' }).click();
  await shot('15-fonts-preview');
  assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), /Geist/, 'a preview changes nothing yet');
  await page.getByRole('button', { name: 'Use for interface and messages' }).click();
  await page.locator('.segments', { hasText: 'Interface' }).getByRole('radio', { name: 'Code' }).click();
  await page.waitForTimeout(2500); // the installed fonts arrive
  await shot('16-fonts-code');
  await page.getByRole('option', { name: 'Fira Code' }).click();
  await page.getByRole('button', { name: 'Use Fira Code' }).click();
  await tab('Theme');
  await shot('17-themes');
  await page.locator('.theme-pick', { hasText: 'Midnight' }).click();
  await shot('18-midnight');
  await page.getByRole('button', { name: 'Make a theme' }).click();
  await page.locator('.colors input').nth(2).fill('#203040');
  await page.getByLabel('Theme name').fill('Deep water');
  await shot('19-theme-editor');
  await page.getByRole('button', { name: 'Save and use' }).click();
  await page.keyboard.press('Escape');
  await app.close();
  app = await launch();
  page = await app.firstWindow();
  watch();
  await settle(page);
  await page.getByText('What are we working on?').waitFor();
  await page.waitForTimeout(500);
  const look = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [getComputedStyle(document.body).fontFamily, getComputedStyle(document.body).backgroundColor, s.getPropertyValue('--mono')]; });
  assert.match(look[0], /Literata/); assert.equal(look[1], 'rgb(32, 48, 64)'); assert.match(look[2], /Fira Code/);
  await page.locator('.chat-open', { hasText: 'Read my todo list' }).click();
  await page.locator('article.reply').first().waitFor();
  await page.locator('.thread').evaluate((e) => { e.scrollTop = 0; });
  await page.waitForTimeout(900);
  await shot('20-custom-after-restart');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(430, 760));
  await page.waitForTimeout(400);
  await page.mouse.click(400, 300);
  await shot('21-narrow');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scrolling');
} catch (e) {
  await page.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
  console.error('FAILED', e);
  process.exitCode = 1;
} finally {
  await clip.write(saved).catch(() => {});
  await app.close().catch(() => {});
}
console.log('console problems:', problems.length ? problems : 'none');
