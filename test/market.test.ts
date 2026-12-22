// The marketplace: only the reviewed files are listed, installing runs and switches on nothing, and
// nothing of the user's is replaced or lost.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspect, Market, readPackage, type Installed } from '../src/core/market.ts';
import { Skills } from '../src/core/skills.ts';
import { OPS } from '../src/shared/permissions.ts';
import { CONNECTION_OPS, SKILL_CONNECTIONS } from '../src/shared/skills.ts';
import { tempDir } from './helpers.ts';

const SAMPLE = 'test/fixtures/market/meeting-notes';
const NAME = 'meeting-notes';
const approve = (...args: string[]) => execFileSync(process.execPath, ['scripts/approve-skill.mjs', ...args], { encoding: 'utf8', stdio: 'pipe' });
const files = (change: Record<string, string | Buffer | undefined> = {}) => {
  const all = readPackage(SAMPLE);
  for (const [f, v] of Object.entries(change)) if (v === undefined) all.delete(f); else all.set(f, Buffer.from(v));
  return all;
};
const skillFile = readFileSync(join(SAMPLE, 'SKILL.md'), 'utf8');

function setup() {
  const [market, dataDir] = [tempDir(), tempDir()];
  approve(SAMPLE, '--market', market, '--approve', 'Read and tried.');
  let records: Record<string, Installed> = {};
  const trusted: Record<string, string> = {};
  const skills = new Skills('skills', join(dataDir, 'skills'), () => trusted);
  const shop = new Market({ market, dataDir }, () => skills.all(), { get: () => records, save: (r) => { records = r; }, distrust: (n) => { delete trusted[n]; } });
  const mine = () => skills.all().find((s) => s.custom && s.name === NAME);
  return { market, dataDir, shop, trusted, mine, one: () => shop.list().listings[0]!, own: join(dataDir, 'skills', NAME), kept: () => { const d = join(dataDir, 'backups', 'skills'); return existsSync(d) ? readdirSync(d).map((x) => join(d, x)) : []; }, records: () => records };
}

test('a listing shows what was reviewed, with the permissions behind its tools', () => {
  const { one } = setup();
  const s = one();
  assert.deepEqual([s.name, s.version, s.developer, s.license, s.state, s.on, s.notes], [NAME, '1.0.0', 'Cinderpanda tests', 'MIT', 'new', false, 'Read and tried.']);
  assert.match(s.reviewedAt!, /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(s.ops, ['files.read', 'files.write']);
  assert.match(s.preview!, /^data:image\/png;base64,/);
  assert.ok(s.text.includes('Never make one up') && s.size > 0 && s.disk >= s.size);
  for (const c of SKILL_CONNECTIONS) assert.ok(CONNECTION_OPS[c].length && CONNECTION_OPS[c].every((op) => op in OPS), c);
});

test('the tool groups name every permission their tools ask for', () => {
  const used = (file: string) => [...new Set([...readFileSync(`src/core/tools/${file}.ts`, 'utf8').matchAll(/op: '([a-z.]+)'/g)].map((m) => m[1]))];
  for (const [group, file] of [['browser', 'browser'], ['documents', 'documents'], ['files', 'organizer'], ['pc', 'pc'], ['pictures', 'pictures'], ['remote-control', '../remote/remote']] as const) {
    for (const op of used(file)) if (!(group === 'browser' && op === 'files.read') && op !== 'secrets') assert.ok(CONNECTION_OPS[group].includes(op as never), `${group}: ${op}`);
  }
});

test('one changed, added or missing file and the skill is not listed or installed', () => {
  for (const spoil of [
    (d: string) => writeFileSync(join(d, 'SKILL.md'), `${skillFile} `),
    (d: string) => writeFileSync(join(d, 'README.md'), 'Something else'),
    (d: string) => writeFileSync(join(d, 'run.ps1'), 'x'),
    (d: string) => mkdirSync(join(d, 'more')),
  ]) {
    const { market, shop, own } = setup();
    spoil(join(market, 'skills', NAME));
    assert.deepEqual(shop.list(), { listings: [], left: 1 });
    assert.throws(() => shop.install(NAME), /not the ones that were reviewed/);
    assert.equal(existsSync(own), false);
  }
  const { market, shop } = setup();
  for (const name of ['../meeting-notes', '..', 'unknown', '__proto__', '']) assert.throws(() => shop.install(name), /not in the marketplace/);
  for (const name of ['../meeting-notes', 'constructor', '__proto__']) assert.throws(() => shop.remove(name), /did not come from/);
  const catalog = JSON.parse(readFileSync(join(market, 'catalog.json'), 'utf8'));
  writeFileSync(join(market, 'catalog.json'), JSON.stringify({ ...catalog, skills: [{ ...catalog.skills[0], version: '2.0.0' }, null, { name: '../x' }] }));
  assert.throws(() => shop.install('other'), /not in the marketplace/);
  assert.deepEqual(shop.list(), { listings: [], left: 3 }, 'a wrong version or a broken entry is left out');
  writeFileSync(join(market, 'catalog.json'), JSON.stringify({ format: 2, skills: [] }));
  assert.throws(() => shop.list(), /newer version/);
});

test('installing switches nothing on, and an update switches it off again', () => {
  const { market, shop, own, one, mine, trusted, kept } = setup();
  shop.install(NAME);
  assert.deepEqual([one().state, one().on, mine()!.on], ['installed', false, false]);
  assert.deepEqual(readdirSync(own).sort(), readdirSync(SAMPLE).sort());
  trusted[NAME] = mine()!.mark;
  assert.equal(one().on, true);
  assert.deepEqual(shop.standing(NAME, mine()!.mark), { reviewed: '1.0.0' });

  const next = join(tempDir(), NAME);
  cpSync(SAMPLE, next, { recursive: true });
  writeFileSync(join(next, 'README.md'), 'New');
  assert.throws(() => approve(next, '--market', market, '--approve'), /needs a new version number/);
  writeFileSync(join(next, 'SKILL.md'), skillFile.replace('1.0.0', '1.1.0'));
  approve(next, '--market', market, '--approve');
  assert.deepEqual([one().state, one().installedVersion, one().version, one().on], ['update', '1.0.0', '1.1.0', true], 'the installed version keeps working');
  shop.install(NAME);
  assert.deepEqual([one().state, one().on, kept().length], ['installed', false, 1]);
  approve('--remove', NAME, '--market', market);
  assert.deepEqual(shop.standing(NAME, mine()!.mark), { withdrawn: true }, 'taken off the list, so no longer called verified');
  assert.deepEqual(readdirSync(join(market, 'skills')), []);
});

test('changes and skills of the user are never lost', () => {
  const { shop, own, one, mine, trusted, kept, records } = setup();
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, 'SKILL.md'), 'my own work');
  assert.throws(() => shop.install(NAME), /already have a skill of your own/);
  assert.equal(readFileSync(join(own, 'SKILL.md'), 'utf8'), 'my own work');

  const b = setup();
  b.shop.install(NAME);
  b.trusted[NAME] = b.mine()!.mark;
  writeFileSync(join(b.own, 'SKILL.md'), `${skillFile}\nMine.`);
  assert.deepEqual([b.one().state, b.one().on, b.shop.standing(NAME, b.mine()!.mark)], ['changed', false, {}], 'a changed file is not called verified');
  b.shop.remove(NAME);
  assert.deepEqual([b.one().state, b.mine(), b.trusted, b.records()], ['new', undefined, {}, {}]);
  assert.match(readFileSync(join(b.kept()[0]!, 'SKILL.md'), 'utf8'), /Mine\./);
  assert.deepEqual([one().state, mine(), trusted, kept(), records()], ['new', undefined, {}, [], {}]);
});

test('the check names each problem exactly', () => {
  const said = (change: Record<string, string | Buffer | undefined>, builtIn?: Set<string>) => inspect(files(change), builtIn).problems.join('\n');
  const head = (from: string, to: string) => said({ 'SKILL.md': skillFile.replace(from, to) });
  assert.equal(said({}), '');
  assert.match(said({ LICENSE: undefined }), /^LICENSE is missing/);
  assert.match(said({ 'setup.exe': 'MZ' }), /setup\.exe doesn't belong/);
  assert.match(said({ 'skill.md': 'x' }), /skill\.md doesn't belong/);
  assert.match(said({ 'SKILL.md': 'Hello' }), /no settings/);
  assert.match(said({ 'preview.png': '<svg onload="x"/>' }), /not a picture/);
  assert.match(said({ 'README.md': Buffer.from([0xff, 0xfe, 0x41]) }), /not a text file/);
  assert.match(said({ 'README.md': 'a\u202eb' }), /README\.md contains invisible/);
  assert.match(head('Never make', 'Never\u200b make'), /SKILL\.md contains invisible/);
  assert.match(head('Never make', 'Never\u{e0041} make'), /invisible/);
  assert.match(head('name: meeting-notes', 'name: con'), /^name/);
  assert.match(head('name: meeting-notes', 'name: ../up'), /^name/);
  assert.match(head('version: 1.0.0', 'version: new'), /^version/);
  assert.match(head('author: Cinderpanda tests\n', ''), /^author/);
  assert.match(head('connection: documents', 'connection: shell'), /^connection/);
  for (const v of ['http://www.youtube.com/x', 'https://youtube.com.evil.test/x', 'https://user@youtu.be/x', 'javascript:alert(1)', 'file:///c:/x']) assert.match(head('https://www.youtube.com/watch?v=example', v), /^video/, v);
  assert.match(said({}, new Set([NAME])), /Cinderpanda has a skill called/);
});

test('a link in the folder is not followed', (t) => {
  const dir = join(tempDir(), 'x');
  cpSync(SAMPLE, dir, { recursive: true });
  try { symlinkSync(tempDir(), join(dir, 'link'), 'junction'); } catch { return t.skip('no links here'); }
  assert.match(inspect(readPackage(dir)).problems.join(), /link\/ doesn't belong/);
});

test('the catalog that comes with Cinderpanda is in order', () => {
  const skills = new Skills('skills', join(tempDir(), 'none'), () => ({}));
  const { left, listings } = new Market({ market: 'market', dataDir: tempDir() }, () => skills.all(), { get: () => ({}), save() {}, distrust() {} }).list();
  assert.equal(left, 0);
  const remote = listings.find((l) => l.name === 'remote-control')!;
  assert.deepEqual([remote.title, remote.category, remote.developer], ['Remote Control', 'System / Productivity', 'Cinderpanda Team']);
  assert.equal(execFileSync('git', ['check-attr', 'text', 'market/catalog.json', 'market/skills/a/SKILL.md'], { encoding: 'utf8' }).match(/unset/g)?.length, 2, 'Git keeps the line endings');
});
