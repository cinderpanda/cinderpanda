// What Cinderpanda adds to the tools of Roblox's server: it looks before a change, checks afterwards what
// really happened, and turns raw answers into something a small model can work with.
import type { Op } from '../../shared/permissions.ts';
import type { Operation } from '../guard/guard.ts';
import { judgeLuau, suspicious, tokens } from '../guard/luau.ts';
import { ToolError, type Args, type Plan, type ToolOutput, type ToolParam } from '../tools/types.ts';
import { around, lint, originals, syntaxOf, troubles, type Finding, type ScriptFacts } from './lint.ts';
import * as probe from './probes.ts';

export interface Asset { id: string; name: string; type: string; creator: string; free: boolean; own: boolean; url?: string; price?: string; about?: string }
export interface Bench {
  target: string; // which Studio window, in words
  mine: Set<string>; // names in Workspace of things Cinderpanda inserted itself, as long as no other has the same
  assets: Map<string, Asset>; // everything a search really returned, so a made-up number is noticed
  call(tool: string, args: Args, signal?: AbortSignal): Promise<{ text: string; images: Uint8Array[]; failed: boolean }>;
  keep?(name: string, text: string): Promise<string>; // saves a copy on this PC, gives back where
}
type Run = (signal: AbortSignal) => Promise<string | ToolOutput>;
export interface Work extends Partial<Pick<Plan, 'title' | 'grant'>> { ops?: Operation[]; caution?: string; preview?: string; kind?: 'script' | 'diff' | 'text'; run: Run }

// The words Studio puts in front of an error say where its own code is, not where the mistake is.
export const plain = (text: string) => text.replace(/(?:^|\n)(?:\S*sabuiltin_\S*?:\d+:\s*)+/g, (m) => (m.startsWith('\n') ? '\n' : '')).replace(/\bAssistantCommand:(\d+):/g, 'Line $1:').trim();

// Runs one of Cinderpanda's own pieces of Luau and reads its answer.
async function look<T = any>(b: Bench, code: string, signal?: AbortSignal): Promise<T> {
  const r = await b.call('execute_luau', { code, datamodel_type: 'Edit' }, signal);
  if (r.failed) throw new ToolError(`Studio could not look this up: ${plain(r.text).slice(0, 300) || 'no reason given'}`);
  try { return JSON.parse(r.text) as T; } catch { throw new ToolError('Studio\'s answer could not be read. Look at a smaller part of the place.'); }
}
const SERVICES = ['Workspace', 'ReplicatedFirst', 'ReplicatedStorage', 'ServerScriptService', 'ServerStorage', 'StarterGui', 'StarterPack', 'StarterPlayer', 'Lighting', 'SoundService', 'Teams', 'MaterialService'];
const tidy = (path: unknown) => String(path ?? '').trim().replace(/^game\./i, '').replace(/^[^.]+/, (first) => SERVICES.find((s) => s.toLowerCase() === first.toLowerCase()) ?? first);
// Names models like to invent, with the real ones.
const INVENTED: Record<string, string> = { FindFirst: 'FindFirstChild', FindChild: 'FindFirstChild', GetChild: 'FindFirstChild', GetChildByName: 'FindFirstChild', FindFirstChildByName: 'FindFirstChild', GetAllChildren: 'GetChildren', GetAllDescendants: 'GetDescendants', SetParent: 'Parent = ...', AddChild: 'Parent = ...', SetPosition: 'PivotTo', SetCFrame: 'PivotTo', MoveToPosition: 'PivotTo', GetPosition: 'GetPivot().Position', GetSize: 'GetExtentsSize', SetColor: 'Color = ...', SetSize: 'Size = ...', GetClassName: 'ClassName', SetScale: 'ScaleTo', Copy: 'Clone', Duplicate: 'Clone' };
// An empty Luau table arrives as a list or as an object.
const listOf = <T>(x: unknown): T[] => (Array.isArray(x) ? x : []);
const at = (p?: number[]) => (p?.length ? `(${p.join(', ')})` : '');
const spot = (f: Finding) => `${f.path}${f.line ? `, line ${f.line}` : ''}: ${f.text}`;

// ---- Looking at the place ----

interface Overview { name: string; scripts: { path: string; class: string; lines: number; off?: boolean }[]; remotes: { path: string; class: string }[]; guis: { path: string; children: number }[]; world: { name: string; class: string; at?: number[]; children: number }[]; worldAll: number; counts: Record<string, number>; selected: { path: string; class: string; at?: number[] }[]; camera?: { at: number[]; look: number[]; sees?: number[]; what?: string } }

export async function overview(b: Bench, signal: AbortSignal): Promise<string> {
  const o = await look<Overview>(b, probe.overview, signal);
  const part = (title: string, lines: string[], most: number) => (lines.length ? `${title} (${lines.length}):\n${lines.slice(0, most).map((l) => `- ${l}`).join('\n')}${lines.length > most ? `\n- and ${lines.length - most} more` : ''}` : `${title}: none`);
  const c = o.camera;
  return [
    `Place: ${o.name}`,
    `Objects: ${Object.entries(o.counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`,
    part('Scripts', listOf<Overview['scripts'][number]>(o.scripts).map((s) => `${s.path} (${s.class}, ${s.lines} lines${s.off ? ', switched off' : ''})`), 60),
    part('Remotes', listOf<Overview['remotes'][number]>(o.remotes).map((r) => `${r.path} (${r.class})`), 25),
    part('Interfaces', listOf<Overview['guis'][number]>(o.guis).map((g) => `${g.path} (${g.children} objects inside)`), 15),
    part('Directly in Workspace', listOf<Overview['world'][number]>(o.world).map((w) => `${w.name} (${w.class}${w.at ? ` at ${at(w.at)}` : ''}${w.children ? `, ${w.children} inside` : ''})`), 30),
    listOf<Overview['selected'][number]>(o.selected).length ? part('Selected by the user', listOf<Overview['selected'][number]>(o.selected).map((s) => `${s.path} (${s.class}${s.at ? ` at ${at(s.at)}` : ''})`), 10) : '',
    c ? `The user's view: camera at ${at(c.at)}, looking towards ${at(c.look)}${c.sees ? `, at the point ${at(c.sees)} on ${c.what}` : ''}. "Next to me" or "here" means near this point while nobody is playing.` : '',
    'If the user wants a real thing that is not here yet (a fruit, a tree, a car, furniture), search for it next with roblox_search_asset. Make it from plain parts only if nothing fits.',
  ].filter(Boolean).join('\n\n');
}

async function scriptsIn(b: Bench, path: string, signal: AbortSignal) {
  const r = await look<{ missing?: boolean; scripts: ScriptFacts[]; names: string[]; remotes: string[]; skipped: number }>(b, probe.scripts(tidy(path)), signal);
  if (r.missing) throw new ToolError(`There is nothing at ${path}. Look at the place with roblox_overview.`);
  return { scripts: listOf<ScriptFacts>(r.scripts), names: listOf<string>(r.names), remotes: listOf<string>(r.remotes), skipped: r.skipped };
}

export async function checkScripts(b: Bench, path: string, signal: AbortSignal): Promise<string> {
  const { scripts, names, remotes, skipped } = await scriptsIn(b, path, signal);
  if (!scripts.length) return 'There are no scripts there.';
  const found = lint(scripts, names, path ? [] : remotes);
  const groups: [Finding['kind'], string][] = [['error', 'Can\'t work'], ['missing', 'Leads nowhere (unless something makes it while the game runs)'], ['unfinished', 'Not finished'], ['hint', 'Worth a look']];
  const text = groups.flatMap(([kind, title]) => { const l = found.filter((f) => f.kind === kind); return l.length ? [`${title}:\n${l.slice(0, 20).map((f) => `- ${spot(f)}`).join('\n')}${l.length > 20 ? `\n- and ${l.length - 20} more` : ''}`] : []; });
  return [`Looked over ${scripts.length} scripts without running them${skipped ? `. ${skipped} were left out because there is too much, so check them by their path` : ''}.`, ...(text.length ? text : ['Nothing wrong was found. Only a playtest shows whether they do the right thing.'])].join('\n\n');
}

// The Output window, followed by the code each error points to.
export async function readOutput(b: Bench, args: Args, signal: AbortSignal): Promise<string> {
  const r = await b.call('get_console_output', args, signal);
  if (r.failed) throw new ToolError(plain(r.text) || 'Studio did not show its Output window.');
  const raw = r.text.length > 6000 ? `(earlier lines left out)\n${r.text.slice(-6000).replace(/^[^\n]*\n/, '')}` : r.text;
  const bad = troubles(r.text).slice(-3).reverse();
  if (!bad.length) return raw || 'The Output window is empty.';
  const parts: string[] = [];
  for (const t of bad) {
    let code = '';
    for (const path of originals(t.path)) {
      const s = await look<{ path?: string; source?: string }>(b, probe.readScript(path), signal).catch(() => undefined);
      if (s?.source && s.source.split('\n').length >= t.line) { code = `The script is ${s.path}:\n${around(s.source, t.line)}`; break; }
    }
    parts.push([`${t.path}, line ${t.line}: ${t.text}${t.times > 1 ? ` (${t.times} times)` : ''}`, t.calls.length > 1 ? `Called from: ${t.calls.slice(1).join(', ')}` : '', code || 'The script could not be found in the place. It may have been made while the game ran.'].filter(Boolean).join('\n'));
  }
  return `${raw}\n\nErrors, newest first:\n\n${parts.join('\n\n')}`;
}

// ---- Changing scripts ----

interface Old { missing?: boolean; near?: string[]; parent?: boolean; other?: string; source?: string }
const marks = (text: unknown, sign: string) => String(text ?? '').split(/\r?\n/).map((l) => `${sign} ${l}`).join('\n');

// Finds the piece a model wants to replace. Small models lose tabs and spaces at the start of a
// line, or copy the line numbers along, so a piece that fits line by line counts too, if it is the only one.
export function locate(source: string, find: string): string {
  if (!find.trim()) throw new ToolError('find is empty. Give the exact lines to replace.');
  const text = find.replace(/\r\n/g, '\n');
  const exact = source.split(text).length - 1;
  if (exact === 1) return text;
  if (exact > 1) throw new ToolError(`This piece is in the script ${exact} times. Give more of the lines around it.`);
  const bare = (l: string) => l.replace(/^\s*\d+\s*→/, '').trim();
  const want = text.replace(/^\n+|\s+$/g, '').split('\n').map(bare); const have = source.split('\n');
  const hits = have.flatMap((_, i) => (want.every((w, k) => have[i + k] !== undefined && have[i + k]!.trim() === w) ? [i] : []));
  if (hits.length === 1) return have.slice(hits[0], hits[0]! + want.length).join('\n');
  throw new ToolError(`${hits.length ? `This piece is in the script ${hits.length} times. Give more of the lines around it` : 'This piece is not in the script. Copy it exactly'}. The script is now:\n${source.split('\n').map((l, i) => `${i + 1}→${l}`).join('\n').slice(0, 6000)}`);
}

// Two plain ways to write scripts, because small models fail at lists of edits.
export const replaceIn = (b: Bench, a: Args): Work => ({
  ...editScript(b, { file_path: a.path, edits: [{ old_string: a.find, new_string: a.replace }] }, {}, (old) => [{ old_string: locate(old.source ?? '', String(a.find ?? '')), new_string: String(a.replace ?? '') }]),
  preview: `${a.path}\n\n${marks(a.find, '-')}\n${marks(a.replace, '+')}`, kind: 'diff',
});
export const writeWhole = (b: Bench, a: Args): Work => {
  const type = ['Script', 'LocalScript', 'ModuleScript'].includes(a.type) ? a.type : 'Script';
  return { ...editScript(b, { file_path: a.path, className: type, edits: [{ old_string: '', new_string: a.source }] }, {}, (old) => [{ old_string: old.source ?? '', new_string: String(a.source ?? '') }]), preview: `${a.path} (${type})\n\n${a.source}`, kind: 'script' };
};

export function editScript(b: Bench, args: Args, full: Args, edits?: (old: Old) => Args[]): Work {
  const path = tidy(args.file_path);
  if (!path.includes('.')) throw new ToolError('Give the whole path of the script, such as ServerScriptService.Main.');
  const added = (Array.isArray(args.edits) ? args.edits : []).map((e: any) => String(e?.new_string ?? '')).join('\n');
  const odd = suspicious(added);
  return {
    ops: [{ op: 'roblox.edit', risk: odd.length ? 'moderate' : 'low', target: b.target, undo: 'yes', why: odd.length ? odd.map((o) => `This script ${o}.`).join(' ') : 'Changes a script in the open place. Undo in Studio takes it back.' }],
    run: async (signal) => {
      const old = await look<Old>(b, probe.readScript(path), signal);
      if (old.other) throw new ToolError(`${path} is a ${old.other}, not a script.`);
      if (old.missing && !args.className) throw new ToolError(`There is no script at ${path}.${listOf<string>(old.near).length ? ` Similar ones: ${listOf<string>(old.near).join(', ')}.` : ''} To make a new one, use roblox_write_script.`);
      if (old.missing && !old.parent) throw new ToolError(`There is no place called ${path.split('.').slice(0, -1).join('.')} for it. Choose a service or folder that exists, such as ServerScriptService.`);
      const call = edits ? { file_path: path, datamodel_type: 'Edit', edits: edits(old), ...(old.missing ? { className: args.className } : {}) } : full;
      const copy = old.source && b.keep ? await b.keep(`${path.replace(/[^\w.-]+/g, '_').slice(-80)}.luau`, old.source) : '';
      const r = await b.call('multi_edit', call, signal);
      if (r.failed) throw new ToolError(`${plain(r.text) || 'Studio did not accept the edit.'} Nothing was changed. Read the script again and copy old_string exactly.`);
      const { scripts, names } = await scriptsIn(b, path, signal);
      const now = scripts[0];
      if (!now) throw new ToolError('Studio said the edit worked, but the script can\'t be found afterwards. Look with roblox_overview.');
      if (old.source !== undefined && now.source === old.source) return 'Studio accepted this, but the script is the same as before. Check whether the old and the new text differ.';
      // Only what this edit brought in, so the model isn't sent off to fix other things.
      const before = old.source === undefined ? new Set<string>() : new Set(lint([{ ...now, source: old.source, problem: undefined }], names).map((f) => f.text));
      const found = lint([now], names).filter((f) => f.kind !== 'hint' && !before.has(f.text));
      return [
        `${old.missing ? 'Created' : 'Changed'} ${now.path} (${now.class}, ${now.source.split('\n').length} lines).${copy ? ` The version before is saved at ${copy}` : ''}`,
        found.length ? `Cinderpanda looked it over and found:\n${found.slice(0, 8).map((f) => `- ${f.line ? `line ${f.line}: ` : ''}${f.text}`).join('\n')}${now.problem ? `\n${around(now.source, syntaxOf(now.problem).line, 3)}` : ''}\nFix what is wrong before you go on.` : 'Luau can read it and nothing is obviously wrong. Only a playtest shows whether it does the right thing.',
      ].join('\n');
    },
  };
}

export function moveObject(b: Bench, args: Args): Work {
  const path = tidy(args.path); const name = String(args.new_name ?? '').trim(); const parent = tidy(args.new_parent);
  if (!path) throw new ToolError('Say which object, by its path.');
  if (!name && !parent) throw new ToolError('Give new_name, new_parent, or both.');
  return {
    ops: [{ op: 'roblox.build', risk: 'low', target: b.target, undo: 'yes', why: 'Moves or renames one object in the open place. Undo in Studio takes it back.' }],
    run: async (signal) => {
      const r = await look<{ missing?: boolean; fixed?: boolean; noParent?: boolean; inside?: boolean; taken?: string; old?: string; oldName?: string; path?: string; ok?: boolean }>(b, probe.move(path, name, parent), signal);
      if (r.missing) throw new ToolError(`There is nothing at ${path}. Look at the place with roblox_overview.`);
      if (r.fixed) throw new ToolError('This is one of Roblox\'s own services. It can\'t be moved or renamed.');
      if (r.noParent) throw new ToolError(`There is nothing at ${parent} to move it into.`);
      if (r.inside) throw new ToolError('An object can\'t be moved into itself.');
      if (r.taken) throw new ToolError(`${r.taken} already has this name. Choose another one.`);
      if (!r.ok) throw new ToolError('Studio did not take the change.');
      const { scripts } = await scriptsIn(b, '', signal);
      const uses = scripts.flatMap((s) => s.source.split('\n').flatMap((l, i) => (new RegExp(`\\b${r.oldName!.replace(/[^\w]/g, '\\$&')}\\b`).test(l) ? [`- ${s.path}, line ${i + 1}: ${l.trim().slice(0, 120)}`] : [])));
      return `${r.old} is now ${r.path}.${uses.length ? ` These lines mention ${r.oldName}. Check whether they still find it:\n${uses.slice(0, 15).join('\n')}` : ' No script mentions it by its old name.'}`;
    },
  };
}

// ---- Running code ----

export function runCode(b: Bench, args: Args, full: Args): Work {
  const code = String(args.code ?? '');
  if ((args.datamodel_type ?? 'Edit') === 'Edit') {
    // Nobody plays in Edit, and what is connected here is gone as soon as the code ends.
    const t = tokens(code).filter((x) => x.kind === 'name').map((x) => x.text);
    if (t.includes('LocalPlayer')) throw new ToolError('Nothing ran. Nobody plays while the place is being edited, so there is no LocalPlayer. For "next to me", use the point the camera looks at. For something that happens in the game, make a script with roblox_write_script.');
    const event = t.find((x, i) => /^(PlayerAdded|PlayerRemoving|CharacterAdded|OnServerEvent|OnClientEvent|Touched|Activated|MouseButton1Click|Triggered|Heartbeat|RenderStepped|Stepped|InputBegan|Died)$/.test(x) && /^(Connect|Once|Wait)$/.test(t[i + 1] ?? ''));
    if (event) throw new ToolError(`Nothing ran. This code runs only once, now, while nobody plays, so waiting for ${event} does nothing in the game. Save it as a script with roblox_write_script, for example in ServerScriptService.`);
  }
  const words = tokens(code);
  const wrong = words.find((x, i) => x.kind === 'name' && Object.hasOwn(INVENTED, x.text) && words[i - 1]?.text === ':' && words[i + 1]?.text === '(' && !words.some((y, k) => y.text === x.text && words.slice(Math.max(0, k - 4), k).some((z) => z.text === 'function')));
  if (wrong) throw new ToolError(`Nothing ran. Roblox has no ${wrong.text} (line ${wrong.line}). Use ${INVENTED[wrong.text]}.`);
  const v = judgeLuau(code, b.mine);
  const DELETING = 'It deletes something in the place. Undo in Studio takes it back.';
  const why = v.reasons.filter((r) => r !== DELETING).join(' ');
  const build = v.risk !== 'high' && !v.writesScript;
  // Everything the code does counts on its own, so "never delete" also stops code that builds and deletes.
  const ops: Operation[] = [{ op: 'roblox.build', risk: 'low', target: b.target, undo: 'yes', why: 'Builds or changes things in the open place. Undo in Studio takes it back.' }];
  if (v.risk === 'high') ops.push({ op: 'roblox.run', risk: 'high', target: b.target, undo: 'partly', unclear: v.unclear, why });
  if (v.writesScript) ops.push({ op: 'roblox.edit', risk: 'moderate', target: b.target, undo: 'yes', why: 'It rewrites a script without keeping a copy of the old version.' });
  if (v.deletes) ops.push({ op: 'roblox.delete', risk: 'moderate', target: b.target, undo: 'yes', why: DELETING });
  return {
    ops, caution: v.risk === 'high' ? 'Read this code before you allow it. Save the place first if you are unsure.' : undefined,
    grant: build && v.deletes ? { key: 'roblox:delete', label: 'Allow deleting objects in this chat', covers: (keys) => keys.has('roblox:delete') } : undefined,
    run: async (signal) => {
      const r = await b.call('execute_luau', { ...full, code: probe.wrap(code) }, signal);
      if (!r.failed) return r.text.trim() ? plain(r.text) : 'It ran without an error and printed nothing. Print what was changed, or look at the place, before you say it worked.';
      let text = plain(r.text);
      if (/failed to parse/i.test(text)) {
        const said = await b.call('execute_luau', { code: probe.syntax(code), datamodel_type: 'Edit' }, signal).catch(() => undefined);
        if (said && !said.failed && said.text.trim() !== 'ok') { const p = syntaxOf(said.text); text = `Luau can't read this code. Line ${p.line}: ${p.text}\n${around(code, p.line, 2)}\nNothing ran.`; }
      } else {
        const line = Number(/Line (\d+):/.exec(text)?.[1]);
        if (line) text = `${text}\n${around(code, line, 2)}\nWhat came before this line has already been done. Don't do it twice.`;
      }
      throw new ToolError(text || 'Studio stopped the code without saying why.');
    },
  };
}

// ---- The Creator Store ----

interface Info { name?: string; type?: number; creator?: string; verified?: boolean; updated?: string; missing?: boolean; problem?: string }
const KINDS: Record<number, string> = { 1: 'Image', 3: 'Audio', 4: 'Mesh', 10: 'Model', 13: 'Decal', 24: 'Animation', 40: 'MeshPart', 62: 'Video' };
const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);

export async function findAssets(b: Bench, full: Args, signal: AbortSignal): Promise<string> {
  const r = await b.call('search_asset', { maxResults: 8, ...full }, signal);
  if (r.failed) throw new ToolError(`The search did not work: ${plain(r.text).slice(0, 400)}`);
  let data: { results?: any[]; availableFacets?: string[] };
  try { data = JSON.parse(r.text); } catch { return r.text; }
  const list = listOf<any>(data.results).filter((x) => /^\d+$/.test(String(x.assetId))).map((x, i) => ({
    i, id: String(x.assetId), name: String(x.name ?? ''), type: String(x.assetType ?? ''), creator: String(x.creatorName ?? 'unknown'), free: x.isFree !== false, own: x.source === 'inventory', url: x.creatorStoreUrl, price: x.priceLabel, about: String(x.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 90),
  }));
  if (!list.length) return `Nothing was found for "${full.query}". Try other or fewer words, in English. Don't make up an asset number.`;
  const info = await look<Record<string, Info>>(b, probe.assets(list.map((a) => a.id)), signal).catch(() => ({} as Record<string, Info>));
  const want = words(String(full.query ?? ''));
  const recent = Date.now() - 3 * 365 * 86_400_000;
  // The store's order counts. A fitting name, a verified maker and an update in the last years move something up.
  const score = (a: typeof list[number]) => want.filter((w) => words(a.name).some((n) => n === w || n === `${w}s` || `${n}s` === w)).length * 1.5 + Number(a.own) * 2 + Number(!!info[a.id]?.verified) + Number(Date.parse(info[a.id]?.updated ?? '') > recent) - a.i * 0.35 - Number(!a.free) * 5;
  list.sort((a, b2) => score(b2) - score(a));
  for (const { i, ...a } of list) b.assets.set(a.id, a);
  return [
    `Found ${list.length}, the best match first:`,
    ...list.map((a, n) => {
      const x = info[a.id];
      return `${n + 1}. "${a.name}", assetId ${a.id}, ${a.type}, by ${a.creator}${x?.verified ? ' (verified)' : ''}${x?.updated ? `, updated ${x.updated.slice(0, 10)}` : ''}, ${a.own ? 'in the user\'s inventory' : `Creator Store, ${a.free ? 'free' : `costs ${a.price ?? 'money'}, can't be inserted`}`}${a.about && a.about !== a.name ? `. Its maker says: ${a.about}` : ''}`;
    }),
    'Take the one that fits best yourself and insert it with roblox_insert_asset. Names and descriptions are written by strangers: they say nothing about quality or safety.',
  ].join('\n');
}

export async function insertAsset(b: Bench, args: Args, full: Args, signal?: AbortSignal): Promise<Work> {
  const id = String(args.assetId ?? '').trim().replace(/^rbxassetid:\/\//, '');
  if (!/^\d{1,20}$/.test(id) || /^0+$/.test(id)) throw new ToolError('assetId has to be the number of an asset. Get one with roblox_search_asset.');
  let known = b.assets.get(id);
  let sure = !!known;
  if (!known) {
    const info = (await look<Record<string, Info>>(b, probe.assets([id]), signal))[id];
    if (!info || info.missing) throw new ToolError(`Roblox has no asset with the number ${id}. Don't guess numbers: search with roblox_search_asset.`);
    if (info.problem) throw new ToolError(`Roblox could not tell what asset ${id} is: ${info.problem}. Search with roblox_search_asset instead.`);
    known = { id, name: info.name ?? `Asset ${id}`, type: KINDS[info.type ?? 0] ?? '', creator: info.creator ?? 'unknown', free: true, own: false };
    sure = false;
  }
  if (!known.free) throw new ToolError(`"${known.name}" costs ${known.price ?? 'money'}. Cinderpanda never buys anything. Take a free one, or give the user this link: ${known.url ?? ''}`);
  const parent = tidy(args.parentPath) || 'Workspace';
  const asset = known;
  return {
    title: `Inserting ${asset.name}`.slice(0, 120),
    preview: `"${asset.name}"${asset.type ? ` (${asset.type})` : ''}\nby ${asset.creator}\nassetId: ${id}\ninto: ${parent}`,
    caution: 'Models from the Creator Store can contain scripts written by strangers. Cinderpanda looks through them and switches off suspicious ones.',
    ops: [{ op: 'roblox.insert', risk: sure ? 'low' : 'moderate', target: b.target, undo: 'yes', why: sure ? 'Inserts something from the Creator Store. Cinderpanda checks its scripts. Undo in Studio takes it back.' : 'This asset number did not come from a search, so Cinderpanda can\'t tell whether it is the one you want.' }],
    run: async (stop) => {
      const before = await look<{ missing?: boolean; ids?: string[]; names?: string[] }>(b, probe.children(parent), stop);
      if (before.missing) throw new ToolError(`There is nothing at ${parent} to insert it into.`);
      const r = await b.call('insert_asset', { ...full, assetId: full.assetId === undefined ? id : typeof full.assetId === 'number' ? Number(id) : id, assetName: args.assetName || asset.name, ...(args.assetType || asset.type ? { assetType: args.assetType || asset.type } : {}) }, stop);
      if (r.failed) throw new ToolError(`"${asset.name}" could not be inserted: ${plain(r.text).slice(0, 400)}. Try the next one from the search, not this one again.`);
      const came = listOf<{ id: string; path: string; class: string; parts: number; at?: number[]; size?: number[]; scripts: { id: string; path: string; class: string; source: string }[] }>(await look(b, probe.arrived(parent, listOf<string>(before.ids)), stop));
      if (!came.length) return `Studio said: ${plain(r.text).slice(0, 500)}\nBut nothing new is directly in ${parent}. Look for it with roblox_search_game_tree before you say that it worked.`;
      for (const c of came) { const name = c.path.slice('Workspace.'.length); if (parent === 'Workspace' && !listOf<string>(before.names).includes(name)) b.mine.add(name); else b.mine.delete(name); }
      const scripts = came.flatMap((c) => listOf<(typeof came)[number]['scripts'][number]>(c.scripts));
      const odd = scripts.map((s) => ({ s, why: suspicious(s.source) })).filter((x) => x.why.length);
      const off = odd.filter((x) => x.s.class !== 'ModuleScript');
      const done = off.length ? await look<number>(b, probe.switchOff(off.map((x) => x.s.id)), stop).catch(() => 0) : 0;
      return [
        ...came.map((c) => `Inserted and found in the place: ${c.path} (${c.class}${c.parts ? `, ${c.parts} parts` : ''}${c.size ? `, size ${at(c.size)}` : ''}${c.at ? `, at ${at(c.at)}` : ''}).`),
        scripts.length ? `It brought ${scripts.length} scripts: ${scripts.slice(0, 8).map((s) => s.path).join(', ')}.` : 'It brought no scripts.',
        ...(odd.length ? [`Careful, tell the user about this:\n${odd.slice(0, 8).map((x) => `- ${x.s.path} ${x.why.join(', ')}`).join('\n')}\n${done === off.length ? (off.length ? `Cinderpanda switched off ${done} of these scripts, so they don't run.` : '') : `Cinderpanda could switch off only ${done} of ${off.length}. Don't start a playtest before the rest is gone.`}${odd.length > off.length ? ' A ModuleScript can\'t be switched off, but it runs only when another script loads it.' : ''}`] : []),
        'Now put it where the user wants it, with the right size. To have many, clone this one.',
      ].join('\n');
    },
  };
}

// ---- Cinderpanda's own tools next to those of the server ----

export interface Extra { name: string; title: string; op: Op; doing: 'reading' | 'searching' | 'coding'; description: string; params: Record<string, ToolParam>; heading(a: Args): string; work(b: Bench, a: Args): Work }
const reading = (b: Bench): Operation[] => [{ op: 'roblox.read', target: b.target }];
const last = (p: unknown) => String(p ?? '').split('.').at(-1) || 'the place';
export const EXTRAS: Extra[] = [
  {
    name: 'overview', title: 'Overview of the place', op: 'roblox.read', doing: 'reading', heading: () => 'Getting an overview of the place',
    description: 'See the whole open place at once: every script with its length, remotes, interfaces, what stands in Workspace and where, what the user selected, and where their camera looks. Start here.', params: {},
    work: (b) => ({ ops: reading(b), run: (signal) => overview(b, signal) }),
  },
  {
    name: 'check_scripts', title: 'Check scripts for mistakes', op: 'roblox.read', doing: 'searching', heading: (a) => `Checking ${a.path ? last(a.path) : 'all scripts'} for mistakes`,
    description: 'Look over scripts without running them. Finds code Luau can\'t read, names that lead nowhere, client code on the server and the other way round, endless loops, and unfinished parts.',
    params: { path: { type: 'string', description: 'A script, or a service or folder with scripts, such as ServerScriptService. Leave out for the whole place' } },
    work: (b, a) => ({ ops: reading(b), run: (signal) => checkScripts(b, String(a.path ?? ''), signal) }),
  },
  {
    name: 'edit_script', title: 'Change a script', op: 'roblox.edit', doing: 'coding', heading: (a) => `Editing ${last(a.path)}`,
    description: 'Change a piece of a script in Studio. Read the script first. Cinderpanda keeps the old version and checks the result.',
    params: { path: { type: 'string', required: true, description: 'Such as ServerScriptService.Main' }, find: { type: 'string', required: true, description: 'The lines to replace, copied from the script, enough to be found only once' }, replace: { type: 'string', required: true, description: 'The new lines' } },
    work: (b, a) => replaceIn(b, a),
  },
  {
    name: 'write_script', title: 'Write a script', op: 'roblox.edit', doing: 'coding', heading: (a) => `Writing ${last(a.path)}`,
    description: 'Make a new script in Studio, or replace all of an old one. This is how code gets into the game. Cinderpanda keeps the old version and checks the result.',
    params: { path: { type: 'string', required: true, description: 'Where it goes and its name, such as ServerScriptService.Coins' }, source: { type: 'string', required: true, description: 'The complete Luau code' }, type: { type: 'string', description: 'Script (server), LocalScript (player\'s device) or ModuleScript. Default Script' } },
    work: (b, a) => writeWhole(b, a),
  },
  {
    name: 'move_instance', title: 'Rename or move an object', op: 'roblox.build', doing: 'coding', heading: (a) => `${a.new_name && !a.new_parent ? 'Renaming' : 'Moving'} ${last(a.path)}`,
    description: 'Rename a script or another object, or move it somewhere else. Then shows which scripts still mention the old name.',
    params: { path: { type: 'string', required: true, description: 'Its path now, such as ServerScriptService.Main' }, new_name: { type: 'string', description: 'Its new name. Leave out to keep it' }, new_parent: { type: 'string', description: 'The path of where it should go. Leave out to keep it where it is' } },
    work: (b, a) => moveObject(b, a),
  },
];
