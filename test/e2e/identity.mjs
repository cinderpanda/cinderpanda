// Cinderpanda under its own name: what Task Manager shows, and that nothing got lost on the way from electron.exe.
// Usage: node test/e2e/identity.mjs [folder for a screenshot]     (build first)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { build } from 'esbuild';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { settle } from './settle.mjs';

const shots = process.argv[2];
const dir = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-name-'));
const POWERSHELL = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// A small program that runs in both, with one profile: keys and shortcuts have to survive the change.
writeFileSync(join(dir, 'harness.ts'), `
import { app, safeStorage, shell } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mendShortcut } from ${JSON.stringify(join(process.cwd(), 'src', 'main', 'identity.ts'))};
const dir = process.env.CINDERPANDA_TEST_DIR!;
app.setPath('userData', join(dir, 'profile'));
void app.whenReady().then(async () => {
  const out: Record<string, unknown> = { defaultApp: !!process.defaultApp };
  try {
    if (process.env.CINDERPANDA_TEST_STEP === 'before') {
      writeFileSync(join(dir, 'sealed'), (await safeStorage.encryptStringAsync('a test value')).toString('base64'));
      shell.writeShortcutLink(join(dir, 'Ember.lnk'), 'create', { target: join(process.execPath, '..', 'Ember.exe'), args: '"C:\\\\Old"', appUserModelId: 'ember.desktop' }); // from when the app had another name
      out.saved = true;
    } else {
      out.opened = (await safeStorage.decryptStringAsync(Buffer.from(readFileSync(join(dir, 'sealed'), 'utf8'), 'base64'))).result;
      out.mended = mendShortcut(process.env.CINDERPANDA_TEST_ROOT!, dir);
      out.link = shell.readShortcutLink(join(dir, 'Cinderpanda.lnk'));
      // Electron may write its own again after a notification. And one that belongs to something else stays.
      shell.writeShortcutLink(join(dir, 'Electron.lnk'), 'create', { target: process.execPath, appUserModelId: 'cinderpanda.desktop' });
      out.again = mendShortcut(process.env.CINDERPANDA_TEST_ROOT!, dir) && !existsSync(join(dir, 'Electron.lnk'));
      shell.writeShortcutLink(join(dir, 'Electron.lnk'), 'create', { target: process.execPath, appUserModelId: 'other.app' });
      out.foreign = mendShortcut(process.env.CINDERPANDA_TEST_ROOT!, dir) && existsSync(join(dir, 'Electron.lnk'));
    }
  } catch (e) { out.error = String(e); }
  writeFileSync(join(dir, 'out.json'), JSON.stringify(out));
  app.quit(); // not exit: the key to the keys is written to the profile on the way out
});`);
await build({ entryPoints: [join(dir, 'harness.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(dir, 'main.cjs'), logLevel: 'error' });
const step = (exe, name) => {
  const r = spawnSync(exe, [join(dir, 'main.cjs')], { env: { ...process.env, CINDERPANDA_TEST_DIR: dir, CINDERPANDA_TEST_STEP: name, CINDERPANDA_TEST_ROOT: process.cwd() }, timeout: 30_000, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'));
};
assert.deepEqual(step(electronPath, 'before'), { defaultApp: true, saved: true });
const after = step(APP_EXE, 'after');
assert.equal(after.error, undefined);
assert.equal(after.defaultApp, true, 'Cinderpanda.exe still counts as not packaged for Cinderpanda');
assert.equal(after.opened, 'a test value', 'saved keys can still be opened');
assert.equal(after.mended, true);
assert.equal(after.link.target.toLowerCase(), APP_EXE.toLowerCase(), 'an old shortcut now starts Cinderpanda.exe');
assert.equal(after.link.args, `"${process.cwd()}"`);
assert.deepEqual([after.again, after.foreign], [true, true], 'never two, and another program\'s shortcut is left alone');
const info = execFileSync(POWERSHELL, ['-NoProfile', '-Command', `$v = (Get-Item '${APP_EXE}').VersionInfo; "$($v.FileDescription)|$($v.ProductName)"`], { encoding: 'utf8' }).trim();
assert.equal(info, 'Cinderpanda|Cinderpanda', 'both names inside the program');
console.log('ok  keys and shortcuts survive the change');

const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: join(dir, 'app') } });
try {
  const page = await app.firstWindow();
  await settle(page);
  const root = app.process().pid;
  // The app itself and everything it started from the same program: window, graphics, core and network.
  const list = JSON.parse(execFileSync(POWERSHELL, ['-NoProfile', '-Command', `$all = Get-CimInstance Win32_Process; $ids = @(${root}); do { $n = $ids.Count; $ids = @($all | Where-Object { $ids -contains $_.ProcessId -or $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId) } while ($ids.Count -gt $n); ConvertTo-Json @($all | Where-Object { $ids -contains $_.ProcessId -and $_.ExecutablePath } | ForEach-Object { @{ name = $_.Name; description = (Get-Item $_.ExecutablePath).VersionInfo.FileDescription } })`], { encoding: 'utf8', timeout: 30_000 }));
  const own = list.filter((p) => /^(cinderpanda|electron)\.exe$/i.test(p.name));
  assert.ok(own.length >= 4, `expected several processes, got ${own.length}`);
  assert.deepEqual([...new Set(own.map((p) => `${p.name}: ${p.description}`))], ['Cinderpanda.exe: Cinderpanda']);
  assert.ok(!list.some((p) => /electron/i.test(`${p.name} ${p.description}`)));
  console.log(`ok  ${own.length} processes, all of them called Cinderpanda`);
  const r = await page.evaluate(() => window.cinderpanda.call('bootstrap'));
  assert.ok(r.ok?.settings, 'the core answers');
  assert.equal(await page.title(), 'Cinderpanda');
  if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, 'identity.png') }); }
  console.log('ok  the window and the core work');
} finally { await app.close(); }
