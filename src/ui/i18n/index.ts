// The interface in the user's language. The English text itself is the key, so a text without a
// translation simply stays English. Placeholders are {0}, {1} and so on.
import { useSyncExternalStore } from 'react';
import coreTexts from './core-texts.txt?raw';

// Each name is written in its own language, so it can be found by someone who reads no other.
export const LANGUAGES = [
  ['en', 'English'], ['pl', 'Polski'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['pt', 'Português'],
  ['it', 'Italiano'], ['nl', 'Nederlands'], ['ja', '日本語'], ['zh', '简体中文'], ['ko', '한국어'],
] as const;
export type Language = (typeof LANGUAGES)[number][0];

const files = import.meta.glob<{ default: Record<string, string> }>(['./*.json', '!./en.json']);
let words: Record<string, string> = {};
let current: Language = 'en';
let patterns: [RegExp, string, number][] = []; // how to recognize a text, its translation, and its fixed letters
let seen = new Map<string, string>();
const listeners = new Set<() => void>();
const CORE = new Set(coreTexts.split(/\r?\n/));
const fixed = (text: string) => text.replace(/\{\d\}/g, '').length;
const CLEAR = 14; // with this many fixed letters a text can't be mistaken for another

export const systemLanguage = (wanted: readonly string[] = navigator.languages): Language => {
  for (const w of wanted) { const found = LANGUAGES.find(([id]) => w.toLowerCase().split('-')[0] === id); if (found) return found[0]; }
  return 'en';
};
export const resolveLanguage = (setting: string): Language => LANGUAGES.find(([id]) => id === setting)?.[0] ?? systemLanguage();

export async function setLanguage(next: Language) {
  const load = next === 'en' ? undefined : files[`./${next}.json`];
  const loaded = load ? (await load()).default : {};
  words = loaded;
  current = next;
  seen = new Map();
  patterns = Object.entries(words).filter(([k]) => k.includes('{0}') && (CORE.has(k) || fixed(k) >= CLEAR))
    .sort(([a], [b]) => fixed(b) - fixed(a))
    .map(([k, v]) => [new RegExp(`^${k.split(/\{\d\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([^]+?)')}$`), v, fixed(k)]);
  document.documentElement.lang = next === 'zh' ? 'zh-Hans' : next;
  for (const l of listeners) l();
}

const fill = (text: string, args: readonly unknown[]) => (args.length ? text.replace(/\{(\d)\}/g, (_, n) => String(args[n] ?? '')) : text);
export const t = (text: string, ...args: unknown[]): string => fill(words[text] ?? text, args);
export { m } from './mark.ts';

// For texts made by Cinderpanda's core, which always speaks English: step titles, reasons, errors. What
// is not known stays as it is, so nothing is lost. Never used for what a person or a model wrote;
// `careful` is for places where it can be either, and takes only unmistakable texts.
export function tc(text: string | undefined, careful = false): string {
  if (!text || current === 'en') return text ?? '';
  if (careful) return known(text, CLEAR) ?? text;
  let out = seen.get(text);
  if (out === undefined) {
    out = known(text) ?? sentences(text);
    if (seen.size > 2000) seen.clear();
    seen.set(text, out);
  }
  return out;
}
// A blank at the end of a sentence must not take the next sentence with it, if that one is known.
const tooMuch = (part: string) => part.split(/(?<=[.!?])\s+/).slice(1).some((s) => words[s] ?? words[`${s}.`]);
function known(text: string, least = 0): string | undefined {
  if (words[text]) return words[text];
  if (text.length > 600) return undefined;
  for (const [re, to, letters] of patterns) { if (letters < least) continue; const got = re.exec(text); if (got && !got.slice(1).some(tooMuch)) return fill(to, got.slice(1).map((x) => words[x] ?? x)); }
  return undefined;
}
// Sentence by sentence, the longest known group first. What a provider answered, for example, stays
// in its own words.
function sentences(text: string): string {
  const parts = text.split(/(?<=[.!?])(\s+)/); // sentence, space, sentence, ...
  let out = '';
  for (let i = 0; i < parts.length; i += 2) {
    let end = Math.min(i + 4, parts.length - 1);
    let found: string | undefined;
    for (; end >= i && !found; end -= 2) { const some = parts.slice(i, end + 1).join(''); found = known(some) ?? (end === i && some.endsWith('.') ? known(some.slice(0, -1))?.concat('.') : undefined); }
    const last = found ? end + 2 : i;
    out += (found ?? parts[i]!) + (parts[last + 1] ?? '');
    i = last;
  }
  return out;
}

export const language = () => current;
export const useLanguage = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, language);
