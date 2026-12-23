// Puts a skill or an extension into the marketplace after a person has reviewed it. An extension is a
// program, so read every line of its main.mjs. It is one if it has an extension.json.
//
//   node scripts/approve-skill.mjs <link>                               checks it and shows all of its text
//   node scripts/approve-skill.mjs <link> --approve ["review note"]   adds it, or a new version of it
//   node scripts/approve-skill.mjs --remove <name>                      takes it off the list
//   node scripts/approve-skill.mjs --publisher <id> --name <name> --github <account>   adds or changes a verified publisher
//
// The link leads to the skill's repository on GitHub, best to a version: https://github.com/name/skill/tree/v1.0.0
// A folder works too. Its files then become part of the app.
// The check only looks whether the files are complete and well formed. Whether the skill is safe is
// for the person who reads it to judge. --market <folder> works on another marketplace, for tests.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GITHUB, load, placeOf } from '../src/core/community.ts';
import { inspectExtension } from '../src/core/extensions.ts';
import { EXTENSION_FILES, FILES, ICON, inspect, markOf, PICTURES, readPackage } from '../src/core/market.ts';
import { ownSource, parseVerified } from '../src/core/verified.ts';
import { OPS } from '../src/shared/permissions.ts';

const args = process.argv.slice(2);
const take = (flag) => { const i = args.indexOf(flag); return i < 0 ? undefined : args.splice(i, 2)[1] ?? ''; };
const root = resolve(import.meta.dirname, '..');
const market = resolve(take('--market') ?? join(root, 'market'));
const gone = take('--remove');
const note = take('--approve');
const publisher = take('--publisher');
const shownAs = take('--name');
const account = take('--github');
const file = join(market, 'verified.json');
const catalog = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { format: 1, updated: '', publishers: [], skills: [] };
catalog.extensions ??= [];
const today = () => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const stop = (text) => { console.error(text); process.exit(1); };
const sorted = (list) => list.sort((a, b) => (a.name < b.name ? -1 : 1));
const save = () => {
  mkdirSync(market, { recursive: true });
  writeFileSync(`${file}.new`, `${JSON.stringify({ ...catalog, updated: today(), skills: sorted(catalog.skills), extensions: sorted(catalog.extensions) }, null, 2)}\n`);
  renameSync(`${file}.new`, file);
};

if (gone !== undefined) {
  const list = ['skills', 'extensions'].find((l) => catalog[l].some((s) => s.name === gone));
  if (!list) stop(`The marketplace has nothing called ${gone}.`);
  catalog[list] = catalog[list].filter((s) => s.name !== gone);
  save();
  rmSync(join(market, list, gone), { recursive: true, force: true }); // the name is in the catalog, so it is a plain one
  console.log(`Removed ${gone}.`);
} else if (publisher !== undefined) {
  const one = { id: publisher, name: shownAs ?? '', github: account ?? '' };
  if (!parseVerified(JSON.stringify({ format: 1, updated: today(), publishers: [one], skills: [] })).publishers.length) stop('Give --publisher <id in lower case> --name <shown name> --github <account>.');
  catalog.publishers = [...catalog.publishers.filter((p) => p.id !== publisher), one];
  save();
  console.log(`${one.name} (github.com/${one.github}) is a verified publisher.`);
} else {
  const place = args[0]?.startsWith('https://') ? placeOf(args[0]) : undefined;
  if (!place && (!args[0] || !existsSync(args[0]))) stop('Give the link to the skill or extension on GitHub, or its folder.');
  const { files, commit } = place ? await load(place, GITHUB, [...new Set([...FILES, ...EXTENSION_FILES])]) : { files: readPackage(args[0]) };
  const source = place && { repo: `${place.owner}/${place.repo}`, commit, ...(place.path.length && { path: place.path.join('/') }) };
  const list = files.has('extension.json') ? 'extensions' : 'skills';
  const x = list === 'extensions' ? inspectExtension(files) : undefined;
  const { contents: c, problems } = x ? { contents: x.manifest && { ...x.manifest, developer: x.manifest.author, ops: x.manifest.tools.some((t) => t.changes) ? ['extension.look', 'extension.act'] : ['extension.look'] }, problems: x.problems } : inspect(files, new Set(readdirSync(join(root, 'skills'))));
  if (!c) stop(`Not ready:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  if (note === undefined) {
    for (const [f, data] of files) if (![ICON, ...PICTURES].includes(f)) console.log(`---- ${f}\n${data.toString('utf8').trim()}\n`);
    console.log(`${c.name} ${c.version} by ${c.developer}. The files are complete. Permissions: ${c.ops.map((op) => OPS[op].label).join(', ') || 'no tools'}.`);
    if (x) console.log(`It is a program. Sites it can reach: ${c.sites.join(', ') || 'none'}. Saves files of its own: ${c.storage ? 'yes' : 'no'}. Check that "changes" is true for every tool that changes, sends or saves something.`);
    console.log('This says nothing about safety. Read everything above, look at the picture and try the skill. Then run it again with --approve.');
  } else {
    const by = catalog.publishers.find((p) => p.name === c.developer);
    if (!by) stop(`${c.developer} is not a verified publisher yet. Check who that is, then add them with --publisher, --name and --github.`);
    if (source && !ownSource(source, by)) stop(`This repository does not belong to github.com/${by.github}, the account of ${by.name}.`);
    const old = catalog[list].find((s) => s.name === c.name);
    const marks = Object.fromEntries([...files].map(([f, data]) => [f, markOf(data)]));
    if (old?.version === c.version && JSON.stringify(Object.entries(old.files).sort()) !== JSON.stringify(Object.entries(marks).sort())) stop(`Version ${c.version} is already listed with other files. A change needs a new version number.`);
    const to = join(market, list, c.name);
    if (source) rmSync(to, { recursive: true, force: true }); // now it has a repository of its own
    else if (resolve(args[0]) !== to) {
      rmSync(to, { recursive: true, force: true });
      mkdirSync(to, { recursive: true });
      for (const [f, data] of files) writeFileSync(join(to, f), data);
    }
    catalog[list] = [...catalog[list].filter((s) => s !== old), { name: c.name, publisher: by.id, ...(source && { source }), version: c.version, reviewedAt: today(), ...(note && { notes: note }), files: marks, sizes: Object.fromEntries([...files].map(([f, data]) => [f, data.length])) }];
    save();
    console.log(`Listed ${c.name} ${c.version}.`);
  }
}
