// The code workspace, switching models, combined screenshots, words that fade in and the place of the
// panda, in the real app with a throwaway profile and a stand-in for Ollama on this PC.
// Usage: node test/e2e/workspace.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_EXE as electronPath } from '../../scripts/brand.mjs';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-code-'));
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
const disk = join(work, 'door.lua');
writeFileSync(disk, 'local open = false\n');

const CODE = ['-- respawn.lua', 'local Players = game:GetService("Players")', '', ...Array.from({ length: 34 }, (_, i) => `local point${i} = Vector3.new(${i}, 5, 0) -- place ${i}`), '', 'print("ready")'].join('\n');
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
    const next = replies.shift() ?? { text: ['Fine.'] };
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    const say = (message, more = {}) => res.write(`${JSON.stringify({ model: r.model, message: { role: 'assistant', content: '', ...message }, done: false, ...more })}\n`);
    for (const t of next.text ?? []) { say({ content: t }); await new Promise((ok) => setTimeout(ok, next.ms ?? 5)); }
    if (next.calls) say({ tool_calls: next.calls.map(([name, args]) => ({ function: { name, arguments: args } })) });
    res.end(`${JSON.stringify({ model: r.model, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: 5, prompt_eval_count: 5 })}\n`);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_OLLAMA: `http://127.0.0.1:${server.address().port}` } });
const page = await app.firstWindow();
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
const shot = async (n) => { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${n}.png`) }); };
const ok = (n) => console.log('  ok', n);
const ask = async (t) => { const n = asked.length; await page.getByLabel('Message Cinderpanda').fill(t); await page.keyboard.press('Enter'); await until('the model was asked', () => asked.length > n); };
const idle = () => page.locator('.send.stop').waitFor({ state: 'detached', timeout: 60_000 });
const files = () => page.evaluate(async () => { const [c] = (await window.cinderpanda.call('conversations', {})).ok; return (await window.cinderpanda.call('files', { conversationId: c.id })).ok; });
const pick = async (name) => { await page.locator('[data-tour=model] .picker-button').click(); await page.getByRole('menuitemradio', { name }).click(); };
const until = async (what, fn) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await page.waitForTimeout(100); } throw new Error(`Never happened: ${what}`); };

try {
  await settle(page);
  await size(1500, 900);
  await page.evaluate(() => window.cinderpanda.call('saveSettings', { provider: 'ollama', model: 'alpha:8b', theme: 'dark' }));
  await page.reload();
  await page.locator('.composer').waitFor();

  // ---- code goes into the workspace, words fade in ----
  const words = 'Here is the script. It keeps a list of places and puts each player on a random one after a respawn, so nobody starts inside somebody else.'.split(/(?<= )/);
  const code = `\n\n\`\`\`lua\n${CODE}\n\`\`\`\n\n`;
  replies.push({ text: [...words, ...code.match(/[^]{1,40}/g), ...'- **First**, put it into ServerScriptService.\n- Then `press` Play.'.split(/(?<= )/)], ms: 45 });
  await ask('Make a respawn script');
  await page.locator('.word').first().waitFor();
  await page.screenshot({ path: join(shots, '1-fading.png') });
  const opacity = await page.locator('.word').evaluateAll((l) => l.map((x) => Number(getComputedStyle(x).opacity)));
  assert.ok(opacity.some((o) => o < 1), 'the newest words are still coming in');
  await page.locator('.file-card', { hasText: 'Writing' }).waitFor();
  assert.equal(await page.locator('.prose pre').count(), 0, 'the code is not in the chat while it is written');
  await shot('2-writing');
  await idle();
  assert.equal(await page.locator('.word').count(), 0);
  await page.getByRole('region', { name: 'Code workspace' }).waitFor();
  assert.equal(await page.getByLabel('respawn.lua', { exact: true }).inputValue(), CODE);
  assert.ok(await page.locator('.editor .hljs-keyword').count() > 5);
  assert.match(await page.locator('.reply').innerText(), /ServerScriptService/);
  await shot('3-workspace');
  ok('long code opens in the workspace, the explanation stays in the chat');

  // ---- the user edits, then another model changes one place ----
  const box = page.getByLabel('respawn.lua', { exact: true });
  await box.evaluate((el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
  await page.keyboard.type('\nprint("mine")');
  await until('saved by itself', async () => (await files())[0].text.endsWith('print("mine")'));
  assert.equal((await files())[0].by, 'user');
  await pick(/Beta/i);
  replies.push({ calls: [['edit_file', { path: 'workspace/respawn.lua', find: 'print("ready")', replace: 'print("all set")' }]] }, { calls: [['write_file', { path: 'workspace/util/place.lua', content: 'return function() end\n' }]] }, { text: ['I changed the last message and added a helper.'] });
  const before = asked.length;
  await ask('Change the message and add a helper');
  await idle();
  assert.ok(asked.slice(before).every((r) => r.model === 'beta:120b'), 'only the chosen model was asked');
  const system = asked[before].messages[0].content;
  assert.match(system, /Beta/i);
  assert.match(JSON.stringify(asked[before].messages), /You are not one of them/);
  assert.match(system + JSON.stringify(asked[before].messages), /workspace\/respawn\.lua \(changed by the user\)/);
  const now = await files();
  assert.match(now[0].text, /print\("all set"\)\nprint\("mine"\)$/);
  assert.equal(now.length, 2);
  assert.equal(await page.locator('.approval').count(), 0, 'the workspace needs no approval');
  assert.equal(await page.locator('.reply').last().locator('.file-card').count(), 2);
  await page.locator('.file-card', { hasText: 'respawn.lua' }).last().click();
  await page.getByRole('tab', { name: /^Changes/ }).click();
  await page.locator('.diff .add').first().waitFor();
  await shot('4-changes');
  await page.getByRole('radio', { name: 'All changes' }).click();
  assert.equal(await page.locator('.diff .add').count(), 2);
  await page.getByRole('tab', { name: 'Code' }).click();
  await page.getByRole('button', { name: 'Undo the last change' }).click();
  await until('undone', async () => /print\("ready"\)/.test((await files())[0].text));
  ok('a targeted edit keeps what the user wrote, and can be taken back');

  // ---- the choice of model stays with the chat ----
  await page.keyboard.press('Control+n');
  await pick(/Alpha/i);
  await page.locator('.chat-open').first().click();
  await until('the chat remembers its model', async () => /Beta/i.test(await page.locator('[data-tour=model] .picker-button').innerText()));
  ok('each chat keeps the model chosen for it');

  // ---- a file on this PC ----
  replies.push({ calls: [['read_file', { path: disk }]] }, { calls: [['edit_file', { path: disk, find: 'open = false', replace: 'open = true' }]] }, { text: ['The door starts open now.'] });
  await ask(`Open the door in ${disk}`);
  for (let i = 0; i < 2 && await page.getByRole('button', { name: 'Approve once' }).waitFor({ timeout: 8000 }).then(() => true, () => false); i++) await page.getByRole('button', { name: 'Approve once' }).click();
  await idle();
  assert.equal(readFileSync(disk, 'utf8'), 'local open = true\n');
  const door = page.getByLabel('door.lua', { exact: true });
  await door.waitFor();
  await door.evaluate((el) => { el.focus(); el.setSelectionRange(0, 0); });
  await page.keyboard.type('-- by hand\n');
  await page.waitForTimeout(900);
  assert.equal(readFileSync(disk, 'utf8'), 'local open = true\n', 'a file on the PC is never saved by itself');
  await shot('5-disk-file');
  await page.keyboard.press('Control+s');
  await until('saved with Ctrl+S', async () => readFileSync(disk, 'utf8') === '-- by hand\nlocal open = true\n');
  ok('files on this PC are saved only when the user says so');

  // ---- new and deleted files ----
  await page.getByRole('button', { name: 'New file' }).click();
  await page.keyboard.type('notes.py');
  await page.keyboard.press('Enter');
  await page.getByLabel('notes.py', { exact: true }).fill('print(1)');
  await until('created', async () => (await files()).some((f) => f.name === 'notes.py' && f.text === 'print(1)'));
  await page.getByRole('button', { name: 'Delete notes.py' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await until('deleted', async () => !(await files()).some((f) => f.name === 'notes.py'));
  ok('files can be made and deleted by hand');

  // ---- four screenshots become one picture ----
  await pick(/Alpha/i);
  const colours = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad'];
  const pictures = await page.evaluate(async (list) => Promise.all(list.map(async (c, i) => {
    const canvas = new OffscreenCanvas(1920, 1080);
    const g = canvas.getContext('2d');
    g.fillStyle = c; g.fillRect(0, 0, 1920, 1080);
    g.fillStyle = '#fff'; g.font = '22px sans-serif';
    for (let y = 0; y < 30; y++) g.fillText(`Screen ${i + 1}, line ${y + 1}: the quick red panda jumps over ${y * 37} lazy dogs`, 80, 60 + y * 34);
    return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  })), colours);
  await page.locator('input[type=file]').first().setInputFiles(pictures.map((b, i) => ({ name: `Screen ${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b) })));
  await page.waitForTimeout(1200);
  const at = asked.length;
  await ask('Compare these screenshots');
  await idle();
  const sent = asked[at].messages.filter((x) => x.images?.length);
  assert.equal(sent.at(-1).images.length, 1);
  assert.match(sent.at(-1).content, /These 4 pictures are shown as one, 2 x 2/);
  writeFileSync(join(shots, '6-combined.png'), Buffer.from(sent.at(-1).images[0], 'base64'));
  ok('four screenshots reach the model as one picture');

  // ---- the panda is always there, and under nothing ----
  await page.getByRole('button', { name: 'Hide', exact: true }).click();
  const look = async (name) => {
    await page.waitForTimeout(900);
    const r = await page.evaluate(() => {
      const box = (el) => el?.getBoundingClientRect();
      const meet = (a, b) => a && b && a.width && b.width && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      const panda = [...document.querySelectorAll('.perch :is(.c-head, .c-legs, .c-bar, .c-tail, ellipse)')].map(box);
      const others = [...document.querySelectorAll('.top button, .top .meter, .composer, .user, .prose, .file-card, .activity-bar, .welcome h2, .ideas button')].filter((e) => meet(box(e), { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: 1 }));
      const perch = document.querySelector('.perch');
      return { seen: panda.length > 2 && panda.every((b) => b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight) && getComputedStyle(perch).opacity === '1', hits: others.filter((e) => panda.some((b) => meet(box(e), b))).map((e) => `${e.className} ${e.textContent.slice(0, 30)}`) };
    });
    await page.screenshot({ path: join(shots, `7-panda-${name}.png`) });
    assert.ok(r.seen, `the panda is visible: ${name}`);
    assert.deepEqual(r.hits, [], `nothing covers it: ${name}`);
  };
  const sizes = [[1500, 900], [1240, 820], [1000, 700], [800, 600], [620, 900], [420, 520]];
  for (const [w, h] of sizes) { await size(w, h); await look(`${w}x${h}`); }
  await size(1240, 820);
  await page.getByRole('button', { name: 'Open the code workspace' }).click();
  await look('1240-with-code');
  await page.getByRole('button', { name: 'Hide', exact: true }).click();
  await page.keyboard.press('Control+n');
  for (const [w, h] of sizes) { await size(w, h); await look(`home-${w}x${h}`); }
  ok('the panda is visible and free in every size');

  assert.deepEqual(problems, []);
  console.log('All good.');
} catch (e) {
  await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => {});
  console.error(e, problems);
  process.exitCode = 1;
} finally {
  await app.close();
  server.close();
}
