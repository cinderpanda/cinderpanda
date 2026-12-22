// Tools of the file organizer and the PC helper: what fills a folder, what is there twice, and
// moving and renaming many files at once.
//
// Cinderpanda works out the single moves itself. A model only says what it wants, such as "by type",
// because it would lose or mix up names in a list of hundreds.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import { freeNames, type Move, type Moves, type MoveResult } from '../moves.ts';
import { folderGrant, isBroad, isInside, isSensitive, resolvePath } from './paths.ts';
import { kb } from './save.ts';
import { ToolError, type Plan, type Tool, type ToolParam } from './types.ts';

const MOST = 2000; // files in one go
const size = (n: number) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : kb(n));
const day = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

const TYPES: Record<string, string> = Object.fromEntries(Object.entries({
  Pictures: 'jpg jpeg png gif webp bmp tif tiff heic heif avif svg ico psd raw cr2 cr3 nef arw dng',
  Videos: 'mp4 mkv mov avi webm wmv m4v mpg mpeg flv',
  Music: 'mp3 wav flac m4a aac ogg wma opus mid midi',
  Documents: 'pdf doc docx odt rtf txt md epub xls xlsx ods csv ppt pptx odp pages numbers key',
  Archives: 'zip rar 7z tar gz bz2 xz iso',
  Programs: 'exe msi msix appx bat cmd ps1 apk jar',
  Code: 'js ts tsx jsx py lua luau java c cpp h cs go rs rb php html css json xml yml yaml sql sh rbxl rbxlx rbxm rbxmx',
  Fonts: 'ttf otf woff woff2',
}).flatMap(([type, list]) => list.split(' ').map((e) => [`.${e}`, type])));
const typeOf = (path: string) => TYPES[extname(path).toLowerCase()] ?? 'Other';
// Left alone: what belongs to Windows or a program, and downloads that are not finished.
const LEAVE = /^(\.|~\$)|^(desktop\.ini|thumbs\.db|ntuser\..*)$|\.(lnk|url|crdownload|part|partial|download|tmp|sys)$/i;

interface File { path: string; size: number; time: number; cloud: boolean }
interface Walk { files: File[]; count: number; complete: boolean; closed: number }
// Goes through a folder without following links. `quick` looks at the folder itself only,
// `avoid` is where Cinderpanda keeps its own data, and `each` takes the files instead of a list.
async function walk(root: string, { quick = false, ms = 45_000, avoid, signal, each }: { quick?: boolean; ms?: number; avoid?: string; signal?: AbortSignal; each?(f: File): void } = {}): Promise<Walk> {
  const until = Date.now() + ms;
  const out: Walk = { files: [], count: 0, complete: true, closed: 0 };
  const queue = [root];
  let busy = 0;
  const work = async () => {
    for (;;) {
      signal?.throwIfAborted();
      if (Date.now() > until || out.count > 3_000_000) { if (queue.length) out.complete = false; return; }
      const dir = queue.pop();
      if (dir === undefined) { if (!busy) return; await new Promise((r) => setTimeout(r, 2)); continue; }
      busy++;
      try {
        const entries = await readdir(dir, { withFileTypes: true }).catch((e) => { if (dir === root) throw new ToolError(`Cannot open ${root}: ${e.code === 'ENOENT' ? 'it does not exist' : e.code}`); out.closed++; return []; });
        for (const e of entries) {
          const path = join(dir, e.name);
          if (e.isDirectory()) { if (avoid && isInside(path, avoid)) out.closed++; else if (!quick && !isSensitive(path)) queue.push(path); continue; }
          if (!e.isFile() || isSensitive(path)) continue;
          const s = await stat(path).catch(() => undefined);
          // A file that is only online has a size, but takes no room here. Reading it would download it.
          if (s) {
            const f = { path, size: s.size, time: s.mtimeMs, cloud: s.blocks === 0 && s.size > 8192 };
            out.count++;
            if (each) each(f); else out.files.push(f);
          }
        }
      } finally { busy--; }
    }
  };
  await Promise.all(Array.from({ length: quick ? 1 : 16 }, work));
  return out;
}
const reading = (folder: string): Pick<Plan, 'ops' | 'show' | 'grant'> => ({
  ops: [{ op: 'files.read', path: folder }], show: { note: 'Cinderpanda wants to look through this folder.', preview: folder, previewKind: 'text' }, grant: folderGrant('read', folder),
});
const hashOf = (path: string, bytes: number | undefined, signal: AbortSignal) => new Promise<string>((ok, no) => {
  const h = createHash('sha256');
  createReadStream(path, { signal, ...(bytes ? { end: bytes - 1 } : {}) }).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', no);
});
const matcher = (name?: string) => { if (!name) return () => true; const re = new RegExp(`^(${String(name).split(/\s*,\s*/).filter(Boolean).map((p) => p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')).join('|')})$`, 'i'); return (p: string) => re.test(basename(p)); };
const str = (description: string, required = false): ToolParam => ({ type: 'string', description, required });

// Which of several equal files stays: one without "copy" or "(1)" in its name, then the oldest.
const copied = (p: string) => (/(\(\d+\)|[-_ ](copy|copie|kopie|kopia|copia)( ?\(?\d*\)?)?)$/i.test(basename(p, extname(p))) ? 1 : 0);
const keepFirst = (a: File, b: File) => copied(a.path) - copied(b.path) || a.time - b.time || a.path.length - b.path.length;

const groups = new Map<string, { at: number; list: File[][] }>(); // folder -> what find_duplicates found there

export function organizerTools(moves: Moves, avoid?: string): Tool[] {
  const told = (r: MoveResult, verb: string) => [
    `${verb} ${files(r.done.length)}.`, r.done.length ? 'The user can take this back: undo_moves.' : '',
    r.folders ? `The ${r.folders === 1 ? 'folder' : `${r.folders} folders`} Cinderpanda had made for it ${r.folders === 1 ? 'is' : 'are'} gone again.` : '',
    r.failed.length ? `Not done for ${files(r.failed.length)}:\n${r.failed.slice(0, 20).map((f) => `- ${f.file}: ${f.why}`).join('\n')}${r.failed.length > 20 ? `\n- and ${r.failed.length - 20} more` : ''}` : '',
  ].filter(Boolean).join('\n');

  // Turns a wish into a plan. Every single file is named for the guard, where it is and where it goes.
  const planned = async (title: string, root: string, wanted: () => Promise<Move[]>, note = ''): Promise<Plan> => {
    let list: Move[];
    try {
      list = await wanted();
      if (!list.length) throw new ToolError('There is nothing to move or rename there.');
      if (list.length > MOST) throw new ToolError(`That would be ${files(list.length)}. Cinderpanda does up to ${MOST} at a time. Choose a smaller part with name.`);
      // The folder something goes to can be a link that leads somewhere else.
      const real = new Map<string, string>();
      for (const d of new Set(list.map((m) => dirname(m.to)))) real.set(d, await resolvePath(d));
      list = await freeNames(list.map((m) => ({ from: m.from, to: join(real.get(dirname(m.to))!, basename(m.to)) })));
      if (!list.length) throw new ToolError('Everything is already where it should be.');
    } catch (e) {
      if (!(e instanceof ToolError)) throw e;
      return { title: `Looking in ${basename(root) || root}`, input: root, ...reading(root), run: async () => { throw e; } };
    }
    const by = new Map<string, Move[]>();
    for (const m of list) { const d = dirname(m.to); by.set(d, [...by.get(d) ?? [], m]); }
    const preview = [...by].map(([d, all]) => `${d} (${all.length})\n${all.map((m) => `  ${basename(m.from)}${basename(m.from) === basename(m.to) ? '' : ` → ${basename(m.to)}`}`).join('\n')}`).join('\n');
    return {
      title, input: root,
      ops: list.flatMap((m) => [{ op: 'files.write' as const, path: m.from, undo: 'yes' as const }, { op: 'files.write' as const, path: m.to, undo: 'yes' as const }]),
      show: { note: `Cinderpanda wants to move or rename ${list.length === 1 ? 'one file' : `${list.length} files`}. Nothing is deleted or overwritten.`, preview, previewKind: 'text', caution: 'Cinderpanda can put everything back afterwards. Just ask for it.' },
      grant: list.every((m) => isInside(m.from, root) && isInside(m.to, root)) ? folderGrant('write', root) : undefined,
      run: async (signal) => [told(await moves.run(title, list, signal), 'Moved or renamed'), note, `Now in:\n${[...by].slice(0, 30).map(([d, all]) => `- ${d}: ${files(all.length)}`).join('\n')}`].filter(Boolean).join('\n'),
    };
  };
  // The files that lie directly in a folder and may be moved.
  const loose = async (folder: string, name?: string) => {
    const fits = matcher(name);
    const all = (await walk(folder, { quick: true })).files.filter((f) => !LEAVE.test(basename(f.path)));
    const some = all.filter((f) => fits(f.path)).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    if (!some.length) throw new ToolError(name && all.length ? `No file in ${folder} fits "${name}". There are ${files(all.length)}.` : `There are no loose files in ${folder}.`);
    return some;
  };
  // Sorting these would break Windows, a program or a project.
  const sortable = async (folder: string) => {
    if (isBroad(folder)) throw new ToolError(`${folder} is too important to sort as a whole. Choose a folder inside it, such as Downloads.`);
    const names = await readdir(folder).catch(() => { throw new ToolError(`Not found: ${folder}`); });
    const sign = names.find((n) => /^(\.git|package\.json|cargo\.toml|pyproject\.toml|requirements\.txt|go\.mod|.*\.(sln|csproj|uproject|dll))$/i.test(n));
    if (sign) throw new ToolError(`This looks like a project or a program (it has ${sign}), and sorting it would break it. Choose another folder.`);
  };

  return [
    folderOverview(avoid, 'If the user wants it tidied, call organize_folder now. Cinderpanda shows them every move and asks for their yes, so don\'t ask in your text. Shortcuts and unfinished downloads stay where they are.'),
    {
      name: 'find_duplicates', kind: 'files', doing: 'searching', description: 'Find files that are there more than once, by what is in them and not by name. Looks in all subfolders.',
      params: { folder: str('Where to look', true), name: str('Only names like this. * matches anything, a comma separates several') },
      async plan({ folder, name }) {
        const root = await resolvePath(folder);
        return {
          title: `Looking for duplicates in ${basename(root) || root}`, input: root, ...reading(root),
          async run(signal) {
            const until = Date.now() + 180_000;
            const fits = matcher(name);
            const w = await walk(root, { avoid, signal });
            const online = w.files.filter((f) => f.cloud).length;
            const bySize = Map.groupBy(w.files.filter((f) => f.size > 0 && !f.cloud && fits(f.path) && !LEAVE.test(basename(f.path)) && !/(^|[\\/])(node_modules|\.git|appdata)[\\/]/i.test(relative(root, f.path))), (f) => f.size);
            let list: File[][] = [];
            let stopped = !w.complete;
            for (const same of [...bySize.values()].filter((l) => l.length > 1).sort((a, b) => b[0]!.size * (b.length - 1) - a[0]!.size * (a.length - 1))) {
              if (Date.now() > until) { stopped = true; break; }
              // The beginning first. Most files of the same size differ there already.
              let sets = [same];
              for (const bytes of same[0]!.size > 65536 ? [65536, undefined] : [undefined]) {
                const next: File[][] = [];
                for (const set of sets) {
                  const by = new Map<string, File[]>();
                  for (const f of set) { signal.throwIfAborted(); const h = await hashOf(f.path, bytes, signal).catch(() => { signal.throwIfAborted(); return ''; }); if (h) by.set(h, [...by.get(h) ?? [], f]); }
                  next.push(...[...by.values()].filter((l) => l.length > 1));
                }
                sets = next;
              }
              list.push(...sets.map((l) => l.sort(keepFirst)));
            }
            list = list.sort((a, b) => b[0]!.size * (b.length - 1) - a[0]!.size * (a.length - 1));
            groups.set(root, { at: Date.now(), list });
            const extra = list.reduce((n, l) => n + l.length - 1, 0);
            return [
              `${files(w.files.length)} looked at in ${root}.${stopped ? ' Cinderpanda ran out of time, so there may be more.' : ''}${online ? ` ${files(online)} that are only online were left out.` : ''}`,
              list.length ? `${extra} too many, ${size(list.reduce((n, l) => n + l[0]!.size * (l.length - 1), 0))}. In each group the first one would stay:` : 'No duplicates.',
              ...list.slice(0, 40).map((l) => `- ${size(l[0]!.size)}, ${l.length} times\n${l.slice(0, 6).map((f) => `  ${relative(root, f.path)}`).join('\n')}${l.length > 6 ? `\n  and ${l.length - 6} more` : ''}`),
              list.length > 40 ? `And ${list.length - 40} more groups.` : '', list.length ? 'move_duplicates puts the extra ones into one folder, where the user can look at them and delete them.' : '',
            ].filter(Boolean).join('\n');
          },
        };
      },
    },
    {
      name: 'move_duplicates', kind: 'files', doing: 'executing', description: 'Move the extra copies that find_duplicates just found into one folder. One of each stays where it is.',
      params: { folder: str('The same folder as in find_duplicates', true), to: str('Where the copies go. A folder called Duplicates inside it, if left out') },
      async plan({ folder, to }) {
        const root = await resolvePath(folder);
        const found = groups.get(root);
        if (!found || Date.now() - found.at > 3_600_000) throw new ToolError('Use find_duplicates on this folder first.');
        const into = to ? await resolvePath(to) : join(root, 'Duplicates');
        return planned(`Moving duplicates out of ${basename(root) || root}`, root, async () => {
          const list: Move[] = [];
          for (const [stays, ...extra] of found.list) {
            const same = async (f: File) => { const s = await stat(f.path).catch(() => undefined); return s?.size === f.size && s.mtimeMs === f.time; };
            if (!await same(stays!)) continue; // the one to keep is gone or changed, so nothing of this group moves
            for (const f of extra) if (!isInside(f.path, into) && await same(f)) list.push({ from: f.path, to: join(into, basename(f.path)) });
          }
          return list;
        }, 'Nothing was deleted. The user can look at them there and delete the folder.');
      },
    },
    {
      name: 'organize_folder', kind: 'files', doing: 'executing', description: 'Sort the loose files of a folder into subfolders, by type (Pictures, Documents, Videos and so on), month, year or ending. Subfolders stay as they are.',
      params: {
        folder: str('The folder to sort', true),
        by: { type: 'string', required: true, description: 'type, month, year or ending', schema: { type: 'string', enum: ['type', 'month', 'year', 'ending'], description: 'How to sort' } },
        name: str('Only names like this. * matches anything, a comma separates several'),
        folder_names: { type: 'object', description: 'Other names for the new folders, like {"Pictures": "Zdjęcia"}' },
      },
      async plan({ folder, by, name, folder_names = {} }) {
        const root = await resolvePath(folder);
        if (!['type', 'month', 'year', 'ending'].includes(by)) throw new ToolError('Sort by type, month, year or ending.');
        return planned(`Sorting ${basename(root) || root}`, root, async () => {
          await sortable(root);
          return (await loose(root, name)).map((f) => {
            const own = by === 'type' ? typeOf(f.path) : by === 'ending' ? extname(f.path).slice(1).toUpperCase() || 'Other' : day(f.time).slice(0, by === 'year' ? 4 : 7);
            const called = String(Object.hasOwn(folder_names, own) ? folder_names[own] : own).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').trim();
            return { from: f.path, to: join(root, called || own, basename(f.path)) };
          });
        });
      },
    },
    {
      name: 'rename_files', kind: 'files', doing: 'executing', description: 'Rename the files of a folder by one rule: replace a piece of the name, or build new names. The ending always stays.',
      params: {
        folder: str('The folder with the files', true),
        name: str('Only names like this, such as IMG_*.jpg. A comma separates several'),
        find: str('Text in the name to replace'),
        replace: str('What to put there. Leave it out to remove the text'),
        pattern: str('Or a new name for each: {name} is the old one, {n} a number, {date} the day it was last changed. Example: Holiday {n}'),
      },
      async plan({ folder, name, find, replace = '', pattern }) {
        const root = await resolvePath(folder);
        if (!find === !pattern) throw new ToolError('Give either find, or pattern.');
        if (pattern && !/\{(name|n|date)\}/.test(pattern)) throw new ToolError('The pattern needs {name}, {n} or {date}, or every file would get the same name.');
        return planned(`Renaming files in ${basename(root) || root}`, root, async () => {
          await sortable(root);
          const some = await loose(root, name);
          const wide = String(some.length).length;
          return some.map((f, i) => {
            const old = basename(f.path, extname(f.path));
            const next = (find ? old.replaceAll(find, () => replace) : String(pattern).replace(/\{(name|n|date)\}/g, (_, x) => (x === 'name' ? old : x === 'n' ? String(i + 1).padStart(wide, '0') : day(f.time)))).replace(/\s+/g, ' ').trim();
            if (/[<>:"/\\|?*\x00-\x1f]/.test(next)) throw new ToolError(`"${next}" has a character that Windows doesn't allow in names.`);
            if (!next || /[. ]$/.test(next + extname(f.path)) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(next)) throw new ToolError(`"${basename(f.path)}" would get a name that Windows doesn't allow.`);
            return { from: f.path, to: join(root, next + extname(f.path)) };
          });
        });
      },
    },
    {
      name: 'move_files', kind: 'files', doing: 'executing', description: 'Move files into a folder, which is made if needed. Either single files, or those in a folder whose names fit.',
      params: {
        to: str('The folder they go into', true),
        files: { type: 'array', description: 'Paths of single files', schema: { type: 'array', items: { type: 'string' }, description: 'Paths of single files' } },
        folder: str('Or the folder to take them from'),
        name: str('With folder: only names like this, such as *.pdf, invoice*'),
      },
      async plan({ to, files: single = [], folder, name }) {
        if (!single.length === !folder) throw new ToolError('Give either files, or a folder to take them from.');
        const into = await resolvePath(to);
        const from = folder ? await resolvePath(folder) : undefined;
        const paths = await Promise.all((single as unknown[]).slice(0, MOST).map((p) => resolvePath(String(p))));
        return planned(`Moving files to ${basename(into) || into}`, from ?? dirname(paths[0]!), async () => {
          if (from) { await sortable(from); return (await loose(from, name)).map((f) => ({ from: f.path, to: join(into, basename(f.path)) })); }
          for (const p of paths) { const s = await stat(p).catch(() => { throw new ToolError(`Not found: ${p}`); }); if (!s.isFile()) throw new ToolError(`${p} is a folder. Only files can be moved.`); }
          return paths.map((p) => ({ from: p, to: join(into, basename(p)) }));
        });
      },
    },
    {
      name: 'undo_moves', kind: 'files', doing: 'executing', description: 'Put the files back that were moved or renamed last. Use it again for the time before that.', params: {},
      async plan() {
        const batch = await moves.last();
        if (!batch) throw new ToolError('There is nothing to undo.');
        const list = batch.moves;
        // A folder that has become a link since then would lead somewhere else.
        for (const d of new Set(list.flatMap((m) => [dirname(m.from), dirname(m.to)]))) if ((await resolvePath(d)).toLowerCase() !== d.toLowerCase()) throw new ToolError(`${d} leads somewhere else now, so Cinderpanda can't put the files back by itself.`);
        return {
          title: 'Putting files back', input: batch.label,
          ops: list.flatMap((m) => [{ op: 'files.write' as const, path: m.to, undo: 'yes' as const }, { op: 'files.write' as const, path: m.from, undo: 'yes' as const }]),
          show: { note: `Cinderpanda wants to undo this: ${batch.label}`, preview: list.map((m) => `${m.to}\n  → ${m.from}`).join('\n'), previewKind: 'text' },
          run: async (signal) => told(await moves.undo(batch, signal), 'Put back').replace('The user can take this back: undo_moves.', ''),
        };
      },
    },
  ];
}

// What takes the room. The file organizer and the PC helper both have it.
export const folderOverview = (avoid?: string, next = ''): Tool => ({
  name: 'folder_overview', kind: 'files', doing: 'searching', description: 'What fills a folder or a drive: sizes of its subfolders, kinds of files, the largest and the oldest ones. Changes nothing.',
  params: { folder: str('A folder, or a drive like C:\\', true) },
  async plan({ folder }) {
    const root = await resolvePath(folder);
    return {
      title: `Measuring ${basename(root) || root}`, input: root, ...reading(root),
      async run(signal) {
        // Added up on the way. A whole drive has a million files, and Cinderpanda has other things to do meanwhile.
        const add = (by: Map<string, { n: number; s: number }>, key: string, f: File) => { const x = by.get(key); if (x) { x.n++; x.s += f.size; } else by.set(key, { n: 1, s: f.size }); };
        const top = (by: Map<string, { n: number; s: number }>, n: number) => [...by].sort(([, a], [, b]) => b.s - a.s).slice(0, n).map(([k, x]) => `- ${k}: ${size(x.s)}, ${files(x.n)}`);
        const one = new Map(), two = new Map(), types = new Map();
        const all = { n: 0, s: 0 }, direct = { n: 0, s: 0 }, old = { n: 0, s: 0 };
        const year = Date.now() - 365 * 86_400_000;
        let online = 0;
        let largest: File[] = [];
        const start = root.endsWith('\\') ? root.length : root.length + 1;
        const w = await walk(root, { ms: 120_000, avoid, signal, each(f) {
          if (f.cloud) { online++; return; }
          all.n++; all.s += f.size;
          if (f.time < year) { old.n++; old.s += f.size; }
          add(types, typeOf(f.path), f);
          const [first, second, ...more] = f.path.slice(start).split('\\', 3);
          if (second === undefined) { direct.n++; direct.s += f.size; } else add(one, first!, f);
          if (more.length) add(two, `${first}\\${second}`, f);
          if (largest.length < 12 || f.size > largest.at(-1)!.size) largest = [...largest, f].sort((a, b) => b.size - a.size).slice(0, 12);
        } });
        return [
          `${root}: ${size(all.s)} in ${files(all.n)}.${w.complete ? '' : ' Cinderpanda stopped after two minutes, so this is only a part. Look into single folders for exact numbers.'}${w.closed ? ` ${w.closed} folders are closed to Cinderpanda and not counted.` : ''}${online ? ` ${files(online)} are only online and take no room.` : ''}`,
          one.size ? `Largest subfolders:\n${top(one, 12).join('\n')}` : '',
          two.size ? `One step further:\n${top(two, 12).join('\n')}` : '',
          `Lying directly in it: ${files(direct.n)}, ${size(direct.s)}.`,
          all.n ? `By type:\n${top(types, 10).join('\n')}` : '',
          all.n ? `Largest files:\n${largest.map((f) => `- ${size(f.size)}, ${day(f.time)}, ${relative(root, f.path)}`).join('\n')}` : '',
          old.n ? `Not changed for over a year: ${files(old.n)}, ${size(old.s)}.` : '', next,
        ].filter(Boolean).join('\n\n');
      },
    };
  },
});
