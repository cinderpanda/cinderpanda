// Collects every English text of the interface into src/ui/i18n/en.json, and says what each
// translation lacks. Run it after changing a text: node scripts/texts.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAst } from 'rolldown/parseAst';
import { CATALOG, SITE_NOTES } from '../src/core/models/catalog.ts';
import { CLOUD, detectKey, TIER_LABEL } from '../src/shared/cloud.ts';
import { MODES, OPS, RISK_LABEL } from '../src/shared/permissions.ts';
import { DEPTH, EFFORT_LABEL, explainDepth } from '../src/shared/thinking.ts';
import { CATEGORIES } from '../src/shared/skills.ts';
import { TERMS } from '../src/shared/terms.ts';
import { MEMORY_KINDS } from '../src/shared/types.ts';
import { ALL_FIXES } from '../src/shared/website.ts';

const texts = new Set();
const NAMES = new Set(['Cinderpanda', 'Ollama', 'llama.cpp', 'Roblox Studio', 'PowerShell', 'Ctrl N', 'Ultra', 'Max', 'Remote Control']); // the same in every language
export function collect() {
  const visit = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(visit);
    if (n.type === 'CallExpression' && ['t', 'm'].includes(n.callee.name)) {
      const read = (a) => { if (a?.type === 'Literal' && typeof a.value === 'string') texts.add(a.value); if (a?.type === 'ConditionalExpression') { read(a.consequent); read(a.alternate); } };
      read(n.arguments[0]);
    }
    for (const k in n) if (k !== 'type') visit(n[k]);
  };
  for (const dir of ['src/ui', 'src/ui/settings', 'src/ui/sites']) for (const f of readdirSync(dir).sort()) if (/\.tsx?$/.test(f)) {
    const code = readFileSync(join(dir, f), 'utf8');
    visit(parseAst(code, { lang: 'tsx' }).body);
    for (const x of code.matchAll(/^\/\/ Texts.*$/gm)) for (const y of x[0].matchAll(/m\('([^']+)'\)/g)) texts.add(y[1]);
  }
  for (const x of Object.values(MODES)) [x.label, x.short, x.note].forEach((y) => texts.add(y));
  for (const x of Object.values(OPS)) [x.group, x.label, x.note, x.danger].forEach((y) => y && texts.add(y));
  for (const x of [...Object.values(RISK_LABEL), ...Object.values(EFFORT_LABEL), ...Object.values(TIER_LABEL), ...Object.values(MEMORY_KINDS).map((x) => x.label)]) texts.add(x);
  for (const x of Object.values(DEPTH)) { texts.add(x.label); texts.add(x.note); }
  for (const [d, e] of [['max', ['none', 'on']], ['none', ['on']], ['max', []]]) texts.add(explainDepth(d, e, '{0}'));
  texts.add('{0} has no level for {1}. It uses its nearest one: {2}.'); texts.add('{0} can\'t switch thinking off. It uses its lowest level: {1}.');
  for (const c of [...CATEGORIES, ...ALL_FIXES]) texts.add(c);
  if (existsSync('market/skills')) for (const s of readdirSync('market/skills')) texts.add(/^description: (.*)$/m.exec(readFileSync(join('market/skills', s, 'SKILL.md'), 'utf8'))[1].trim());
  for (const s of TERMS.sections) [s.title, ...s.text].forEach((y) => texts.add(y));
  for (const c of CLOUD) if (c.note) texts.add(c.note);
  for (const k of ['a b', 'sk-ant-admin', 'sk-admin-', 'x']) texts.add(detectKey(k).problem);
  for (const c of [...CATALOG, ...Object.values(SITE_NOTES)]) [c.strengths, c.limits, c.tested].forEach((y) => y && texts.add(y));
  // What each skill that comes with Cinderpanda is for, as shown in the settings.
  for (const d of readdirSync('skills')) { const x = /^description: (.+)$/m.exec(readFileSync(join('skills', d, 'SKILL.md'), 'utf8')); if (x) texts.add(x[1].trim()); }
  for (const line of readFileSync('src/ui/i18n/core-texts.txt', 'utf8').split(/\r?\n/)) if (line && !line.startsWith('#')) texts.add(line);
  return [...texts].filter((x) => /[A-Za-z]{2}/.test(x) && !NAMES.has(x));
}
if (process.argv[1]?.endsWith('texts.mjs')) {
  const all = collect();
  writeFileSync('src/ui/i18n/en.json', `${JSON.stringify(Object.fromEntries(all.map((x) => [x, x])), null, 1)}\n`);
  console.log(`${all.length} texts, ${all.join(' ').length} characters`);
  for (const f of readdirSync('src/ui/i18n')) {
    if (!f.endsWith('.json') || f === 'en.json') continue;
    const have = JSON.parse(readFileSync(join('src/ui/i18n', f), 'utf8'));
    const gone = Object.keys(have).filter((k) => !all.includes(k)); const missing = all.filter((k) => !have[k]);
    console.log(`${f}: ${missing.length} missing, ${gone.length} no longer used`);
  }
}
