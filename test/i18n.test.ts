// The translations are complete, and texts from the core are recognized without touching anyone else's words.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';
import { safetyOf } from '../src/core/models/safety.ts';
import { lockText, type LockKind } from '../src/shared/cloud.ts';

const DIR = 'src/ui/i18n';
const read = (f: string) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Record<string, string>;
const holes = (x: string) => [...new Set(x.match(/\{\d\}/g) ?? [])].sort().join();
const script = '../scripts/texts.mjs';
const { collect } = (await import(script)) as { collect(): string[] };
const all = collect();
const languages = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'en.json');

let vite: ViteDevServer;
let i18n: typeof import('../src/ui/i18n/index.ts');
before(async () => {
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  vite = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
  i18n = (await vite.ssrLoadModule(`/${DIR}/index.ts`)) as typeof i18n;
});
after(() => vite.close());

test('the list of English texts is up to date', () => assert.deepEqual(Object.keys(read('en.json')).sort(), [...all].sort(), 'run: node scripts/texts.mjs'));
test('no long dash in anything the window or the core can show', () => {
  // Reading a dash someone else wrote is fine, so patterns with one in them are left out.
  const files = ['src', 'prompts', 'skills'].flatMap((d) => readdirSync(d, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(tsx?|css|json|md|txt|html)$/.test(f)).map((f) => join(d, f)));
  const found = files.flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, n) => (/—|\\2014|\\u2014|&mdash;/.test(l) && !l.includes('.replace(/') ? [`${f}:${n + 1}`] : [])));
  assert.deepEqual(found, []);
});
test('eleven languages, each with a file', () => assert.deepEqual(i18n.LANGUAGES.map(([id]) => `${id}.json`).filter((f) => f !== 'en.json').sort(), languages.sort()));

for (const f of languages) test(`${f} has every text, with the same placeholders and button names`, () => {
  const have = read(f);
  assert.deepEqual(all.filter((k) => !have[k]?.trim()), [], 'missing');
  assert.deepEqual(Object.keys(have).filter((k) => !all.includes(k)), [], 'no longer used');
  for (const [k, v] of Object.entries(have)) {
    assert.equal(holes(v), holes(k), `placeholders in: ${k}`);
    assert.doesNotMatch(v, /—/, k);
    // A text that names a button has to name it the way the button does.
    for (const [, name] of k.matchAll(/"([^"]+)"/g)) if (have[name!] && name !== 'Cinderpanda') {
      const button = have[name!]!.split(/\{\d\}/).map((x) => x.trim()).filter(Boolean);
      for (const part of button) assert.ok(v.toLowerCase().includes(part.toLowerCase()), `${k}\n  should name the button "${have[name!]}" but says: ${v}`);
    }
  }
});

test('the system language is detected, and English is the fallback', () => {
  assert.equal(i18n.systemLanguage(['pl-PL', 'en-US']), 'pl');
  assert.equal(i18n.systemLanguage(['zh-CN']), 'zh');
  assert.equal(i18n.systemLanguage(['sv-SE', 'de-AT']), 'de');
  assert.equal(i18n.systemLanguage(['sv-SE']), 'en');
  assert.equal(i18n.resolveLanguage('ko'), 'ko');
});

test('texts are filled in, and unknown ones stay English', async () => {
  await i18n.setLanguage('de');
  const de = read('de.json');
  assert.equal(i18n.t('Send'), de.Send);
  assert.equal(i18n.t('Delete {0}', 'Pläne'), de['Delete {0}']!.replace('{0}', 'Pläne'));
  assert.equal(i18n.t('Nobody translated this'), 'Nobody translated this');
  await i18n.setLanguage('en');
  assert.equal(i18n.t('Delete {0}', 'Plans'), 'Delete Plans');
});

test('core texts are translated; other people\'s words are not', async () => {
  await i18n.setLanguage('pl');
  const pl = read('pl.json');
  assert.equal(i18n.tc('Opening https://example.com'), pl['Opening {0}']!.replace('{0}', 'https://example.com'));
  const reason = `${'Deleted files may be gone for good.'} ${'This belongs to Windows itself.'}`;
  assert.equal(i18n.tc(reason), `${pl['Deleted files may be gone for good.']} ${pl['This belongs to Windows itself.']}`);
  const mixed = i18n.tc('Groq did not accept the key. Check it in Settings, API keys. It said: invalid_api_key, sorry.');
  assert.match(mixed, /invalid_api_key, sorry\.$/);
  assert.ok(!mixed.includes('did not accept the key'));
  assert.equal(i18n.tc('Remember the milk and the eggs.', true), 'Remember the milk and the eggs.');
  assert.equal(i18n.tc('Reading books is fun', true), 'Reading books is fun', 'a careful text may be someone else\'s');
  // Every sentence the core puts together from parts has to be known.
  const parts = [
    ...(['plan', 'credit', 'permission', 'region', 'quota', 'gone'] as LockKind[]).map((k) => lockText(k, 'Groq')),
    ...[['local', 'ollama', 'Ollama', 'qwen3.5:9b'], ['local', 'ollama', 'Ollama', 'someone/thing:7b'], ['local', 'lmstudio', 'LM Studio', 'x'], ['local', 'llamacpp', 'llama.cpp', 'x'], ['cloud', 'a', 'Groq', 'x'], ['relay', 'relay', 'Kimi', 'kimi'], ['website', 'website', 'Your websites', 'test']].flatMap((a) => safetyOf(...(a as [any, string, string, string])).points.map((p) => p.text)),
    'Free models today: 42 of 50 requests left. Left on this key: $3.20.', 'Credit left: 4.20 USD.', 'Groq reports this about your key.', 'Looked at the progress: 6 of 24 replies used', 'Almost at the limit: 6 of 8 replies used',
    'It used all 8 rounds of the mode No Think. What was done so far is saved.', 'Keys and passwords are never remembered.', 'The memory is full. Delete something you no longer need first.',
  ];
  for (const text of parts) for (const s of text.split(/(?<=[.]) (?=[A-Z])/)) assert.ok(!i18n.tc(text).includes(s), `${s}\n  in: ${i18n.tc(text)}`);
  assert.match(i18n.tc('Remembered: Likes short answers'), /^(?!Remembered).*: Likes short answers$/);
  await i18n.setLanguage('en');
});
