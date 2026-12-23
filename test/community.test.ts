// Unverified skills from GitHub: nothing is loaded or installed without the accepted warning, only the
// allowed files of one version are taken, and a listing never passes for a reviewed one.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Community, GITHUB, load, placeOf, type CommunityRecord, type GitHub } from '../src/core/community.ts';
import { readPackage } from '../src/core/market.ts';
import { Skills } from '../src/core/skills.ts';
import { tempDir } from './helpers.ts';

type Files = Record<string, string | Buffer | { data: string; type?: string; size?: number }>;
interface Fake { base: string; asked: string[]; twist: Record<string, (req: unknown, res: import('node:http').ServerResponse) => void>; commitOf(r: string): string; close(): void }
const file = './fixtures/fake-github.mjs';
const { fakeGitHub } = (await import(file)) as { fakeGitHub(repos: Record<string, Files>): Promise<Fake> };
const good = () => { const all = Object.fromEntries(readPackage('test/fixtures/market/meeting-notes')) as Record<string, Buffer>; return { ...all, 'SKILL.md': Buffer.from(all['SKILL.md']!.toString('utf8').replace('Cinderpanda tests', 'Ann')) } as Record<string, Buffer>; };
const SKILL = good()['SKILL.md']!.toString('utf8');
const URL1 = 'https://github.com/ann/notes';
const NAME = 'meeting-notes';
const servers: Fake[] = [];
after(() => servers.forEach((s) => s.close()));

async function setup(repos: Record<string, Files> = { 'ann/notes': { ...good(), 'install.ps1': 'harm', '.github/x.yml': 'x' } }) {
  const fake = await fakeGitHub(repos);
  servers.push(fake);
  const dataDir = tempDir();
  const github: GitHub = { api: { base: fake.base, local: true }, raw: { base: fake.base, local: true } };
  let records: Record<string, CommunityRecord> = {};
  const trusted: Record<string, string> = {};
  const reviewed = new Set<string>();
  const skills = new Skills('skills', join(dataDir, 'skills'), () => trusted);
  const make = () => new Community(dataDir, { builtIn: () => new Set(['web-research']), reviewed: () => reviewed, publishers: () => [{ name: 'Quiet Fox', github: 'quiet-fox' }] }, {
    get: () => records, save: (r) => { records = r; }, distrust: (n) => { delete trusted[n]; }, isOn: (n) => skills.all().some((s) => s.custom && s.on && s.name === n),
  }, github);
  const c = make();
  return { fake, repos, dataDir, c, make, github, trusted, reviewed, mine: () => skills.all().find((s) => s.custom && s.name === NAME), own: join(dataDir, 'skills', NAME), records: () => records };
}

test('only links to a repository or a folder on github.com are taken', () => {
  assert.deepEqual(placeOf(' https://github.com/ann/notes.git '), { owner: 'ann', repo: 'notes', path: [] });
  assert.deepEqual(placeOf('https://www.github.com/ann/notes/?tab=readme#x'), { owner: 'ann', repo: 'notes', path: [] });
  assert.deepEqual(placeOf('https://github.com/ann/notes/tree/main/skills/my%20one'), { owner: 'ann', repo: 'notes', ref: 'main', path: ['skills', 'my one'] });
  for (const [link, why] of [
    ['', /not a link/], ['ann/notes', /not a link/], ['https://github.com/ann/%E0%A4%A', /not a link/],
    ['http://github.com/ann/notes', /Only links/], ['https://github.com.evil.test/ann/notes', /Only links/], ['https://evil.test/github.com/ann/notes', /Only links/], ['https://github.com@evil.test/ann/notes', /Only links/],
    ['https://user:pw@github.com/ann/notes', /Only links/], ['https://github.com:8443/ann/notes', /Only links/], ['file:///c:/x', /Only links/], ['javascript:alert(1)', /Only links/], ['https://api.github.com/ann/notes', /Only links/],
    ['https://github.com/ann', /does not lead/], ['https://github.com/', /does not lead/], ['https://github.com/-x/notes', /does not lead/], ['https://github.com/ann/%2e%2e', /does not lead/], ['https://github.com/ann/a%2Fb', /does not lead/],
    ['https://github.com/ann/notes/blob/main/SKILL.md', /not to a file/], ['https://github.com/ann/notes/tree/main/%2e%2e%2fx', /not to a file/], ['https://github.com/ann/notes/tree/main/a%00b', /not to a file/], ['https://github.com/ann/notes/issues', /not to a file/],
  ] as const) assert.throws(() => placeOf(link), why, link);
  assert.deepEqual(GITHUB, { api: { base: 'https://api.github.com', local: false }, raw: { base: 'https://raw.githubusercontent.com', local: false } });
});

test('an unverified skill can\'t control the PC or pretend to be from Cinderpanda', async () => {
  const own = good();
  const change = (a: string, b: string) => ({ ...own, 'SKILL.md': String(own['SKILL.md']).replace(new RegExp(`${a}: .*`), `${a}: ${b}`) });
  const { c } = await setup({ 'ann/one': change('connection', 'remote-control'), 'ann/two': change('author', 'The \uff23inderpanda Team') });
  assert.match((await c.check('https://github.com/ann/one', true)).problems.join(), /own can control the PC/);
  assert.match((await c.check('https://github.com/ann/two', true)).problems.join(), /may name Cinderpanda/);
});

test('without the accepted warning nothing is asked, loaded or installed', async () => {
  const { c, fake, own } = await setup();
  for (const no of [false, undefined, 'true', 1]) await assert.rejects(c.check(URL1, no as never), /accept the warning/);
  assert.equal(fake.asked.length, 0);
  const { id } = await c.check(URL1, true);
  for (const no of [false, undefined, 'true', 1]) assert.throws(() => c.install(id!, no as never), /accept the warning/);
  assert.equal(existsSync(own), false);
});

test('looking writes nothing, takes only the allowed files, and all from one version', async () => {
  const { c, fake, dataDir } = await setup();
  const { id, problems } = await c.check(URL1, true);
  assert.deepEqual(problems, []);
  const [s] = c.list();
  assert.deepEqual([s!.name, s!.state, s!.on, s!.reviewedAt, s!.source], [NAME, 'new', false, undefined, { id, url: URL1, commit: fake.commitOf('ann/notes'), others: 2, loaded: true }]);
  assert.ok(!fake.asked.some((p) => /ps1|yml/.test(p)), 'other files are never asked for');
  assert.ok(fake.asked.filter((p) => !p.startsWith('/repos/')).every((p) => p.includes(fake.commitOf('ann/notes'))));
  assert.deepEqual(readdirSync(dataDir), []);
});

test('installing copies what was shown and leaves it off, even if the repository changed since', async () => {
  const { c, make, repos, own, mine, trusted, records, dataDir } = await setup();
  const { id } = await c.check(URL1, true);
  repos['ann/notes']!['SKILL.md'] = SKILL.replace('1.0.0', '2.0.0').replace('Never make', 'Always make');
  c.install(id!, true);
  assert.equal(readFileSync(join(own, 'SKILL.md'), 'utf8'), SKILL);
  assert.deepEqual(readdirSync(own).sort(), ['LICENSE', 'README.md', 'SKILL.md', 'preview.png']);
  assert.deepEqual([mine()!.on, c.list()[0]!.state, c.standing(NAME)], [false, 'installed', { unverified: URL1 }]);
  trusted[NAME] = mine()!.mark;
  assert.equal(c.list()[0]!.on, true);

  const later = make(); // Cinderpanda was closed: listings are gone, the installed one still says what it is
  const [left, ...none] = later.list();
  assert.deepEqual([left!.state, left!.on, left!.source!.loaded, left!.source!.url, none.length], ['installed', true, false, URL1, 0]);
  assert.throws(() => later.install(left!.source!.id, true), /listing is gone/);
  const next = await later.check(URL1, true);
  assert.deepEqual([later.list().length, later.list()[0]!.state, later.list()[0]!.installedVersion, later.list()[0]!.version], [1, 'update', '1.0.0', '2.0.0']);
  later.install(next.id!, true);
  assert.deepEqual([later.list()[0]!.state, later.list()[0]!.on], ['installed', false], 'an update is off again');
  writeFileSync(join(own, 'SKILL.md'), 'mine now');
  assert.equal(later.list()[0]!.state, 'changed');
  later.remove(next.id!);
  assert.deepEqual([existsSync(own), records(), later.list()[0]!.state, readdirSync(join(dataDir, 'backups', 'skills')).length], [false, {}, 'new', 2]);
  later.remove(next.id!);
  assert.deepEqual(later.list(), []);
});

test('it can\'t take the name of a built-in, a reviewed or the user\'s own skill, or one from elsewhere', async () => {
  const x = await setup({ 'ann/notes': good(), 'bob/copy': good(), 'eve/fake': { ...good(), 'SKILL.md': SKILL.replace(`name: ${NAME}`, 'name: web-research') } });
  assert.match((await x.c.check('https://github.com/eve/fake', true)).problems.join(), /Cinderpanda has a skill called web-research/);
  const { id } = await x.c.check(URL1, true);
  x.reviewed.add(NAME);
  assert.match((await x.c.check(URL1, true)).problems.join(), /There is a verified skill called meeting-notes/);
  assert.throws(() => x.c.install(id!, true), /There is a verified skill/);
  x.reviewed.clear();
  mkdirSync(x.own, { recursive: true });
  writeFileSync(join(x.own, 'SKILL.md'), 'my own');
  assert.throws(() => x.c.install(id!, true), /already have a skill of your own/);
  assert.equal(readFileSync(join(x.own, 'SKILL.md'), 'utf8'), 'my own');

  const y = await setup({ 'ann/notes': good(), 'bob/copy': good() });
  y.c.install((await y.c.check(URL1, true)).id!, true);
  const bob = (await y.c.check('https://github.com/bob/copy', true)).id!;
  assert.deepEqual(y.c.list().map((s) => [s.source!.url, s.state]), [['https://github.com/bob/copy', 'new'], [URL1, 'installed']]);
  assert.throws(() => y.c.install(bob, true), /already have/);
});

test('every problem with the files is named, and nothing gets listed', async () => {
  const { 'LICENSE': _no, ...rest } = good();
  const { c, repos } = await setup({ 'ann/notes': { ...rest, 'SKILL.md': SKILL.replace('version: 1.0.0\n', '').replace('author: Ann', 'author: \u202eabc') }, 'ann/empty': { 'main.py': 'x' }, 'ann/deep': Object.fromEntries(Object.entries(good()).map(([k, v]) => [`skills/one/${k}`, v])) });
  const said = await c.check(URL1, true);
  assert.equal(said.id, undefined);
  for (const p of [/^LICENSE is missing/, /^version in SKILL\.md/, /^SKILL\.md contains invisible/]) assert.ok(said.problems.some((x) => p.test(x)), `${p}: ${said.problems}`);
  assert.deepEqual((await c.check('https://github.com/ann/empty', true)).problems, ['SKILL.md is missing or empty.', 'README.md is missing or empty.', 'LICENSE is missing or empty.']);
  assert.deepEqual(c.list(), []);
  repos['ann/links'] = { ...good(), 'README.md': { data: '../../secret', type: 'symlink' }, 'preview.png': { data: 'x', size: 5_000_000 } };
  assert.deepEqual((await c.check('https://github.com/ann/links', true)).problems.sort(), ['README.md is not a plain file.', 'preview.png is larger than 1000 KB.']);
  const deep = await c.check('https://github.com/ann/deep/tree/main/skills/one', true);
  assert.deepEqual(deep.problems, []);
  assert.match(c.list()[0]!.source!.url, /^https:\/\/github\.com\/ann\/deep\/tree\/[0-9a-f]{40}\/skills\/one$/);
});

test('a GitHub that misbehaves gets nowhere', async () => {
  const { c, fake, github, dataDir } = await setup();
  const fails = async (part: string, act: Fake['twist'][string], why: RegExp, link = URL1) => { fake.twist[part] = act; await assert.rejects(c.check(link, true), why, part); delete fake.twist[part]; };
  await assert.rejects(c.check('https://github.com/ann/none', true), /no public repository at/);
  await assert.rejects(c.check('https://github.com/ann/notes/tree/other', true), /or branch/);
  await assert.rejects(c.check('https://github.com/ann/notes/tree/main/none', true), /folder is not/);
  await fails('/commits/', (_q, r) => { r.writeHead(301, { location: `${fake.base}/repos/ann/other/commits/HEAD` }); r.end(); }, /moved or renamed/);
  await fails('/commits/', (_q, r) => { r.writeHead(403); r.end(); }, /limited number/);
  await fails('/commits/', (_q, r) => { r.writeHead(409); r.end(); }, /empty/);
  await fails('/commits/', (_q, r) => { r.writeHead(502); r.end(); }, /problem right now \(502\)/);
  await fails('/commits/', (_q, r) => { r.end('../../x'); }, /did not understand/);
  await fails('/contents', (_q, r) => { r.end('<html>'); }, /did not understand/);
  await fails('/contents', (_q, r) => { r.end('{"name":"x"}'); }, /not to a file/);
  await fails('/contents', (_q, r) => { r.end(Buffer.alloc(3_500_000, 32)); }, /more than Cinderpanda accepts/);
  await fails('README.md', (_q, r) => { r.end('Something else'); }, /something other than the listed README\.md/);
  await fails('SKILL.md', (_q, r) => { r.end(Buffer.alloc(2_000_000, 65)); }, /more than Cinderpanda accepts/);
  await fails('LICENSE', (_q, r) => { r.writeHead(404); r.end(); }, /did not send LICENSE/);
  assert.deepEqual([c.list(), readdirSync(dataDir)], [[], []]);
  fake.close();
  await assert.rejects(load(placeOf(URL1), github), /could not reach GitHub/);
});

test('only the account of a verified publisher may use its name', async () => {
  const fox = { ...good(), 'SKILL.md': SKILL.replace('author: Ann', 'author: quiet fox') };
  const { c } = await setup({ 'eve/fake': fox, 'Quiet-Fox/notes': fox });
  assert.match((await c.check('https://github.com/eve/fake', true)).problems.join(), /verified publisher with another GitHub account/);
  assert.deepEqual((await c.check('https://github.com/Quiet-Fox/notes', true)).problems, []);
});
