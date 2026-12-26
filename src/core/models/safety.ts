// Whether a model is safe to pick, in facts. Only what was really checked is said here.
//
// A model file is data. It can't open a connection. What could send a chat away is the program that
// runs it, or a "cloud" model that only looks like a local one. So those two are what is checked.
import { networkInterfaces } from 'node:os';
import type { Safety, SafetyPoint } from '../../shared/types.ts';
import { CATALOG } from './catalog.ts';

// All models of the catalog were looked up in Ollama's registry: real weights (GGUF), no remote host.
const CHECKED = '2026-12-18'; // read the same way in every language
// For these, every connection of Ollama and its helper was watched while they answered.
const MEASURED = new Set(['qwen3.5:4b', 'qwen3.5:9b']);
// Up to 0.17.5 Ollama has known holes: CVE-2026-7482, CVE-2026-42248 and CVE-2026-42249.
const HOLES_UNTIL = [0, 17, 5];

const good = (text: string): SafetyPoint => ({ kind: 'good', text });
const note = (text: string): SafetyPoint => ({ kind: 'note', text });
const warn = (text: string): SafetyPoint => ({ kind: 'warn', text });

const DATA = good('It is a data file, not a program. It can\'t go online or send anything by itself.');
const LAST = [
  note('Tools such as the browser do go online. Your permissions decide about those.'),
  note('Safe with your chats does not mean always right. Check important answers yourself.'),
];

export function safetyOf(kind: 'local' | 'cloud' | 'relay' | 'website', provider: string, label: string, model: string, care: string[] = []): Safety {
  if (kind === 'cloud') return { stays: 'leaves', points: [warn(`What you write, and what Cinderpanda reads for you, is sent to ${label}.`), note(`How long ${label} keeps it, and whether it trains on it, is written in its privacy terms.`), good('Only Cinderpanda and that provider are involved. Nothing goes to anyone else.')] };
  if (kind === 'website') return { stays: 'leaves', points: [warn('What you write and attach goes to the website you entered, under your account there.'), note('Cinderpanda doesn\'t know who runs that website or which model answers.'), note('Many websites limit automated use in their terms. Check whether this one allows it.'), good('Cinderpanda only uses the page of that website. Nothing goes to anyone else.')] };
  if (kind === 'relay') return { stays: 'leaves', points: [warn('What you paste goes to that website, under your account there.'), note('Some websites train on chats unless you switch that off in their settings.'), good('Cinderpanda itself sends nothing. Only what you paste gets there.')] };
  if (provider === 'lmstudio') return { stays: 'here', points: [good(`It runs on this PC, in ${label}. Cinderpanda sends your chats to no other address.`), note('LM Studio says that chats stay on your PC. Cinderpanda has not measured that itself.'), ...LAST] };
  if (provider !== 'ollama') return { stays: 'here', points: [good(`It runs on this PC, in ${label}. Cinderpanda sends your chats to no other address.`), note('You chose this model file yourself, so Cinderpanda has not checked it.'), ...LAST] };
  const known = CATALOG.find((c) => c.model === model);
  const warnings = care.map(warn);
  const online = note('Ollama itself goes online for downloads and updates. It says it never sees what you write to a local model.');
  if (known) {
    return { stays: 'here', points: [
      ...warnings, good(`It runs on this PC. What you write is not sent to ${known.maker} or anyone else.`), DATA,
      good(`Checked on ${CHECKED}: it comes from Ollama's own library and is not a cloud model.`),
      MEASURED.has(model) ? good(`Measured on ${CHECKED}: while it answered, Ollama made no connection out of this PC.`) : note('Not measured with this model itself. Ollama runs all local models the same way.'),
      online, ...LAST,
    ] };
  }
  const by = model.includes('/') ? model.split('/').slice(0, -1).join('/') : '';
  return { stays: by ? 'unknown' : 'here', points: [
    ...warnings, ...(by ? [warn(`It was uploaded by ${by}, not by Ollama. Anyone can upload there, and Cinderpanda has not checked it.`), warn('It can\'t send your chats anywhere, but a stranger\'s model can be made to give bad answers on purpose.')] : [note('It is in Ollama\'s own library, but Cinderpanda has not checked it.')]),
    good('It runs on this PC, and Cinderpanda sends your chats to no other address.'), DATA, online, ...LAST,
  ] };
}

// Things about Ollama itself that the user should put right.
export async function ollamaCare(base: string, addresses = ownAddresses()): Promise<string[]> {
  const out: string[] = [];
  const version = async (url: string, ms: number) => { try { const r = await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(ms) }); return r.ok ? String(((await r.json()) as { version?: unknown }).version ?? '') : ''; } catch { return ''; } };
  const here = await version(base, 2000);
  if (!here) return out;
  if (isOld(here)) out.push(`Your Ollama is version ${here}, which has known security holes. Get the newest one from ollama.com.`);
  const { port } = new URL(base);
  if ((await Promise.all(addresses.map((a) => version(`http://${a}:${port}`, 600)))).some(Boolean)) out.push('Your Ollama also answers other devices in your network. Switch that off in Ollama\'s settings.');
  return out;
}
const ownAddresses = () => Object.values(networkInterfaces()).flatMap((l) => (l ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)).slice(0, 8);
export function isOld(version: string): boolean {
  const v = /^(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1).map(Number);
  if (!v || v.every((n) => n === 0)) return false; // a version built by hand
  for (let i = 0; i < 3; i++) if (v[i] !== HOLES_UNTIL[i]) return v[i]! < HOLES_UNTIL[i]!;
  return true;
}
