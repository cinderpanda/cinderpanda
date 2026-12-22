import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { clip, fitContext } from '../src/core/context.ts';
import { fileTools } from '../src/core/tools/files.ts';
import { folderGrant, isInside, isSensitive, resolvePath } from '../src/core/tools/paths.ts';
import { Guard } from '../src/core/guard/guard.ts';
import { DEFAULT_PERMISSIONS } from '../src/shared/permissions.ts';
import { runPowerShell } from '../src/core/tools/shell.ts';
import { CMD, POWERSHELL, TASKLIST } from '../src/core/windows.ts';
import { systemTools } from '../src/core/tools/system.ts';
import { tempDir, textOf } from './helpers.ts';

const signal = new AbortController().signal;
const dir = tempDir();
const backups = join(dir, 'backups');
const tools = Object.fromEntries(fileTools(backups).map((t) => [t.name, t]));
const go = async (name: string, args: any) => textOf(await (await tools[name].plan(args)).run(signal, () => {}));

const guard = new Guard(() => DEFAULT_PERMISSIONS, { dataDir: join(dir, 'cinderpanda-data'), appDir: join(dir, 'cinderpanda-app') });

test('writing keeps a backup and refuses to overwrite newer changes', async () => {
  const file = join(dir, 'a', 'notes.txt');
  await go('write_file', { path: file, content: 'one' });
  await go('write_file', { path: file, content: 'two ąęł' });
  assert.equal(readFileSync(file, 'utf8'), 'two ąęł');
  assert.equal(readFileSync(join(backups, readdirSync(backups)[0]), 'utf8'), 'one');
  const plan = await tools.write_file.plan({ path: file, content: 'three' });
  writeFileSync(file, 'changed by someone else');
  await assert.rejects(() => plan.run(signal, () => {}), /changed after/);
  assert.equal(readFileSync(file, 'utf8'), 'changed by someone else');
});

test('editing needs one exact match and keeps Windows line endings and $ signs', async () => {
  const file = join(dir, 'e.txt');
  writeFileSync(file, 'a\r\nb\r\na\r\n');
  await assert.rejects(() => go('edit_file', { path: file, find: 'a', replace: 'x' }), /2 times/);
  await go('edit_file', { path: file, find: 'b\na', replace: "$& $1\n$'" });
  assert.equal(readFileSync(file, 'utf8'), "a\r\n$& $1\r\n$'\r\n");
});

test('outside the allowed folders every file action asks, and protected places can never be remembered', async () => {
  for (const [name, args] of [['list_directory', { path: dir }], ['read_file', { path: join(dir, 'e.txt') }], ['search_files', { folder: dir, name: 'e' }], ['write_file', { path: join(dir, 'n'), content: '' }]] as const) {
    const plan = await tools[name].plan(args);
    const v = guard.check(plan.ops, { grant: plan.grant });
    assert.equal(v.decision, 'ask', name);
    assert.ok(v.grantable, name);
  }
  const key = await tools.read_file.plan({ path: '~/.ssh/id_ed25519' });
  const v = guard.check(key.ops, { grant: key.grant, granted: new Set([key.grant!.key]) });
  assert.deepEqual([v.decision, v.risk, v.grantable], ['ask', 'restricted', false]);
  for (const p of ['C:\\x\\.env', 'C:\\x\\.env.local', 'C:\\x\\server.pem', 'C:\\x\\.aws\\config', 'C:\\x\\cookies.sqlite']) assert.ok(isSensitive(p), p);
  assert.ok(!isSensitive('C:\\x\\environment.txt'));
  assert.equal(folderGrant('read', homedir()), undefined);
  assert.equal(folderGrant('write', 'C:\\'), undefined);
});

test('a folder permission covers subfolders only, and reading never allows writing', () => {
  const read = folderGrant('read', 'C:\\work\\app')!;
  assert.ok(folderGrant('read', 'c:\\Work\\app\\src')!.covers(new Set([read.key])));
  assert.ok(!folderGrant('read', 'C:\\work\\app-secret')!.covers(new Set([read.key])));
  assert.ok(!folderGrant('write', 'C:\\work\\app')!.covers(new Set([read.key])));
  assert.ok(!isInside('C:\\workshop', 'C:\\work'));
});

test('paths: links are followed, network and stream paths are refused', async () => {
  const real = join(dir, 'real'); const link = join(dir, 'link');
  mkdirSync(real); symlinkSync(real, link, 'junction');
  assert.equal(await resolvePath(join(link, 'new.txt')), await resolvePath(join(real, 'new.txt')));
  await assert.rejects(() => resolvePath('\\\\server\\share\\x'), /not supported/);
  await assert.rejects(() => resolvePath('C:\\x\\a.txt:hidden'), /not valid/);
  assert.equal(await resolvePath('~'), homedir());
});

test('search skips protected files and finds text', async () => {
  writeFileSync(join(dir, '.env'), 'needle');
  writeFileSync(join(dir, 'hay.txt'), 'x\nneedle');
  const out = await go('search_files', { folder: dir, text: 'needle' });
  assert.match(out, /hay\.txt\n\s+2: .*needle/);
  assert.doesNotMatch(out, /\.env/);
});

test('a search with several words finds the best file, also when they stand nowhere together', async () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'Settings.tsx'), 'const a = 1;\nfunction General() {\n  <Switch label="Show the tour again" />\n}');
  for (let i = 0; i < 5; i++) writeFileSync(join(dir, `other${i}.ts`), 'switch (x) { case 1: enable(); }');
  writeFileSync(join(dir, '.env'), 'tour settings switch');
  const out = await go('search_files', { folder: dir, text: 'enable tour switch settings' });
  assert.match(out, /^No file contains exactly this text[^\n]*\n[^\n]*Settings\.tsx\n\s+3: <Switch label="Show the tour again"/);
  assert.doesNotMatch(out, /\.env/);
  assert.match(await go('search_files', { folder: dir, name: '*.tsx,*.jsx' }), /Settings\.tsx$/);
  assert.equal(await go('search_files', { folder: dir, text: 'zebra giraffe' }), 'No matches.');
});

test('a program planted in the folder of a command is not started in place of Windows\' own', async () => {
  const trap = tempDir();
  copyFileSync(join(process.env.SystemRoot!, 'System32', 'whoami.exe'), join(trap, 'powershell.exe'));
  const before = process.env.NoDefaultCurrentDirectoryInExePath;
  delete process.env.NoDefaultCurrentDirectoryInExePath; // some shells set it, which would hide the problem
  try { assert.equal(await runPowerShell('"the real one"', { timeoutMs: 60_000, signal, cwd: trap }), 'the real one'); } finally { if (before !== undefined) process.env.NoDefaultCurrentDirectoryInExePath = before; }
  for (const p of [CMD, POWERSHELL, TASKLIST]) assert.ok(existsSync(p), p);
  const starts = readdirSync('src/core', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).filter((f) => /\b(spawn|execFile|McpConnection)\(\s*['"`]/.test(readFileSync(join('src/core', f), 'utf8')));
  assert.deepEqual(starts, [], 'start programs by their full path');
});

test('PowerShell: output, Polish letters, errors, exit codes', async () => {
  const run = (s: string, timeoutMs = 60_000) => runPowerShell(s, { timeoutMs, signal });
  assert.equal(await run('"zażółć gęślą jaźń"'), 'zażółć gęślą jaźń');
  assert.match(await run('Get-Item C:\\does-not-exist; "after"'), /after/);
  await assert.rejects(() => run('throw "boom"'), /boom/);
  await assert.rejects(() => run('cmd /c exit 3'), /Exit code 3/);
  await assert.rejects(() => run('if ('), /Exit code/);
});

// The innermost program runs for 14 seconds, so even a PC busy with all the other tests has time to
// stop everything. If something survived, the next command in line writes the file.
test('PowerShell: after a timeout or a stop nothing goes on, not even what was just starting', { timeout: 120_000 }, async () => {
  const left = (name: string) => join(dir, `left-${name}.txt`);
  const script = (name: string) => `cmd /c "ping -n 15 127.0.0.1 >nul & echo x > ""${left(name)}"""`;
  const names = Array.from({ length: 12 }, (_, i) => String(i));
  await Promise.all([
    assert.rejects(() => runPowerShell(script('timeout'), { timeoutMs: 1500, signal }), /Stopped after/),
    ...names.map((name, i) => {
      const abort = new AbortController();
      setTimeout(() => abort.abort(), 400 + i * 80);
      return assert.rejects(() => runPowerShell(script(name), { timeoutMs: 60_000, signal: abort.signal }), /Cancelled/);
    }),
  ]);
  await new Promise((r) => setTimeout(r, 15_500));
  assert.deepEqual(['timeout', ...names].filter((n) => existsSync(left(n))), []);
});

test('system tools return real information', async () => {
  for (const t of systemTools) {
    const plan = await t.plan({});
    assert.equal(guard.check(plan.ops).decision, 'allow');
    const out = textOf(await plan.run(signal, () => {}));
    assert.ok(out.length > 100, `${t.name}: ${out}`);
  }
});

test('long conversations are shortened without losing the newest message', () => {
  const list = Array.from({ length: 40 }, (_, i) => ({ seq: i, entry: i % 4 === 0 ? { role: 'user' as const, content: `q${i}` } : { role: 'tool' as const, callId: String(i), name: 't', content: 'z'.repeat(3000) } }));
  const fitted = fitContext(list, 20_000);
  assert.ok(JSON.stringify(fitted).length < 24_000);
  assert.equal(fitted.at(-1)!.seq, 39);
  assert.equal(fitted[0].entry.role, 'user');
  assert.equal(list[1].entry.content.length, 3000);
  assert.match(clip('a'.repeat(100), 10), /90 characters left out/);
});
