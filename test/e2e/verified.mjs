// The list of verified skills arrives from GitHub in the real app, with a stand-in for GitHub.
// Usage: node test/e2e/verified.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { APP_EXE } from '../../scripts/brand.mjs';
import { VERIFIED_PAGE } from '../../src/shared/official.ts';
import { settle } from './settle.mjs';

const shots = process.argv[2];
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-verified-'));
const [site, bundled] = [join(profile, 'site'), join(profile, 'bundled')];
mkdirSync(bundled);
const approve = (...args) => execFileSync(process.execPath, ['scripts/approve-skill.mjs', ...args, '--market', site], { stdio: 'pipe' });
approve('--publisher', 'tests', '--name', 'Cinderpanda tests', '--github', 'panda-tests');
approve('test/fixtures/market/meeting-notes', '--approve');
let open = false; // GitHub can't be reached at first
let asked = 0;
const server = createServer((req, res) => { asked++; try { if (!open) throw 0; res.end(readFileSync(join(site, req.url))); } catch { res.statusCode = 404; res.end(); } });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const start = async () => {
  const app = await _electron.launch({ executablePath: APP_EXE, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: profile, CINDERPANDA_MARKET: bundled, CINDERPANDA_VERIFIED: `http://127.0.0.1:${server.address().port}` } });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  return { app, page, market: async () => { await page.locator('[data-tour=settings]').click(); await page.locator('[data-tour=page-market]').click(); } };
};
let x = await start();
try {
  await x.page.waitForTimeout(1500);
  assert.equal(asked, 0, 'nothing is asked before the terms are accepted');
  await settle(x.page);
  await x.market();
  await x.page.getByText('This list came with Cinderpanda.').waitFor();
  await x.page.getByText('No skills here yet').waitFor();
  assert.ok(asked > 0);
  console.log('ok  without GitHub the list that came with the app counts');
  await x.app.close();

  open = true;
  x = await start();
  await x.market();
  const details = x.page.locator('.market .model-details');
  await details.locator('.verified').waitFor();
  await x.page.getByText('updates by itself. Last checked').waitFor();
  assert.equal(await details.locator('.verified a').getAttribute('href'), VERIFIED_PAGE);
  assert.equal(await details.locator('.model-by a').getAttribute('href'), 'https://github.com/panda-tests');
  assert.ok(existsSync(join(profile, 'verified', 'skills', 'meeting-notes', 'SKILL.md')) && !existsSync(join(profile, 'skills', 'meeting-notes')), 'loaded, not installed');
  await x.page.waitForTimeout(300);
  await x.page.screenshot({ path: join(shots, 'verified.png') });
  console.log('ok  a newly verified skill appears by itself, with links to GitHub');
} catch (e) { console.error('FAILED', e); await x.page.screenshot({ path: join(shots, 'verified-failed.png') }).catch(() => {}); process.exitCode = 1; } finally { await x.app.close().catch(() => {}); server.close(); }
