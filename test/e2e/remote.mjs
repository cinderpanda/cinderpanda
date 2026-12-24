// Remote Control in the real app, on the real screen: the listing, the warning, one yes for a whole
// plan, the cursor with the name of the AI, risky steps, stopping, and Cinderpanda's own window.
// It clicks only in a small window of its own (target.ps1). Leave mouse and keyboard alone for a
// minute, because that window comes to the front. A stand-in plays the model.
// Usage: node test/e2e/remote.mjs <folder for screenshots>     (build first)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { WindowsHands } from '../../src/core/remote/hands.ts';
import { APP_EXE } from '../../scripts/brand.mjs';
import { RAW } from '../../src/shared/official.ts';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
const asked = [];
const replies = []; // what the stand-in says next: pieces of text, or tool calls
const model = (name, vision) => ({ name, model: name, digest: name, size: 5e9, details: { parameter_size: '8B', quantization_level: 'Q4' }, vision });
const MODELS = [model('alpha:8b', true), model('beta:120b', false)];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', async () => {
    const json = (x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
    if (req.url === '/api/tags') return json({ models: MODELS });
    if (req.url === '/api/version') return json({ version: '99.0.0' });
    if (req.url === '/api/ps') return json({ models: MODELS });
    if (req.url === '/api/show') { const m = MODELS.find((x) => x.name === JSON.parse(body).model); return json({ capabilities: ['completion', 'tools', ...(m.vision ? ['vision'] : [])], model_info: { 'x.context_length': 32768 } }); }
    if (req.url !== '/api/chat') return json({});
    const r = JSON.parse(body);
    asked.push(r);
    // The engine asks whether every part was done. That is not a turn of its own here.
    const next = /single word CHECKED/.test(r.messages.at(-1).content) ? { text: ['CHECKED'] } : replies.shift() ?? { text: ['Fine.'] };
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    const say = (message, more = {}) => res.write(`${JSON.stringify({ model: r.model, message: { role: 'assistant', content: '', ...message }, done: false, ...more })}\n`);
    for (const t of next.text ?? []) { say({ content: t }); await new Promise((ok) => setTimeout(ok, next.ms ?? 5)); }
    if (next.calls) say({ tool_calls: next.calls.map(([name, args]) => ({ function: { name, arguments: args } })) });
    res.end(`${JSON.stringify({ model: r.model, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: 5, prompt_eval_count: 5 })}\n`);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const start = async () => {
  const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_VERIFIED: RAW, CINDERPANDA_OLLAMA: `http://127.0.0.1:${server.address().port}` } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  page.on('console', (m) => { if (m.type() === 'error') { console.error('CONSOLE', m.text()); process.exitCode = 1; } });
  page.setDefaultTimeout(15_000);
  await page.waitForFunction(() => !!window.cinderpanda);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 820));
  return { app, page };
};
let { app, page } = await start();
const shot = async (n) => { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, `remote-${n}.png`) }); };
const idle = () => page.locator('.send.stop').waitFor({ state: 'detached', timeout: 60_000 });
const call = (method, params) => page.evaluate(async ([m, p]) => { const r = await window.cinderpanda.call(m, p); if (r.error) throw new Error(r.error); return r.ok; }, [method, params]);
const until = async (ok, what) => { for (let i = 0; i < 200; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`waited too long: ${what}`); };
const box = () => page.getByLabel('Message Cinderpanda');
const showing = () => app.evaluate(() => globalThis.cinderpandaRemote.showing);
const W = 'Panda Test Window';
const log = join(profile, 'target.log');
const POWERSHELL = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const said = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
// Only the corner with the test window, never the rest of the user's screen.
const corner = (n) => execFileSync(POWERSHELL, ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $b = New-Object Drawing.Bitmap 500, 350; [Drawing.Graphics]::FromImage($b).CopyFromScreen(70, 310, 0, 0, $b.Size); $b.Save('${join(shots, `remote-${n}.png`)}')`]);
const target = spawn(POWERSHELL, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', 'test/e2e/target.ps1', log], { windowsHide: false, stdio: 'ignore' });
const plan = (goal, ...steps) => ({ calls: [['control_pc', { goal, steps }]] });
const ask = async (text) => { await box().fill(text); await page.keyboard.press('Enter'); };
const card = page.locator('.approval');
const hands = new WindowsHands();

try {
  await settle(page);
  await call('saveSettings', { provider: 'ollama', model: 'alpha:8b', autoDepth: false, depth: 'simple' });
  await page.reload();

  // The listing, and the warning before the skill can be used.
  await page.locator('[data-tour=settings]').click();
  await page.locator('[data-tour=page-market]').click();
  await page.locator('.market .shop-row', { hasText: 'Remote Control' }).click({ timeout: 20_000 }); // it comes from GitHub
  const details = page.locator('.market .model-details');
  await details.getByRole('heading', { name: 'Remote Control' }).waitFor();
  assert.equal(await details.locator('.model-by .mark').getAttribute('title'), 'Verified');
  for (const x of ['by Cinderpanda Team', 'Free ($0.00)', 'System / Productivity', 'Control windows, mouse and keyboard']) assert.ok((await details.innerText()).includes(x), x);
  await shot('1-listing');
  await details.getByRole('button', { name: 'Install', exact: true }).click();
  const use = details.getByRole('switch', { name: 'Use this skill' });
  await use.click();
  await page.getByText('Let the AI control your PC?').waitFor();
  await shot('2-warning');
  await page.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await use.isChecked(), false);
  await assert.rejects(call('useOwnSkill', { name: 'remote-control', on: true }), /Read the warning/);
  await use.click();
  await page.getByRole('button', { name: 'Yes, switch it on' }).click();
  await until(() => use.isChecked(), 'the skill is on');
  await page.keyboard.press('Escape'); // back to the list
  await page.locator('.market .shop-row', { hasText: 'Remote Control' }).waitFor();
  await page.keyboard.press('Escape');
  await page.reload();
  console.log('ok  the listing, and no control before the warning was accepted');

  // One approval for a whole plan, done in the real window.
  await until(() => said().includes('open'), 'the test window');
  replies.push({ calls: [['look_at_pc', { window: W }]] }, plan('Say hello in the test window', { do: 'type', window: W, on: 'Your name', text: 'Panda' }, { do: 'click', on: 'Say hello' }, { do: 'click', on: 'Dark mode' }, { do: 'click', on: 'Twin', which: 2 }), { text: ['All done.'] });
  await ask('Remote control: say hello in the test window');
  await card.waitFor();
  assert.deepEqual(await card.locator('.plan-steps li').allInnerTexts(), [`In ${W}, type into "Your name": Panda`, `Click "Say hello" in ${W}`, `Click "Dark mode" in ${W}`, `Click "Twin" (2) in ${W}`]);
  assert.deepEqual(said(), ['open'], 'nothing before the yes');
  await shot('3-plan');
  await card.getByRole('button', { name: 'Approve this plan' }).click();
  await until(showing, 'the cursor');
  const views = await app.evaluate(async () => {
    const r = globalThis.cinderpandaRemote; await new Promise((ok) => setTimeout(ok, 700));
    const read = (w, code) => w.webContents.executeJavaScript(code);
    return { name: await read(r.cursor, "document.getElementById('name').textContent"), who: await read(r.bar, "document.getElementById('who').textContent"), step: await read(r.bar, "document.getElementById('step').textContent"), stop: await read(r.bar, "document.getElementById('stop').textContent"), bar: (await r.bar.webContents.capturePage()).toPNG().toString('base64'), focus: r.bar.isFocused() || r.cursor.isFocused() };
  });
  writeFileSync(join(shots, 'remote-4-bar.png'), Buffer.from(views.bar, 'base64'));
  corner('5-cursor');
  assert.match(views.name, /alpha/i); assert.match(views.who, /alpha.* is controlling this PC/i); assert.match(views.step, /^Step \d of 4/); assert.equal(views.stop, 'Stop'); assert.equal(views.focus, false);
  await page.getByText('All done.', { exact: true }).waitFor();
  await idle();
  assert.deepEqual(said(), ['open', 'hello Panda', 'dark True', 'twin 2']);
  assert.equal(await showing(), false, 'the cursor is gone');
  const told = asked.at(-1).messages.findLast((m) => m.role === 'tool').content;
  assert.ok(told.includes('4. done') && told.includes('text "Hello Panda"') && !told.includes('hunter2'), told);
  console.log('ok  one yes for the whole plan, with the cursor and the name of the AI on the screen');

  // A risky button asks even when plans run by themselves. The model can't hide it behind a part of its name.
  replies.push(plan('Look around', { do: 'click', window: W, on: 'Twin', which: 1 }), plan('Tidy up', { do: 'click', window: W, on: 'everything' }), { text: ['Not done.'] });
  await ask('Now tidy up');
  await card.waitFor();
  await card.getByText('Don\'t ask again in this conversation, except for risky steps').click();
  await card.filter({ hasText: 'Delete everything' }).waitFor();
  assert.ok((await card.innerText()).includes('often can\'t be taken back') && !(await card.innerText()).includes('Don\'t ask again'));
  await shot('6-risky');
  await card.getByRole('button', { name: 'Reject' }).click();
  await page.getByText('Not done.', { exact: true }).waitFor(); await idle();
  assert.ok(!said().includes('deleted'));
  console.log('ok  a risky button always asks, whatever was allowed before');

  // Ctrl+Alt+Esc and the Stop button end it at once. No approval is needed now, because of the choice above.
  const many = Array.from({ length: 12 }, () => ({ do: 'click', window: W, on: 'Twin', which: 1 }));
  for (const [how, stop] of [
    ['Ctrl+Alt+Esc', () => hands.ask('media', { keys: [0x11, 0x12, 0x1b] })],
    ['the Stop button', () => app.evaluate(() => globalThis.cinderpandaRemote.bar.webContents.executeJavaScript("document.getElementById('stop').click()"))],
  ]) {
    const before = said().length;
    replies.length = 0; replies.push(plan('Press many times', ...many));
    await ask(`Press many times, ${how}`);
    await until(() => said().length > before + 1, 'it presses');
    await stop();
    await until(async () => !(await showing()), 'the cursor is gone');
    await idle();
    const then = said().length;
    await page.waitForTimeout(1500);
    assert.equal(said().length, then, 'nothing after the stop');
    assert.ok(then - before < 12, `${then - before} of 12`);
    console.log(`ok  ${how} stops it after ${then - before} of 12 clicks`);
  }

  // Cinderpanda's own window is out of reach.
  await call('savePermissions', { rules: { 'remote.control': 'allow' }, accepted: ['remote.control'] });
  replies.length = 0; replies.push(plan('Open the settings', { do: 'click', window: 'Cinderpanda (Cinderpanda)', on: 'Settings' }), { text: ['It was refused.'] });
  await ask('Open your settings');
  await page.getByText('It was refused.', { exact: true }).waitFor(); await idle();
  assert.match(asked.at(-1).messages.findLast((m) => m.role === 'tool').content, /blocked[\s\S]*never controls its own window/);
  await shot('7-own-window');
  console.log('ok  Cinderpanda never controls its own window');
} catch (e) { console.error('FAILED', e); await shot('failed').catch(() => {}); process.exitCode = 1; } finally {
  hands.end(); target.kill(); await app.close().catch(() => {}); server.close();
}
