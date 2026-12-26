// Every language in the real app: found from Windows, switched at once, kept after a restart, and no
// text that is cut off. Also that playing the introduction again changes nothing the user has.
// Sends nothing anywhere. Usage: node test/e2e/languages.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { acceptTerms } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
const ids = ['pl', 'de', 'fr', 'es', 'pt', 'it', 'nl', 'ja', 'zh', 'ko', 'en'];
const words = Object.fromEntries(ids.map((id) => [id, JSON.parse(readFileSync(`src/ui/i18n/${id}.json`, 'utf8'))]));
const start = async (lang, first = acceptTerms) => {
  const app = await _electron.launch({ executablePath: electronPath, args: ['.', `--lang=${lang}`], env: { ...process.env, CINDERPANDA_PROFILE: profile } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  page.setDefaultTimeout(15_000);
  await first(page);
  await page.locator('.composer').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 860));
  return { app, page };
};
const call = async (page, method, arg) => { const r = await page.evaluate(([x, y]) => window.cinderpanda.call(x, y), [method, arg]); if (!r || 'error' in r) throw new Error(`${method}: ${r?.error}`); return r.ok; };
const shot = (page, n) => page.screenshot({ path: join(shots, `lang-${n}.png`) });
// Buttons, tabs and headings whose text is wider than they are, or that stick out of the window.
const cut = (page) => page.evaluate(() => {
  const out = [];
  const top = document.querySelector('dialog[open]') ?? document.body;
  for (const el of top.querySelectorAll('button, nav span, h2, h3, h4, label, .field > span, .tour-card *, select, summary')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !el.innerText?.trim() || getComputedStyle(el).visibility === 'hidden') continue;
    if (el.closest('.chat-item, .chats, .sr')) continue;
    const wide = [el, ...el.querySelectorAll('*')].some((x) => x.clientWidth && x.scrollWidth > x.clientWidth + 1 && !['visible', 'auto', 'scroll'].includes(getComputedStyle(x).overflowX));
    if (wide || r.right > innerWidth + 1 || r.left < -1) out.push(`${el.tagName}.${el.className}: ${el.innerText.slice(0, 60)}`);
    else if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 2) out.push(`spills ${el.className}: ${el.innerText.slice(0, 60)}`);
  }
  const pen = document.createElement('canvas').getContext('2d');
  for (const el of top.querySelectorAll('select')) {
    const c = getComputedStyle(el); if (!el.clientWidth) continue;
    pen.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
    if (pen.measureText(el.selectedOptions[0]?.text ?? '').width > el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - 16) out.push(`choice: ${el.selectedOptions[0].text}`);
  }
  for (const el of top.querySelectorAll('input[placeholder], textarea[placeholder]')) {
    const c = getComputedStyle(el);
    pen.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
    const room = (el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)) * (el.tagName === 'TEXTAREA' ? Math.max(1, el.rows) : 1);
    if (room > 0 && pen.measureText(el.placeholder).width > room) out.push(`hint: ${el.placeholder}`);
  }
  return [...new Set(out)];
});
// The first screen follows Windows, and a choice there counts for everything after it.
const greeted = async (page) => {
  const box = page.locator('.terms-dialog');
  await box.getByText(words.pl['Hi, I\'m Cinderpanda']).waitFor();
  console.log('ok a Polish Windows gets a Polish first start');
  await box.locator('.languages').getByText('Français').click();
  await box.getByText(words.fr['Hi, I\'m Cinderpanda']).waitFor();
  await shot(page, 'welcome-fr');
  await acceptTerms(page);
};
let { app, page } = await start('pl-PL', greeted);
const bad = [];
// Every text on the screen with three or more English words in a row of its own, to compare with the English run.
const sentences = (page) => page.evaluate(() => {
  const top = document.querySelector('dialog[open]') ?? document.body;
  const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
  const out = new Set();
  while (walker.nextNode()) { const n = walker.currentNode; const x = n.data.trim(); if (/^[\w.-]+\.\w+\/\S*$/.test(x)) continue; /* a web address */ if ((x.match(/[A-Za-z]{2,}/g) ?? []).length >= 3 && n.parentElement.getClientRects().length && !n.parentElement.closest('code, pre, select, option, [lang]:not(html), .user, .chats')) out.add(x); }
  return [...out];
});
const said = {};
const look = async (id, place) => { for (const x of await cut(page)) bad.push(`${id} ${place}: ${x}`); (said[id] ??= new Set()); for (const x of await sentences(page)) said[id].add(`${place}: ${x}`); };
try {
  await page.locator('.welcome-dialog').getByText(words.fr['How should I think?']).waitFor(); // the choice of the first screen goes on
  await page.getByRole('button', { name: words.fr['Skip the introduction'] }).click();
  await page.locator('.welcome-dialog').waitFor({ state: 'detached' });

  // Something of the user's, to see that it stays.
  await call(page, 'saveSettings', { customInstructions: 'Keep it short.', provider: 'relay', model: 'deepseek' });
  await call(page, 'send', { text: 'How much memory is free?', provider: 'relay', model: 'deepseek' });
  await page.waitForTimeout(800);
  await page.reload();
  await page.locator('.composer').waitFor();
  await page.locator('.sidebar').getByText('How much memory is free?').first().click();
  const pages = ['general', 'guides', 'permissions', 'models', 'keys', 'connections', 'market', 'theme', 'fonts', 'experimental'];
  for (const id of ids) {
    const w = words[id];
    if (!await page.locator('dialog.settings').count()) await page.locator('[data-tour=settings]').click();
    await page.locator('[data-tour=page-general]').click();
    await page.locator('select[aria-label]').first().selectOption(id);
    await page.locator('dialog.settings nav h2').getByText(w.Settings, { exact: true }).waitFor(); // at once, no restart
    assert.equal(await page.evaluate(() => document.documentElement.lang), id === 'zh' ? 'zh-Hans' : id);
    for (const p of pages) {
      await page.locator(`[data-tour=page-${p}]`).click();
      await page.waitForTimeout(p === 'models' || p === 'guides' || p === 'connections' ? 700 : 250);
      await look(id, p);
      if (['pl', 'de', 'ja', 'ko', 'zh', 'fr'].includes(id) || p === 'general') await shot(page, `${id}-${p}`);
    }
    await page.keyboard.press('Escape');
    await page.locator('dialog.settings').waitFor({ state: 'detached' });
    await page.waitForTimeout(250);
    await look(id, 'main');
    await shot(page, `${id}-main`);
    for (const menu of ['model', 'think']) {
      const button = page.locator(`[data-tour=${menu}] button, button[data-tour=${menu}]`).first();
      if (!await button.count()) continue;
      await button.click();
      await page.waitForTimeout(350);
      await look(id, `${menu} menu`);
      await shot(page, `${id}-${menu}`);
      await page.keyboard.press('Escape');
    }
    console.log(`ok ${id}`);
  }
  for (const id of ids) if (id !== 'en') for (const x of said[id]) if (said.en.has(x) && !/How much memory is free|^fonts: [A-Z][\w-]*( [A-Z]\w*)*$|^connections: [A-Z]\w+([ /][A-Z]\w*)+$|Keep it short|Roblox Studio \(MCP\)|^market: remote control, control my pc/.test(x)) bad.push(`${id} still English, ${x}`);
  for (const b of new Set(bad)) console.log('   look at', b);

  // Kept after a restart, also when Windows speaks another language.
  await call(page, 'saveSettings', { language: 'ko' });
  const before = { settings: (await call(page, 'bootstrap')).settings, chats: (await call(page, 'bootstrap')).conversations.map((c) => c.id) };
  await app.close();
  ({ app, page } = await start('de-DE'));
  await page.getByText(words.ko['New chat']).first().waitFor();
  console.log('ok the choice is kept');

  // The introduction again: now, and at the next start.
  await page.locator('[data-tour=settings]').click();
  await page.getByRole('button', { name: words.ko['Show it now'] }).click();
  await page.locator('.welcome-dialog').waitFor();
  await page.getByRole('button', { name: words.ko['Skip the introduction'] }).click();
  await page.locator('.welcome-dialog').waitFor({ state: 'detached' });
  if (!await page.locator('dialog.settings').count()) await page.locator('[data-tour=settings]').click();
  await page.getByText(words.ko['Show it again at the next start']).click();
  await page.waitForTimeout(300);
  await app.close();
  ({ app, page } = await start('de-DE'));
  await page.locator('.welcome-dialog').waitFor();
  await page.getByRole('button', { name: words.ko['Skip the introduction'] }).click();
  await page.waitForTimeout(400);
  const after = await call(page, 'bootstrap');
  assert.deepEqual(after.settings, before.settings, 'the settings are the same');
  assert.deepEqual(after.conversations.map((c) => c.id), before.chats, 'the chats are the same');
  await app.close();
  ({ app, page } = await start('de-DE'));
  await page.waitForTimeout(700);
  assert.equal(await page.locator('.welcome-dialog').count(), 0, 'only once more');
  console.log('ok the introduction again, now and at the next start, changes nothing else');
  if (bad.length) process.exitCode = 1;
} catch (e) { console.error('FAILED', e); await shot(page, 'failed').catch(() => {}); process.exitCode = 1; } finally { await app.close().catch(() => {}); }
