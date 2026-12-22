// Cinderpanda's browser in real Electron: no way from a public page into the home network, no swapped
// links, and private details painted over in pictures. Usage: node test/e2e/browser-safety.mjs [folder]
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { build } from 'esbuild';

const dir = mkdtempSync(join(tmpdir(), 'cinderpanda-safety-'));
await build({ entryPoints: ['test/e2e/browser-harness.ts'], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(dir, 'main.cjs'), logLevel: 'error' });
const r = spawnSync(electronPath, [join(dir, 'main.cjs')], { env: { ...process.env, CINDERPANDA_TEST_DIR: dir }, timeout: 120_000, encoding: 'utf8' });
let results;
try { results = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')); } catch { console.error('No results.', r.error ?? '', r.stderr?.slice(-2000)); process.exit(1); }
for (const [name, ok, more] of results) { console.log(`${ok ? 'ok' : 'FAILED'} ${name}${ok ? '' : `\n   ${more}`}`); if (!ok) process.exitCode = 1; }
if (process.argv[2]) { mkdirSync(process.argv[2], { recursive: true }); try { copyFileSync(join(dir, 'covered.png'), join(process.argv[2], 'covered.png')); } catch { /* it failed earlier */ } }
