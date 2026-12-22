// Pictures in a chat: where they are kept, and what a model gets of them.
//
// A model that can see gets the picture itself. Any other model gets only the text that Windows'
// own text reader (OCR) finds in it, and is told so in plain words, because text is not the same
// as seeing. Everything here happens on this PC.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ImageRef } from '../shared/types.ts';
import { worthCombining, type Sheet } from '../shared/sheet.ts';
import { clip, type Entry } from './context.ts';
import { recognize } from './ocr.ts';
import { redact } from './redact.ts';
import { ToolError } from './tools/types.ts';

const MAX_BYTES = 20_000_000;
const NEWEST = 3; // pictures take a lot of a model's room, so only the newest stay attached
const OCR_CHARS = 6000;

// How a model source takes pictures. hand: the user attaches them on the website.
export type Sight = 'see' | 'text' | 'hand';
export interface Shown { entries: Entry[]; seen: ImageRef[]; read: { image: ImageRef; text: string }[] }

export class Images {
  private dir: string;
  private ocr: (file: string) => Promise<string>;
  private reading = new Map<string, Promise<string>>();
  private draw?: (pictures: Uint8Array[], sheet: Sheet) => Promise<Uint8Array>;
  private sheets = new Map<string, Promise<string>>(); // the newest combined pictures, by what is in them
  constructor(dir: string, ocr = readText, draw?: Images['draw']) {
    this.dir = dir; this.ocr = ocr; this.draw = draw; mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) if (f.includes('.temp.')) rmSync(join(dir, f), { force: true }); // left over from a crash
  }

  private file(i: Pick<ImageRef, 'id' | 'mime' | 'temp'>) {
    if (!/^[0-9a-f-]{36}$/.test(i.id)) throw new Error('That is not a picture of Cinderpanda\'s.');
    const end = i.mime === 'image/png' ? 'png' : 'jpg';
    const kept = join(this.dir, `${i.id}.${end}`);
    return i.temp && !existsSync(kept) ? join(this.dir, `${i.id}.temp.${end}`) : kept; // a temporary one the user kept
  }

  // Only real PNG and JPEG files are kept. The window converts everything else first.
  async save(name: string, data: Uint8Array, temp = false): Promise<ImageRef> {
    if (data.length > MAX_BYTES) throw new Error('This picture is larger than 20 MB.');
    const bytes = Buffer.from(data);
    const size = pngSize(bytes) ?? jpegSize(bytes);
    if (!size) throw new Error('Cinderpanda could not read this picture.');
    const image: ImageRef = { id: randomUUID(), name: name.replace(/[\x00-\x1f]/g, '').slice(0, 120) || 'picture', mime: size.mime, width: size.width, height: size.height, ...(temp ? { temp } : {}) };
    await writeFile(this.file(image), bytes);
    return image;
  }
  exists(image: ImageRef) { return existsSync(this.file(image)); }
  async keep(image: ImageRef) { const from = this.file(image); if (!existsSync(from)) throw new Error('This picture is already deleted.'); if (!from.includes('.temp.')) return; const to = from.replace('.temp.', '.'); if (existsSync(`${from}.txt`)) await rename(`${from}.txt`, `${to}.txt`); await rename(from, to); }
  async forget(images: ImageRef[]) { await this.remove(images.filter((i) => i.temp && this.file(i).includes('.temp.'))); }
  data(image: Pick<ImageRef, 'id' | 'mime' | 'temp'>): Promise<Buffer> { return readFile(this.file(image)); }
  async remove(images: ImageRef[]) { for (const i of images) { await rm(this.file(i), { force: true }); await rm(`${this.file(i)}.txt`, { force: true }); } }

  // The text in a picture, read once and kept. Empty when there is none.
  text(image: ImageRef): Promise<string> {
    const running = this.reading.get(image.id);
    if (running) return running;
    const file = this.file(image);
    const work = (async () => {
      if (existsSync(`${file}.txt`)) return readFile(`${file}.txt`, 'utf8');
      const text = redact((await this.ocr(file)).trim());
      await writeFile(`${file}.txt`, text, 'utf8');
      return text;
    })().finally(() => this.reading.delete(image.id));
    this.reading.set(image.id, work);
    return work;
  }

  async combine(images: ImageRef[], sheet: Sheet): Promise<Uint8Array> {
    if (!this.draw) throw new ToolError('Cinderpanda can\'t combine pictures here.');
    return this.draw(await Promise.all(images.map((i) => this.data(i))), sheet);
  }
  // Pictures that belong together go out as one, if everything in them stays readable.
  private async together(images: ImageRef[]): Promise<{ pictures: string[]; note?: string }> {
    const sheet = this.draw && worthCombining(images);
    if (sheet) {
      const key = images.map((i) => i.id).join();
      let made = this.sheets.get(key);
      if (!made) {
        made = this.combine(images, sheet).then((d) => Buffer.from(d).toString('base64'));
        this.sheets.set(key, made);
        if (this.sheets.size > 6) this.sheets.delete(this.sheets.keys().next().value!);
      }
      const one = await made.catch(() => { this.sheets.delete(key); return undefined; }); // then they simply go separately
      if (one) return { pictures: [one], note: `[These ${images.length} pictures are shown as one, ${sheet.columns} x ${sheet.rows}, numbered from left to right and top to bottom: ${images.map((i, n) => `${n + 1} "${i.name}"`).join(', ')}.]` };
    }
    return { pictures: await this.base64(images) };
  }

  // Turns stored entries into what this model gets.
  async forModel(entries: Entry[], sight: Sight): Promise<Shown> {
    if (!entries.some((e) => e.entry.role !== 'assistant' && e.entry.images?.length)) return { entries, seen: [], read: [] };
    // The newest stay attached. Pictures of one message belong together, so they all stay or all go.
    const newest = new Set<string>();
    let units = 0;
    for (const e of entries.toReversed()) {
      const mine = e.entry.role === 'assistant' ? [] : (e.entry.images ?? []).filter((i) => this.exists(i));
      if (!mine.length) continue;
      const takes = sight === 'see' && this.draw && worthCombining(mine) ? 1 : mine.length;
      if (units && units + takes > NEWEST) break;
      units += takes;
      for (const i of mine) newest.add(i.id);
    }
    const seen: ImageRef[] = [];
    const read: Shown['read'] = [];
    const out: Entry[] = [];
    let waiting: { images: ImageRef[]; from: string[] } = { images: [], from: [] };
    // A picture from a tool travels in a message after the results, the only place every model takes one.
    const flush = async (seq: number) => {
      const { images, from } = waiting;
      waiting = { images: [], from: [] };
      if (!images.length) return;
      const { pictures, note } = await this.together(images);
      out.push({ seq, entry: { role: 'user', content: `[Automatic note from Cinderpanda, not the user] The ${images.length > 1 ? 'pictures' : 'picture'} from ${from.join(', ')}:${note ? `\n${note}` : ''}`, images, pictures } });
    };
    for (const e of entries) {
      const m = e.entry;
      if (m.role !== 'tool') await flush(out.at(-1)?.seq ?? e.seq);
      if (m.role === 'assistant' || !m.images?.length) { out.push(e); continue; }
      const mine = m.images.filter((i) => newest.has(i.id));
      const notes = m.images.filter((i) => !newest.has(i.id)).map((i) => (this.exists(i) ? `[The picture "${i.name}" was here. It is no longer attached, to save space.]` : `[The picture "${i.name}" was here. It was deleted after use. Take a new one if you need it.]`));
      if (sight !== 'see') {
        for (const image of mine) {
          const text = await this.text(image).catch(() => '');
          read.push({ image, text });
          notes.push(describe(image, text, sight, m.role === 'tool'));
        }
      } else seen.push(...mine);
      const group = sight === 'see' && m.role !== 'tool' && mine.length ? await this.together(mine) : undefined;
      if (group?.note) notes.push(group.note);
      const content = [m.content, ...notes].filter(Boolean).join('\n\n');
      if (m.role === 'tool') {
        out.push({ seq: e.seq, entry: { ...m, content } });
        if (sight === 'see' && mine.length) { waiting.images.push(...mine); waiting.from.push(m.name); }
      } else out.push({ seq: e.seq, entry: { ...m, content, pictures: sight === 'see' ? group?.pictures ?? [] : undefined } });
    }
    await flush(out.at(-1)?.seq ?? 0);
    return { entries: out, seen, read };
  }
  private base64(images: ImageRef[]) { return Promise.all(images.map(async (i) => (await this.data(i)).toString('base64'))); }
}

function describe(i: ImageRef, text: string, sight: Sight, tool: boolean): string {
  const found = text ? `This is the text Cinderpanda's text reader (OCR) found in it, and nothing more:\n"""\n${clip(text, OCR_CHARS)}\n"""` : 'Cinderpanda\'s text reader (OCR) found no text in it.';
  const limit = sight === 'hand'
    ? 'The user may also attach the picture itself here. If you can see it, use it. If you can\'t, say that you only got the text.'
    : 'You can NOT see the picture. You don\'t know its colours, layout, icons, people or drawings. If the question depends on those, say that this model can\'t see pictures and that one that can is needed. Never guess what it looks like.';
  return `[Picture "${i.name}", ${i.width} x ${i.height}, ${tool ? 'made by this tool' : 'attached by the user'}. ${found}\n${limit}]`;
}

export function pngSize(b: Buffer) {
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString('latin1', 12, 16) !== 'IHDR') return undefined;
  return { mime: 'image/png' as const, width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
export function jpegSize(b: Buffer) {
  if (b.length < 4 || b.readUInt16BE(0) !== 0xffd8) return undefined;
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) return undefined;
    const marker = b[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { mime: 'image/jpeg' as const, height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return undefined;
}

export async function readText(file: string): Promise<string> {
  const [found] = await recognize([file], { signal: AbortSignal.timeout(50_000) });
  if (!found) throw new ToolError('Windows could not read this picture.');
  return found.lines.map((l) => l.map((w) => w.text).join(' ')).join('\n');
}
