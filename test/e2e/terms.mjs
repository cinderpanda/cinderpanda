// The terms in the real app: first of all, in every language, and again when the website has newer ones.
// The website is a stand-in on this PC. Usage: node test/e2e/terms.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { TERMS } from '../../src/shared/terms.ts';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-'));
const start = async (site = '', width = 1100) => {
  const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=de'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_TERMS: site } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  page.setDefaultTimeout(15_000);
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setContentSize(x, y), [w, h]);
  await size(width, 780);
  return { app, page, size, box: page.locator('.terms-dialog') };
};
const call = (page, method, arg) => page.evaluate(([x, y]) => window.cinderpanda.call(x, y), [method, arg]);
const cut = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.terms-dialog button, .terms-dialog h2, .terms-dialog h3, .terms-dialog p, .terms-dialog label, .terms-dialog select')) {
    const r = el.getBoundingClientRect();
    if (el.scrollWidth > el.clientWidth + 2 || r.left < 0 || r.right > innerWidth + 1 || (!el.closest('.terms-body') && (r.top < 0 || r.bottom > innerHeight + 1))) out.push(`${el.tagName}: ${el.innerText.slice(0, 50)}`);
  }
  const body = document.querySelector('.terms-body');
  if (body.clientHeight < 180) out.push(`only ${body.clientHeight} pixels to read in`);
  return out;
});

let x = await start();
try {
  await x.box.getByRole('heading', { name: 'Bevor es losgeht' }).waitFor();
  assert.equal(await x.page.locator('.composer, .welcome-dialog').count(), 0, 'nothing else is there yet');
  assert.ok((await x.box.innerText()).includes(new Date(`${TERMS.updated}T12:00:00`).toLocaleDateString('de', { dateStyle: 'long' })), 'when they were last updated');
  assert.ok(await x.box.locator('.primary').isDisabled());
  assert.match((await call(x.page, 'send', { text: 'Hi', provider: 'ollama', model: 'x' })).error, /accept the terms first/, 'the core refuses, whatever the window does');
  for (let i = 0; i < 3; i++) await x.page.keyboard.press('Escape');
  assert.ok(await x.box.isVisible(), 'Escape does not get past them');
  for (const id of ['pl', 'fr', 'es', 'pt', 'it', 'nl', 'ja', 'zh', 'ko', 'en', 'de']) {
    await x.box.locator('select').selectOption(id);
    const words = id === 'en' ? {} : JSON.parse(readFileSync(`src/ui/i18n/${id}.json`, 'utf8'));
    await x.box.getByRole('button', { name: words['Accept Terms'] ?? 'Accept Terms', exact: true }).waitFor();
    assert.equal(await x.box.locator('.terms p').last().innerText(), words[TERMS.sections.at(-1).text.at(-1)] ?? TERMS.sections.at(-1).text.at(-1));
    for (const [w, h] of [[1100, 780], [480, 600]]) { await x.size(w, h); await x.page.waitForTimeout(120); assert.deepEqual(await cut(x.page), [], `${id} ${w}`); if (['en', 'de', 'pl'].includes(id)) await x.page.screenshot({ path: join(shots, `terms-${id}-${w}.png`) }); }
  }
  const gone = x.app.waitForEvent('close');
  await x.box.getByRole('button', { name: 'Cinderpanda schließen' }).click();
  await gone;
  console.log('ok  the terms come first, in 11 languages, and nothing works without them');

  x = await start();
  await x.box.getByRole('checkbox').check();
  await x.box.getByRole('button', { name: 'Bedingungen akzeptieren' }).click();
  await x.page.locator('.welcome-dialog').waitFor();
  assert.equal(await x.box.count(), 0);
  assert.equal((await call(x.page, 'saveSettings', { language: 'en', tour: { welcomed: true, again: false } })).error, undefined);
  await x.app.close();
  console.log('ok  closing accepts nothing, accepting leads on');

  // The website has newer ones. What it sends is text, never a part of the page.
  const later = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  let release;
  const wait = new Promise((done) => { release = done; });
  const server = createServer(async (_q, r) => { await wait; r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ updated: later, sections: [{ title: 'Skills', text: ['A <b>new</b> rule <img src=x onerror=alert(1)>'] }] })); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  x = await start(`http://127.0.0.1:${server.address().port}/terms`);
  await x.page.locator('.composer').waitFor();
  await x.page.locator('.composer textarea').fill('Half a thought');
  assert.equal(await x.box.count(), 0, 'the start does not wait for the website');
  release();
  await x.box.getByRole('heading', { name: 'The terms have changed' }).waitFor();
  await x.box.getByText('A <b>new</b> rule <img src=x onerror=alert(1)>', { exact: true }).waitFor();
  assert.equal(await x.box.locator('img, b').count(), 0);
  await x.page.screenshot({ path: join(shots, 'terms-new.png') });
  await x.box.getByRole('checkbox').check();
  await x.box.getByRole('button', { name: 'Accept Terms' }).click();
  await x.box.waitFor({ state: 'detached' });
  assert.equal(await x.page.locator('.composer textarea').inputValue(), 'Half a thought', 'nothing typed is lost');
  await x.app.close();
  server.close();

  x = await start('http://127.0.0.1:9/terms');
  await x.page.locator('.composer').waitFor();
  await x.page.waitForTimeout(800);
  assert.equal(await x.box.count(), 0, 'not asked twice, also without the website');
  await x.page.getByRole('button', { name: 'Settings' }).first().click();
  await x.page.locator('.terms-again summary').click();
  await x.page.locator('.terms-again').getByText('A <b>new</b> rule').waitFor();
  await x.page.locator('.terms-again').scrollIntoViewIfNeeded();
  await x.page.screenshot({ path: join(shots, 'terms-settings.png') });
  console.log('ok  newer terms are asked for once, and can be read again in the settings');
} finally { await x.app.close().catch(() => {}); }
