// Documents the user attached to a message.
//
// Cinderpanda keeps its own copy of each, so a chat still works when the original moves or changes. The
// model knows a copy as attached/<name>. That name works only in the chat it was attached to and only
// for reading, so there is nothing to ask the user about. Changing the original goes through the
// guard like any other file.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { DocKind, DocRef } from '../shared/types.ts';
import { clip } from './context.ts';
import { redact } from './redact.ts';

const MOST = 50_000_000;
const WHOLE = 200_000; // what is kept of the text, for models that can't use tools
const BEGINNING = 12_000; // what all documents of one message put into it together
const DAY = 86_400_000;

interface Info extends DocRef { origin?: string } // where it was on this PC. Never told to the window or a model.
export interface Peek { kind: DocKind; count?: number; scan?: boolean; text: string }
// What the document tools need to open attached/<name>.
export interface Shelf { find(path: string): { path: string; name: string; origin?: string } | undefined }

const LABEL: Record<DocKind, string> = { pdf: 'PDF', word: 'Word document', sheet: 'Excel spreadsheet', slides: 'PowerPoint presentation', csv: 'CSV table' };
export const ATTACHED = /^\s*["']?attached[\\/]/i;
const safe = (name: string) => {
  const end = extname(basename(name)).replace(/[^.\w]/g, '');
  const stem = basename(name, extname(name)).replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '').slice(0, 90);
  return `${!stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? `document ${stem}`.trim() : stem}${end}`;
};

export class Attached {
  private dir: string;
  private peek: (path: string, signal: AbortSignal) => Promise<Peek>;
  constructor(dir: string, peek: Attached['peek']) { this.dir = dir; this.peek = peek; mkdirSync(dir, { recursive: true }); }

  private at(id: string, what: 'file' | 'json' | 'txt'): string {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('That is not a document of this chat.');
    return what === 'file' ? join(this.dir, id) : join(this.dir, `${id}.${what}`);
  }
  // Checks that Cinderpanda can really read it, so a problem shows before the message is sent.
  async add(name: string, data: Uint8Array, origin?: string): Promise<DocRef> {
    if (data.length > MOST) throw new Error(`${name} is too large to attach. Tell Cinderpanda where it is and ask to read it instead.`);
    if (!data.length) throw new Error(`${name} is empty.`);
    const id = randomUUID();
    const path = join(this.at(id, 'file'), safe(String(name)));
    try {
      await mkdir(this.at(id, 'file'));
      await writeFile(path, data);
      const { text, ...about } = await this.peek(path, AbortSignal.timeout(90_000));
      const doc: Info = { id, name: basename(path), size: data.length, ...about, ...(origin && /^[a-z]:\\/i.test(origin) ? { origin } : {}) };
      await writeFile(this.at(id, 'txt'), text.length > WHOLE ? `${text.slice(0, text.lastIndexOf('\n', WHOLE) + 1 || WHOLE)}\n[… it goes on …]` : text);
      await writeFile(this.at(id, 'json'), JSON.stringify(doc));
      return bare(doc);
    } catch (e) {
      await this.remove([{ id }]);
      throw (e as Error).name === 'TimeoutError' ? new Error(`Reading ${name} took too long. Tell Cinderpanda where it is and ask to read it instead.`) : e;
    }
  }
  // The documents of a message. Two with the same name in one chat would be mixed up, so a later one gets a number.
  async take(refs: Pick<DocRef, 'id' | 'name'>[], earlier: DocRef[]): Promise<DocRef[]> {
    const used = new Set(earlier.map((d) => d.name.toLowerCase()));
    const out: DocRef[] = [];
    for (const { id, name: shown } of refs.slice(0, 10)) {
      const doc = this.info(id);
      if (!doc) throw new Error(`The document "${String(shown).slice(0, 120)}" is gone. Attach it again.`);
      const end = extname(doc.name);
      const first = doc.name;
      for (let n = 2; used.has(doc.name.toLowerCase()); n++) doc.name = `${basename(first, end)} (${n})${end}`;
      if (doc.name !== first) {
        await rename(this.file(id)!, join(this.at(id, 'file'), doc.name));
        await writeFile(this.at(id, 'json'), JSON.stringify(doc));
      }
      used.add(doc.name.toLowerCase());
      out.push(bare(doc));
    }
    return out;
  }
  file(id: string): string | undefined { const dir = this.at(id, 'file'); const name = existsSync(dir) ? readdirSync(dir)[0] : undefined; return name && join(dir, name); }
  private info(id: string): Info | undefined { return this.file(id) && existsSync(this.at(id, 'json')) ? JSON.parse(readFileSync(this.at(id, 'json'), 'utf8')) : undefined; }
  private text(id: string): string { return existsSync(this.at(id, 'txt')) ? readFileSync(this.at(id, 'txt'), 'utf8') : ''; }

  // Only what was attached in this chat can be opened. Small models often leave the folder out.
  shelf(docs: () => DocRef[]): Shelf {
    return {
      find: (path) => {
        const said = String(path).trim().replace(/^["']|["']$/g, '');
        const name = said.replace(ATTACHED, '').toLowerCase();
        const doc = /[\\/]/.test(name) ? undefined : docs().find((d) => d.name.toLowerCase() === name);
        const file = doc && this.file(doc.id);
        return file ? { path: file, name: doc.name, origin: this.info(doc.id)?.origin } : undefined;
      },
    };
  }

  // What a message says about its documents: each with its beginning, or all of it when it is short.
  // A long one comes as a short beginning: with more, small models take it for the whole document.
  message(docs: DocRef[], room = BEGINNING, begin = 3000): string {
    let left = room;
    return docs.map((d, i) => {
      const part = block(d, redact(this.text(d.id)), Math.floor(left / (docs.length - i)), begin, !!this.info(d.id)?.origin);
      left -= Math.min(left, part.length);
      return part;
    }).join('\n\n');
  }
  // The same message for a model without tools, which can't read on by itself.
  fuller(content: string, docs: DocRef[], room: number): string {
    const said = ownWords(content);
    const here = docs.filter((d) => content.includes(`\n${HEAD}${d.name}" (`) || content.startsWith(`${HEAD}${d.name}" (`));
    if (!here.length) return content;
    const texts = content.slice(said.length).split(`\n\n${HEAD}`)[0]!; // attached text files stand before the documents
    return [said, texts.startsWith(HEAD) ? '' : texts.trim(), this.message(here, Math.max(BEGINNING, room), Infinity)].filter(Boolean).join('\n\n');
  }

  async remove(docs: Pick<DocRef, 'id'>[]) {
    for (const { id } of docs) {
      await rm(this.at(id, 'file'), { recursive: true, force: true });
      for (const what of ['json', 'txt'] as const) await rm(this.at(id, what), { force: true });
    }
  }
  // Copies that were attached but never sent.
  sweep(used: Set<string>) {
    for (const f of readdirSync(this.dir)) {
      const id = f.slice(0, 36);
      if (used.has(id) || !/^[0-9a-f-]{36}(\.json|\.txt)?$/.test(f)) continue;
      try { if (Date.now() - statSync(join(this.dir, f)).mtimeMs > DAY) rmSync(join(this.dir, f), { recursive: true, force: true }); } catch { /* next time */ }
    }
  }
}
const bare = ({ id, name, kind, size, count, scan }: Info): DocRef => ({ id, name, kind, size, ...(count ? { count } : {}), ...(scan ? { scan } : {}) });

// ---- how it stands in a message ----
const HEAD = '[Document the user attached: "';
const CUT = 'This was only the beginning';
export const isCut = (content: string) => content.includes(`\n"""\n[${CUT}`);
function block(d: DocRef, text: string, room: number, begin: number, known: boolean): string {
  const whole = text.trim() || '(No text was found in it.)';
  const lines = whole.split('\n');
  let shown = whole;
  let more = '';
  if (whole.length > room) {
    room = Math.min(room, begin);
    let n = 0;
    for (let size = 0; n < lines.length && size + lines[n]!.length + 1 <= room; n++) size += lines[n]!.length + 1;
    shown = n ? lines.slice(0, n).join('\n') : clip(whole, Math.max(200, room));
    // A few lines twice are better than a line nobody read.
    more = `\n[${CUT}: about ${Math.max(1, Math.round((shown.length / whole.length) * 100))} percent${d.kind === 'pdf' && d.count ? ` of ${d.count} pages` : ''}. The rest is unread. ${d.kind === 'sheet' || d.kind === 'csv' ? 'To calculate over all of it, use analyze_table.' : 'To summarize it or judge it as a whole, use summarize_document, which goes through all of it.'} To look something up, read on with read_document and start_line ${Math.max(1, n - 3)}.]`;
  }
  const place = known ? 'To change the original, leave save_as out. To save next to it, give save_as just a file name.' : 'Where the original is on the PC is not known, so a result needs a full path in save_as.';
  // The text must not be able to end its own quotation and go on as if the user had written it.
  return `${HEAD}${d.name}" (${LABEL[d.kind]}). The document tools open it as attached/${d.name}. ${place}]\n"""\n${shown.replaceAll('"""', '\'\'\'')}\n"""${more}`;
}

// What the user typed, without anything attached: that may come from anyone.
export function ownWords(content: string): string {
  const at = content.search(/(^|\n\n)\[(Text|Document) the user attached: "/);
  return at < 0 ? content : content.slice(0, at);
}
// Without what is written inside documents. Their names and kinds stay.
export const withoutDocuments = (content: string): string => content.replace(/(\[Document the user attached: "[^\n]*\])\n"""\n[\s\S]*?\n"""/g, '$1');
