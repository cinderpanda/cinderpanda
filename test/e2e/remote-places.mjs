// Does the cursor of Remote Control point at the real place? The practice program is one that Windows draws
// bigger on a screen that is not at 100%, so it is the hard case. It says itself where its parts are.
// Usage: node test/e2e/remote-places.mjs     (about 20 seconds, a window comes to the front)
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WindowsHands } from '../../src/core/remote/hands.ts';

const file = join(mkdtempSync(join(tmpdir(), 'cinderpanda-places-')), 'state');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const p = spawn(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', 'test/e2e/workshop.ps1', file, 'places'], { stdio: 'ignore' });
await wait(3000);
const h = new WindowsHands();
try {
  const w = (await h.ask('windows')).find((x) => x.title === 'Panda Workshop');
  const { scale } = await h.ask('scale', { id: w.id });
  let bad = 0;
  let n = 0;
  const check = async (on) => {
    const { found } = await h.ask('find', { id: w.id, on }); if (!found[0]) return console.log('missing', on);
    const a = await h.ask('aim', { id: w.id, ref: found[0].ref }).catch((e) => e.message); await wait(350);
    const r = JSON.parse(readFileSync(file + '.places', 'utf8').replace(/^\uFEFF/, ''))[on]; if (!r) return console.log('no truth for', on);
    const [x, y] = [a.x / scale, a.y / scale]; const ok = x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3]; n++; if (!ok) bad++;
    console.log(ok ? 'ok ' : 'BAD', on, `points at ${Math.round(x)},${Math.round(y)}`, `is ${r}`);
  };
  const click = async (on) => { const { found } = await h.ask('find', { id: w.id, on }); await h.ask('click', { id: w.id, ref: found[0].ref, kind: 'left' }); await wait(400); };
  for (const t of ['Order', 'Contacts', 'Notes', 'Settings', 'File', 'Tools', 'Add to list', 'Home delivery', 'Gift wrap']) await check(t);
  await click('Contacts'); for (const t of ['Adam Stone', 'Carl Berg', 'Rosa Stone', 'Show details']) await check(t);
  await click('Settings'); for (const t of ['Option 2', 'Option 9', 'Night mode']) await check(t);
  await click('File'); for (const t of ['Save as...', 'Export']) await check(t);
  console.log(`${n - bad} of ${n} right, on a screen at ${Math.round(scale * 100)}%`);
  if (bad || n < 17) process.exitCode = 1;
} catch (e) { console.error('FAILED', e); process.exitCode = 1; } finally { h.end(); p.kill(); }
