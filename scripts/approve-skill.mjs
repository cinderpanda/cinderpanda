// Puts a skill into the marketplace after a person has reviewed it.
//
//   node scripts/approve-skill.mjs <folder>                             checks it and shows all of its text
//   node scripts/approve-skill.mjs <folder> --approve ["review note"]   adds it, or a new version of it
//   node scripts/approve-skill.mjs --remove <name>                      takes it off the list
//
// The check only looks whether the files are complete and well formed. Whether the skill is safe is
// for the person who reads it to judge. --market <folder> works on another marketplace, for tests.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inspect, markOf, PICTURES, readPackage } from '../src/core/market.ts';
import { OPS } from '../src/shared/permissions.ts';

const args = process.argv.slice(2);
const take = (flag) => { const i = args.indexOf(flag); return i < 0 ? undefined : args.splice(i, 2)[1] ?? ''; };
const root = resolve(import.meta.dirname, '..');
const market = resolve(take('--market') ?? join(root, 'market'));
const gone = take('--remove');
const note = take('--approve');
const file = join(market, 'catalog.json');
const catalog = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { format: 1, skills: [] };
const stop = (text) => { console.error(text); process.exit(1); };
const save = () => {
  mkdirSync(market, { recursive: true });
  writeFileSync(`${file}.new`, `${JSON.stringify({ ...catalog, skills: catalog.skills.sort((a, b) => (a.name < b.name ? -1 : 1)) }, null, 2)}\n`);
  renameSync(`${file}.new`, file);
};

if (gone !== undefined) {
  if (!catalog.skills.some((s) => s.name === gone)) stop(`The marketplace has no skill called ${gone}.`);
  catalog.skills = catalog.skills.filter((s) => s.name !== gone);
  save();
  rmSync(join(market, 'skills', gone), { recursive: true, force: true }); // the name is in the catalog, so it is a plain one
  console.log(`Removed ${gone}.`);
} else {
  if (!args[0] || !existsSync(args[0])) stop('Give the folder of the skill.');
  const files = readPackage(args[0]);
  const { contents: c, problems } = inspect(files, new Set(readdirSync(join(root, 'skills'))));
  if (!c) stop(`Not ready:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  if (note === undefined) {
    for (const [f, data] of files) if (!PICTURES.includes(f)) console.log(`---- ${f}\n${data.toString('utf8').trim()}\n`);
    console.log(`${c.name} ${c.version} by ${c.developer}. The files are complete. Permissions: ${c.ops.map((op) => OPS[op].label).join(', ') || 'no tools'}.`);
    console.log('This says nothing about safety. Read everything above, look at the picture and try the skill. Then run it again with --approve.');
  } else {
    const old = catalog.skills.find((s) => s.name === c.name);
    const marks = Object.fromEntries([...files].map(([f, data]) => [f, markOf(data)]));
    if (old?.version === c.version && JSON.stringify(Object.entries(old.files).sort()) !== JSON.stringify(Object.entries(marks).sort())) stop(`Version ${c.version} is already listed with other files. A changed skill needs a new version number.`);
    const to = join(market, 'skills', c.name);
    if (resolve(args[0]) !== to) {
      rmSync(to, { recursive: true, force: true });
      mkdirSync(to, { recursive: true });
      for (const [f, data] of files) writeFileSync(join(to, f), data);
    }
    const now = new Date();
    const reviewedAt = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    catalog.skills = [...catalog.skills.filter((s) => s !== old), { name: c.name, version: c.version, reviewedAt, ...(note && { notes: note }), files: marks }];
    save();
    console.log(`Listed ${c.name} ${c.version}.`);
  }
}
