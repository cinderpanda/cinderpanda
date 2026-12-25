// Writes the licenses of everything by other people that ends up in the installer. Usage: node scripts/licenses.mjs <file>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const out = [];
const missing = [];
for (const [place, p] of Object.entries(packages).sort(([a], [b]) => a.localeCompare(b))) {
  const folder = join(root, place);
  if (!place || p.dev || p.devOptional || !existsSync(folder)) continue; // tools for building, and parts for other systems
  const own = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  const texts = readdirSync(folder).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).map((f) => readFileSync(join(folder, f), 'utf8').trim());
  if (!texts.length) missing.push(`${own.name} (${own.license})`);
  const from = typeof own.repository === 'string' ? own.repository : own.repository?.url ?? own.homepage ?? '';
  out.push([`${own.name} ${own.version}`, `License: ${typeof own.license === 'string' ? own.license : JSON.stringify(own.license ?? own.licenses)}`, from, '', ...texts].filter((x, i) => x || i === 3).join('\n'));
}
if (!out.length) throw new Error('no parts found');
writeFileSync(process.argv[2], `Cinderpanda uses these parts by other people. Each has a license of its own.\nElectron and Chromium have their own files next to this one.\n\n${out.join(`\n\n${'='.repeat(80)}\n\n`)}\n`);
console.log(`${out.length} parts${missing.length ? `, without a license text of their own: ${missing.join(', ')}` : ''}`);
