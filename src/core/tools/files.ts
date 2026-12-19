import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { folderGrant, isSensitive, resolvePath } from './paths.ts';
import { ToolError, type Plan, type Tool } from './types.ts';

const MAX_READ = 5_000_000;
const SKIP = new Set(['node_modules', '.git', '$recycle.bin', 'system volume information']);

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

const reading = (path: string, folder: string): Pick<Plan, 'ops' | 'show' | 'grant'> => ({
  ops: [{ op: 'files.read', path }],
  show: { note: 'Ember wants to read this on your PC.', preview: path, previewKind: 'text' },
  grant: folderGrant('read', folder),
});
const writing = (path: string, preview: string, previewKind: 'text' | 'diff', exists: boolean): Pick<Plan, 'ops' | 'show' | 'grant'> => ({
  ops: [{ op: 'files.write', path, undo: 'yes' }],
  show: {
    note: exists ? 'Ember wants to change this file.' : 'Ember wants to create this file.', preview, previewKind,
    caution: exists ? 'A copy of the old version is kept, so this can be undone.' : undefined,
  },
  grant: folderGrant('write', dirname(path)),
});

async function readText(path: string): Promise<string> {
  const info = await stat(path).catch(() => { throw new ToolError(`Not found: ${path}`); });
  if (info.isDirectory()) throw new ToolError(`${path} is a folder. Use list_directory.`);
  if (info.size > MAX_READ) throw new ToolError(`The file is ${kb(info.size)}, which is too large to read.`);
  const data = await readFile(path);
  if (data[0] === 0xff && data[1] === 0xfe) return data.toString('utf16le').slice(1);
  if (data.subarray(0, 8000).includes(0)) throw new ToolError('This is not a text file.');
  return data.toString('utf8');
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

// Looks for the exact text first. People and models often search with several words that don't stand
// next to each other anywhere, so the files with most of these words are kept as a second choice.
// A word that only few files have counts more than one that is everywhere.
function finder(text: string) {
  const whole = text.toLowerCase();
  const words = [...new Set(whole.match(/[\p{L}\p{N}_]{3,}/gu) ?? [])].slice(0, 12);
  const exact: string[] = [];
  const partly: { path: string; name: string; has: string[]; lines: { n: number; line: string; has: string[] }[] }[] = [];
  const show = (path: string, lines: { n: number; line: string }[]) => `${path}\n${lines.map(({ n, line }) => `  ${n}: ${line.trim().slice(0, 180)}`).join('\n')}`;
  return {
    exact: () => exact.length,
    look(path: string, body: string) {
      const low = body.toLowerCase();
      if (low.includes(whole)) {
        const all = body.split('\n');
        const at = low.split('\n').flatMap((l, i) => (l.includes(whole) ? [i] : [])).slice(0, 3);
        exact.push(at.length ? show(path, at.map((i) => ({ n: i + 1, line: around(all[i], whole) }))) : path);
        return;
      }
      if (exact.length || words.length < 2) return;
      const has = words.filter((w) => low.includes(w));
      if (!has.length) return;
      const lines = body.split('\n').flatMap((line, i) => { const l = line.toLowerCase(); const h = has.filter((w) => l.includes(w)); return h.length ? [{ n: i + 1, line: around(line, h[0]), has: h }] : []; });
      partly.push({ path, name: basename(path).toLowerCase(), has, lines: lines.sort((a, b) => b.has.length - a.has.length || a.n - b.n).slice(0, 12) });
    },
    result() {
      if (exact.length) return exact.join('\n');
      if (!partly.length) return 'No matches.';
      const worth = new Map(words.map((w) => [w, Math.log(1 + partly.length / Math.max(1, partly.filter((p) => p.has.includes(w)).length))]));
      const sum = (list: string[]) => list.reduce((n, w) => n + worth.get(w)!, 0);
      const best = partly.map((p) => { const lines = p.lines.sort((a, b) => sum(b.has) - sum(a.has) || a.n - b.n).slice(0, 2); return { p, lines, score: sum(p.has) + sum(lines[0].has) + 2 * sum(words.filter((w) => p.name.includes(w))) }; }).sort((a, b) => b.score - a.score).slice(0, 15);
      return `No file contains exactly this text. These contain some of the words, the best match first:\n${best.map(({ p, lines }) => show(p.path, lines.sort((a, b) => a.n - b.n))).join('\n')}`;
    },
  };
}
// Long lines, such as in packed files, are cut to the part that matters.
const around = (line: string, what: string) => { const at = line.toLowerCase().indexOf(what); return at > 120 ? `…${line.slice(at - 60)}` : line; };

export function fileTools(backupDir: string): Tool[] {
  // Replaces a file in one move, after keeping a copy of the old version. `before` is what the
  // user saw when approving; if the file changed since then, nothing is written.
  async function save(path: string, text: string, before: string | undefined): Promise<string> {
    const now = await readText(path).catch((e) => { if (before === undefined) return undefined; throw e; });
    if ((now === undefined) !== (before === undefined) || (now !== undefined && hash(now) !== hash(before!))) {
      throw new ToolError('The file changed after this was prepared, so nothing was written. Read it again first.');
    }
    let note = '';
    if (before !== undefined) {
      await mkdir(backupDir, { recursive: true });
      const backup = join(backupDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 4)}-${basename(path)}`);
      await copyFile(path, backup);
      note = ` The previous version is saved at ${backup}`;
    }
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.${randomUUID().slice(0, 8)}.tmp`;
    try { await writeFile(temp, text, 'utf8'); await rename(temp, path); } finally { await rm(temp, { force: true }); }
    return `Saved ${path} (${kb(Buffer.byteLength(text))}).${note}`;
  }

  return [
    {
      name: 'list_directory', kind: 'files', doing: 'searching', description: 'List the files and folders inside a folder.',
      params: { path: { type: 'string', required: true, description: 'Folder path. ~ is the home folder' } },
      async plan({ path }) {
        const dir = await resolvePath(path);
        return {
          title: `Looking in ${basename(dir) || dir}`, input: dir, ...reading(dir, dir),
          async run(signal) {
            const entries = await readdir(dir, { withFileTypes: true }).catch((e) => { throw new ToolError(`Cannot open ${dir}: ${e.code}`); });
            entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
            const lines: string[] = [];
            for (const e of entries.slice(0, 300)) {
              signal.throwIfAborted();
              if (e.isDirectory()) { lines.push(`[folder] ${e.name}`); continue; }
              const info = await stat(join(dir, e.name)).catch(() => null);
              lines.push(info ? `${e.name}  ${kb(info.size)}  ${info.mtime.toISOString().slice(0, 10)}` : e.name);
            }
            if (entries.length > 300) lines.push(`… and ${entries.length - 300} more`);
            return `${dir}\n${lines.join('\n') || '(empty)'}`;
          },
        };
      },
    },
    {
      name: 'read_file', kind: 'files', doing: 'reading', description: 'Read a text file.',
      params: {
        path: { type: 'string', required: true, description: 'File path' },
        start_line: { type: 'integer', description: 'First line to read, from 1' },
        line_count: { type: 'integer', description: 'How many lines, default 400' },
      },
      async plan({ path, start_line = 1, line_count = 400 }) {
        const file = await resolvePath(path);
        return {
          title: `Reading ${basename(file)}`, input: file, ...reading(file, dirname(file)),
          async run() {
            const lines = (await readText(file)).split(/\r?\n/);
            const from = Math.max(1, start_line);
            const part = lines.slice(from - 1, from - 1 + Math.max(1, line_count));
            return `${file}, lines ${from}-${from + part.length - 1} of ${lines.length}\n${part.join('\n')}`;
          },
        };
      },
    },
    {
      name: 'search_files', kind: 'files', doing: 'searching', description: 'Find files under a folder by name, by the text inside them, or both. Shows the lines that match.',
      params: {
        folder: { type: 'string', required: true, description: 'Where to look, including subfolders' },
        name: { type: 'string', description: 'File name or part of it. * matches anything, a comma separates several' },
        text: { type: 'string', description: 'Text to find. Several words: files with exactly this text, otherwise those with most of the words' },
      },
      async plan({ folder, name, text }) {
        if (!name && !text) throw new ToolError('Give a name, some text, or both.');
        const root = await resolvePath(folder);
        const what = [name && `named "${name}"`, text && `containing "${text}"`].filter(Boolean).join(' ');
        const pattern = name && new RegExp(name.split(/\s*,\s*/).filter(Boolean).map((part: string) => part.split('*').map((s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')).join('|'), 'i');
        return {
          title: `Searching ${basename(root) || root} for files ${what}`.slice(0, 140), input: root, ...reading(root, root),
          async run(signal) {
            const until = Date.now() + 20_000;
            const hits: string[] = [];
            const find = text && finder(text);
            const queue = [root];
            let stopped = '';
            while (queue.length) {
              signal.throwIfAborted();
              if (Date.now() > until) { stopped = 'Stopped after 20 seconds, so there may be more.'; break; }
              if (hits.length >= 100) { stopped = 'Stopped at 100 matches.'; break; }
              const dir = queue.shift()!;
              for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
                const full = join(dir, e.name);
                if (e.isDirectory()) { if (!SKIP.has(e.name.toLowerCase()) && !isSensitive(full)) queue.push(full); continue; }
                if (!e.isFile() || isSensitive(full) || (pattern && !pattern.test(e.name))) continue;
                if (!text) { hits.push(full); continue; }
                find.look(full, await readText(full).catch(() => ''));
                if (find.exact() >= 60) queue.length = 0;
              }
            }
            return [find ? find.result() : hits.length ? hits.join('\n') : 'No matches.', find && find.exact() >= 60 ? 'Stopped at 60 files.' : '', stopped].filter(Boolean).join('\n');
          },
        };
      },
    },
    {
      name: 'write_file', kind: 'files', doing: 'coding', description: 'Create a text file or replace all of it. For small changes to an existing file use edit_file.',
      params: {
        path: { type: 'string', required: true, description: 'File path' },
        content: { type: 'string', required: true, description: 'The complete new content' },
      },
      async plan({ path, content }) {
        const file = await resolvePath(path);
        const exists = await stat(file).then(() => true, () => false);
        const before = exists ? await readText(file) : undefined;
        return {
          title: `${exists ? 'Replacing' : 'Creating'} ${basename(file)}`, input: file,
          ...writing(file, `${file}\n\n${content}`, 'text', exists),
          run: () => save(file, content, before),
        };
      },
    },
    {
      name: 'edit_file', kind: 'files', doing: 'coding', description: 'Replace one piece of text in a file. Read the file first.',
      params: {
        path: { type: 'string', required: true, description: 'File path' },
        find: { type: 'string', required: true, description: 'Exact text to replace. It must appear exactly once' },
        replace: { type: 'string', required: true, description: 'The new text' },
      },
      async plan({ path, find, replace }) {
        const file = await resolvePath(path);
        const before = await readText(file);
        const crlf = before.includes('\r\n');
        const fix = (t: string) => (crlf ? t.replace(/\r?\n/g, '\r\n') : t);
        const count = before.split(fix(find)).length - 1;
        const problem = count === 1 ? '' : count ? `That text appears ${count} times. Include more around it.`
          : 'That text is not in the file. Read the file and copy it exactly.';
        // Saying whether text is in a file tells something about the file, so that needs the same
        // permission as reading it.
        if (problem) return { title: `Checking ${basename(file)}`, input: file, ...reading(file, dirname(file)), run: async () => { throw new ToolError(problem); } };
        const mark = (t: string, sign: string) => t.split(/\r?\n/).map((l) => `${sign} ${l}`).join('\n');
        return {
          title: `Editing ${basename(file)}`, input: file,
          ...writing(file, `${file}\n${mark(find, '-')}\n${mark(replace, '+')}`, 'diff', true),
          run: () => save(file, before.replace(fix(find), () => fix(replace)), before),
        };
      },
    },
  ];
}
