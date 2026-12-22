// Reads the text of a PDF, and finds out where on the page a piece of it stands.
import { join } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// @ts-expect-error it has no types of its own
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import type { PdfContent, PdfNote } from './pdf.ts';
import { fieldsOf } from './pdf-marks.ts';
import { load } from './pdf-pages.ts';
import { DocError } from './types.ts';

(globalThis as Record<string, unknown>).pdfjsWorker = pdfjsWorker; // no second thread

export async function open(data: Uint8Array, library: string) {
  try {
    return await pdfjs.getDocument({
      data: data.slice(), verbosity: 0, isEvalSupported: false, enableXfa: false, disableFontFace: true, useSystemFonts: false, useWorkerFetch: false, stopAtErrors: false,
      cMapUrl: `${join(library, 'cmaps')}/`, cMapPacked: true, wasmUrl: `${join(library, 'wasm')}/`, standardFontDataUrl: `${join(library, 'standard_fonts')}/`,
    } as Parameters<typeof pdfjs.getDocument>[0]).promise;
  } catch (e) {
    const name = (e as Error).name;
    throw new DocError(name === 'PasswordException' ? 'This PDF is locked with a password. Cinderpanda doesn\'t open those. Save a copy without the password first.' : 'This is not a PDF, or it is damaged.');
  }
}
type Doc = Awaited<ReturnType<typeof open>>;

interface Item { str: string; x: number; y: number; ux: number; uy: number; vx: number; vy: number; width: number; height: number; up: number; down: number; whole: boolean }
export interface PageText { text: string; items: Item[]; from: Int32Array; offset: Int32Array } // for each character: its item (-1 for gaps) and its place in it

export async function textOf(doc: Doc, n: number): Promise<PageText> {
  const page = await doc.getPage(n);
  const content = await page.getTextContent();
  const items: Item[] = [];
  const from: number[] = [];
  const offset: number[] = [];
  let text = '';
  const gap = (s: string) => { for (const c of s) { text += c; from.push(-1); offset.push(0); } };
  let last: Item | undefined;
  let broke = false;
  for (const raw of content.items) {
    if (!('str' in raw)) continue;
    if (!raw.str.trim()) { if (raw.str && text && !/\s$/.test(text)) gap(' '); if (raw.hasEOL) broke = true; continue; }
    const [a, b, c, d, e, f] = raw.transform as number[];
    const size = Math.hypot(c!, d!) || raw.height || 1;
    const along = Math.hypot(a!, b!) || 1;
    const style = content.styles[raw.fontName];
    const it: Item = { str: raw.str, x: e!, y: f!, ux: a! / along, uy: b! / along, vx: c! / size, vy: d! / size, width: raw.width, height: size, up: Math.min(1, style?.ascent || 0.8), down: Math.max(-0.35, style?.descent || -0.2), whole: raw.dir !== 'ltr' };
    if (last) {
      const dx = it.x - last.x;
      const dy = it.y - last.y;
      const ahead = dx * last.ux + dy * last.uy - last.width;
      const off = Math.abs(dx * last.vx + dy * last.vy);
      const line = broke || off > last.height * 0.5 || ahead < -last.width - last.height;
      if (line) { text = text.replace(/ +$/, ''); from.length = offset.length = text.length; gap(off > Math.max(last.height, it.height) * 1.9 ? '\n\n' : '\n'); }
      else if (ahead > last.height * 1.2) { text = text.replace(/ +$/, ''); from.length = offset.length = text.length; gap('   '); }
      else if (ahead > last.height * 0.18 && !/\s$/.test(text)) gap(' ');
    }
    broke = raw.hasEOL;
    items.push(it);
    for (let i = 0; i < it.str.length; i++) { text += it.str[i]; from.push(items.length - 1); offset.push(i); }
    last = it;
  }
  page.cleanup();
  return { text: text.trimEnd(), items, from: Int32Array.from(from), offset: Int32Array.from(offset) };
}

// Upper and lower case, and how the lines are broken, make no difference when looking for text.
export function find(page: PageText, what: string): [number, number][] {
  const squeeze = (s: string) => {
    let out = '';
    const at: number[] = [];
    for (let i = 0; i < s.length; i++) {
      const c = /\s/.test(s[i]!) ? ' ' : s[i]!.toLowerCase();
      if (c === ' ' && (!out || out.endsWith(' '))) continue;
      out += c.length === 1 ? c : s[i]!;
      at.push(i);
    }
    return { out, at };
  };
  const { out, at } = squeeze(page.text);
  const want = squeeze(what).out.trimEnd();
  const hits: [number, number][] = [];
  for (let i = want ? out.indexOf(want) : -1; i >= 0 && hits.length < 1000; i = out.indexOf(want, i + want.length)) hits.push([at[i]!, at[i + want.length - 1]! + 1]);
  return hits;
}

// Four corners for each piece of a line, as the page itself measures: top left, top right, bottom
// left, bottom right. `share` tells how much of an item's width its first characters take.
export function corners(page: PageText, [a, b]: [number, number], share: (s: string, n: number) => number): number[][] {
  const out: number[][] = [];
  for (let i = a; i < b;) {
    const n = page.from[i]!;
    if (n < 0) { i++; continue; }
    let j = i;
    while (j < b && page.from[j] === n) j++;
    const it = page.items[n]!;
    const x0 = it.whole ? 0 : it.width * share(it.str, page.offset[i]!);
    const x1 = it.whole ? it.width : it.width * share(it.str, page.offset[j - 1]! + 1);
    const p = (along: number, up: number) => [it.x + it.ux * along + it.vx * up * it.height, it.y + it.uy * along + it.vy * up * it.height];
    out.push([...p(x0, it.up), ...p(x1, it.up), ...p(x0, it.down), ...p(x1, it.down)]);
    i = j;
  }
  return out;
}

const KINDS: Record<string, string> = { Text: 'note', FreeText: 'text', Highlight: 'highlight', Underline: 'underline', StrikeOut: 'strike', Squiggly: 'underline', Stamp: 'stamp', Ink: 'drawing' };

// Whether a picture covers most of the page.
async function pictured(doc: Doc, n: number): Promise<boolean> {
  const page = await doc.getPage(n);
  const { fnArray, argsArray } = await page.getOperatorList().catch(() => ({ fnArray: [] as number[], argsArray: [] as unknown[][] }));
  const { width, height } = page.getViewport({ scale: 1 });
  const { OPS } = pdfjs;
  let size = 1; // how much the page is stretched at this point, as an area
  const before: number[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    if (fn === OPS.save) before.push(size);
    else if (fn === OPS.restore) size = before.pop() ?? 1;
    else if (fn === OPS.transform) { const [a, b, c, d] = argsArray[i] as number[]; size *= Math.abs(a! * d! - b! * c!); }
    else if ((fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) && size > width * height * 0.5) return true;
  }
  return false;
}

export async function read({ data, pages, max = 200_000 }: { data: Uint8Array; pages?: number[]; max?: number }, library: string): Promise<PdfContent> {
  const doc = await open(data, library);
  const { info } = await doc.getMetadata().catch(() => ({ info: {} })) as { info: { Title?: string; Author?: string } };
  const out: PdfContent = { pages: doc.numPages, title: info.Title || undefined, author: info.Author || undefined, read: [], empty: [], notes: [], fields: [], signed: false };
  let left = max;
  for (const n of pages ?? Array.from({ length: doc.numPages }, (_, i) => i + 1)) {
    if (n < 1 || n > doc.numPages) throw new DocError(`There is no page ${n}. This PDF has ${doc.numPages}.`);
    const { text } = await textOf(doc, n);
    if (text.length > left && out.read.length) { out.next = n; break; }
    left -= text.length;
    if (!text.trim()) out.empty.push(n); else if (text.length < 300 && await pictured(doc, n)) (out.thin ??= []).push(n);
    out.read.push({ page: n, text });
    for (const a of await (await doc.getPage(n)).getAnnotations()) {
      const said = String(a.contentsObj?.str ?? '').trim();
      if (said && KINDS[a.subtype]) out.notes.push({ page: n, kind: KINDS[a.subtype]!, by: a.titleObj?.str || undefined, text: said } satisfies PdfNote);
    }
  }
  await doc.loadingTask.destroy();
  // Protected files can be read but not changed, so there is nothing to say about their form.
  const lib = await load(data).catch(() => undefined);
  if (lib) { try { Object.assign(out, fieldsOf(lib)); } catch { /* a broken form must not keep anyone from reading */ } }
  return out;
}
