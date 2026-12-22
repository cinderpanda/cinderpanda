// The first start under the new name: chats, keys and settings come from the Ember folder. In a throwaway AppData.
// Usage: node test/e2e/move.mjs [folder for a screenshot]     (build first)
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { acceptTerms } from './settle.mjs';
import { Store } from '../../src/core/store.ts';

const dir = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-move-'));
const [old, now] = [join(dir, 'Ember'), join(dir, 'Cinderpanda')];
mkdirSync(old);
// Stands in for the old app: seals a key the way the app does, and can stay open. Later it opens the key from the new folder.
writeFileSync(join(dir, 'harness.ts'), `
import { app, safeStorage } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [step, folder] = [process.env.MOVE_STEP!, process.env.MOVE_FOLDER!];
app.setPath('userData', folder);
app.requestSingleInstanceLock();
void app.whenReady().then(async () => {
  const file = join(folder, 'keys.json');
  if (step === 'seal') writeFileSync(file, JSON.stringify({ test: (await safeStorage.encryptStringAsync('a test value')).toString('base64') }));
  if (step === 'open') console.log('OPENED ' + (await safeStorage.decryptStringAsync(Buffer.from(JSON.parse(readFileSync(file, 'utf8')).test, 'base64'))).result);
  if (step === 'stay') { console.log('STAYING'); return; }
  app.quit();
});`);
await build({ entryPoints: [join(dir, 'harness.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(dir, 'main.cjs'), logLevel: 'error' });
const env = (step, folder) => ({ ...process.env, MOVE_STEP: step, MOVE_FOLDER: folder });
const harness = (step, folder) => { const r = spawnSync(APP_EXE, [join(dir, 'main.cjs')], { env: env(step, folder), timeout: 30_000, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
harness('seal', old);
const store = new Store(join(old, 'ember.db'));
store.saveSettings({ language: 'en', tour: { welcomed: true, again: false }, customInstructions: 'Keep it short.' });
store.createConversation({ id: 'old-chat', title: 'A chat from before', provider: 'ollama', model: 'some-model', createdAt: 1, updatedAt: 1 });
store.close();
const print = () => readdirSync(old, { recursive: true, encoding: 'utf8' }).filter((f) => f !== 'lockfile' && statSync(join(old, f)).isFile()).sort().map((f) => `${f} ${createHash('sha256').update(readFileSync(join(old, f))).digest('hex')}`);
const before = print();
const options = { executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_APPDATA: dir } };

const running = spawn(APP_EXE, [join(dir, 'main.cjs')], { env: env('stay', old), stdio: ['ignore', 'pipe', 'ignore'] });
try {
  await new Promise((done, fail) => { running.stdout.on('data', (d) => { if (String(d).includes('STAYING')) done(); }); running.on('exit', () => fail(new Error('the stand-in stopped'))); });
  const r = spawnSync(APP_EXE, options.args, { env: options.env, timeout: 30_000, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Close Ember first/);
  assert.equal(existsSync(join(now, 'cinderpanda.db')), false);
} finally { const gone = new Promise((done) => running.once('exit', done)); running.kill(); await gone; }
console.log('ok  while the old app is open nothing is copied, and it says why');

const kept = print(); // the stand-in wrote its own files on the way
assert.ok(before.filter((x) => /^(ember\.db|keys\.json) /.test(x)).every((x) => kept.includes(x)));
for (const round of ['first', 'second']) {
  const app = await _electron.launch(options);
  try {
    const page = await app.firstWindow();
    if (round === 'first') await page.locator('.terms-dialog').waitFor();
    await acceptTerms(page);
    await page.locator('.composer').waitFor();
    await page.getByText('A chat from before').first().waitFor();
    assert.equal((await page.evaluate(() => window.cinderpanda.call('bootstrap'))).ok.settings.customInstructions, 'Keep it short.');
    if (process.argv[2] && round === 'first') { mkdirSync(process.argv[2], { recursive: true }); await page.screenshot({ path: join(process.argv[2], 'move.png') }); }
  } finally { await app.close(); }
}
assert.deepEqual(print(), kept, 'the old folder is exactly as it was');
assert.match(harness('open', now), /OPENED a test value/);
console.log('ok  chats, settings and keys are there, and the old folder is untouched');
