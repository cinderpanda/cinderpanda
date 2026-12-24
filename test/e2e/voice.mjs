// Voice input in the real app, with the real speech program: choosing and installing it in the marketplace,
// the microphone only after the switch, talking, the beeps, and stopping. Chromium plays a recording as the
// microphone, and a stand-in plays the model.
// Usage: node test/e2e/voice.mjs <folder for screenshots> <folder with whisper-bin-x64.zip, ggml-small-q5_1.bin and talk.wav>     (build first)
// talk.wav: a second of silence, "How do I turn the picture to the right in this program?", and some seconds of silence.
import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { settle } from './settle.mjs';

const [shots, from] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-voice-'));
const files = createServer((req, res) => { const f = join(from, req.url.slice(1)); if (!existsSync(f)) return void res.writeHead(404).end(); res.setHeader('content-length', statSync(f).size); createReadStream(f, { highWaterMark: 1 << 20 }).pipe(res); });
const asked = [];
const MODEL = { name: 'alpha:8b', model: 'alpha:8b', digest: 'a', size: 5e9, details: { parameter_size: '8B', quantization_level: 'Q4' } };
const ollama = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', async () => {
    const json = (x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
    if (req.url === '/api/tags' || req.url === '/api/ps') return json({ models: [MODEL] });
    if (req.url === '/api/version') return json({ version: '99.0.0' });
    if (req.url === '/api/show') return json({ capabilities: ['completion', 'tools'], model_info: { 'x.context_length': 32768 } });
    if (req.url !== '/api/chat') return json({});
    asked.push(JSON.parse(body).messages.at(-1).content);
    await new Promise((ok) => setTimeout(ok, 5000)); // it thinks
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.end(`${JSON.stringify({ model: 'alpha:8b', message: { role: 'assistant', content: 'Click "Rotate".' }, done: true, done_reason: 'stop', eval_count: 5, prompt_eval_count: 5 })}\n`);
  });
});
const port = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const [filesAt, ollamaAt] = [await port(files), await port(ollama)];
const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve(from, 'talk.wav')}`], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_VERIFIED: '', CINDERPANDA_OLLAMA: `http://127.0.0.1:${ollamaAt}`, CINDERPANDA_VOICE: `http://127.0.0.1:${filesAt}` } });
const page = await app.firstWindow();
page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
page.on('console', (m) => { if (m.type() === 'error') { console.error('CONSOLE', m.text()); process.exitCode = 1; } });
page.setDefaultTimeout(20_000);
const call = (method, params) => page.evaluate(async ([m, p]) => { const r = await window.cinderpanda.call(m, p); if (r.error) throw new Error(r.error); return r.ok; }, [method, params]);
const shot = async (n) => { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `voice-${n}.png`) }); };
const may = (what) => page.evaluate((w) => navigator.mediaDevices.getUserMedia(w).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'yes'; }, (e) => e.name), what);

try {
  await settle(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 820));
  await call('saveSettings', { provider: 'ollama', model: 'alpha:8b', autoDepth: false, depth: 'none' });
  await page.reload();

  // The microphone button leads to the page, and nothing is allowed yet.
  assert.equal(await may({ audio: true }), 'NotAllowedError');
  await page.getByRole('button', { name: 'Talk to Cinderpanda' }).click();
  await page.getByRole('heading', { name: 'Voice input' }).waitFor();
  assert.equal(await page.getByLabel('Use the microphone').count(), 0);
  await shot('1-page');
  await page.getByRole('button', { name: 'Back to the marketplace' }).click();
  await page.locator('.market .shop-row').first().waitFor();
  assert.equal(await page.getByRole('radio', { name: 'Extensions' }).getAttribute('aria-checked'), 'true');
  await shot('2-list');
  await page.locator('.market .shop-row', { hasText: 'Voice input' }).click();
  await page.getByRole('button', { name: /Download and install, 199 MB/ }).click();
  const use = page.getByLabel('Use the microphone');
  await use.waitFor();
  assert.equal(await use.isChecked(), false, 'installed, but off');
  assert.equal(await may({ audio: true }), 'NotAllowedError');
  await assert.rejects(call('writeSpeech', { audio: new Uint8Array(32000), language: 'en' }), /switched off/);
  await use.click();
  await page.waitForTimeout(300);
  await shot('3-installed');
  assert.equal(await may({ audio: true }), 'yes');
  assert.equal(await may({ video: true }), 'NotAllowedError', 'never the camera');
  assert.equal(await may({ audio: true, video: true }), 'NotAllowedError');
  console.log('ok  chosen and installed in the marketplace, and no microphone before the switch, no camera ever');

  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: 'Talk to Cinderpanda' }).click();
  await page.locator('.talk.live').waitFor();
  await shot('4-listening');
  const t = Date.now();
  await page.getByText('Writing down what you said').waitFor();
  const paused = Date.now();
  await page.getByText('Thinking. The microphone is paused').waitFor();
  console.log(`    ${((Date.now() - paused) / 1000).toFixed(1)} s from the end of the sentence to the sent message`);
  assert.match(asked[0] ?? (await page.locator('main').innerText()), /How do I turn the picture to the right in this program\?/);
  await shot('5-thinking');
  await page.getByText('Click "Rotate".').first().waitFor();
  const beeps = await page.evaluate(() => globalThis.__beeps ?? 0);
  assert.ok(beeps >= 1 && beeps <= 3, `${beeps} beeps`);
  await page.locator('.talk.live').waitFor();
  console.log(`ok  what was said was understood and sent (${((Date.now() - t) / 1000).toFixed(0)} s in all), with ${beeps} beeps while it thought, and it listens again`);

  // Typed words are kept, and spoken ones are added to them instead of being sent.
  await page.getByLabel('Message Cinderpanda').fill('In Paint:');
  await page.waitForFunction(() => /In Paint: .*right in this program/.test(document.querySelector('.composer textarea').value), undefined, { timeout: 25_000 });
  assert.equal(asked.length, 1);
  await page.getByRole('button', { name: 'Stop listening' }).click();
  assert.equal(await page.locator('.talk').count(), 0);
  console.log('ok  spoken words are added to typed ones, and Stop ends it');

  // In another program, with Cinderpanda minimized.
  await page.getByLabel('Message Cinderpanda').fill('');
  await page.getByRole('button', { name: 'Talk to Cinderpanda' }).click();
  await page.locator('.talk.live').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
  const beepsBefore = await page.evaluate(() => globalThis.__beeps);
  for (let i = 0; i < 100 && asked.length < 2; i++) await new Promise((r) => setTimeout(r, 200));
  assert.match(asked[1] ?? '', /right in this program/);
  await new Promise((r) => setTimeout(r, 3000));
  assert.ok(await page.evaluate(() => globalThis.__beeps) > beepsBefore, 'the beeps can be heard there too');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore());
  await page.getByRole('button', { name: 'Stop listening' }).click();
  console.log('ok  it works while Cinderpanda is minimized');

  // Removing takes everything along.
  await call('saveSettings', { voice: { on: false } });
  await page.waitForTimeout(200);
  const after = await call('removeVoice', {});
  assert.deepEqual(after.voice, { program: false, installed: [], disk: 0 });
  assert.equal(existsSync(join(profile, 'voice')), false);
  assert.equal((await call('saveSettings', { voice: { on: true } })).voice.on, false, 'nothing to switch on');
  assert.equal(await may({ audio: true }), 'NotAllowedError');
  console.log('ok  removed completely');
} catch (e) { console.error('FAILED', e, asked); await shot('failed').catch(() => {}); process.exitCode = 1; } finally { await app.close().catch(() => {}); files.close(); ollama.close(); }
