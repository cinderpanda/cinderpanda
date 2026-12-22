// Tools of the documents skill: PDF, Word, Excel, PowerPoint and CSV.
//
// The work on the bytes is done in ../docs. Here it is decided which file is touched, what the user
// gets to see before, and how it is saved. A change is worked out completely before asking, so the
// user approves exactly what is written, and a mistake costs no click.
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { mdTable, plain, toBlocks, toHtml } from '../docs/markdown.ts';
import { pagesOf, pdf, type PagePlan, type PdfContent, type PdfMark, type PdfStamp } from '../docs/pdf.ts';
import { colName, editSheets, makeCsv, makeSheets, readCsv, readSheets, refOf, typed } from '../docs/sheets.ts';
import { editSlides, makeSlides, readSlides } from '../docs/slides.ts';
import { analyze } from '../docs/table.ts';
import { DocError, short, type Cell, type Change, type Sheet } from '../docs/types.ts';
import { editWord, makeWord, readWord } from '../docs/word.ts';
import { fitLines } from './files.ts';
import { folderGrant, resolvePath } from './paths.ts';
import { kb, readText, type saver } from './save.ts';
import type { Peek, Shelf } from '../attached.ts';
import type { Host } from '../host.ts';
import { addsText, nonsense, type Scans } from '../scans.ts';
import { takeNotes, type Unit } from '../summary.ts';
import type { Viewer } from '../viewer.ts';
import { ToolError, type Plan, type Tool, type ToolParam } from './types.ts';

type Kind = 'word' | 'slides' | 'sheet' | 'csv' | 'pdf' | 'text';
const KINDS: Record<string, Kind> = { '.docx': 'word', '.docm': 'word', '.pptx': 'slides', '.pptm': 'slides', '.xlsx': 'sheet', '.xlsm': 'sheet', '.csv': 'csv', '.tsv': 'csv', '.pdf': 'pdf', '.md': 'text', '.txt': 'text' };
const OLD: Record<string, string> = { '.doc': '.docx', '.rtf': '.docx', '.odt': '.docx', '.xls': '.xlsx', '.ods': '.xlsx', '.ppt': '.pptx', '.odp': '.pptx' };
const MACROS = new Set(['.docm', '.pptm', '.xlsm']);
const MOST = 50_000_000; // PDF files have their own limit

const ext = (path: string) => extname(path).toLowerCase();
function kindOf(path: string, ...allowed: Kind[]): Kind {
  const e = ext(path);
  if (OLD[e]) throw new ToolError(`${basename(path)} is in an older format Cinderpanda can't work with. Open it in its program and save it as ${OLD[e]} first.`);
  const kind = KINDS[e];
  if (!kind || (allowed.length && !allowed.includes(kind))) throw new ToolError(`This works with ${Object.keys(KINDS).filter((k) => !MACROS.has(k) && (!allowed.length || allowed.includes(KINDS[k]!))).join(', ')} files, not with ${e || 'a file without an ending'}.`);
  return kind;
}
const noMacros = (path: string) => { if (MACROS.has(ext(path))) throw new ToolError(`${basename(path)} can contain macros. Cinderpanda only reads such files and never writes them.`); };
async function load(path: string): Promise<Uint8Array> {
  const info = await stat(path).catch(() => { throw new ToolError(`Not found: ${path}`); });
  if (info.isDirectory()) throw new ToolError(`${path} is a folder. Use list_directory.`);
  if (info.size > (KINDS[ext(path)] === 'pdf' ? 200_000_000 : MOST)) throw new ToolError(`The file is ${kb(info.size)}, which is too large for Cinderpanda.`);
  return new Uint8Array(await readFile(path));
}
// What is at the place a file goes to. Nothing there: undefined.
const existing = (path: string) => stat(path).then(() => load(path), () => undefined);
const base = (path: string) => basename(path, extname(path));
// Long runs are written short, like 2-66, so it can be seen which pages are meant.
const list = (n: number[]) => {
  const runs: number[][] = [];
  for (const x of n) { const last = runs.at(-1); if (last && x === last.at(-1)! + 1) last.push(x); else runs.push([x]); }
  const out = runs.flatMap((r) => (r.length > 3 ? [`${r[0]}-${r.at(-1)}`] : r.map(String)));
  return out.length > 20 ? `${out.slice(0, 20).join(', ')}, …` : out.join(', ');
};

const readingOf = (paths: string[]): Pick<Plan, 'ops' | 'show' | 'grant'> => ({
  ops: paths.map((path) => ({ op: 'files.read', path })),
  show: { note: 'Cinderpanda wants to read this on your PC.', preview: paths.join('\n'), previewKind: 'text' },
  grant: paths.length === 1 ? folderGrant('read', dirname(paths[0]!)) : undefined,
});

// ---- what the model gets to read ----
const CHUNK = 200; // rows until the column letters are repeated
function sheetText(s: Sheet & { hidden?: boolean; formulas?: number }): string {
  const wide = s.rows.reduce((n, r) => Math.max(n, r.length), 0);
  const parts = [`## Sheet "${s.name}": ${s.rows.length} rows, ${wide} columns${s.formulas ? `, ${s.formulas} formulas` : ''}${s.hidden ? ', hidden' : ''}`];
  for (let i = 0; i < s.rows.length; i += CHUNK) parts.push(mdTable([['', ...Array.from({ length: wide }, (_, x) => colName(x))], ...s.rows.slice(i, i + CHUNK).map((r, y) => [i + y + 1, ...Array.from({ length: wide }, (_, x) => r[x] ?? '')])]));
  return parts.join('\n\n');
}
function pdfText(c: PdfContent & Scanned): string {
  const head = [`PDF with ${c.pages} pages${c.title ? `, titled "${short(c.title)}"` : ''}.`];
  if (c.scanned.length) head.push(`Scanned: page ${list(c.scanned)}. Windows read the text in the picture with text recognition (OCR), on this PC. That makes mistakes, above all in numbers, names, small print and handwriting. Tell the user that this text comes from OCR, and which important figures they should compare with the page. What looks wrong may be misread: say so, and never correct it silently.`);
  const odd = c.empty.filter((p) => c.odd?.includes(p));
  if (odd.length) head.push(`${oddNote(odd)} Tell the user, and don't guess what it says.`);
  if (c.empty.length > odd.length) head.push(c.problem ? `Page ${list(c.empty)} is probably a scan, but reading it failed: ${c.problem}` : `No text was found on page ${list(c.empty.filter((p) => !odd.includes(p)))}. It is blank, only a picture, or handwriting Cinderpanda can't read.`);
  if (c.next) head.push(`Shown up to page ${c.next - 1}. Read on with pages ${c.next}-.`);
  if (c.signed) head.push('It has a digital signature. Any change makes that invalid.');
  if (c.adobe) head.push('It is a form that only Adobe programs can show and fill.');
  if (c.fields.length) head.push(`Form fields, for fill_pdf_form:\n${c.fields.map((f) => `- "${f.name}" (${f.type}${f.page ? `, page ${f.page}` : ''}${f.required ? ', required' : ''}${f.locked ? ', locked' : ''}${f.max ? `, up to ${f.max} characters` : ''})${f.value === undefined || f.value === '' ? '' : ` = ${JSON.stringify(f.value)}`}${f.options ? `; choices: ${f.options.join(', ')}` : ''}`).join('\n')}`);
  if (c.notes.length) head.push(`Comments in it:\n${c.notes.map((n) => `- page ${n.page}, ${n.kind}${n.by ? ` by ${n.by}` : ''}: ${n.text}`).join('\n')}`);
  return [...head, ...c.read.filter((p) => p.text).map((p) => `[Page ${p.page}${c.scanned.includes(p.page) && !p.text.includes(IN_PICTURE) ? ', from OCR' : ''}]\n${p.text}`)].join('\n\n');
}
const allRows = (path: string, data: Uint8Array, sheet?: string): { name: string; rows: Cell[][]; others: number } => {
  if (kindOf(path, 'sheet', 'csv') === 'csv') return { name: base(path), rows: typed(readCsv(data)), others: 0 };
  const all = readSheets(data);
  const s = sheet ? all.find((x) => x.name.toLowerCase() === sheet.toLowerCase()) : all.find((x) => !x.hidden && x.rows.length) ?? all[0];
  if (!s) throw new DocError(sheet ? `There is no sheet called "${short(sheet)}". There is: ${all.map((x) => x.name).join(', ')}.` : 'This file has no sheet with cells.');
  return { name: s.name, rows: s.rows, others: all.length - 1 };
};
const tablesIn = (markdown: string): Sheet[] => toBlocks(markdown).flatMap((b) => (b.type === 'table' ? [b.rows.map((r) => r.map(plain))] : [])).map((rows, i) => ({ name: `Table ${i + 1}`, rows: typed(rows) }));
const verbatim = (text: string) => text.replace(/[\\`*_[\]<>#|~&]/g, '\\$&');

// ---- what the model may ask for ----
const str = (description: string, required = false): ToolParam => ({ type: 'string', description, required });
const array = (description: string, items: object, required = false): ToolParam => ({ type: 'array', description, required, schema: { type: 'array', description, items } });
const CELL = { type: ['string', 'number', 'boolean', 'null'] };
const ROWS = { type: 'array', items: { type: 'array', items: CELL } };
const obj = (properties: object, required: string[]) => ({ type: 'object', properties, required });
const IN_PICTURE = '[In the pictures on this page, from OCR]';
interface Scanned { scanned: number[]; odd?: number[]; problem?: string } // pages whose text was read from a picture, those that gave only nonsense, and why it failed
const SAVE_AS = str('Where to save the result. Leave it out to change the file itself, of which Cinderpanda keeps a copy');
const rowsOf = (rows: unknown): Cell[][] => { if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw new ToolError('Rows are a list of lists, like [["Item", "Price"], ["Tea", 4.5]].'); return typed(rows.map((r: unknown[]) => r.map((c) => (c === null || ['string', 'number', 'boolean'].includes(typeof c) ? c as Cell : JSON.stringify(c))))); };

interface Draft { title: string; input?: string; preview: string; diff?: boolean; done: string; notes?: string[]; facts?: string[]; files: { path: string; data: Uint8Array | string }[] }

// The text of a PDF. Pages that are only pictures are read by Windows, up to `most` of them.
const oddNote = (pages: number[]) => `Page ${list(pages)} ${pages.length === 1 ? 'is a picture' : 'are pictures'} with writing Cinderpanda could not read. It may be in a language whose text recognition is not installed in Windows (Settings, Time and language, Language), or handwriting.`;
const pdfReader = (scans?: Scans) => async (data: Uint8Array, { pages, max, most }: { pages?: number[]; max?: number; most: number }, signal: AbortSignal, say?: (text: string) => void): Promise<PdfContent & Scanned> => {
  const c: PdfContent & Scanned = { ...await pdf('read', { data, pages, max }, { signal }), scanned: [] };
  const all = c.read.map((p) => p.page).filter((p) => c.empty.includes(p) || c.thin?.includes(p));
  if (!scans || !all.length) return c;
  if (all.length > most) { // the rest comes with the next call
    const cut = c.read.findIndex((p) => p.page === all[most]);
    c.next = all[most];
    c.read = c.read.slice(0, cut);
    c.empty = c.empty.filter((p) => c.read.some((x) => x.page === p));
    c.notes = c.notes.filter((n) => c.read.some((x) => x.page === n.page));
  }
  try {
    const found = await scans.read(data, all.slice(0, most), signal, (done, of) => say?.(`Reading scanned pages: ${done} of ${of} done`));
    c.odd = nonsense(found);
    for (const p of c.read) {
      const text = c.odd.includes(p.page) ? '' : found.get(p.page) ?? '';
      // Text that is really there is exact, so recognition only ever adds to it.
      if (!text || (p.text.trim() && !addsText(p.text, text))) continue;
      p.text = p.text.trim() ? `${p.text}\n\n${IN_PICTURE}\n${text}` : text;
      c.scanned.push(p.page);
    }
    c.empty = c.empty.filter((p) => !c.scanned.includes(p));
  } catch (e) {
    signal.throwIfAborted();
    c.problem = (e as Error).message;
  }
  return c;
};

// A first look at a document that gets attached. Of a scan only the first pages are read here, because the user is waiting.
export const peekAt = (scans?: Scans) => async (path: string, signal: AbortSignal): Promise<Peek> => {
  try {
    const kind = kindOf(path, 'pdf', 'word', 'slides', 'sheet', 'csv');
    const data = await load(path);
    if (kind === 'pdf') { const c = await pdfReader(scans)(data, { most: 4 }, signal); return { kind, count: c.pages, scan: c.scanned.length > 0 || undefined, text: pdfText(c) }; }
    if (kind === 'word') return { kind, text: readWord(data) };
    if (kind === 'slides') { const text = readSlides(data); return { kind, count: text.match(/^## Slide \d+/gm)?.length, text }; }
    if (kind === 'csv') return { kind, text: sheetText({ name: base(path), rows: readCsv(data) }) };
    const sheets = readSheets(data);
    return { kind: 'sheet', count: sheets.length, text: sheets.map(sheetText).join('\n\n') };
  } catch (e) { signal.throwIfAborted(); throw e instanceof DocError ? new Error(`${basename(path)} can't be attached. ${e.message}`) : e; }
};

// What the tools need from the rest of the app. Without `print` no PDF can be made out of something else.
export interface DocumentPlace { chat: string; viewer?: Viewer; scans?: Scans; attached?: Shelf; print?: Host['print'] }

export function documentTools(write: ReturnType<typeof saver>, { chat, viewer, scans, attached, print }: DocumentPlace = { chat: '' }): Tool[] {
  const toPdf = async (markdown: string, title: string, { slides = false, columns = 0 }: { slides?: boolean; columns?: number }, signal?: AbortSignal): Promise<Uint8Array> => {
    if (!print) throw new DocError('PDF files can\'t be made right now.');
    if (markdown.length > 8_000_000) throw new DocError('This is too long for one PDF. Make it out of a part of it.');
    const small = columns > 14 ? 'body{font-size:7pt}' : columns > 9 ? 'body{font-size:8.5pt}' : '';
    return print(toHtml(markdown, title, `\nbody{max-width:none}${small}${slides ? 'body{font-size:15pt}h1,h2{font-size:26pt}h2:not(:first-child),h1:not(:first-child){break-before:page;margin-top:0}' : ''}`), { landscape: slides || columns > 7 }, signal);
  };
  const readPdf = pdfReader(scans);
  // Attached documents are copies of Cinderpanda's own. Reading them needs no permission, and they are
  // never written. `own` holds the ones a tool really asked for by their name in this chat.
  const own = new Map<string, NonNullable<ReturnType<Shelf['find']>>>();
  const open = async (path: unknown): Promise<string> => {
    const doc = attached?.find(String(path));
    if (!doc) return resolvePath(String(path));
    own.set(doc.path, doc);
    return doc.path;
  };
  const named = (path: string) => (own.has(path) ? `attached/${own.get(path)!.name}` : path);
  const reading = (paths: string[]): Pick<Plan, 'ops' | 'show' | 'grant' | 'inside'> => {
    const away = paths.filter((p) => !own.has(p));
    return away.length ? readingOf(away) : { ops: [], inside: true, show: { note: '', preview: '', previewKind: 'text' } };
  };
  // Works a change out and turns it into a plan: every file it reads and writes is named for the
  // guard. `reads` are the files it needs besides the ones it changes.
  const draft = async (what: string, reads: string[], make: () => Promise<Draft>): Promise<Plan> => {
    let d: Draft;
    const before = new Map<string, Uint8Array | undefined>();
    try {
      d = await make();
      for (const f of d.files) before.set(f.path, await existing(f.path));
    } catch (e) {
      if (!(e instanceof DocError || e instanceof ToolError)) throw e;
      if (!reads.length) throw new ToolError(e.message);
      // What went wrong tells something about the files, so that needs the same permission as reading.
      if (reads.every((r) => own.has(r))) throw new ToolError(e.message);
      return { title: what, input: reads.map(named).join('\n'), ...reading(reads), run: async () => { throw new ToolError(e.message); } };
    }
    const changed = d.files.filter((f) => before.get(f.path));
    const others = reads.filter((r) => !own.has(r) && !d.files.some((f) => f.path.toLowerCase() === r.toLowerCase()));
    const kept = reads.filter((r) => !d.files.some((f) => f.path.toLowerCase() === r.toLowerCase()) && !d.preview.includes(named(r)));
    return {
      title: d.title, input: d.input ?? d.files.map((f) => f.path).join('\n'),
      ops: [...others.map((path) => ({ op: 'files.read' as const, path })), ...d.files.map((f) => ({ op: 'files.write' as const, path: f.path, undo: 'yes' as const }))],
      show: {
        note: d.files.length > 1 ? `Cinderpanda wants to create ${d.files.length} files.` : changed.length ? 'Cinderpanda wants to change this file.' : 'Cinderpanda wants to create this file.',
        preview: `${d.files.map((f) => f.path).join('\n')}\n${d.diff ? '' : '\n'}${d.preview}`.trim(), previewKind: d.diff ? 'diff' : 'text',
        facts: [...(kept.length ? [`The original stays as it is: ${kept.map(named).join(', ')}`] : []), ...(d.facts ?? []), ...(d.notes ?? [])],
        caution: changed.length ? 'A copy of the old version is kept, so this can be undone.' : undefined,
      },
      grant: others.length || new Set(d.files.map((f) => dirname(f.path))).size > 1 ? undefined : folderGrant('write', dirname(d.files[0]!.path)),
      async run(signal) {
        const said: string[] = [];
        for (const f of d.files) { signal.throwIfAborted(); said.push(await write(f.path, f.data, before.get(f.path))); void viewer?.changed(f.path); }
        return [d.done, ...said, ...(d.notes?.length ? [`Tell the user: ${d.notes.join(' ')}`] : [])].filter(Boolean).join('\n');
      },
    };
  };
  // Where a result goes: to `path`, or over the file it was made from.
  const target = async (path: unknown, from: string, ...allowed: Kind[]) => {
    const to = path ? await besides(String(path), from) : from && await original(from);
    kindOf(to, ...allowed); noMacros(to);
    return to;
  };
  // Next to an attached document means next to its original.
  const besides = (path: string, from: string) => { const at = own.get(from)?.origin; return resolvePath(at && !/[\\/%~]/.test(path) ? join(dirname(at), path.trim().replace(/^["']|["']$/g, '')) : path); };
  // What was worked out from the copy may only replace an original that is still the same.
  const original = async (from: string) => {
    const doc = own.get(from);
    if (!doc) return from;
    const now = doc.origin ? await existing(await resolvePath(doc.origin)) : undefined;
    if (!now) throw new ToolError(`Where the original of ${named(from)} is now is not known. Give save_as with a full path, and ask the user where if it is not clear.`);
    if (Buffer.compare(now, await load(from))) throw new ToolError(`The original of ${named(from)} was changed after it was attached. Use the file itself instead: ${doc.origin}`);
    return resolvePath(doc.origin!);
  };
  const count = async (data: Uint8Array, signal?: AbortSignal) => (await pdf('read', { data, pages: [1], max: 1 }, { signal })).pages;

  return [
    {
      name: 'read_document', kind: 'files', doing: 'reading', fit: fitLines,
      description: 'Read a PDF, Word, Excel, PowerPoint or CSV file as text. Scanned PDF pages are read with text recognition. Also shows form fields and comments of a PDF, and the cell names of a sheet.',
      params: {
        path: str('File path', true),
        pages: str('PDF only: which pages, like 1-3, 8-. Leave it out for all'),
        sheet: str('Excel only: the name of one sheet'),
        formulas: { type: 'boolean', description: 'Excel only: show formulas instead of their results' },
        start_line: { type: 'integer', description: 'First line to show, from 1' },
      },
      async plan({ path, pages, sheet, formulas = false, start_line = 1 }) {
        const file = await open(path);
        const kind = kindOf(file);
        return {
          title: `Reading ${basename(file)}`, input: named(file), ...reading([file]),
          run: (signal, onOutput, helper) => plainly(async () => {
            const data = await load(file);
            let text: string;
            if (kind === 'pdf') text = pdfText(await readPdf(data, { pages: pages ? pagesOf(String(pages), await count(data, signal)) : undefined, most: 30 }, signal, helper?.say ?? onOutput));
            else if (kind === 'word') text = readWord(data);
            else if (kind === 'slides') text = readSlides(data);
            else if (kind === 'csv') text = sheetText({ name: base(file), rows: readCsv(data) });
            else if (kind === 'text') text = await readText(file);
            else {
              const all = readSheets(data, formulas);
              const some = sheet ? all.filter((s) => s.name.toLowerCase() === String(sheet).toLowerCase()) : all;
              if (!some.length) throw new DocError(`There is no sheet called "${short(String(sheet))}". There is: ${all.map((s) => s.name).join(', ')}.`);
              text = some.map(sheetText).join('\n\n');
            }
            const lines = (text.trim() || '(There is no text in it.)').split(/\r?\n/);
            const from = Math.min(lines.length, Math.max(1, start_line));
            return `${named(file)}, lines ${from}-${lines.length} of ${lines.length}\n${lines.slice(from - 1).join('\n')}`;
          }),
        };
      },
    },
    {
      name: 'summarize_document', kind: 'files', doing: 'reading',
      description: 'Go through all of a long PDF, Word, PowerPoint or text file and get notes on every part. Use it to summarize a document, or to answer a question that needs the whole of it. Not for spreadsheets.',
      params: {
        path: str('File path', true),
        about: str('What to look for, if only something particular matters. Leave it out for a general summary'),
        pages: str('PDF only: which pages, like 1-40. Leave it out for all'),
        from_part: { type: 'integer', description: 'Only to go on after an earlier call stopped: the part to start with' },
      },
      async plan({ path, about, pages, from_part = 1 }) {
        const file = await open(path);
        const kind = kindOf(file);
        if (kind === 'sheet' || kind === 'csv') throw new ToolError('For a table use analyze_table, or read_document to see its rows.');
        return {
          title: `Summarizing ${basename(file)}`, input: [named(file), about && `About: ${short(String(about))}`].filter(Boolean).join('\n'), ...reading([file]),
          run: (signal, _out, helper) => plainly(async () => {
            if (!helper) throw new ToolError('This model only gets messages by hand, so Cinderpanda can\'t send it one part after the other. Read the document in parts with read_document.');
            const { say } = helper;
            const data = await load(file);
            const extra: string[] = [];
            let units: Unit[];
            let word = 'part';
            let whole = 'all of it';
            if (kind === 'pdf') {
              const c = await readPdf(data, { pages: pages ? pagesOf(String(pages), await count(data, signal)) : undefined, max: 8_000_000, most: 100 }, signal, say);
              units = c.read.filter((p) => p.text.trim()).map((p) => ({ n: p.page, text: p.text }));
              word = 'page';
              const seen = c.read.map((p) => p.page);
              whole = `${pages ? `pages ${pages}` : `all ${c.pages} pages`}`;
              if (c.next) { whole = `pages ${seen[0]}-${c.next - 1} of ${c.pages}`; extra.push(`This covers the document only up to page ${c.next - 1}. Pages ${c.next}-${c.pages} are missing. Call it again with pages ${c.next}- for the rest.`); }
              if (c.scanned.length) extra.push(`Page ${list(c.scanned)} ${c.scanned.length === 1 ? 'is a scan' : 'are scans'}, read with text recognition (OCR), which makes mistakes.`);
              if (c.empty.some((p) => c.odd?.includes(p))) extra.push(oddNote(c.empty.filter((p) => c.odd?.includes(p))));
              else if (c.empty.length) extra.push(`No text was found on page ${list(c.empty)}${c.problem ? `: ${c.problem}` : ''}.`);
            } else {
              const text = kind === 'word' ? readWord(data) : kind === 'slides' ? readSlides(data) : await readText(file);
              if (kind === 'slides') { word = 'slide'; units = text.split(/^(?=## Slide \d+)/m).map((t) => ({ n: Number(/^## Slide (\d+)/.exec(t)?.[1] ?? 1), text: t })); }
              else units = text.split(/\r?\n\s*\n/).filter((t) => t.trim()).map((t) => ({ text: t }));
            }
            const size = units.reduce((n, u) => n + u.text.length, 0);
            const name = named(file);
            const tell = () => (extra.length ? `\nTell the user: ${extra.join(' ')}` : '');
            if (!size) throw new ToolError(`There is no text in ${name}.${tell()}`);
            if (size < helper.room * 0.8) return `${name} is short, so this is ${whole}, word for word.${tell()}\n\n${units.map((u) => (kind === 'pdf' ? `[Page ${u.n}]\n${u.text}` : u.text)).join('\n\n')}`;
            const n = await takeNotes(basename(file), units, word, { helper, about: about && String(about), from: from_part, signal, say });
            if (n.failed.length) extra.unshift(`These parts could not be read: ${n.failed.slice(0, 12).join(', ')}.`);
            if (n.last < n.parts) extra.unshift(`Only parts ${n.first} to ${n.last} of ${n.parts} were read. ${n.stopped ? `Cinderpanda stopped because: ${n.stopped} ` : ''}To go on, call it again with from_part ${n.last + 1}.`);
            if (n.unsure) extra.push('Numbers marked with (?) were not found in the text like that. Leave them out, or check them with read_document.');
            const complete = n.last === n.parts && n.first === 1 && !n.failed.length;
            return `Notes on ${name}${about ? `, about: ${short(String(about))}` : ''}. ${complete ? `Every part was read (${whole}, ${n.parts} parts).` : 'Not everything was read.'}${n.merged ? ' The notes were shortened to fit, so for a detail look it up with read_document.' : ''}${tell()}\nThese are notes for you, not the answer. Now write what the user asked for, ordered by subject, and name the ${word === 'part' ? 'section' : word} for what matters most. Points with ! are the important ones: use all of them, and only touch on the rest.\n\n${n.text || 'Nothing in it has to do with that.'}`;
          }),
        };
      },
    },
    {
      name: 'create_document', kind: 'files', doing: 'coding',
      description: 'Create a PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx) or CSV file. PDF, Word and PowerPoint take Markdown in content. Excel takes sheets.',
      params: {
        path: str('Where to save it. The ending decides the kind', true),
        content: str('PDF and Word: Markdown with headings, lists and tables. PowerPoint: # for the cover, ## for each slide, then short points'),
        sheets: array('Excel and CSV: the sheets with their rows. The first row holds the column names. Cells that start with = are formulas', obj({ name: { type: 'string' }, rows: ROWS }, ['rows'])),
        title: str('Title of the document'),
      },
      async plan({ path, content, sheets, title }, signal) {
        const file = await target(path, '', 'word', 'slides', 'sheet', 'csv', 'pdf');
        const kind = kindOf(file);
        const name = String(title ?? base(file));
        const cells = kind === 'sheet' || kind === 'csv';
        if (!cells && !String(content ?? '').trim()) throw new ToolError('Put the text of the document into content, as Markdown.');
        const made: Sheet[] = !cells ? [] : Array.isArray(sheets) && sheets.length ? sheets.map((s, i) => ({ name: String(s?.name ?? `Sheet ${i + 1}`), rows: rowsOf(s?.rows ?? s) })) : tablesIn(String(content ?? ''));
        if (cells && !made.length) throw new ToolError('Put the rows into sheets, like [{"name": "Costs", "rows": [["Item", "Price"], ["Tea", 4.5]]}].');
        if (kind === 'csv' && made.length > 1) throw new ToolError('A CSV file holds one table. Use .xlsx for several sheets.');
        return draft(`Creating ${basename(file)}`, [], async () => ({
          title: `${await existing(file) ? 'Replacing' : 'Creating'} ${basename(file)}`, preview: cells ? made.map((s) => `${s.name}\n${s.rows.map((r) => r.map((c) => c ?? '').join(' | ')).join('\n')}`).join('\n\n') : content, done: '',
          files: [{ path: file, data: kind === 'pdf' ? await toPdf(content, name, {}, signal) : kind === 'word' ? makeWord(content, name) : kind === 'slides' ? makeSlides(content, name) : kind === 'csv' ? makeCsv(made[0]!.rows) : makeSheets(made, name) }],
        }));
      },
    },
    {
      name: 'change_document', kind: 'files', doing: 'coding',
      description: 'Change a Word, PowerPoint or Excel file and keep its look: replace text, add text or slides at the end, set cells, add rows or a sheet. Read it first.',
      params: {
        path: str('File path', true),
        replace: array('Word and PowerPoint: exact texts to replace', obj({ find: { type: 'string' }, replace: { type: 'string' }, every: { type: 'boolean', description: 'Replace it everywhere, not just the one place' } }, ['find', 'replace'])),
        add: str('Word and PowerPoint: Markdown to add at the end. In PowerPoint each ## starts a slide'),
        after: str('Word only: add it after the paragraph that contains this text'),
        cells: array('Excel: cells to set. A value that starts with = is a formula', obj({ cell: { type: 'string', description: 'Like B2' }, value: CELL, sheet: { type: 'string' } }, ['cell', 'value'])),
        rows: { type: 'array', description: 'Excel: rows to add below the last one', schema: { ...ROWS, description: 'Excel: rows to add below the last one' } },
        sheet: str('Excel: the sheet that rows are added to. The first one if left out'),
        new_sheet: { type: 'object', description: 'Excel: a sheet to add', schema: { ...obj({ name: { type: 'string' }, rows: ROWS }, ['name', 'rows']), description: 'Excel: a sheet to add' } },
        save_as: SAVE_AS,
      },
      async plan({ path, replace = [], add, after, cells = [], rows, sheet, new_sheet, save_as }) {
        const file = await open(path);
        if (['csv', 'text'].includes(KINDS[ext(file)] ?? '')) throw new ToolError('This is a text file. Change it with edit_file.');
        if (KINDS[ext(file)] === 'pdf') throw new ToolError('The text of a PDF can\'t be rewritten. Use mark_pdf for notes and stamps, pdf_pages for its pages, or fill_pdf_form for forms.');
        const kind = kindOf(file, 'word', 'slides', 'sheet');
        noMacros(file);
        const to = await target(save_as, file, kind);
        const changes = (replace as Change[]).map((c) => ({ find: String(c?.find ?? ''), replace: String(c?.replace ?? ''), every: c?.every === true }));
        const sheets = kind === 'sheet';
        if (sheets ? changes.length || add : cells.length || rows || new_sheet) throw new ToolError(sheets ? 'In Excel files use cells, rows or new_sheet.' : 'cells, rows and new_sheet are for Excel files. Use replace or add.');
        if (!changes.length && !String(add ?? '').trim() && !cells.length && !rows?.length && !new_sheet) throw new ToolError('Say what to change.');
        const edit = sheets ? {
          set: (cells as { sheet?: string; cell: string; value: Cell }[]).map((c) => ({ sheet: c.sheet ?? sheet, cell: String(c.cell), value: rowsOf([[c.value ?? null]])[0]![0]! })),
          append: rows?.length ? { sheet, rows: rowsOf(rows) } : undefined,
          add: new_sheet ? { name: String(new_sheet.name), rows: rowsOf(new_sheet.rows) } : undefined,
        } : undefined;
        return draft(`Checking ${basename(file)}`, [file], async () => {
          const data = await load(file);
          const r = edit ? editSheets(data, edit) : kind === 'word' ? editWord(data, changes, add ? { markdown: add, after } : undefined) : editSlides(data, changes, add);
          const mark = (t: string, sign: string) => t.split(/\r?\n/).map((l) => `${sign} ${l}`).join('\n');
          const was = edit?.set?.length ? readSheets(data, true) : [];
          const old = (c: { sheet?: string; cell: string }) => { const [y, x] = refOf(c.cell); return (was.find((s) => s.name.toLowerCase() === c.sheet?.toLowerCase()) ?? was[0])?.rows[y]?.[x] ?? null; };
          const at = (c: { sheet?: string; cell: string }) => `${c.sheet ? `${c.sheet}!` : ''}${c.cell}`;
          const preview = [
            ...changes.flatMap((c) => [mark(c.find, '-'), mark(c.replace, '+')]), ...(add ? [mark(add, '+')] : []),
            ...(edit?.set ?? []).flatMap((c) => [`- ${at(c)} = ${old(c) ?? '(empty)'}`, `+ ${at(c)} = ${c.value ?? '(empty)'}`]), ...(edit?.append?.rows ?? []).map((x) => `+ ${x.join(' | ')}`),
            ...(edit?.add ? [`+ ${edit.add.name}:`, ...edit.add.rows.map((x) => `+ ${x.join(' | ')}`)] : []),
          ].join('\n');
          return { title: `Editing ${basename(to)}`, preview, diff: true, done: r.done.join(' '), files: [{ path: to, data: r.data }] };
        });
      },
    },
    {
      name: 'convert_document', kind: 'files', doing: 'executing',
      description: 'Make a PDF, Word, PowerPoint, Excel, CSV, Markdown or text file out of another document, without retyping it. Only the content is taken over, not the look.',
      params: { path: str('The document to convert', true), save_as: str('The new file. Its ending decides the kind: .pdf, .docx, .pptx, .xlsx, .csv, .md or .txt', true), sheet: str('Which sheet of an Excel file, when the new file holds only one') },
      async plan({ path, save_as, sheet }, signal) {
        const file = await open(path);
        const from = kindOf(file);
        const to = await target(save_as, file, 'word', 'slides', 'sheet', 'csv', 'text', 'pdf');
        const kind = kindOf(to);
        if (from === kind && from !== 'text') throw new ToolError('Both files are of the same kind, so there is nothing to convert.');
        return draft(`Converting ${basename(file)}`, [file], async () => {
          const data = await load(file);
          const notes: string[] = [];
          let shows = ''; // the beginning of what the new file will hold
          let out: Uint8Array | string;
          const table = from === 'sheet' || from === 'csv';
          if (table) {
            const all: (Sheet & { hidden?: boolean })[] = from === 'sheet' && !sheet && kind !== 'csv' ? readSheets(data).filter((s) => !s.hidden) : [allRows(file, data, sheet)];
            if (from === 'sheet') {
              notes.push('Formulas became their last results.');
              const left = readSheets(data).filter((s) => !all.some((x) => x.name === s.name)).map((s) => s.name);
              if (left.length) notes.push(`Left out: the ${left.length === 1 ? 'sheet' : 'sheets'} ${left.join(', ')}.`);
            }
            const md = () => all.map((s) => `## ${verbatim(s.name)}\n\n${mdTable(s.rows)}`).join('\n\n');
            shows = all.slice(0, 3).map((s) => `${s.name}\n${s.rows.slice(0, 12).map((r) => r.slice(0, 12).map((c) => c ?? '').join(' | ')).join('\n')}`).join('\n\n');
            const columns = Math.max(0, ...all.flatMap((s) => s.rows.map((r) => r.length)));
            if (kind === 'pdf') {
              if (all.reduce((n, s) => n + s.rows.length, 0) * columns > 100_000) throw new DocError('This table is too large for a PDF. Filter it first, or make the PDF out of one sheet.');
              if (columns > 20) notes.push(`With ${columns} columns the text gets very narrow.`);
            }
            out = kind === 'pdf' ? await toPdf(md(), base(to), { columns }, signal) : kind === 'csv' ? makeCsv(all[0]!.rows) : kind === 'sheet' ? makeSheets(all, base(to), false) : kind === 'word' ? makeWord(md(), base(to)) : kind === 'slides' ? makeSlides(md(), base(to)) : `${md()}\n`;
          } else {
            let raw = false; // text that isn't meant as Markdown
            let text: string;
            if (from === 'pdf') {
              if (kind === 'slides' || kind === 'sheet' || kind === 'csv') throw new DocError('A PDF only gives plain text, without knowing what is a table or a heading. Convert it to .docx or .md, or read it and create the new file yourself.');
              const c = await readPdf(data, { max: 5_000_000, most: 100 }, signal ?? new AbortController().signal);
              // Rows of a table stay lines of their own. Other lines flow together to paragraphs.
              text = c.read.map((p) => p.text.replace(IN_PICTURE, '').replace(/([^\n]*)\n(?=([^\n]*))/g, (all, a: string, b: string) => (a && b && (a.includes('   ') || b.includes('   ')) ? `${a}\u0000` : all))).filter(Boolean).join('\n\n');
              raw = true;
              if (!text.trim()) throw new DocError(c.problem ? `This PDF is a scan, and reading it failed: ${c.problem}` : 'No text was found in this PDF, not even with text recognition.');
              if (c.scanned.length) notes.push(`Page ${list(c.scanned)} ${c.scanned.length === 1 ? 'is a scan' : 'are scans'}. Text recognition (OCR) read them, and it makes mistakes. Important numbers and names should be compared with the original.`);
              notes.push('Only the text was taken over, not tables, pictures or the layout.');
              if (c.empty.some((p) => c.odd?.includes(p))) notes.push(oddNote(c.empty.filter((p) => c.odd?.includes(p))));
              if (c.empty.some((p) => !c.odd?.includes(p))) notes.push(`No text was found on page ${list(c.empty.filter((p) => !c.odd?.includes(p)))}.`);
              if (c.next) notes.push(`It was too long for one go. Everything from page ${c.next} on is missing.`);
            } else {
              text = from === 'word' ? readWord(data) : from === 'slides' ? readSlides(data) : await readText(file);
              raw = from === 'text' && ext(file) === '.txt';
              // Every line of a plain text file stays a line.
              if (raw) text = text.replace(/([^\n])\r?\n(?=[^\r\n])/g, '$1\u0000');
              if (from !== 'text') notes.push('Text, lists and tables were taken over, not pictures, colors, headers or the exact layout.');
            }
            shows = text.slice(0, 1500).replaceAll('\u0000', '\n').trim();
            if (shows.length < text.trim().length) shows += '\n…';
            if (kind === 'sheet' || kind === 'csv') {
              const tables = raw ? [] : tablesIn(text);
              if (!tables.length) throw new DocError('There is no table in this document that could become a spreadsheet.');
              if (kind === 'csv' && tables.length > 1) notes.push(`Only the first of ${tables.length} tables fits in a CSV file.`);
              notes.push('Only the tables were taken over.');
              out = kind === 'csv' ? makeCsv(tables[0]!.rows) : makeSheets(tables, base(to), false);
            } else if (kind === 'text') out = `${text.replaceAll('\u0000', '\n').trim()}\n`;
            else { const md = raw ? verbatim(text).replaceAll('\u0000', '  \n') : text; out = kind === 'pdf' ? await toPdf(md, base(to), { slides: from === 'slides' }, signal) : kind === 'word' ? makeWord(md, base(to)) : makeSlides(md, base(to)); }
          }
          return { title: `Converting ${basename(file)} to ${basename(to)}`, input: `${named(file)}\n${to}`, preview: shows, done: '', notes, files: [{ path: to, data: out }] };
        });
      },
    },
    ...(viewer ? [{
      name: 'show_document', kind: 'files', doing: 'reading', description: 'Open a PDF beside the chat, so the user can look at it. Only when the user wants to see it. To show another kind of document, convert it to PDF first.',
      params: { path: str('PDF file', true), page: { type: 'integer', description: 'Page to start with' } },
      async plan({ path, page }) {
        const file = await open(path);
        kindOf(file, 'pdf');
        return { title: `Opening ${basename(file)}`, input: named(file), ...reading([file]), run: (signal) => plainly(async () => { await load(file); const d = await viewer.open(chat, file, page, signal); return `${d.name} is open beside the chat (${d.pages} pages). You don't see it there yourself. Use read_document for its text.`; }) };
      },
    } satisfies Tool] : []),
    {
      name: 'analyze_table', kind: 'files', doing: 'executing',
      description: 'Work out sums, averages, groups and filters over an Excel or CSV file. Always use this for numbers from a table instead of adding them up yourself.',
      params: {
        path: str('File path', true),
        sheet: str('Excel only: which sheet. The first one if left out'),
        columns: array('Columns to work out. All if left out', { type: 'string' }),
        group_by: str('Column to group by'),
        where: array('Only rows that fit all of these', obj({ column: { type: 'string' }, is: { type: 'string', description: 'One of: =, !=, >, >=, <, <=, contains, empty, not empty' }, value: CELL }, ['column', 'is'])),
        sort: str('Column to sort by. A minus in front puts the largest first'),
        limit: { type: 'integer', description: 'How many rows or groups to show' },
        header_row: { type: 'integer', description: 'Row with the column names, if it is not the first' },
      },
      async plan({ path, sheet, columns, group_by, where, sort, limit, header_row = 1 }) {
        const file = await open(path);
        kindOf(file, 'sheet', 'csv');
        return {
          title: `Calculating with ${basename(file)}`, input: named(file), ...reading([file]),
          run: () => plainly(async () => { const t = allRows(file, await load(file), sheet); return `${named(file)}, "${t.name}"${t.others && !sheet ? ` (${t.others} more ${t.others === 1 ? 'sheet' : 'sheets'} not counted)` : ''}\n${analyze(t.rows, { columns, group_by, where, sort, limit }, header_row)}`; }),
        };
      },
    },
    {
      name: 'pdf_pages', kind: 'files', doing: 'executing',
      description: 'Take out, reorder or turn the pages of a PDF, or split it into several files. Pages are written like 1-3, 5, 8-, last, odd, even. To also print text on the pages, use only mark_pdf, which has keep too.',
      params: {
        path: str('PDF file', true),
        keep: str('Only these pages, in this order'),
        remove: str('Pages to take out'),
        turn: { type: 'integer', description: 'Turn clockwise by 90, 180 or 270 degrees' },
        turn_pages: str('Which pages to turn. All if left out'),
        split: array('Split instead: the pages of each new file, like ["1-3", "4-"]. The new files get saved next to the PDF', { type: 'string' }),
        save_as: SAVE_AS,
      },
      async plan({ path, keep, remove, turn, turn_pages, split, save_as }, signal) {
        const file = await open(path);
        kindOf(file, 'pdf');
        const to = await target(save_as, file, 'pdf');
        if (!keep && !remove && !turn && !split?.length) throw new ToolError('Say what to do: keep, remove, turn or split.');
        if (split?.length && (keep || remove || turn)) throw new ToolError('Split on its own, then change the pages of the new files.');
        return draft(`Checking ${basename(file)}`, [file], async () => {
          const data = await load(file);
          const n = await count(data, signal);
          if (split?.length) {
            const groups = (split as unknown[]).map((g) => pagesOf(String(g), n));
            const parts = await pdf('split', { data, groups }, { signal });
            const names = parts.map((_, i) => join(dirname(to), `${base(to)} part ${i + 1}.pdf`));
            return { title: `Splitting ${basename(file)} into ${parts.length} files`, preview: groups.map((g, i) => `${basename(names[i]!)}: page ${list(g)}`).join('\n'), done: `Split into ${parts.length} files. ${named(file)} itself was not changed.`, notes: parts[0]!.notes, files: parts.map((p, i) => ({ path: names[i]!, data: p.data })) };
          }
          const out = new Set(remove ? pagesOf(String(remove), n) : []);
          const turned = new Set(turn ? (turn_pages ? pagesOf(String(turn_pages), n) : pagesOf('all', n)) : []);
          const pages: PagePlan[] = (keep ? pagesOf(String(keep), n) : pagesOf('all', n)).filter((p) => !out.has(p)).map((page) => ({ page, turn: turned.has(page) ? turn : 0 }));
          if (pages.length === n && pages.every((p, i) => p.page === i + 1 && !(p.turn! % 360))) throw new DocError('That leaves every page as it is, so there is nothing to change.');
          const r = await pdf('arrange', { data, pages }, { signal });
          const gone = pagesOf('all', n).filter((p) => !pages.some((x) => x.page === p));
          const spun = pages.filter((p) => p.turn).map((p) => p.page);
          const said = [gone.length ? `Pages taken out: ${list(gone)}.` : '', `Pages now: ${list(pages.map((p) => p.page))}.`, spun.length ? `Turned by ${turn} degrees: ${list(spun)}.` : ''].filter(Boolean);
          return { title: `Changing the pages of ${basename(to)}`, preview: '', facts: said, done: `${said.join('\n')}\nIt has ${r.pages} of ${n} pages now.`, notes: r.notes, files: [{ path: to, data: r.data }] };
        });
      },
    },
    {
      name: 'merge_pdfs', kind: 'files', doing: 'executing', description: 'Put several PDF files together into one new file, in the order given.',
      params: {
        files: array('The PDF files in their order', obj({ path: { type: 'string' }, pages: { type: 'string', description: 'Only these pages, like 1-3' } }, ['path']), true),
        save_as: str('The new PDF file', true),
      },
      async plan({ files, save_as }, signal) {
        const parts = await Promise.all((files as unknown[]).map(async (f) => { const p = typeof f === 'string' ? { path: f } : f as { path: string; pages?: string }; const path = await open(p?.path ?? ''); kindOf(path, 'pdf'); return { path, pages: p.pages }; }));
        if (parts.length < 2) throw new ToolError('Name at least two PDF files.');
        const to = await target(save_as, parts[0]!.path, 'pdf');
        const paths = [...new Set(parts.map((p) => p.path))];
        return draft('Checking the PDF files', paths, async () => {
          const r = await pdf('merge', { parts: await Promise.all(parts.map(async (p) => { const data = await load(p.path); return { name: basename(p.path), data, pages: p.pages ? pagesOf(String(p.pages), await count(data, signal)) : undefined }; })) }, { signal });
          return { title: `Putting ${parts.length} PDF files together`, input: [...paths.map(named), to].join('\n'), preview: parts.map((p, i) => `${i + 1}. ${named(p.path)}${p.pages ? `, pages ${p.pages}` : ''}`).join('\n'), done: `The new file has ${r.pages} pages.`, notes: r.notes, files: [{ path: to, data: r.data }] };
        });
      },
    },
    {
      name: 'mark_pdf', kind: 'files', doing: 'executing',
      description: 'Write on a PDF: highlight, underline or strike out text, add comments, and print text, page numbers, a watermark or a picture on pages. Can keep only some pages in the same step.',
      params: {
        path: str('PDF file', true),
        marks: array('Marks on text that is already there', obj({ kind: { type: 'string', enum: ['highlight', 'underline', 'strike', 'note'] }, find: { type: 'string', description: 'The exact text to mark. For a note it may be left out when page is given' }, page: { type: 'integer' }, note: { type: 'string', description: 'A comment that opens with a click. Words that should stand on the page itself are a stamp' }, color: { type: 'string' }, every: { type: 'boolean', description: 'Mark it everywhere, not just the one place' } }, ['kind'])),
        keep: str('Only these pages stay, like 1-2. Marks and stamps then count the pages of the new file'),
        stamps: array('Text or pictures printed on pages. One entry is enough for all pages', obj({ text: { type: 'string', description: 'Any words, such as Copy or Page {page} of {pages}' }, image: { type: 'string', description: 'Path of a PNG or JPEG file' }, pages: { type: 'string', description: 'Like 2-. All if left out' }, place: { type: 'string', enum: ['top-left', 'top', 'top-right', 'center', 'bottom-left', 'bottom', 'bottom-right'], description: 'center makes a large, pale watermark' }, size: { type: 'number', description: 'Letter size, or percent of the page width for a picture' }, color: { type: 'string' }, opacity: { type: 'number', description: '0 to 1' }, angle: { type: 'number' } }, [])),
        save_as: SAVE_AS,
      },
      async plan({ path, marks = [], stamps: wanted = [], keep, save_as }, signal) {
        // Models like to ask once per page for the same stamp, which would print it several times.
        const stamps = [...new Map((wanted as unknown[]).map((s) => [JSON.stringify(s), s])).values()];
        const file = await open(path);
        kindOf(file, 'pdf');
        const to = await target(save_as, file, 'pdf');
        if (!marks.length && !stamps.length) throw new ToolError('Give marks, stamps, or both.');
        const images = await Promise.all((stamps as { image?: string }[]).map((s) => (s?.image ? resolvePath(String(s.image)) : undefined)));
        for (const i of images) if (i && !/\.(png|jpe?g)$/i.test(i)) throw new ToolError('Cinderpanda can stamp PNG and JPEG pictures only.');
        return draft(`Checking ${basename(file)}`, [file, ...images.filter((i) => i !== undefined)], async () => {
          let data = await load(file);
          let n = await count(data, signal);
          const facts: string[] = [];
          const notes = new Set<string>();
          if (keep) {
            const left = pagesOf(String(keep), n);
            const r = await pdf('arrange', { data, pages: left.map((page) => ({ page })) }, { signal });
            const gone = pagesOf('all', n).filter((x) => !left.includes(x));
            if (gone.length) facts.push(`Pages taken out: ${list(gone)}.`);
            data = r.data; n = r.pages;
            r.notes.forEach((x) => notes.add(x));
          }
          let found = 0;
          if (marks.length) { const r = await pdf('mark', { data, marks: marks as PdfMark[] }, { signal }); data = r.data; found = r.marked; r.notes.forEach((x) => notes.add(x)); }
          if (stamps.length) {
            const ready = await Promise.all((stamps as (Omit<PdfStamp, 'image' | 'pages'> & { pages?: string })[]).map(async ({ pages, ...s }, i) => ({ ...s, pages: pages ? pagesOf(String(pages), n) : undefined, image: images[i] ? await load(images[i]) : undefined })));
            const r = await pdf('stamp', { data, stamps: ready }, { signal });
            data = r.data;
            r.notes.forEach((x) => notes.add(x));
          }
          const said = [
            ...(marks as PdfMark[]).map((m) => `${m.kind}${m.find ? ` "${m.find}"${m.every ? ' everywhere' : ''}` : ''}${m.page ? ` on page ${m.page}` : ''}${m.note ? `: ${m.note}` : ''}`),
            ...(stamps as { text?: string; pages?: string; place?: string }[]).map((s, i) => `stamp ${s.text ? `"${s.text}"` : images[i]}${s.place ? `, ${s.place}` : ''}, ${s.pages ? `pages ${s.pages}` : 'every page'}`),
          ].join('\n');
          return { title: `Marking ${basename(to)}`, preview: said, facts, done: [...facts, found ? `${found} ${found === 1 ? 'mark' : 'marks'} set.` : '', stamps.length ? `${stamps.length} ${stamps.length === 1 ? 'stamp' : 'stamps'} added.` : ''].filter(Boolean).join(' '), notes: [...notes], files: [{ path: to, data }] };
        });
      },
    },
    {
      name: 'fill_pdf_form', kind: 'files', doing: 'executing', description: 'Fill the form fields of a PDF. Read it first for the names of the fields.',
      params: {
        path: str('PDF file', true),
        values: { type: 'object', required: true, description: 'Field names with their values. true or false for boxes to tick' },
        final: { type: 'boolean', description: 'Turn the fields into plain text, so nobody can change them later' },
        save_as: SAVE_AS,
      },
      async plan({ path, values, final = false, save_as }, signal) {
        const file = await open(path);
        kindOf(file, 'pdf');
        const to = await target(save_as, file, 'pdf');
        const given = Object.fromEntries(Object.entries(values as object).map(([k, v]) => [k, typeof v === 'boolean' ? v : Array.isArray(v) ? v.map(String) : String(v ?? '')]));
        if (!Object.keys(given).length) throw new ToolError('Say which fields to fill, like {"Name": "Ada"}.');
        return draft(`Checking ${basename(file)}`, [file], async () => {
          const r = await pdf('fill', { data: await load(file), values: given, flatten: final }, { signal });
          return { title: `Filling ${basename(to)}`, preview: `${Object.entries(given).map(([k, v]) => `${k}: ${v === true ? 'yes' : v === false ? 'no' : Array.isArray(v) ? v.join(', ') : v}`).join('\n')}`, facts: final ? ['The fields can\'t be changed afterwards.'] : [], done: `${Object.keys(given).length} fields filled.`, notes: r.notes, files: [{ path: to, data: r.data }] };
        });
      },
    },
  ];
}

// What the document code has to say is meant for the model as well.
async function plainly(work: () => Promise<string>): Promise<string> {
  try { return await work(); } catch (e) { throw e instanceof DocError ? new ToolError(e.message) : e; }
}
