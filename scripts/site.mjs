// Makes the Terms page of the website from the text in the app, so both always say the same.
// Usage: node scripts/site.mjs <folder of the website repository>   writes <folder>/terms
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTerms } from '../src/core/terms.ts';
import { TERMS, TERMS_SITE } from '../src/shared/terms.ts';

const to = process.argv[2];
if (!to) { console.error('Which folder?'); process.exit(1); }
const root = join(import.meta.dirname, '..');
const pack = (name) => JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8'));
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const link = (url, text) => `<a href="${url}">${esc(text)}</a>`;
const id = (title) => title.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const REPO = 'https://github.com/cinderpanda/cinderpanda';
const paragraph = (text) => `<p>${esc(text).replace(/\[[^\]]+\]/g, '<mark>$&</mark>')}</p>`;
const day = new Date(`${TERMS.updated}T12:00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

// The parts the app uses directly, with the license each one states itself.
const names = [...Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies), 'electron'];
const parts = names.map((name) => { const p = pack(name); if (typeof p.license !== 'string') throw new Error(`${name} states no license`); return { name, license: p.license }; });
const FONT = '@fontsource-variable/';
const CASED = { ibm: 'IBM', dm: 'DM', jetbrains: 'JetBrains' };
const fontName = (n) => n.slice(FONT.length).split('-').map((w) => (CASED[w] ?? w[0].toUpperCase() + w.slice(1))).join(' ');
const npm = (name, text = name) => link(`https://www.npmjs.com/package/${name}`, text);
const fonts = parts.filter((p) => p.name.startsWith(FONT));
if (fonts.some((f) => f.license !== 'OFL-1.1')) throw new Error('a font has another license than the text says');
const code = parts.filter((p) => !p.name.startsWith(FONT)).sort((a, b) => a.name.replace('@', '').localeCompare(b.name.replace('@', '')));

const LICENSES = 'Licenses of the parts';
const toc = [...TERMS.sections.map((s) => s.title), LICENSES];
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'">
<title>Terms &amp; Conditions of Cinderpanda</title>
<meta name="description" content="The rules for using Cinderpanda, a personal AI assistant for Windows, and the licenses of its parts.">
<link rel="canonical" href="${TERMS_SITE}/">
<link rel="icon" href="icon.png">
<style>
@font-face { font-family: Geist; src: url(geist.woff2) format("woff2"); font-weight: 100 900; font-display: swap; }
:root { color-scheme: light dark; --bg: #fcfbfa; --panel: #f5f1ee; --wash: #fde9e2; --pick: #fbd3c3; --line: #e5dcd5; --text: #2b1a14; --soft: #6a5a53; --link: #a8430f; }
@media (prefers-color-scheme: dark) { :root { --bg: #1a1412; --panel: #241b17; --wash: #3a2219; --pick: #573021; --line: #372c27; --text: #f4e9e1; --soft: #b9a89e; --link: #ff9a63; } }
* { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: 2rem; }
body { margin: 0; background: var(--bg); color: var(--text); font: 400 1.0625rem/1.65 Geist, "Segoe UI", system-ui, sans-serif; -webkit-text-size-adjust: 100%; }
h1, h2, h3, p, ul, ol { margin: 0; padding: 0; } ol, ul { list-style: none; }
a { color: var(--link); text-underline-offset: 3px; } a:focus-visible { outline: 2px solid var(--link); outline-offset: 3px; border-radius: 3px; }
.skip { position: absolute; left: 1rem; top: -4rem; z-index: 2; padding: .6rem 1rem; background: var(--bg); } .skip:focus { top: 1rem; }
.page { display: grid; grid-template-columns: 21rem minmax(0, 1fr); }
.side { position: sticky; top: 0; height: 100vh; overflow-y: auto; background: var(--wash); }
.side img { display: block; width: 10.5rem; height: 12.5rem; margin: 0 auto; object-fit: cover; object-position: top; }
.side ol { display: grid; gap: .1rem; padding: 1.2rem 1.2rem 1.6rem; } .side a { display: grid; grid-template-columns: 1.7rem 1fr; gap: .4rem; padding: .32rem .7rem; border-radius: 8px; color: var(--text); font-size: .92rem; line-height: 1.4; text-decoration: none; } .side a:hover { background: var(--pick); } .side span { text-align: right; font-variant-numeric: tabular-nums; }
main { width: 100%; max-width: 50rem; margin: 0 auto; padding: 4.5rem 2rem 4rem; }
h1 { font-size: clamp(2.1rem, 5vw, 3.2rem); font-weight: 600; line-height: 1.1; letter-spacing: -.028em; text-wrap: balance; }
.date { margin-top: .8rem; color: var(--soft); } .lead { margin-top: 1.4rem; font-size: 1.22rem; line-height: 1.55; text-wrap: pretty; }
section { display: grid; gap: .8rem; margin-top: 2.8rem; } h2 { font-size: 1.4rem; font-weight: 600; line-height: 1.3; letter-spacing: -.01em; } h3 { margin-top: .8rem; font-size: 1.0625rem; font-weight: 600; } p { overflow-wrap: anywhere; }
mark { padding: .05em 0; border-radius: 2px; box-shadow: .25em 0 var(--wash), -.25em 0 var(--wash); background: var(--wash); color: var(--link); -webkit-box-decoration-break: clone; box-decoration-break: clone; }
#licenses { margin-top: 3.6rem; padding-top: 2.8rem; border-top: 1px solid var(--line); }
.parts { columns: 2; column-gap: 2.5rem; } .parts li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1rem; padding: .3rem 0; break-inside: avoid; } .parts span { flex: none; color: var(--soft); }
footer { margin-top: 3.6rem; padding-top: 1.6rem; border-top: 1px solid var(--line); color: var(--soft); }
@media (max-width: 860px) {
  .page { display: block; } .side { position: static; height: auto; } .side img { width: 8.5rem; height: 10rem; } .side ol { max-width: 34rem; margin: 0 auto; padding-top: .8rem; } .side a { padding-block: .5rem; }
  main { padding: 2.4rem 1.3rem 3rem; } .parts { columns: 1; }
}
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
@media print { .side, .skip { display: none; } .page { display: block; } main { max-width: none; padding: 0; } }
</style>
</head>
<body>
<a class="skip" href="#text">Go to the text</a>
<div class="page">
<nav class="side" aria-label="Sections">
<img src="panda.svg" alt="The Cinderpanda, a red panda on a swing, reading a book">
<ol>
${toc.map((title, i) => `<li><a href="#${title === LICENSES ? 'licenses' : id(title)}"><span>${i + 1}.</span>${esc(title)}</a></li>`).join('\n')}
</ol>
</nav>
<main id="text">
<h1>Terms &amp; Conditions</h1>
<p class="date">Last updated: <time datetime="${TERMS.updated}">${day}</time></p>
<p class="lead">These are the rules for using ${link(REPO, 'Cinderpanda')}, a personal AI assistant for Windows. The app shows the same text and asks you to accept it before you start.</p>
${TERMS.sections.map((s, i) => `<section id="${id(s.title)}">\n<h2>${i + 1}. ${esc(s.title)}</h2>\n${s.text.map((x) => paragraph(x)).join('\n')}${s.title === 'Contact' ? `\n<p>${link('https://github.com/cinderpanda', 'github.com/cinderpanda')}</p>` : ''}\n</section>`).join('\n')}
<section id="licenses">
<h2>${toc.length}. ${LICENSES}</h2>
<p>Cinderpanda uses these fonts and program parts by other people. Each one has a license of its own, which applies to that part. Many of them bring smaller parts along, which come with their own licenses.</p>
<h3>Program parts</h3>
<ul class="parts">
${code.map((p) => `<li>${npm(p.name)}<span>${esc(p.license)}</span></li>`).join('\n')}
</ul>
<h3>Fonts</h3>
<p>All ${fonts.length} fonts are under the SIL Open Font License 1.1 (${link('https://openfontlicense.org', 'openfontlicense.org')}): ${fonts.map((f) => npm(f.name, fontName(f.name))).join(', ')}.</p>
<h3>Voice input</h3>
<p>Voice input is not part of the app. If you install it, Cinderpanda downloads ${link('https://github.com/ggml-org/whisper.cpp', 'whisper.cpp')} and a Whisper speech model by OpenAI. Both are under the MIT license.</p>
</section>
<footer><p>${link(REPO, 'Cinderpanda on GitHub')}</p></footer>
</main>
</div>
</body>
</html>
`;

const json = `${JSON.stringify(TERMS, null, 1)}\n`;
parseTerms(json); // the app has to be able to read it
const folder = join(to, 'terms');
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, 'index.html'), html);
writeFileSync(join(folder, 'terms.json'), json);
for (const [from, name] of [['assets/panda-reading.svg', 'panda.svg'], ['assets/icon.png', 'icon.png'], ['node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', 'geist.woff2'], ['node_modules/@fontsource-variable/geist/LICENSE', 'geist-license.txt']]) copyFileSync(join(root, from), join(folder, name));
console.log(`${folder}: ${TERMS.sections.length} sections, ${code.length} parts, ${fonts.length} fonts`);
