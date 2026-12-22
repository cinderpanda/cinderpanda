// Reads pages of a PDF that are only pictures, such as scans: they are drawn, and Windows reads the
// text in the drawing. All of it happens on this PC.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pdf } from './docs/pdf.ts';
import { recognize, type Reading, type Word } from './ocr.ts';

const AT_ONCE = 4; // pages in one go. More would be faster in all, but slower to cancel
const WIDTH = 1654; // of the drawing. 200 dpi for A4, where Windows missed the least
const KEEP = 8; // PDF files whose pages are remembered, so reading on doesn't start all over

export class Scans {
  private dir: string;
  private look: typeof recognize;
  private known = new Map<string, Map<number, string>>();
  constructor(dir: string, look = recognize) {
    this.dir = dir; this.look = look;
    rmSync(dir, { recursive: true, force: true }); // left over from a crash
    mkdirSync(dir, { recursive: true });
  }

  // The text of these pages. Empty where nothing was found.
  async read(data: Uint8Array, pages: number[], signal: AbortSignal, progress?: (done: number, of: number) => void): Promise<Map<number, string>> {
    const key = createHash('sha256').update(data).digest('hex');
    const known = this.known.get(key) ?? new Map<number, string>();
    this.known.delete(key); this.known.set(key, known); // the newest last
    for (const k of [...this.known.keys()].slice(0, -KEEP)) this.known.delete(k);
    const left = pages.filter((p) => !known.has(p));
    for (let i = 0; i < left.length; i += AT_ONCE) {
      signal.throwIfAborted();
      progress?.(i, left.length);
      const { images } = await pdf('draw', { data, pages: left.slice(i, i + AT_ONCE), width: WIDTH, scan: true }, { signal });
      const files = images.map(() => join(this.dir, `${randomUUID()}.jpg`));
      try {
        await Promise.all(files.map((f, n) => writeFile(f, images[n]!.data)));
        const found = await this.look(files, { signal, page: true });
        images.forEach((p, n) => known.set(p.page, found[n] ? layout(found[n]) : ''));
      } finally { await Promise.all(files.map((f) => rm(f, { force: true }))); }
    }
    return new Map(pages.map((p) => [p, known.get(p) ?? '']));
  }
}

// Letters in words that look like words, and letters in all. Measured with real files: proper text has
// 0.9 and more, and writing that no installed language of Windows can read turns into 0.2 to 0.8.
const sense = (text: string): [number, number] => {
  let good = 0; let all = 0;
  for (const w of text.split(/\s+/)) {
    const n = w.match(/\p{L}/gu)?.length ?? 0;
    if (n < 2) continue;
    all += n;
    if (/^[^\p{L}\p{N}]*(\p{Lu}?\p{Ll}{2,}|\p{Lu}{3,}|[^\p{Script=Latin}\p{N}]+)[^\p{L}\p{N}]*$/u.test(w)) good += n;
  }
  return [good, all];
};
// The pages whose text is only nonsense. Nobody should have to guess what it meant.
export function nonsense(found: Map<number, string>): number[] {
  const rates = [...found].map(([page, text]) => [page, ...sense(text)] as const);
  const good = rates.reduce((n, r) => n + r[1], 0) / (rates.reduce((n, r) => n + r[2], 0) || 1);
  return rates.filter(([, g, all]) => all && (all >= 60 ? g / all : good) < 0.75).map(([page]) => page);
}
// What recognition found that isn't among the words the page really has. Little of it is just the
// same text misread, as on a slide with a picture behind it.
export function addsText(typed: string, found: string): boolean {
  const bare = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ł/g, 'l').match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const there = new Set(bare(typed));
  const words = bare(found);
  const fresh = words.filter((w) => !there.has(w)).length;
  return fresh >= 5 && fresh >= words.length * 0.35;
}

interface Piece { x: number; end: number; y: number; h: number; text: string; words: number }

// Puts the words back into lines. Windows finds a table column by column, so what stands side by side
// is joined to rows again, unless it is running text in columns, which is read one after the other.
export function layout({ lines }: Reading): string {
  const sizes = lines.flat().map((w) => w.h).sort((a, b) => a - b);
  const size = sizes[sizes.length >> 1] ?? 1;
  const pieces: Piece[] = lines.flatMap((line) => {
    const out: Word[][] = [];
    for (const w of [...line].sort((a, b) => a.x - b.x)) { const last = out.at(-1)?.at(-1); if (last && w.x - last.x - last.w < size * 1.6) out.at(-1)!.push(w); else out.push([w]); }
    return out.map((ws) => { const top = Math.min(...ws.map((w) => w.y)); const bottom = Math.max(...ws.map((w) => w.y + w.h)); return { x: ws[0]!.x, end: Math.max(...ws.map((w) => w.x + w.w)), y: (top + bottom) / 2, h: bottom - top, text: ws.map((w) => w.text).join(' '), words: ws.length }; });
  }).sort((a, b) => a.y - b.y);

  const rows: Piece[][] = [];
  for (const p of pieces) {
    const row = rows.at(-1);
    if (row && p.y - row.reduce((n, x) => n + x.y, 0) / row.length < size * 0.6) row.push(p); else rows.push([p]);
  }
  // Pieces that nearly touch belong to one line, such as a word that was found later.
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    for (let i = row.length - 1; i > 0; i--) if (row[i]!.x - row[i - 1]!.end < size * 1.2) { const [p] = row.splice(i, 1); const to = row[i - 1]!; Object.assign(to, { end: Math.max(to.end, p!.end), text: `${to.text} ${p!.text}`, words: to.words + p!.words }); }
  }
  const beside = rows.filter((r) => r.length > 1);
  const prose = beside.filter((r) => r.filter((p) => p.words >= 4).length > 1);
  const steps = rows.slice(1).map((r, i) => r[0]!.y - rows[i]![0]!.y).sort((a, b) => a - b);
  const step = steps[steps.length >> 2] ?? size;
  const join = (list: { y: number; text: string }[]) => list.map((l, i) => (i ? (l.y - list[i - 1]!.y > Math.max(step, size) * 1.7 ? '\n\n' : '\n') : '') + l.text).join('');
  if (prose.length < 3 || prose.length < beside.length / 2) return join(rows.map((r) => ({ y: r[0]!.y, text: r.map((p) => p.text).join('   ') })));

  const out: string[] = [];
  let columns: { x: number; end: number; list: Piece[] }[] = [];
  const flush = () => { for (const c of columns.sort((a, b) => a.x - b.x)) out.push(join(c.list)); columns = []; };
  for (const row of rows) {
    const over = (p: Piece) => columns.filter((c) => p.x < c.end && p.end > c.x);
    const hit = row.map((p) => over(p)[0]).filter(Boolean);
    if (row.some((p) => over(p).length > 1) || new Set(hit).size < hit.length) flush(); // a heading across all columns, before or after them
    for (const p of row) {
      const c = over(p)[0];
      if (c) { c.list.push(p); c.x = Math.min(c.x, p.x); c.end = Math.max(c.end, p.end); } else columns.push({ x: p.x, end: p.end, list: [p] });
    }
  }
  flush();
  return out.join('\n\n');
}
