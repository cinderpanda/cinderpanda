// AI websites in the real app, against made-up ones on this PC (test/fixtures/ai-website.mjs).
// Sends nothing to the internet. Usage: node build.mjs, then node test/e2e/website.mjs <folder for screenshots> <part>
// The parts chat, thinking, layouts, moving, actions, hover, minimized, markers, trouble, several, signin, setup, file, experimental and languages don't depend on each other, so they can run at the same time.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { driver } from '../../src/main/website-page.ts';
import { Store } from '../../src/core/store.ts';
import { PARTS as GIVEN, startWebsite } from '../fixtures/ai-website.mjs';
import { MOVING, OLD } from '../fixtures/moving-website.mjs';
import { settle } from './settle.mjs';

const [, , shots, part] = process.argv;
assert.ok(['chat', 'thinking', 'layouts', 'moving', 'actions', 'hover', 'minimized', 'markers', 'trouble', 'several', 'signin', 'setup', 'file', 'experimental', 'languages'].includes(part), 'which part?');
mkdirSync(shots, { recursive: true });
const site = await startWebsite(['moving', 'actions', 'hover'].includes(part) ? MOVING : undefined, { login: part === 'several' || part === 'signin', late: part === 'thinking' });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-website-'));
const problems = [];
let app;
let page;
async function launch() {
  app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile } });
  page = await app.firstWindow();
  // Says why a page ended, if one does: the test itself, or for example too little memory.
  await app.evaluate(({ app: a }) => { a.on('render-process-gone', (_e, wc, d) => console.log(`page ended: ${d.reason} ${d.exitCode} ${wc.getURL()}`)); });
  app.process().stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (l.startsWith('page ended')) console.log(`    ${l.trim()}`); });
  page.setDefaultTimeout(15_000);
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
}
// Someone who has joined already. Joining itself is the part experimental.
if (part !== 'experimental') { const s = new Store(join(profile, 'cinderpanda.db')); s.saveSettings({ experimental: true }); s.close(); }
await launch();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Pictures and window sizes need a window that isn't minimized. Someone may do that while tests run.
const upright = () => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html')); if (w?.isMinimized()) w.restore(); });
const shot = async (n) => { await upright(); await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${n}.png`) }); };
const call = async (method, params = {}) => { const r = await page.evaluate(([m, p]) => window.cinderpanda.call(m, p), [method, params]); if (r.error) throw new Error(r.error); return r.ok; };
let ID = ''; // of the website most parts use
const website = async (action, id = ID, value) => { const r = await page.evaluate(([a, i, v]) => window.cinderpanda.website(a, i, v), [action, id, value]); if (r.error) throw new Error(r.error); return r.ok; };
const state = async (id = ID) => (await website('states')).find((s) => s.id === id);
const info = async (id = ID) => (await call('sites')).find((s) => s.site.id === id);
const set = (patch, id = ID) => call('saveSite', { id, patch });
const send = async (text, conversationId, more = {}) => (await call('send', { text, conversationId, provider: 'website', model: ID, ...more })).conversationId;
const last = async (id) => (await call('messages', { conversationId: id })).at(-1);
const done = async (id, ms = 40_000) => { for (const end = Date.now() + ms; ;) { const m = await last(id); if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(m.task?.state)) return m; if (Date.now() > end) throw new Error(`not done: ${JSON.stringify(m)}`); await wait(150); } };
const say = async (text, id, more) => { const c = await send(text, id, more); return { id: c, m: await done(c) }; };
// The pages are found by the folder of their session, because several can show the same address.
const folder = (id) => `cinderpanda-site-${id}`;
const inSite = (code, id = ID) => app.evaluate(({ webContents }, [f, c]) => webContents.getAllWebContents().find((w) => w.session.storagePath?.toLowerCase().endsWith(f)).executeJavaScript(c, true), [folder(id), code]);
const closeSite = () => app.evaluate(({ webContents }, f) => { webContents.getAllWebContents().find((w) => w.session.storagePath?.toLowerCase().endsWith(f)).forcefullyCrashRenderer(); }, folder(ID));
const until = async (what, fn, ms = 15_000) => { for (const end = Date.now() + ms; ;) { const r = await fn(); if (r) return r; if (Date.now() > end) throw new Error(`not in time: ${what}`); await wait(120); } };
// Real mouse events, the way the page gets them from the user.
const at = (selector) => inSite(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
const mouse = async (selector, { modifiers = [], click = true } = {}) => {
  const p = await at(selector);
  await app.evaluate(({ webContents }, [f, { x, y }, m, c]) => {
    const w = webContents.getAllWebContents().find((v) => v.session.storagePath?.toLowerCase().endsWith(f));
    const z = w.getZoomFactor(); const o = { x: Math.round(x * z), y: Math.round(y * z), modifiers: m };
    w.sendInputEvent({ type: 'mouseMove', ...o });
    if (c) { w.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...o }); w.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...o }); }
  }, [folder(ID), p, modifiers, click]);
  await wait(250);
};
const visible = () => app.evaluate(({ BrowserWindow, webContents }, f) => { const wc = webContents.getAllWebContents().find((w) => w.session.storagePath?.toLowerCase().endsWith(f)); const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')); const b = win.contentView.children.find((x) => x.webContents === wc)?.getBounds(); return !!b && b.x >= 0 && b.width !== 1100; /* a hidden page keeps its own size, whatever that of the window is */ }, folder(ID));
const ok = (t) => console.log(`ok  ${t}`);
const THOUGHT = 'First I read the question again.\n\nThinking about it, there are **two** ways:\n\n- the slow one\n- the fast one\n\nSo the fast one it is.';
let first;
try {
  await settle(page);
  assert.deepEqual(await call('sites'), [], 'nothing is there before the user adds it');
  if (part !== 'chat' && part !== 'moving' && part !== 'experimental') { ID = (await call('addSite', { url: site.url, name: 'test' })).site.id; await set({ actions: part === 'actions' || part === 'hover' ? {} : GIVEN, logo: { kind: 'brand', brand: 'perplexity' } }); }
  if (part === 'markers' || part === 'trouble') { first = (await say('Hello')).id; await page.locator('.chat-open').first().click(); }

  if (part === 'chat') {
  // ---- basic ----
  await page.locator('.picker-button').first().click();
  await page.locator('.menu').getByRole('button', { name: 'Add website' }).click();
  const dialog = page.locator('dialog.add-site');
  await dialog.getByLabel('1. Website address').fill('chat.example');
  await dialog.getByLabel('2. Name').fill('Panda\'s helper 🐼 (1)');
  await dialog.getByRole('button', { name: 'Add and open' }).click();
  await dialog.getByText('Enter a full website address').waitFor();
  await dialog.getByLabel('1. Website address').fill(site.url);
  assert.equal(await page.locator('dialog[open]').getByText('Enter a full website address').count(), 0, 'the note goes away with the next letter');
  await shot('0-add');
  await dialog.getByRole('button', { name: 'Add and open' }).click();
  await page.locator('.site-head h2', { hasText: 'Panda\'s helper 🐼 (1)' }).waitFor();
  ID = (await call('sites'))[0].site.id;
  await set({ actions: GIVEN });
  // ---- any name, changed where it stands ----
  await page.locator('.site-name').click();
  await page.getByLabel('Name of the website').fill('Mój własny model');
  await page.keyboard.press('Enter');
  await page.locator('.site-head h2', { hasText: 'Mój własny model' }).waitFor();
  await page.locator('.site-name').click();
  await page.getByLabel('Name of the website').fill('never saved');
  await page.keyboard.press('Escape');
  await page.getByText('Everything is saved.').waitFor();
  assert.equal((await info()).site.name, 'Mój własny model');
  await page.getByRole('button', { name: 'All websites' }).click();
  await page.getByRole('button', { name: 'Rename Mój własny model' }).click();
  await page.getByLabel('Name of the website').fill('test');
  await page.keyboard.press('Enter');
  await page.locator('.site-card', { hasText: 'test' }).waitFor();
  await shot('0-overview');
  await page.locator('.site-open').click();
  const address = page.locator('.site-setup').getByLabel('Website address');
  await address.fill('chat.example');
  await page.getByRole('button', { name: 'Save configuration' }).click();
  await page.locator('.sites .error-bar').getByText('Enter a full website address').waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();
  ok('a website is added with one button, under any name, and the name can be changed at any time');
  assert.equal((await info()).site.url, site.url, 'kept exactly as typed');
  for (const name of ['Message box', 'Send', 'New chat', 'Attachment', 'Thinking', 'Search']) await page.locator('.part').filter({ has: page.getByText(name, { exact: true }) }).locator('.tone.good', { hasText: 'Valid' }).waitFor();
  await page.getByText('Off at the moment').first().waitFor();
  await shot('1-workspace');
  await page.locator('.site-setup-body').evaluate((e) => { e.querySelector('details').open = true; e.scrollTop = e.scrollHeight; });
  await shot('2-workspace-end');
  await page.getByRole('button', { name: 'Use in chat' }).click();
  ok('an address without https is refused, a full one is kept as typed, and the session connects');

  await page.locator('.composer textarea').fill('Hello, show me markdown');
  await page.keyboard.press('Enter');
  await page.locator('.reply .prose h2').waitFor();
  await page.locator('.reply-foot').waitFor();
  first = (await call('conversations'))[0].id;
  const a = await last(first);
  assert.equal(a.content, '## Title\n\nSome **bold** words and `code`.\n\n- one\n- two\n\n```python\nif a < b:\n    print("hi")\n```\n\nThe end.');
  assert.equal(site.sent.length, 1);
  assert.equal(site.news, 1);
  assert.match(site.sent[0].text, /^Hello, show me markdown\n\n\(Note from the app/);
  await shot('3-answer');
  ok('a message sent in the chat arrives once, and the answer comes back with its Markdown and without the marker');

  // ---- conversation ----
  const b = await say('how many', first);
  assert.match(b.m.content, /^You sent 2 messages here\. The first was: Hello/);
  const other = await say('Something else entirely');
  assert.equal(other.m.content, 'You said: Something else entirely');
  assert.equal(site.news, 2);
  assert.match((await say('how many', first)).m.content, /^You sent 3 messages here\. The first was: Hello/);
  assert.match((await say('how many', other.id)).m.content, /^You sent 2 messages here\. The first was: Something else/);
  assert.equal(site.news, 2, 'going back to a chat opens it, it does not start a new one');
  const [x, y] = await Promise.all([send('left side', first), send('right side', other.id)]);
  assert.equal((await done(x)).content, 'You said: left side');
  assert.equal((await done(y)).content, 'You said: right side');
  assert.equal((await say('Hello, show me markdown', other.id)).m.content.slice(0, 8), '## Title', 'the same words as the title of another chat');
  ok('chats keep their own chat on the website, also when two ask at once');

  }

  if (part === 'thinking') {
  // ---- its switches in the message box ----
  const thinking = page.locator('.switch-think > button'), search = page.locator('.switch-search > button');
  const pressed = (b) => b.getAttribute('aria-pressed');
  const onPage = (n) => inSite(`document.querySelectorAll('.flip-button')[${n}]?.getAttribute('aria-pressed')`);
  const thoughtOf = (m) => m.task.steps.map((s) => s.reasoning).filter(Boolean).join('|');
  const write = async (text) => { const n = site.sent.length; await page.locator('.composer textarea').fill(text); await page.keyboard.press('Enter'); await until('sent', () => site.sent.length > n); return done((await call('conversations'))[0].id); };
  await page.locator('.picker-button').first().click();
  await page.locator('.menu').getByRole('menuitemradio', { name: 'test' }).click();
  assert.deepEqual([await pressed(thinking), await pressed(search)], ['false', 'false']);
  await thinking.click();
  await page.locator('.switch-menu').getByText('Some websites show it only after the first message').waitFor();
  await shot('1-not-there-yet');
  await page.keyboard.press('Escape');
  await until('the wish is kept', async () => (await info()).site.think === 'on');
  const one = await write('Hello');
  assert.deepEqual([site.sent[0].deepThink, one.content, thoughtOf(one)], ['none', 'You said: Hello', '']);
  assert.ok(one.task.steps.some((s) => s.title === 'Thinking could not be set on the website'), 'it is said, not hidden');
  const two = await write('And again');
  assert.deepEqual([site.sent[1].deepThink, two.content, thoughtOf(two)], ['true', 'You said: And again', THOUGHT]);
  ok('a switch that is only there after the first message is set as soon as it is there');

  await page.getByRole('button', { name: 'Its thinking on the website' }).last().click();
  await page.locator('.reasoning-text').getByText('First I read the question again.').waitFor();
  await page.locator('.reasoning-text').getByText('So the fast one it is.').waitFor();
  assert.equal(await page.locator('.prose:not(.reasoning-text .prose)', { hasText: 'First I read' }).count(), 0, 'the answer is only the answer');
  await shot('2-thinking');
  for (const kind of ['flat', 'details', 'squeezed', 'still', 'hushed']) {
    const m = await write(`Now ${kind}`);
    assert.deepEqual([m.content, thoughtOf(m)], [`You said: Now ${kind}`, THOUGHT], kind);
  }
  assert.equal(await inSite('[...document.querySelectorAll(".k3")].filter((e) => e.offsetHeight && e.checkVisibility()).length'), 2, 'what was folded up is folded up again, and the two that never fold up stay open');
  ok('all of its thinking is read, however the page shows it, and never ends up in the answer');
  const web = await write('Now searches');
  assert.equal(web.content, 'You said: Now searches');
  assert.equal(thoughtOf(web), 'I search first.\n\nZnaleziono 26 stron internetowych.\n\nNow I open some.\n\nPrzeglądanie 3 stron\n\n[Daily Briefing](https://news.example/a)\n\n[World News](https://news.example/b)\n\nOne more.\n\nPrzeglądaj 1 stronę\n\n[Trends](https://news.example/c)');
  await page.getByRole('button', { name: 'Its thinking on the website' }).last().click();
  await shot('2-searches');
  ok('what it searched and opened stands with its thinking, in order, and small icons are left out');

  await until('the task is over', async () => !(await state()).working);
  await search.click();
  await until('Search is on, on the page too', async () => await onPage(1) === 'true' && await pressed(search) === 'true');
  await page.getByRole('button', { name: 'Show the AI website' }).click();
  await until('the page is beside the chat', visible);
  await wait(500);
  await mouse('.flip-button:nth-of-type(2)');
  await until('pressed on the page itself', async () => await pressed(search) === 'false');
  assert.equal(await onPage(1), 'false');
  await search.click();
  await until('on again', async () => await onPage(1) === 'true');
  await thinking.click();
  await until('Thinking is off, on the page too', async () => await onPage(0) === 'false' && await pressed(thinking) === 'false');
  await shot('3-switches');
  const last_ = await write('Without it');
  assert.deepEqual([site.sent.at(-1).deepThink, site.sent.at(-1).search, last_.content, thoughtOf(last_)], ['false', 'true', 'You said: Without it', '']);
  ok('Thinking and Search are switched with one click, on the page at once, and follow what is pressed there');
  }

  if (part === 'minimized') {
  // ---- the page is opened while the window is minimized ----
  const down = () => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].minimize(); });
  const inside = () => inSite('innerWidth + "x" + innerHeight');
  await down();
  await until('minimized', () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()));
  await set({ think: 'on' });
  const m = await say('Hello, show me markdown');
  assert.equal(await inside(), '1100x800');
  assert.match(m.m.content, /^## Title\n\nSome \*\*bold\*\* words[\s\S]*The end\.$/);
  assert.equal(m.m.task.steps.map((s) => s.reasoning).filter(Boolean).join('|'), THOUGHT, 'all of its thinking');
  assert.match((await say('raise the alarm', m.id)).m.task.error, /Too many requests/);
  assert.equal(await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length), 2, 'kept in a window nobody sees');
  await upright();
  await until('that one is gone again', () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length === 1));
  await page.locator('.chat-open').first().click();
  await page.getByRole('button', { name: 'Show the AI website' }).click();
  await until('the page is beside the chat', visible);
  await until('it has the size of its place again', async () => { const w = Number((await inside()).split('x')[0]); return w > 200 && w < 1000; });
  await shot('1-back');
  ok('a website opened in a minimized window is read in full, and has its right size when the window is back');
  }

  if (part === 'moving') {
  // ---- a website whose chats change their address, given by the address of one old chat ----
  await page.locator('.side-settings').first().click();
  await page.locator('.sites header').getByRole('button', { name: 'Add website' }).click();
  const dialog = page.locator('dialog.add-site');
  await dialog.getByLabel('1. Website address').fill(`${site.url}c/${OLD}`);
  await dialog.getByText('This is the address of one single chat').waitFor();
  await dialog.getByLabel('2. Name').fill('Moving');
  await dialog.getByRole('button', { name: 'Add and open' }).click();
  await page.locator('.site-head h2', { hasText: 'Moving' }).waitFor();
  ID = (await call('sites'))[0].site.id;
  await until('open', async () => (await state()).page?.checks.input?.usable);
  const real = () => site.sent.filter((s) => s.text !== 'STOPPED');
  const one = await say('First question');
  assert.equal(one.m.content, 'Answer 1 to: First question', JSON.stringify(one.m.task));
  await wait(3500); // the last address comes after the answer
  const two = await say('Second question', one.id);
  assert.equal(two.m.content, 'Answer 2 to: Second question', JSON.stringify(two.m.task));
  const other = await say('Another chat');
  assert.equal(other.m.content, 'Answer 1 to: Another chat');
  await wait(3500);
  const three = await say('Third question', one.id);
  assert.equal(three.m.content, 'Answer 3 to: Third question', JSON.stringify(three.m.task));
  assert.equal(real().length, 4, 'each was sent once');
  for (const x of [one, two, other, three]) assert.ok(!x.m.task.steps.some((s) => s.title === 'Started a new chat on the website'));
  assert.ok(!(await inSite('localStorage.chats')).includes('An old question"},{"ai":"An old answer"},'), 'the old chat was left alone');
  ok('new chats stay the same chat through every change of their address, also when messages leave the page');

  // ---- the button that stops ----
  const stop = (await info()).site.actions.stop;
  assert.ok(stop, 'it was seen by itself');
  const long = await send('a long one', one.id);
  await until('it was sent', () => site.sent.at(-1).text === 'a long one').catch(async (e) => { throw new Error(`${e.message}: ${JSON.stringify([(await last(long)).task, site.sent.at(-1)])}`); });
  await wait(1000);
  await call('cancel', { taskId: (await last(long)).task.id });
  await until('the website stopped too', () => site.sent.some((s) => s.text === 'STOPPED'), 5000);
  ok('the button that stops an answer is found by itself, and pressing Stop stops the website');
  await set({ actions: {} });
  await page.getByRole('button', { name: 'Discard' }).click().catch(() => {});
  const row = page.locator('.part').filter({ has: page.locator('.part-head b', { hasText: 'Stop the answer' }) });
  await until('free', async () => !(await state()).working);
  await row.getByRole('button', { name: 'Find it for me' }).click();
  await page.locator('dialog.confirm').getByRole('button', { name: 'Send and find it' }).click();
  await row.locator('.part-tried.good', { hasText: 'the answer stopped' }).waitFor({ timeout: 40_000 });
  assert.equal(site.sent.at(-1).text, 'STOPPED');
  await shot('1-stop');
  ok('with one click it is found with a short message, without having to be quick');

  }

  if (part === 'hover') {
  // ---- menus inside a menu that open when the mouse is over them ----
  await page.locator('.side-settings').first().click();
  await page.locator('.site-open').first().click();
  await page.getByRole('button', { name: 'Open session', exact: true }).click();
  await until('open', async () => (await state()).page?.checks.input?.usable);
  for (const [entry, choice, names] of [['.effort', '#sub div:nth-child(1)', ['Standard', 'High', 'Max']], ['.css', '.css div div:nth-child(2)', ['Plain', 'Fancy']]]) {
    await page.getByRole('button', { name: 'Add a dropdown' }).click();
    const menu = page.locator('.own-action').last();
    await menu.getByRole('button', { name: 'Show one choice on the page' }).click();
    await until('recording', async () => (await state()).recording);
    await wait(400);
    await mouse('#models');
    await wait(300);
    await mouse('#model div', { click: false });
    await mouse(entry, { click: false });
    await wait(200);
    await mouse(choice);
    await until('three steps', async () => (await state()).recording?.count === 3);
    await page.locator('.browser-foot').getByRole('button', { name: 'Done' }).click();
    await menu.locator('.own-choices > li').nth(1).waitFor();
    assert.deepEqual(await menu.locator('.own-choices summary').evaluateAll((l) => l.map((x) => x.firstChild.textContent)), names);
    await menu.locator('.own-choices summary').first().click();
    assert.deepEqual(await menu.locator('.own-steps').first().locator('select').evaluateAll((l) => l.map((x) => x.value)), ['click', 'hover', 'click']);
  }
  await shot('1-shown');
  await page.getByRole('button', { name: 'Save configuration' }).click();
  await page.getByText('Everything is saved.').waitFor();
  assert.deepEqual((await info()).site.custom.map((c) => c.name), ['Thinking effort', 'Style']);
  ok('a choice behind a menu that opens under the mouse is shown once, and the others beside it come along');
  await page.getByRole('button', { name: /Use in chat|Back to the chat/ }).click();
  for (const [n, key, choice] of [[0, 'effort', 'Max'], [0, 'effort', 'Standard'], [1, 'style', 'Plain']]) {
    await page.locator('.own-menu > button').nth(n).click();
    await page.getByRole('menuitemradio', { name: choice, exact: true }).click();
    await until(`${choice} on the page`, () => inSite(`localStorage.${key} === "${choice}"`)).catch(async (e) => { throw new Error(`${e.message}: ${await page.locator('.error-bar').allTextContents()}`); });
    await page.locator('.own-menu > button', { hasText: `: ${choice}` }).waitFor();
  }
  await shot('2-chat');
  ok('from the chat it points at the menu and clicks the choice, also when the entry says something else by then');
  }

  if (part === 'actions') {
  // ---- a dropdown ----
  await page.locator('.side-settings').first().click();
  await page.locator('.site-open').first().click();
  await page.getByRole('button', { name: 'Open session', exact: true }).click();
  await until('open', async () => (await state()).page?.checks.input?.usable);
  await page.getByRole('button', { name: 'Add a dropdown' }).click();
  const menu = page.locator('.own-action').last();
  await menu.getByLabel('Name').first().fill('Reasoning');
  await menu.getByRole('button', { name: 'Read the choices from the page' }).click();
  await until('choosing', async () => (await state()).picking);
  await until('the sheet', () => inSite('!!document.querySelector("[data-cinderpanda]")'));
  await mouse('.x1', { click: false });
  const drawn = await app.evaluate(async ({ webContents }, f) => (await webContents.getAllWebContents().find((w) => w.session.storagePath?.toLowerCase().endsWith(f)).capturePage()).toPNG().toString('base64'), folder(ID));
  writeFileSync(join(shots, '2-choosing-page.png'), Buffer.from(drawn, 'base64'));
  await mouse('.x1');
  await menu.locator('.part-tried.good', { hasText: 'choices were read' }).waitFor();
  assert.deepEqual(await menu.locator('.own-choices summary').evaluateAll((l) => l.map((x) => x.firstChild.textContent)), ['Auto', 'Low', 'High', 'More']);
  // The last one opens a second list, so its steps are shown on the page.
  await menu.getByRole('button', { name: 'Add a choice' }).click();
  const extra = menu.locator('.own-choices > li').last();
  await extra.locator('summary').click();
  await extra.getByLabel('Name').fill('Ultra');
  await extra.getByRole('button', { name: 'Record', exact: true }).click();
  await until('recording', async () => (await state()).recording);
  await wait(400);
  await mouse('.x1');
  await mouse('#menus div:nth-child(4)');
  await mouse('#menus div:nth-child(1)');
  await until('three steps', async () => (await state()).recording?.count === 3);
  await shot('3-recording');
  await page.locator('.browser-foot').getByRole('button', { name: 'Done' }).click();
  await extra.locator('.own-steps li').nth(2).waitFor();
  // A button whose steps lead to another page.
  await page.getByRole('button', { name: 'Add a button' }).click();
  const canvas = page.locator('.own-action').last();
  await canvas.getByLabel('Name').first().fill('Canvas');
  await canvas.getByRole('button', { name: 'Record', exact: true }).click();
  await until('recording', async () => (await state()).recording);
  await wait(400);
  await mouse('nav a');
  await until('the other page', () => inSite('location.pathname === "/tools"'));
  await wait(800);
  await mouse('#list button');
  await until('two steps', async () => (await state()).recording?.count === 2);
  await page.locator('.browser-foot').getByRole('button', { name: 'Done' }).click();
  await canvas.locator('.own-steps li').nth(1).waitFor();
  await shot('4-actions');
  await page.getByRole('button', { name: 'Save configuration' }).click();
  await page.getByText('Everything is saved.').waitFor();
  await inSite('localStorage.level = "Auto"; localStorage.canvas = "no"; location.href = "/"');
  await wait(1200);
  await page.getByRole('button', { name: /Use in chat|Back to the chat/ }).click();

  const pick = async (name) => { await page.locator('.own-menu > button').click(); await shot('5-menu'); await page.getByRole('menuitemradio', { name, exact: true }).click(); await page.locator('.own-menu > button', { hasText: `Reasoning: ${name}` }).waitFor(); };
  await pick('High');
  assert.equal(await inSite('localStorage.level'), 'High');
  await pick('Ultra');
  assert.equal(await inSite('localStorage.level'), 'Ultra');
  await page.locator('.own-button', { hasText: 'Canvas' }).click();
  await until('done on the other page', () => inSite('localStorage.canvas === "yes" && location.pathname === "/"').catch(() => false));
  await until('ready again', async () => !await page.locator('.own-button', { hasText: 'Canvas' }).isDisabled());
  await website('close');
  await pick('Low'); // the page is closed, so it is done before the next message
  const four = await say('With a level');
  assert.equal(four.m.content, 'Answer 1 to: With a level');
  assert.deepEqual([site.sent.at(-1).level, site.sent.at(-1).canvas], ['Low', 'yes']);
  await shot('6-chat');
  ok('a dropdown and a button in the chat do all their steps on the page, through a second list and another page');

  // ---- saying why ----
  const limit = await say('too much', four.id);
  assert.match(limit.m.task.error, /The page says: "You reached your limit for today\."/);
  await page.locator('.chat-open').first().click();
  await page.locator('.outcome.bad').getByText('What you can do:').waitFor();
  await page.locator('.outcome.bad').getByRole('button', { name: 'Open its configuration' }).waitFor();
  await inSite('document.querySelector("[role=alert]").remove(); document.querySelector("textarea").value = ""; document.querySelector(".x1").remove()');
  await until('free', async () => !(await state()).working);
  await page.locator('.own-menu > button').click();
  await page.getByRole('menuitemradio', { name: 'High', exact: true }).click();
  await page.locator('.error-bar').getByText('Step 1 of 2 did not work').waitFor();
  await page.locator('.error-bar').getByText('press "Record" at this action').waitFor();
  assert.ok(await page.locator('.own-menu > button', { hasText: 'Reasoning: Low' }).count(), 'a choice that was not taken is not shown as taken');
  await shot('7-why');
  ok('a problem says which step failed, what the page says about it, and what to do');
  }

  if (part === 'layouts') {
  const cited = await say('with sources');
  assert.equal(cited.m.content, 'You said: with sources\n\n- Budget **13 yen**. [1](https://news.example/a_%28b%29) [85](https://news.example/c)\n- No address. [2] And [3] or Title.\n- [A \\[big\\] story](https://news.example/d)');
  await page.locator('.chat-open').first().click();
  assert.deepEqual(await page.locator('.prose li a').allTextContents(), ['1', '85', 'A [big] story']);
  await shot('0-sources');
  ok('sources and links stay links, however the page writes them');
  // ---- other ways a page can be built ----
  await website('start');
  // Each step is what the page shows next. What is pressed there opens and closes `.b`.
  const press = (label, tag = 'button', more = '') => `<${tag} class="h" ${more}>${label}</${tag}>`;
  const LAYOUTS = {
    'named, no line over it': [['<div><div class="msg-reasoning-content">R one</div></div>', '<div><div class="msg-reasoning-content">R one</div><div>Answer</div></div>'], 'Answer', 'R one'],
    'thinking and answer are two messages': [[`<section>${press('Thinking\u2026')}<div class="b">R one</div></section>`, `<section>${press('Thinking\u2026')}<div class="b">R one, two</div></section>`, `<section>${press('Thought for 3s')}<div class="b">R one, two</div></section><section>Answer</section>`], 'Answer', 'R one, two'],
    'deeper down, in several parts': [[`<div><div><div>${press('Reasoning')}<div class="b"><p>R one</p><p>R two</p></div></div></div></div>`, `<div><div><div>${press('Reasoned for 4 seconds')}<div class="b"><p>R one</p><p>R two</p></div></div></div><div><p>Answer</p><p>More of it</p></div></div>`], 'Answer\n\nMore of it', 'R one\n\nR two'],
    'the line never changes': [[`<div>${press('Thinking')}<div class="b">R one</div></div>`, `<div>${press('Thinking')}<div class="b">R one</div><div>Answer</div></div>`, `<div>${press('Thinking')}<div class="b">R one</div><div>Answer, all of it</div></div>`], 'Answer, all of it', 'R one'],
    'Chinese, closed from the start': [[`<div>${press('思考中', 'div', 'aria-expanded="false"')}<div class="b" style="display:none">R one</div></div>`, `<div>${press('已深度思考（用时 5 秒）', 'div', 'aria-expanded="false"')}<div class="b" style="display:none">R one</div><div>Answer</div></div>`], 'Answer', 'R one'],
    'Polish, and a short answer': [[`<div>${press('Myślę\u2026', 'div', 'tabindex="0"')}</div>`, `<div>${press('Tok myślenia', 'div', 'tabindex="0"')}<div class="b" style="display:none">R one</div><div>4</div></div>`], '4', 'R one'],
    'no sign that it is writing': [[`<div>${press('Thinking\u2026')}<div class="b">R one</div></div>`, `<div>${press('Thought for a moment')}<div class="b" style="display:none">R one</div><div>Answer</div></div>`], 'Answer', 'R one', { quiet: true }],
    'nothing behind the line': [[`<div>${press('Thought for 1s')}<div>Answer</div></div>`], 'Answer', ''],
    'an answer about thinking': [['<div><h3>Reasoning</h3><p>Thinking about it, yes.</p></div>'], '### Reasoning\n\nThinking about it, yes.', ''],
    'a message that is only called so': [['<div class="message thinking-enabled"><p>Answer</p></div>'], 'Answer', ''],
    'the whole message is called so': [['<div class="thinking"><p>Answer</p></div>'], 'Answer', ''],
    'chosen by hand': [['<div><div class="x9">R one</div></div>', '<div><div class="x9">R one</div><div>Answer</div></div>'], 'Answer', 'R one', { selector: '.x9' }],
  };
  const bad = [];
  for (const [name, [steps, text, thought, { quiet = false, selector = '' } = {}]] of Object.entries(LAYOUTS)) {
    const got = await inSite(`(async () => {
      (${driver.toString()})();
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      document.body.innerHTML = '<main><div id="l"></div><div><textarea></textarea><button id="s" aria-label="Send">s</button></div></main>';
      const l = document.querySelector('#l'), s = document.querySelector('#s'), steps = ${JSON.stringify(steps)};
      const config = { actions: {}, off: [], custom: [], reading: { answer: '', thinking: ${JSON.stringify(selector)}, busy: '', failure: '', skip: '' }, answer: '' };
      const run = async (op, p) => { const r = await __cinderpandaSite(op, p, config); if (r.error) throw new Error(r.error); return r.ok; };
      l.onclick = (e) => { const h = e.target.closest('.h'); const b = h?.parentElement.querySelector('.b'); if (b) b.style.display = b.style.display ? '' : 'none'; };
      s.onclick = () => { document.querySelector('textarea').value = ''; const q = document.createElement('p'); q.textContent = 'My question'; l.append(q); };
      await run('status', {});
      await run('fill', { text: 'My question' });
      const { problem } = await run('submit', { text: 'My question', token: ${JSON.stringify(name)}, patience: 2000 });
      if (problem) return problem;
      if (!${quiet}) s.setAttribute('aria-label', 'Stop');
      const a = document.createElement('div');
      l.append(a);
      // The parts stay the same ones while more is written, like on a real page.
      const grow = (to, from) => { if (to.tagName !== from.tagName) return to.replaceWith(from); for (const x of from.attributes) to.setAttribute(x.name, x.value); if (!from.children.length && !to.children.length) { if (to.textContent !== from.textContent) to.textContent = from.textContent; return; } [...from.children].forEach((c, i) => { if (to.children[i]) grow(to.children[i], c); else to.append(c); }); };
      const shown = [];
      for (const html of steps) { const next = document.createElement('div'); next.innerHTML = html; grow(a, next); for (let i = 0; i < 5; i++) { await wait(220); shown.push((await run('look', {})).text); } }
      s.setAttribute('aria-label', 'Send');
      await wait(150);
      if ((await run('look', {})).folded) await run('unfold', {});
      const end = await run('look', {});
      return { text: end.text, thinking: end.thinking, shown };
    })()`);
    if (got.text !== text || got.thinking !== thought) bad.push([name, got]);
  }
  assert.deepEqual(bad, []);
  ok(`${Object.keys(LAYOUTS).length} other layouts: thinking is told apart, and an answer is never taken for it`);
  }

  if (part === 'markers') {
  // ---- markers ----
  const before = site.sent.length;
  const steps = await say('do it in steps', first);
  assert.equal(steps.m.content, 'Part 1 is done.\n\nPart 2 is done.\n\nPart 3, and that was all.');
  assert.equal(site.sent.length - before, 3);
  assert.equal(steps.m.task.unfinished, undefined);
  await set({ maxSteps: 2 });
  const forever = await say('go on forever', first);
  assert.equal(forever.m.content, 'Round number 0.\n\nRound number 1.\n\nRound number 2.');
  assert.match(forever.m.task.unfinished, /limit of 2 further steps/);
  await page.locator('.chat-open').first().click();
  await page.locator('.outcome').getByRole('button', { name: 'Continue' }).waitFor();
  await shot('4-limit');
  const twice = await say('repeat yourself', first);
  assert.equal(twice.m.content, 'The same again.');
  assert.match(twice.m.task.unfinished, /repeating/);
  const wants = await say('let me decide', first);
  assert.equal(wants.m.content, 'Red or blue?');
  assert.equal(wants.m.task.state, 'COMPLETED');
  const sentThen = site.sent.length;
  await wait(1500);
  assert.equal(site.sent.length, sentThen, 'nothing is sent while the user has to answer');
  const broken = await say('something broken', first);
  assert.equal(broken.m.content, 'I could not reach the file.');
  assert.match(broken.m.task.unfinished, /reported an error/);
  const quote = await say('quote it', first);
  assert.equal(quote.m.content, 'Some use `<AGENT_CONTINUE>` in a sentence. That means nothing.');
  assert.equal(site.sent.length - sentThen, 2);
  ok('all four markers work, one inside a sentence does not count, and repeats and the limit stop it');

  // ---- buttons and files ----
  assert.ok(site.sent.every((s) => s.deepThink === 'false'), 'never touched without being told');
  await set({ think: 'on' });
  await say('with thinking', first);
  assert.equal(site.sent.at(-1).deepThink, 'true');
  assert.equal(await inSite('document.querySelectorAll(".flip-button")[1].getAttribute("aria-pressed")'), 'false');
  await set({ think: 'off' });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
  const image = await page.evaluate(async (d) => (await window.cinderpanda.call('addImage', { name: 'dot.png', data: new Uint8Array(d) })), [...png]);
  assert.ok(image.ok, JSON.stringify(image));
  await say('Look at this', first, { images: [image.ok] });
  assert.equal(site.sent.at(-1).files.length, 1);
  assert.match(site.sent.at(-1).files[0], /^picture-1\.png:\d+$/);
  ok('Deep think is set only when asked, Search stays off, and a picture is handed over');

  }

  if (part === 'trouble') {
  // ---- when something goes wrong ----
  const other = await say('Another chat');
  const n = site.sent.length;
  const slow = await send('be slow', first);
  await wait(3000);
  await call('cancel', { taskId: (await last(slow)).task.id });
  assert.equal((await done(slow)).task.state, 'CANCELLED');
  assert.equal((await say('after the stop', first)).m.content, 'You said: after the stop');
  assert.equal(site.sent.length - n, 2);
  ok('stopping works at once, and the next message waits until the website is ready');

  await set({ responseTimeout: 10 });
  const lost = await send('be slow again', first);
  await wait(2500);
  await closeSite();
  const back = await done(lost);
  assert.equal(back.task.state, 'FAILED', back.content); // this website forgets an answer that was not finished
  assert.equal(site.sent.length - n, 3, 'a page that is gone never sends a message twice');
  assert.ok(back.task.steps.some((s) => s.title === 'Opened the website again'));
  ok('a page that crashed is opened again and nothing is sent twice');

  const ended = await send('slow until the session ends', first);
  await wait(2500);
  await website('close');
  assert.match((await done(ended)).task.error, /session was closed under Websites/);
  assert.equal((await state()).open, false, 'it stays closed until the user wants something from it');
  await website('restart');
  assert.equal((await state()).open, true);
  assert.equal((await say('here again', first)).m.content, 'You said: here again');
  const away = await send('slow while I look elsewhere', first);
  await wait(2500);
  await inSite('[...document.querySelectorAll(".t")].find((d) => d.textContent.startsWith("Another chat")).click()');
  const gone = await done(away);
  assert.match(gone.task.unfinished ?? gone.task.error, /shows another chat now/);
  assert.equal((await say('back again', first)).m.content, 'You said: back again');
  ok('closing the session or opening another chat on the page is noticed, and the chat finds its way back');

  const silent = await say('stay silent', other.id);
  assert.match(silent.m.task.error, /no answer was found on the website within 10 seconds/);
  await inSite('stop()');
  const alarm = await say('raise the alarm', other.id);
  assert.match(alarm.m.task.error, /Too many requests/);
  await inSite('document.querySelector("textarea").parentElement.querySelector(".x9send").remove()');
  const missing = await say('without a button', other.id);
  assert.match(missing.m.task.error, /send button of the website was not found, so nothing was sent/);
  await inSite('document.querySelector("textarea").remove()');
  assert.match((await say('without a box', other.id)).m.task.error, /message box of the website was not found/i);
  assert.ok(!site.sent.some((s) => /without a/.test(s.text)));
  await page.locator('.chat-open').first().click();
  await page.locator('.outcome.bad').last().waitFor();
  await shot('5-error');
  await website('close');
  assert.equal((await state()).open, false);
  await set({ url: 'http://127.0.0.1:9/' });
  assert.match((await say('nobody there')).m.task.error, /could not be opened/);
  ok('silence, an error on the page, missing parts and an unreachable address all say what is wrong');

  }

  if (part === 'several') {
  // ---- several websites, each with a session of its own ----
  await page.locator('.side-settings').first().click();
  const add = async (name, brand) => {
    await page.locator('.side-sites').getByRole('button', { name: 'Add website' }).click();
    const dialog = page.locator('dialog.add-site');
    await dialog.getByLabel('1. Website address').fill(site.url);
    await dialog.getByLabel('2. Name').fill(name);
    if (brand) { await dialog.getByRole('radio', { name: 'A placeholder' }).click(); await dialog.getByPlaceholder('Search logos').fill(brand); assert.equal(await dialog.locator('.brand-grid button').count(), 1); await dialog.locator('.brand-grid button').click(); await shot('1-add'); }
    await dialog.getByRole('button', { name: 'Add and open' }).click();
    await page.locator('.site-head h2', { hasText: name }).waitFor();
    await page.locator('.site-head .tone', { hasText: 'Sign-in needed' }).waitFor();
    const { id } = (await call('sites')).find((s) => s.site.name === name).site;
    await page.getByRole('button', { name: 'All websites' }).click();
    return id;
  };
  const login = async (id, user) => {
    await until(`login page of ${user}`, () => inSite('!!document.querySelector("[type=password]")', id).catch(() => false));
    await inSite(`document.querySelector('[name=user]').value = '${user}'; document.querySelector('[name=word]').value = 'x'; document.querySelector('button').click()`, id);
    await until(`${user} signed in`, async () => (await state(id)).auth === 'in');
  };
  const [a, b] = [await add('Work', 'Perplexity'), await add('Home', 'Gemini')];
  await login(a, 'anna');
  assert.equal((await state(b)).auth, 'out', 'signing in to one leaves the other alone');
  await login(b, 'bert');
  assert.equal((await state(a)).page.checks.send.status, 'unset', 'a button without any label is not guessed');
  for (const id of [a, b]) await set({ actions: (await info()).site.actions }, id);
  const talk = async (id, text) => { const c = await send(text, undefined, { model: id }); return done(c); };
  const [x, y] = await Promise.all([talk(a, 'from work'), talk(b, 'from home')]);
  assert.deepEqual([x.content, y.content], ['You said: from work', 'You said: from home'], JSON.stringify([x.task, y.task]));
  assert.deepEqual(site.sent.map((s) => [s.text.split('\n')[0], s.who]).sort(), [['from home', 'bert'], ['from work', 'anna']]);
  assert.notEqual(await inSite('localStorage.chats', a), await inSite('localStorage.chats', b));
  ok('two entries of the same website have their own sign-in, cookies and storage, and answer at the same time');

  // ---- copies ----
  await page.getByRole('button', { name: 'Duplicate Work' }).click();
  await page.locator('.site-card', { hasText: 'Work (2)' }).waitFor();
  const c = (await call('sites')).find((s) => s.site.name === 'Work (2)').site;
  assert.deepEqual((await info(a)).site.logo, c.logo);
  await website('start', c.id);
  assert.equal((await state(c.id)).auth, 'out', 'a copy is not signed in');
  await shot('2-overview');
  ok('a copy has the settings and the logo, but an empty session');

  // ---- a new start ----
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).close());
  await app.waitForEvent('close').catch(() => {});
  await launch();
  await settle(page);
  assert.deepEqual((await call('sites')).map((s) => s.site.name), ['test', 'Work', 'Work (2)', 'Home']);
  assert.equal((await info(a)).saved.auth, 'in');
  for (const id of [a, b]) { await website('start', id); await until('still signed in', async () => (await state(id)).page?.checks.input?.usable); }
  assert.equal(site.logins.length, 2, 'nobody had to sign in again');
  assert.equal((await talk(b, 'after a new start')).content, 'You said: after a new start');
  assert.equal(site.sent.at(-1).who, 'bert');
  ok('names, logos and sign-ins are still there after a new start, also a sign-in without an end date');

  // ---- signing out and deleting touch only one ----
  await website('signOut', a);
  await website('start', a);
  assert.deepEqual([(await state(a)).auth, (await state(b)).page.checks.input.usable], ['out', true]);
  await page.locator('.side-settings').first().click();
  await page.getByRole('button', { name: 'Delete Work (2)' }).click();
  await page.locator('dialog.confirm').getByRole('button', { name: 'Delete website' }).click();
  await page.locator('.site-card', { hasText: 'Work (2)' }).waitFor({ state: 'detached' });
  assert.deepEqual((await call('sites')).map((s) => s.site.name), ['test', 'Work', 'Home']);
  assert.equal((await talk(b, 'still here')).content, 'You said: still here');
  await assert.rejects(call('removeSite', { id: b }), /Not allowed/, 'only the button with its question can delete one');
  ok('signing out and deleting change only the one website');
  }

  if (part === 'signin') {
  // ---- a message that needs a sign-in ----
  await set({ url: site.url });
  await wait(100); // the window hears about the address at once, also while the list of models is still on its way
  await page.locator('.picker-button').first().click();
  await page.locator('.menu').getByRole('menuitemradio', { name: 'test' }).click();
  await page.locator('.composer textarea').fill('hello after signing in');
  await page.keyboard.press('Enter');
  await page.locator('.site-wait h3', { hasText: 'Sign in to test' }).waitFor();
  await page.locator('.site-panel .browser-foot', { hasText: 'Sign-in needed' }).waitFor();
  await shot('1-sign-in');
  const id = (await call('conversations'))[0].id;
  assert.equal((await last(id)).task.state, 'WAITING_RELAY');
  assert.equal(site.sent.length, 0);
  await inSite("document.querySelector('[name=user]').value = 'careful'; document.querySelector('[name=word]').value = 'x'; document.querySelector('button').click()");
  await page.locator('.site-wait h3', { hasText: 'needs something only you can do' }).waitFor().catch(() => {}); // the card may keep its first words
  await until('the code page', () => inSite('!!document.querySelector("[name=code]")'));
  await wait(1500);
  assert.equal(site.sent.length, 0, 'the code is left to the user');
  await inSite("document.querySelector('[name=code]').value = '123456'; document.querySelector('button').click()");
  assert.equal((await done(id)).content, 'You said: hello after signing in');
  await page.locator('.site-wait').waitFor({ state: 'detached' });
  assert.equal(site.sent.length, 1);
  assert.equal((await state()).auth, 'in');
  await shot('2-went-on');
  ok('a message waits for the sign-in and the code, then goes on by itself and is sent once');

  // ---- it runs out ----
  site.expire();
  await inSite('location.reload()');
  const more = await send('second message', id);
  await until('it waits again', async () => (await last(id)).task?.state === 'WAITING_RELAY');
  await inSite("document.querySelector('[name=user]').value = 'anna'; document.querySelector('[name=word]').value = 'x'; document.querySelector('button').click()");
  assert.equal((await done(more)).content, 'You said: second message');
  site.expire();
  await inSite('location.reload()');
  const stopped = await send('third message', id);
  await until('it waits', async () => (await last(id)).task?.state === 'WAITING_RELAY');
  await page.locator('.site-wait').getByRole('button', { name: 'Cancel task' }).click();
  assert.equal((await done(stopped)).task.state, 'CANCELLED');
  assert.deepEqual(site.sent.map((s) => s.text.split('\n')[0]), ['hello after signing in', 'second message']);
  ok('an expired sign-in pauses again, and waiting can be stopped');
  }

  if (part === 'experimental') {
  // ---- joining and leaving ----
  const openPage = async () => { await page.locator('.side-settings', { hasText: 'Settings' }).click(); await page.locator('[data-tour="page-experimental"]').click(); };
  const restart = async (button) => {
    let again = false;
    app.process().stdout.on('data', (d) => { if (String(d).includes('starts again')) again = true; });
    await app.evaluate(({ app: a }) => { a.relaunch = () => console.log('starts again'); }); // the test starts it itself
    const closed = app.waitForEvent('close');
    await page.getByRole('button', { name: button }).click();
    await page.getByText('Getting ready and restarting').waitFor();
    await closed;
    assert.ok(again, 'it asked to be started again');
    await launch();
    await page.locator('.composer').waitFor();
  };
  assert.equal(await page.locator('.side-sites').count(), 0);
  await page.locator('.picker-button').first().click();
  await page.locator('.menu').waitFor();
  assert.equal(await page.locator('.menu').getByRole('button', { name: 'Add website' }).count(), 0);
  await page.keyboard.press('Escape');
  await assert.rejects(call('addSite', { url: site.url, name: 'x' }), /experimental feature/);
  await assert.rejects(call('setExperimental', { on: true }), /Not allowed/);
  await openPage();
  await page.getByText('You use them at your own risk.').waitFor();
  await shot('1-off');
  ok('at first nothing of it is there, and the page says what is in it and what can go wrong');
  await restart(/switch on and restart/);
  await page.locator('.side-sites').waitFor();
  ID = (await call('addSite', { url: site.url, name: 'mine' })).site.id;
  await set({ actions: GIVEN });
  first = (await say('Hello')).id;
  await call('saveSettings', { provider: 'website', model: ID });
  await openPage();
  await page.getByText('You are a beta tester').waitFor();
  await shot('2-on');
  await restart('Switch off and restart');
  assert.equal(await page.locator('.side-sites').count(), 0);
  assert.deepEqual([await call('sites'), (await call('bootstrap')).settings.provider], [[], 'ollama']);
  await page.locator('.chat-open').first().click();
  await page.locator('.reply').first().waitFor();
  await shot('3-old-chat');
  await assert.rejects(send('and now?', first), /experimental feature/);
  await openPage();
  await restart(/switch on and restart/);
  assert.equal((await info()).site.name, 'mine');
  assert.equal((await say('Hello again', first)).m.task.state, 'COMPLETED');
  ok('one click switches it on or off with a restart, and what was set up comes back');
  }

  if (part === 'file') {
  // ---- switching functions off ----
  await set({ search: 'on', custom: [{ id: 'mine', name: 'Think hard', kind: 'button', steps: [{ target: GIVEN.think, run: 'on', text: '' }], choices: [], choice: '', when: 'message' }] });
  const row = (name) => page.locator('.part').filter({ has: page.locator('.part-head b', { hasText: name }) });
  const saveIt = async () => { await page.getByRole('button', { name: 'Save configuration' }).click(); await page.getByText('Everything is saved.').waitFor(); };
  await page.locator('.side-settings').first().click();
  await page.locator('.site-open').first().click();
  for (const name of ['Thinking', 'Search', 'Attachment', 'Think hard']) await row(name).last().getByRole('button', { name: 'Switch off' }).click();
  assert.equal(await row('Message box').getByRole('button', { name: 'Switch off' }).count(), 0);
  await saveIt();
  await row('Search').scrollIntoViewIfNeeded();
  await shot('1-off');
  assert.deepEqual([(await info()).site.off, (await info()).site.custom[0].off], [['think', 'search', 'file'], true]);
  await page.getByRole('button', { name: 'Use in chat' }).click();
  await page.locator('.composer textarea').waitFor();
  assert.deepEqual([await page.locator('.switch-think, .switch-search').count(), await page.locator('.own-button').count()], [0, 0]);
  await shot('2-chat');
  await say('without them');
  assert.deepEqual([site.sent.at(-1).deepThink, site.sent.at(-1).search], ['false', 'false'], 'nothing is set on the page');
  ok('switched off, a function is neither in the chat nor done on the page, and what was chosen for it stays');

  // ---- the configuration as a file ----
  const path = join(profile, 'mine.json');
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async (_w, o) => { globalThis.asked = o; return { canceled: false, filePath: p }; }; }, path);
  await page.locator('.side-settings').first().click();
  await page.locator('.site-open').first().click();
  await page.getByRole('button', { name: 'Save as a file' }).click();
  await until('the file', () => { try { return readFileSync(path, 'utf8').endsWith('}\n'); } catch { return false; } });
  assert.match(await app.evaluate(() => globalThis.asked.defaultPath), /test\.json$/);
  for (const name of ['Search', 'Think hard']) await row(name).last().getByRole('button', { name: 'Switch on' }).click();
  await saveIt();
  const setup = page.locator('.site-setup input[type="file"]');
  writeFileSync(join(profile, 'wrong.json'), '{"a":1}');
  await setup.setInputFiles(join(profile, 'wrong.json'));
  await page.locator('.error-bar', { hasText: 'not a website configuration' }).waitFor();
  await setup.setInputFiles(path);
  await page.getByText('mine.json was loaded.').waitFor();
  await page.getByText('mine.json was loaded.').scrollIntoViewIfNeeded();
  await shot('3-loaded');
  assert.deepEqual((await info()).site.off, ['think', 'file'], 'nothing counts before it is saved');
  await saveIt();
  const { site: a } = await info();
  assert.deepEqual(a.off, ['think', 'search', 'file']);
  await page.getByRole('button', { name: 'All websites' }).click();
  await page.getByRole('button', { name: 'Add website' }).first().click();
  const dialog = page.locator('dialog.add-site');
  await dialog.locator('input[type="file"]').first().setInputFiles(path);
  await dialog.getByText('mine.json was loaded.').waitFor();
  assert.equal(await dialog.getByLabel('1. Website address').inputValue(), site.url);
  await shot('4-add');
  await dialog.getByLabel('2. Name').fill('From the file');
  await dialog.getByRole('button', { name: 'Add and open' }).click();
  await page.locator('.site-head h2', { hasText: 'From the file' }).waitFor();
  const b = (await call('sites')).map((x) => x.site).find((x) => x.name === 'From the file');
  assert.deepEqual({ ...b, id: a.id, name: a.name }, a);
  ok('a configuration is saved as a .json file and loaded again, into the same website or as a new one');
  }

  if (part === 'setup') {
  // ---- choosing parts on the page ----
  await set({ url: site.url, actions: {}, custom: [] });
  await page.locator('.side-settings').first().click();
  await page.locator('.site-open').first().click();
  await page.getByRole('button', { name: 'Open session', exact: true }).click();
  await until('open', async () => (await state()).page?.checks.input);
  const row = (name) => page.locator('.part').filter({ has: page.locator('.part-head b', { hasText: name }) });
  const picking = async (name) => { await row(name).getByRole('button', { name: /^Choose/ }).click(); await until(`choosing ${name}`, async () => (await state()).picking); await until('the sheet', () => inSite('!!document.querySelector("[data-cinderpanda]")')); };
  const chosen = async (name, status) => { await until(`${name} chosen`, async () => !(await state()).picking); await row(name).locator('.tone', { hasText: status }).first().waitFor(); };

  await picking('Message box');
  await mouse('.x9send', { click: true });
  assert.ok((await state()).picking, 'a button can\'t be the message box, so choosing goes on');
  await mouse('textarea', { click: false });
  await shot('1-choosing');
  // The page is drawn over the window by the main process, so its place and its picture are looked at there.
  const drawn = await app.evaluate(async ({ BrowserWindow, webContents }, f) => { const wc = webContents.getAllWebContents().find((w) => w.session.storagePath?.toLowerCase().endsWith(f)); const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')); return { at: win.contentView.children.find((v) => v.webContents === wc).getBounds(), png: (await wc.capturePage()).toPNG().toString('base64') }; }, folder(ID));
  const place = await page.locator('.browser-area').evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  for (const k of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(drawn.at[k] - place[k]) <= 1, `${k}: ${JSON.stringify([drawn.at, place])}`);
  writeFileSync(join(shots, '1-choosing-page.png'), Buffer.from(drawn.png, 'base64'));
  await mouse('textarea');
  await chosen('Message box', 'Valid');
  await inSite("document.querySelector('textarea').value = 'x'; document.querySelector('textarea').dispatchEvent(new Event('input'))");
  await picking('Send');
  await mouse('.x9send');
  await chosen('Send', 'Valid');
  assert.equal(site.sent.length, 0, 'choosing the send button sends nothing');
  await inSite("document.querySelector('textarea').value = ''; document.querySelector('textarea').dispatchEvent(new Event('input'))");
  await picking('Search');
  await mouse('.flip-button:nth-of-type(2)', { modifiers: ['alt'] });
  assert.equal(await inSite('document.querySelectorAll(".flip-button")[1].getAttribute("aria-pressed")'), 'true', 'with Alt the page itself gets the click');
  await mouse('.flip-button:nth-of-type(2)');
  await chosen('Search', 'Valid');
  await picking('New chat');
  await page.keyboard.press('Escape');
  await chosen('New chat', 'Valid'); // recognized by its label
  assert.equal(await inSite('!!document.querySelector("[data-cinderpanda]")'), false, 'nothing of it stays on the page');
  ok('parts are chosen by pointing at them, wrong ones are refused, nothing on the page is pressed, and Escape cancels');

  // ---- trying them ----
  for (const [name, says] of [['Message box', 'A word was written'], ['Send', 'Nothing was sent'], ['Search', 'switched over and back'], ['New chat', 'empty chat']]) {
    await row(name).getByRole('button', { name: 'Try it' }).click();
    await row(name).locator('.part-tried.good', { hasText: says }).waitFor();
  }
  assert.equal(site.sent.length, 0);
  assert.equal(await inSite('document.querySelector("textarea").value'), '');

  // ---- an own action ----
  await page.getByRole('button', { name: 'Add a button' }).click();
  const mine = page.locator('.part').last();
  await mine.getByLabel('Name').fill('Think hard');
  await mine.getByLabel('When').selectOption('message');
  await mine.getByRole('button', { name: 'Add one step' }).click();
  await until('choosing', async () => (await state()).picking);
  await until('the sheet', () => inSite('!!document.querySelector("[data-cinderpanda]")'));
  await mouse('.flip-button:nth-of-type(1)');
  await chosen('Think hard', 'Valid');
  await mine.getByLabel('What to do').selectOption('on');
  await mine.getByLabel('Name').fill('Delete it');
  assert.equal(await mine.getByLabel('When').isDisabled(), true, 'something that deletes only by hand');
  await mine.getByLabel('Name').fill('Think hard');
  await mine.getByLabel('When').selectOption('message');
  await shot('2-chosen');

  // ---- leaving and saving ----
  await page.getByRole('button', { name: 'All websites' }).click();
  await page.locator('dialog.confirm', { hasText: 'Save your changes?' }).getByRole('button', { name: 'Keep editing' }).click();
  await page.getByRole('button', { name: 'Save configuration' }).click();
  await page.getByText('Everything is saved.').waitFor();
  const saved = (await info()).site;
  assert.deepEqual([Object.keys(saved.actions).sort(), saved.custom.map((c) => c.name)], [['input', 'search', 'send'], ['Think hard']]);
  assert.ok(!['class', 'position'].includes(saved.actions.input.list[0].by), JSON.stringify(saved.actions.input.list));
  assert.equal((await say('with my own step')).m.content, 'You said: with my own step');
  assert.equal(site.sent.at(-1).deepThink, 'true');
  ok('every part can be tried without sending anything, own actions run when they should, and unsaved changes are asked about');

  // ---- the page changes ----
  await inSite("document.querySelector('textarea').className = 'other'; document.querySelector('.flip-button:nth-of-type(1)').remove()");
  await row('Message box').locator('.tone', { hasText: 'Valid' }).waitFor();
  await row('Think hard').locator('.tone', { hasText: 'Invalid' }).waitFor();
  await row('Think hard').getByText('Something else is in its place now.').waitFor(); // the button that moved up is not taken for it
  await inSite("document.querySelector('textarea').disabled = true");
  await row('Message box').locator('.tone', { hasText: 'Temporarily unavailable' }).waitFor();
  await shot('3-changed');
  await inSite('location.reload()');
  await row('Think hard').locator('.tone', { hasText: 'Valid' }).waitFor();
  ok('changes on the page show up by themselves, with the reason');

  await until('the page is free again after the message', async () => !(await state()).working);
  await page.getByText('A task is using this website right now.').waitFor({ state: 'detached' });

  // ---- a narrow window ----
  const size = (w) => app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows().find((y) => y.webContents.getURL().endsWith('index.html')).setContentSize(x, 780), w);
  await upright();
  await until('the page is shown', visible);
  await size(600);
  await until('the page makes room for the sidebar', async () => !await visible());
  await page.locator('.scrim').click({ position: { x: 560, y: 400 } });
  await until('the page is back', visible);
  for (const name of ['All websites', 'Change the logo']) await page.getByRole('button', { name }).click({ trial: true }); // nothing lies over them
  await shot('3-narrow');
  await size(1280);
  await page.getByRole('button', { name: 'Show sidebar' }).click();
  ok('in a narrow window the page never lies over the sidebar');

  // ---- an own logo ----
  await page.getByRole('button', { name: 'Change the logo' }).click();
  const dialog = page.locator('dialog.logo-dialog');
  const pictures = join(shots, 'pictures');
  mkdirSync(pictures, { recursive: true });
  const svg = join(pictures, 'mine.svg');
  writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><script>window.top.bad = 1</script><circle cx="10" cy="10" r="9" fill="red"/></svg>');
  await dialog.getByRole('radio', { name: 'Your own picture' }).click();
  await dialog.locator('input[type=file]').setInputFiles(svg);
  await dialog.locator('canvas').waitFor();
  await dialog.getByRole('button', { name: 'Fill the square' }).click();
  await wait(300);
  await shot('4-logo');
  assert.equal((await info()).site.logo.kind, 'brand', 'nothing is saved before Save');
  await dialog.getByRole('button', { name: 'Save logo' }).click();
  await page.locator('.site-logo-button img.site-logo').waitFor();
  const corner = await page.evaluate(async (id) => { const url = (await window.cinderpanda.call('siteLogo', { id })).ok; const i = new Image(); i.src = url; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [i.width, i.height, x.getImageData(2, 2, 1, 1).data[3], window.bad ?? 0]; }, ID);
  assert.deepEqual(corner, [256, 256, 0, 0], 'square, and still see-through');
  const wrong = join(pictures, 'wrong.png');
  writeFileSync(wrong, 'no picture');
  await page.getByRole('button', { name: 'Change the logo' }).click();
  await dialog.locator('input[type=file]').setInputFiles(wrong);
  await dialog.getByText('This picture could not be opened.').waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  ok('an own logo is previewed, placed and saved with its see-through parts, and a broken picture is refused');

  // ---- tools ----
  await set({ tools: true, custom: [], search: 'keep' });
  const asking = await send(`Look around. FOLDER=${shots}`);
  await until('it asks first', async () => (await last(asking)).task?.state === 'AWAITING_APPROVAL');
  await page.getByRole('button', { name: 'Back to the chat' }).or(page.locator('.chat-open').first()).first().click();
  await page.locator('.chat-open').first().click();
  await page.locator('.approval').getByRole('button', { name: 'Approve once' }).click();
  const t = { m: await done(asking) };
  await shot('5-tools');
  assert.match(t.m.content, /^I look at that\.[\s\S]*The tool said something with \d+ characters\.$|^The tool said something with \d+ characters\.$/);
  assert.ok(t.m.task.steps.some((s) => s.kind === 'files' && s.status === 'ok'), JSON.stringify(t.m.task.steps));
  assert.match(site.sent.at(-2).text, /# How to use tools/);
  assert.doesNotMatch(site.sent.at(-1).text, /# How to use tools/);
  ok('with tools switched on, the website asks for a tool, Cinderpanda runs it, and the answer comes back');
  }

  if (part === 'languages') {
  // ---- the overview and the workspace in every language, at four widths ----
  await set({ url: site.url });
  await website('start');
  const bad = [];
  await upright();
  // Some of them only: node test/e2e/website.mjs <folder> languages pl,de
  for (const id of (process.argv[4] ?? 'pl,de,fr,es,pt,it,nl,ja,zh,ko,en').split(',')) {
    const words = JSON.parse(readFileSync(`src/ui/i18n/${id}.json`, 'utf8'));
    await call('saveSettings', { language: id });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')).setContentSize(1280, 860));
    await page.reload();
    await page.locator('.composer').waitFor();
    await page.locator('.side-settings').first().click();
    await page.locator('.site-card').first().waitFor();
    for (const [view, width] of ['cards', 'setup'].flatMap((v) => [1280, 900, 700, 430].map((w) => [v, w]))) {
      if (view === 'setup' && width === 1280) { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html')).setContentSize(1280, 860)); await page.locator('.scrim').waitFor({ state: 'hidden' }); await page.locator('.site-open').first().click(); await page.getByRole('button', { name: words['Close session'] ?? 'Close session', exact: true }).waitFor(); await page.locator('.part .tone.good').first().waitFor(); await page.locator('.site-setup details').evaluate((d) => { d.open = true; }); }
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html')).setContentSize(w, 860), width);
      await page.waitForTimeout(150);
      const out = await page.evaluate(() => {
        const top = document.querySelector('.sites'); const o = [...top.querySelectorAll('.site-setup-body, .sites-body')].some((x) => x.scrollWidth > x.clientWidth + 1) ? ['scrolls sideways'] : [];
        for (const el of top.querySelectorAll('button, h2, h3, h4, label, summary, small, p, select')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > innerWidth + 1 || r.left < -1 || (el.tagName === 'BUTTON' && !el.matches('.site-logo-button') /* its pencil hangs over the edge on purpose */ && el.textContent.trim() && el.scrollWidth > el.clientWidth + 2))) o.push(`${el.tagName}: ${el.innerText.slice(0, 50)}`); }
        return o;
      });
      if (out.length) bad.push([id, view, width, ...out.slice(0, 4)]);
      if ((id === 'de' || id === 'ja') && width !== 900) await shot(`6-${id}-${view}-${width}`);
    }
  }
  assert.deepEqual(bad, []);
  ok('all 11 languages, four widths, nothing cut off');
  }

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).close());
  await Promise.race([app.waitForEvent('close'), wait(15_000).then(() => { throw new Error('the app did not close'); })]);
  assert.deepEqual(problems, []);
  ok('no errors in the window, and the app closes with its pages');
} catch (e) { await shot(`failed-${part}`).catch(() => {}); console.error(e, problems, JSON.stringify(await state().catch(String))); process.exitCode = 1; } finally { await app.close().catch(() => {}); await site.stop().catch(() => {}); setTimeout(() => process.exit(), 500); }
