// Pawsteps in the real app, on the real screen: it asks before it reads the window, points at the real
// button, notices the user's click, a filled-in field and Next, and stops. The "user" here is a test that
// clicks in a small window of its own (target.ps1). Leave mouse and keyboard alone for half a minute.
// A stand-in plays the model.
// Usage: node test/e2e/pawsteps.mjs <folder for screenshots>     (build first)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { WindowsHands } from '../../src/core/remote/hands.ts';
import { APP_EXE } from '../../scripts/brand.mjs';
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

mkdirSync(join(profile, 'skills', 'show-me'), { recursive: true });
writeFileSync(join(profile, 'skills', 'show-me', 'SKILL.md'), '---\nname: show-me\ndescription: Show the next step\nconnection: pawsteps\ntriggers: show me\n---\nLook at the window, then show one step at a time.\n');
const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_VERIFIED: '', CINDERPANDA_OLLAMA: `http://127.0.0.1:${server.address().port}` } });
const page = await app.firstWindow();
page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
page.setDefaultTimeout(15_000);
const call = (method, params) => page.evaluate(async ([m, p]) => { const r = await window.cinderpanda.call(m, p); if (r.error) throw new Error(JSON.stringify(r.error)); return r.ok; }, [method, params]);
const until = async (ok, what) => { for (let i = 0; i < 160; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`waited too long: ${what}`); };
const W = 'Panda Test Window';
const P = 'Panda Painted Window';
let painted;
const log = join(profile, 'target.log');
const POWERSHELL = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const said = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
const target = spawn(POWERSHELL, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', 'test/e2e/target.ps1', log], { windowsHide: false, stdio: 'ignore' });
const corner = (n) => execFileSync(POWERSHELL, ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $b = New-Object Drawing.Bitmap 620, 460; [Drawing.Graphics]::FromImage($b).CopyFromScreen(${n === '4-painted' ? 610 : 70}, 310, 0, 0, $b.Size); $b.Save('${join(shots, `pawsteps-${n}.png`)}')`]);
const ask = async (text) => { await page.getByLabel('Message Cinderpanda').fill(text); await page.keyboard.press('Enter'); };
const next = (say, on, more = {}) => ({ calls: [['show_next_step', { say, on, because: 'asked_for_every_step', ...more }]] });
const told = () => asked.at(-1).messages.findLast((m) => m.role === 'tool').content;
const card = page.locator('.approval');
const view = () => app.evaluate(async () => {
  const g = globalThis.cinderpandaGuide; if (!g.showing) return undefined;
  const read = (w, code) => w.webContents.executeJavaScript(code);
  return { step: await read(g.card, "document.getElementById('step').textContent"), who: await read(g.card, "document.getElementById('who').textContent"), wait: await read(g.card, "document.getElementById('card').className"),
    on: await read(g.pointer, "document.getElementById('all').className"), frame: await read(g.pointer, "JSON.stringify(document.getElementById('frame').getBoundingClientRect())"), focus: g.card.isFocused(), picture: (await g.card.webContents.capturePage()).toPNG().toString('base64') };
});
const showing = async (text) => { let v; await until(async () => { v = await view(); return v?.step === text && v.on === 'on'; }, text); return v; };
const press = (id) => app.evaluate((_, id) => globalThis.cinderpandaGuide.card.webContents.executeJavaScript(`document.getElementById('${id}').click()`).catch(() => {}), id);
const hands = new WindowsHands();
const ref = async (on) => { const w = (await hands.ask('windows')).find((x) => x.title === W); return { id: w.id, ref: (await hands.ask('find', { id: w.id, on })).found[0].ref }; };
// Clicks as a person does: the button stays down for a moment, and the mouse stays where it is.
const HUMAN = `param($x, $y) Add-Type 'using System;using System.Runtime.InteropServices;public class G{[DllImport("user32")]public static extern bool SetProcessDPIAware();[DllImport("user32")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32")]public static extern void mouse_event(uint f,int x,int y,uint d,IntPtr e);}'; [void][G]::SetProcessDPIAware(); [void][G]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 80; [G]::mouse_event(2,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 70; [G]::mouse_event(4,0,0,0,[IntPtr]::Zero)`;
const clickAt = async (where) => { const p = await hands.ask('aim', where); execFileSync(POWERSHELL, ['-NoProfile', '-Command', `& { ${HUMAN} } ${p.x} ${p.y}`]); };
const click = async (on) => clickAt(await ref(on));

try {
  await settle(page);
  await call('saveSettings', { provider: 'ollama', model: 'alpha:8b', autoDepth: false, depth: 'none' });
  await call('useOwnSkill', { name: 'show-me', on: true });
  await page.reload();
  await until(() => said().includes('open'), 'the test window');

  // Before anything is read, the user is asked. Then the real button gets the frame.
  replies.push({ calls: [['look_at_window', { window: W }]] }, next('Click "Say hello".', 'Say hello', { window: W }), next('Type your name.', 'Your name', { window: W }), next('Press F5.', undefined, { window: W }), { text: ['That was all.'] });
  await ask('Show me how this works');
  await card.waitFor();
  const words = await card.innerText();
  assert.ok(words.includes(W) && words.includes('leave your PC') && asked.at(-1).messages.every((m) => m.role !== 'tool'), words);
  await page.screenshot({ path: join(shots, 'pawsteps-1-ask.png') });
  await card.getByText('Don\'t ask again in this conversation').click();
  const v = await showing('Click "Say hello".');
  writeFileSync(join(shots, 'pawsteps-2-card.png'), Buffer.from(v.picture, 'base64'));
  assert.match(v.who, /alpha.* shows you the next step/i);
  assert.equal(v.focus, false);
  const first = told();
  assert.ok(first.includes('Say hello') && first.includes('(password, never read)') && !first.includes('hunter2') && first.length < 1200, first);
  await new Promise((r) => setTimeout(r, 500));
  corner('3-frame');
  const spot = await hands.ask('aim', await ref('Say hello'));
  const f = JSON.parse(v.frame);
  const inside = await app.evaluate(({ screen }, [p, f]) => { const g = globalThis.cinderpandaGuide.pointer.getBounds(), d = screen.screenToDipPoint(p); return d.x > g.x + f.x && d.x < g.x + f.x + f.width && d.y > g.y + f.y && d.y < g.y + f.y + f.height; }, [spot, f]);
  assert.ok(inside, 'the frame is around the real button');
  assert.deepEqual(said(), ['open'], 'the app clicked nothing itself');
  console.log('ok  asks first, reads no password, and frames the real button');

  await click('Twin'); // another button is not the step
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await view()).step, 'Click "Say hello".');
  await click('Say hello');
  await showing('Type your name.');
  assert.match(told(), /Done: the user clicked "Say hello"[\s\S]*Hello/);
  assert.ok(told().length < 700, `only what changed: ${told()}`);
  const field = await ref('Your name');
  await clickAt(field);
  await hands.ask('type', { id: field.id, text: 'Panda', field: 'Your name' });
  await until(async () => (await view())?.step === 'Press F5.', 'the step without a button');
  assert.match(told(), /changed "Your name"[\s\S]*Panda/);
  assert.equal((await view()).on, '');
  await press('next');
  await page.getByText('That was all.', { exact: true }).waitFor();
  assert.match(told(), /The user pressed Next/);
  await until(async () => !(await view()), 'the card is gone at the end');
  console.log('ok  notices the click, the filled-in field and Next, and tells only what changed');

  // Wrong names never reach the screen. Stop ends it.
  replies.push(next('Click "Nowhere".', 'Nowhere', { window: W }), next('Click "Twin".', 'Twin', { window: W }), next('Click the second "Twin".', 'Twin', { window: W, which: 2 }), { text: ['Not reached.'] });
  await ask('Show me more');
  await showing('Click the second "Twin".');
  const errors = asked.at(-1).messages.filter((m) => m.role === 'tool').map((m) => m.content).slice(-2);
  assert.match(errors[0], /There is no "Nowhere"/); assert.match(errors[1], /is there 2 times/);
  await press('stop');
  await until(async () => !(await view()), 'stopped');
  await page.locator('.send.stop').waitFor({ state: 'detached' });
  assert.equal(await page.getByText('Not reached.').count(), 0);
  console.log('ok  a wrong name is not shown, and Stop stops');

  // A window that tells Windows nothing: its words are read from the screen. The model only describes the place at first.
  painted = spawn(POWERSHELL, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', 'test/e2e/painted.ps1', log], { windowsHide: false, stdio: 'ignore' });
  await until(() => said().includes('painted'), 'the painted window');
  replies.length = 0; // the one that Stop kept from being said
  replies.push({ calls: [['look_at_window', { window: P }]] }, { text: ['It is in the middle.'] }, next('Click "Rotate picture".', 'Rotate picture', { window: 'not there', because: 'asked' }), { text: ['It turned.'] });
  await ask('Show me where to click');
  await showing('Click "Rotate picture".');
  corner('4-painted');
  const seen = asked.at(-1).messages.findLast((m) => m.role === 'tool' && /Read from the screen/.test(m.content))?.content;
  assert.ok(seen?.includes('Rotate picture') && seen.includes('Open settings') && !seen.includes('Say hello'), seen);
  await clickAt({ id: (await hands.ask('windows')).find((x) => x.title === P).id });
  await page.getByText('It turned.', { exact: true }).waitFor();
  assert.ok(said().includes('clicked'));
  assert.match(told(), /clicked on or next to "Rotate picture"[\s\S]*Turned around/);
  assert.deepEqual(readdirSync(tmpdir()).filter((f) => /^cinderpanda-.*\.png$/.test(f)), [], 'no picture is left behind');
  console.log('ok  reads and points in a window that only paints its words, and leaves no picture behind');
} catch (e) { console.error('FAILED', e, asked.at(-1)?.messages.slice(-3)); await page.screenshot({ path: join(shots, 'pawsteps-failed.png') }).catch(() => {}); process.exitCode = 1; } finally { hands.end(); target.kill(); painted?.kill(); await app.close().catch(() => {}); server.close(); }
