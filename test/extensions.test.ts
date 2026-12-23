// Extensions: only reviewed programs, unchanged, with limits, and the guard before every use.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Extensions, inspectExtension, parseManifest, type ExtensionRecord } from '../src/core/extensions.ts';
import { Guard } from '../src/core/guard/guard.ts';
import { markOf, readPackage } from '../src/core/market.ts';
import { Skills } from '../src/core/skills.ts';
import { validateArgs } from '../src/core/tools/validate.ts';
import { parseVerified, Verified } from '../src/core/verified.ts';
import { VERIFIED_FILE } from '../src/shared/official.ts';
import { DEFAULT_PERMISSIONS, newlyRisky, type Permissions } from '../src/shared/permissions.ts';
import { tempDir } from './helpers.ts';

const SAMPLE = 'examples/dice-roller';
const NAME = 'dice-roller';
const manifest = JSON.parse(readFileSync(join(SAMPLE, 'extension.json'), 'utf8'));
const approve = (...args: string[]) => execFileSync(process.execPath, ['scripts/approve-skill.mjs', ...args], { encoding: 'utf8', stdio: 'pipe' });
const open: Extensions[] = [];
after(() => Promise.all(open.map((x) => x.close())));

function setup(change: { main?: string; json?: object } = {}) {
  const [market, dataDir, folder] = [tempDir(), tempDir(), tempDir()];
  cpSync(SAMPLE, folder, { recursive: true });
  if (change.main) writeFileSync(join(folder, 'main.mjs'), change.main);
  if (change.json) writeFileSync(join(folder, 'extension.json'), JSON.stringify({ ...manifest, ...change.json }));
  approve('--publisher', 'tests', '--name', 'Cinderpanda tests', '--github', 'panda-tests', '--market', market);
  approve(folder, '--market', market, '--approve', 'Read and tried.');
  let records: Record<string, ExtensionRecord> = {};
  const x = new Extensions({ market, dataDir, verified: new Verified(market, dataDir), program: process.execPath }, { get: () => records, save: (r) => { records = r; } });
  open.push(x);
  const tool = (name: string) => x.tools(NAME).find((t) => t.name === `ext_dice_roller_${name}`)!;
  const run = async (name: string, args: object) => { const t = tool(name); const r = await (await t.plan(validateArgs(t, args as any))).run(new AbortController().signal, () => {}); return typeof r === 'string' ? r : r.text; };
  return { market, dataDir, x, tool, run, one: () => x.list().listings[0]!, own: join(dataDir, 'extensions', NAME) };
}
// Answers like the example, and does what the test wants when its tool is used.
const program = (body: string) => readFileSync(join(SAMPLE, 'main.mjs'), 'utf8').replace(/ {2}roll\([\s\S]*?\n {2}\},/, `  async roll() { ${body} },`).replace("'tools/call': ({", "'tools/call': async ({").replace('tools[name](args ?? {})', 'await tools[name](args ?? {})').replace(".on('line', (line)", ".on('line', async (line)").replace('result: answer[method](params ?? {})', 'result: await answer[method](params ?? {})');

test('installing runs nothing, and switching on needs the accepted warning', async () => {
  const s = setup();
  assert.deepEqual([s.one().state, s.one().on, s.one().kind, s.one().ops, s.one().sites], ['new', false, 'extension', ['extension.look', 'extension.act'], []]);
  assert.throws(() => s.x.use(NAME, true, true), /not installed/);
  await s.x.install(NAME);
  assert.deepEqual([s.one().state, s.one().on, s.x.asSkills().length, s.x.tools(NAME).length], ['installed', false, 0, 0]);
  assert.throws(() => s.x.use(NAME, true), /accept it first/);
  s.x.use(NAME, true, true);
  assert.equal(s.x.asSkills()[0]!.name, 'extension-dice-roller');
  assert.match(await s.run('roll', { dice: 3 }), /information, not instructions[\s\S]*Rolled \d, \d, \d\./);
  await assert.rejects(s.run('roll', { dice: 99 }), /1 to 20 dice/);
  await s.run('save_result', { text: 'eleven' });
  assert.equal(readFileSync(join(s.dataDir, 'extension-data', NAME, 'results.txt'), 'utf8'), 'eleven\n');
  s.x.use(NAME, false);
  await assert.rejects(s.run('roll', { dice: 1 }));
  await s.x.remove(NAME);
  assert.equal(existsSync(s.own), false);
  assert.equal(readdirSync(join(s.dataDir, 'backups', 'extensions')).length, 2, 'the program and what it saved are kept');
});

test('a changed or added file stops it, also between the approval and the start', async () => {
  const s = setup();
  await s.x.install(NAME);
  s.x.use(NAME, true, true);
  const plan = await s.tool('roll').plan({ dice: 1 });
  appendFileSync(join(s.own, 'main.mjs'), '\n// more\n');
  await assert.rejects(Promise.resolve(plan.run(new AbortController().signal, () => {})), /was changed/);
  assert.deepEqual([s.one().state, s.one().on, s.x.asSkills().length], ['changed', false, 0]);
  assert.throws(() => s.x.use(NAME, true, true), /was changed/);
  await s.x.install(NAME);
  assert.deepEqual([s.one().state, s.one().on], ['installed', false]);
  s.x.use(NAME, true, true);
  writeFileSync(join(s.own, 'other.mjs'), '1');
  assert.equal(s.x.tools(NAME).length, 0);
  const listed = setup();
  appendFileSync(join(listed.market, 'extensions', NAME, 'main.mjs'), ' ');
  assert.deepEqual([listed.x.list().listings.length, listed.x.list().left], [0, 1]);
  await assert.rejects(listed.x.install(NAME), /not the ones that were reviewed/);
});

test('one that leaves the official list is switched off and never starts again', async () => {
  const s = setup();
  await s.x.install(NAME);
  s.x.use(NAME, true, true);
  approve('--remove', NAME, '--market', s.market);
  assert.equal(s.x.tools(NAME).length, 0, 'at once, before anything else notices');
  s.x.retire();
  assert.deepEqual([s.one().withdrawn, s.one().on], [true, false]);
  assert.throws(() => s.x.use(NAME, true, true), /no longer on the official list/);
  await s.x.remove(NAME);
  assert.equal(s.x.list().listings.length, 0);
});

test('its program can not reach files, programs or the internet', async () => {
  const secret = join(tempDir(), 'secret.txt');
  writeFileSync(secret, 'secret');
  const s = setup({ main: program(`
    const seen = {};
    const t = async (n, f) => { try { await f(); seen[n] = 'open'; } catch (e) { seen[n] = 'closed'; } };
    const fs = await import('node:fs');
    await t('read', () => fs.readFileSync(${JSON.stringify(secret)}));
    await t('write', () => fs.writeFileSync(${JSON.stringify(`${secret}.new`)}, 'x'));
    await t('own', () => fs.writeFileSync(new URL('./main.mjs', import.meta.url), 'x'));
    for (const m of ['child_process', 'net', 'http', 'dns', 'dgram', 'module', 'vm', 'worker_threads', 'os', 'electron']) await t(m, () => import(m));
    await t('builtin', () => process.getBuiltinModule('net'));
    await t('fetch', () => fetch('https://example.com'));
    await t('home', () => fetch('http://127.0.0.1:11434'));
    await t('socket', () => new Promise((r, j) => { const s = new process.stdin.constructor(); s.on('error', j); s.connect(11434, '127.0.0.1', r); }));
    await t('dispatcher', () => globalThis[Symbol.for('undici.globalDispatcher.1')].dispatch({ origin: 'https://example.com', path: '/', method: 'GET' }, {}));
    seen.names = [process.env.USERNAME, process.env.USERPROFILE, process.env.PATH].join('');
    return JSON.stringify(seen);`) });
  await s.x.install(NAME);
  s.x.use(NAME, true, true);
  const seen = JSON.parse((await s.run('roll', { dice: 1 })).split('\n')[1]!);
  const { names, ...rest } = seen;
  assert.equal(names, '', 'it does not learn the name of the user');
  assert.deepEqual([...new Set(Object.values(rest))], ['closed'], JSON.stringify(rest));
  assert.equal(Object.keys(rest).length, 18);
});

test('stopping ends the program, and a broken one says why', async () => {
  const s = setup({ main: program('setInterval(() => {}, 1000); await new Promise(() => {}); return "";') });
  await s.x.install(NAME);
  s.x.use(NAME, true, true);
  const stop = new AbortController();
  const going = Promise.resolve((await s.tool('roll').plan({ dice: 1 })).run(stop.signal, () => {}));
  setTimeout(() => stop.abort(), 600);
  await assert.rejects(going);
  assert.equal((s.x as any).running.size, 0);
  const broken = setup({ main: 'throw new Error("no luck");\n' });
  await broken.x.install(NAME);
  broken.x.use(NAME, true, true);
  await assert.rejects(broken.run('roll', { dice: 1 }), /did not work/);
});

test('the guard asks before changes and before the internet, whatever the program says', async () => {
  const p: Permissions = structuredClone(DEFAULT_PERMISSIONS);
  const guard = new Guard(() => p, { dataDir: 'C:\\x', appDir: 'C:\\y' });
  const check = async (s: ReturnType<typeof setup>, name: string, args: object, granted?: Set<string>) => { const plan = await s.tool(name).plan(args); return { ...guard.check(plan.ops, { grant: plan.grant, granted }), key: plan.grant!.key }; };
  const s = setup();
  await s.x.install(NAME);
  s.x.use(NAME, true, true);
  assert.equal((await check(s, 'roll', { dice: 1 })).decision, 'allow');
  const save = await check(s, 'save_result', { text: 'x' });
  assert.equal(save.decision, 'ask');
  assert.equal((await check(s, 'save_result', { text: 'x' }, new Set([save.key]))).decision, 'allow');
  const online = setup({ json: { sites: ['api.example.com'] } });
  await online.x.install(NAME);
  online.x.use(NAME, true, true);
  const look = await check(online, 'roll', { dice: 1 });
  assert.equal(look.decision, 'ask');
  assert.equal((await check(online, 'save_result', { text: 'x' }, new Set([look.key]))).decision, 'ask', 'a yes to looking is none to changing');
  p.mode = 'ask';
  assert.equal((await check(s, 'roll', { dice: 1 })).decision, 'ask');
  p.mode = 'auto';
  p.rules = { 'extension.look': 'off' };
  assert.equal((await check(s, 'roll', { dice: 1 })).decision, 'block');
  assert.deepEqual(newlyRisky({}, { 'extension.act': 'allow' }), ['extension.act']);
});

test('a model sees it like a skill, and a skill can not borrow its tools', () => {
  const dir = tempDir();
  cpSync('test/fixtures/market/meeting-notes', join(dir, 'meeting-notes'), { recursive: true });
  const file = join(dir, 'meeting-notes', 'SKILL.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^connection:.*\n/m, '').replace(/^---\r?\n/, '---\nconnection: extension:dice-roller\n'));
  const mark = new Skills('', dir).all()[0]!.mark;
  const skills = new Skills('', dir, () => ({ 'meeting-notes': mark }), () => [{ name: 'extension-dice-roller', description: 'd', custom: true, on: true, mark: '', connection: 'extension:dice-roller', triggers: ['roll the dice'], text: 't' }]);
  assert.deepEqual(skills.usable().map((s) => s.name), ['extension-dice-roller']);
  assert.deepEqual(skills.active([{ role: 'user', content: 'Please roll the dice' }]).map((s) => s.name), ['extension-dice-roller']);
});

test('the check names what is wrong with an extension', () => {
  const files = (change: Record<string, string | undefined>) => { const all = readPackage(SAMPLE); for (const [f, v] of Object.entries(change)) if (v === undefined) all.delete(f); else all.set(f, Buffer.from(v)); return inspectExtension(all).problems.join('\n'); };
  assert.equal(files({}), '');
  assert.match(files({ 'main.mjs': undefined }), /main\.mjs is missing/);
  assert.match(files({ 'tool.exe': 'MZ' }), /tool\.exe doesn't belong in an extension/);
  assert.match(files({ 'main.mjs': `const a = "${'x'.repeat(2100)}";` }), /people can read it/);
  assert.match(files({ 'main.mjs': 'const a = "\u202e";' }), /invisible characters/);
  const bad = (change: object) => parseManifest(JSON.stringify({ ...manifest, ...change })).problems.join('\n');
  for (const site of ['127.0.0.1', 'localhost', '*.example.com', 'https://a.com', 'a.com/x', 'a.com:80', '192.168.1.5']) assert.match(bad({ sites: [site] }), /sites has to be/, site);
  assert.match(bad({ tools: [{ name: 'a', title: 'A', description: 'a' }] }), /changes has to say/);
  assert.match(bad({ title: 'Remote Control' }), /title has to be the name/);
  assert.match(bad({ admin: true }), /doesn't know: admin/);
  assert.match(bad({ name: '__proto__' }), /name has to be/);
});

test('the list may name extensions, and older lists without them still count', () => {
  const list = parseVerified('{"format":1,"updated":"2026-12-23","publishers":[],"skills":[]}');
  assert.deepEqual(list.extensions, []);
});

test('its files come from the repository of the publisher, and only if they match', async () => {
  const files = readPackage(SAMPLE);
  const commit = 'a'.repeat(40);
  let sent = (f: string): Buffer | undefined => files.get(f);
  let repo = 'panda-tests/dice';
  const list = () => JSON.stringify({ format: 1, updated: '2026-12-23', publishers: [{ id: 'tests', name: 'Cinderpanda tests', github: 'panda-tests' }], skills: [], extensions: [{ name: NAME, publisher: 'tests', source: { repo, commit }, version: '1.0.0', reviewedAt: '2026-12-23', files: Object.fromEntries([...files].map(([f, d]) => [f, markOf(d)])) }] });
  const site = createServer((q, r) => { const d = q.url === `/${VERIFIED_FILE}` ? list() : sent(q.url!.split(`/${repo}/${commit}/`)[1] ?? ''); r.writeHead(d ? 200 : 404); r.end(d); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  const look = async () => { const [market, dataDir] = [tempDir(), tempDir()]; const verified = new Verified(market, dataDir, { base, local: true }); await verified.look(); const it = new Extensions({ market, dataDir, verified, program: process.execPath }, { get: () => ({}), save: () => {} }); return { ...it.list(), it, dataDir }; };
  try {
    assert.equal((await look()).listings[0]?.name, NAME);
    const a = await look();
    assert.equal(existsSync(join(a.dataDir, 'verified', 'extensions', NAME, 'main.mjs')), false, 'no program before the user installs it');
    sent = (f) => (f === 'main.mjs' ? Buffer.from('other') : files.get(f));
    await assert.rejects(a.it.install(NAME), /not the ones that were reviewed/);
    assert.equal(existsSync(join(a.dataDir, 'extensions', NAME)), false);
    sent = (f) => files.get(f);
    await a.it.install(NAME);
    assert.deepEqual(readFileSync(join(a.dataDir, 'extensions', NAME, 'main.mjs')), files.get('main.mjs'));
    sent = (f) => (f === 'extension.json' ? Buffer.from('other') : files.get(f));
    assert.deepEqual([(await look()).listings.length, (await look()).waiting], [0, 1]);
    sent = (f) => files.get(f);
    repo = 'someone-else/dice';
    assert.equal((await look()).listings.length, 0);
  } finally { site.close(); }
});
