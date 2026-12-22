// PDF files: reading, pages, marks and forms. Bytes in, bytes out, no file is touched here.
//
// The work happens in a thread of its own (pdf-worker.ts). A PDF is untrusted: one that is broken or
// made on purpose to hang can then be stopped, and the rest of Cinderpanda goes on.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { DocError } from './types.ts';

export interface PdfField { name: string; type: 'text' | 'checkbox' | 'choice' | 'list' | 'signature' | 'button'; value?: string | boolean | string[]; options?: string[]; page?: number; required?: boolean; locked?: boolean; max?: number }
export interface PdfPage { page: number; text: string }
export interface PdfNote { page: number; kind: string; by?: string; text: string }
export interface PdfContent {
  pages: number; title?: string; author?: string;
  read: PdfPage[]; // pages with their text
  next?: number; // the first page that didn't fit any more
  empty: number[]; // pages without any text, usually scans
  thin?: number[]; // pages with a few words of text on top of a large picture, such as a stamped scan
  notes: PdfNote[]; // comments other people left
  fields: PdfField[]; // what the form has, if it is one
  signed: boolean;
  adobe?: boolean; // a form that only Adobe programs can show
}
export interface PdfResult { data: Uint8Array; pages: number; notes: string[] } // notes: what the user should know about it
export interface PdfPart { name: string; data: Uint8Array; pages?: number[] }
export interface PagePlan { page: number; turn?: number } // turn: clockwise, in degrees, on top of how it stands now
export type Place = 'top-left' | 'top' | 'top-right' | 'center' | 'bottom-left' | 'bottom' | 'bottom-right';
export interface PdfStamp { text?: string; image?: Uint8Array; pages?: number[]; place?: Place; size?: number; color?: string; opacity?: number; angle?: number } // text may hold {page} and {pages}; size: points, or percent of the page width for a picture
export interface PdfMark { kind: 'highlight' | 'underline' | 'strike' | 'note'; find?: string; page?: number; note?: string; color?: string; every?: boolean }

export interface PdfPicture { page: number; width: number; height: number; data: Uint8Array }

export interface PdfOps {
  draw(p: { data: Uint8Array; pages: number[]; width: number; scan?: boolean }) /* scan: as JPEG, and turned straight */: { pages: number; images: PdfPicture[] };
  read(p: { data: Uint8Array; pages?: number[]; max?: number }): PdfContent;
  arrange(p: { data: Uint8Array; pages: PagePlan[] }): PdfResult;
  split(p: { data: Uint8Array; groups: number[][] }): PdfResult[];
  merge(p: { parts: PdfPart[] }): PdfResult;
  stamp(p: { data: Uint8Array; stamps: PdfStamp[] }): PdfResult;
  mark(p: { data: Uint8Array; marks: PdfMark[]; by?: string; at?: number }): PdfResult & { marked: number };
  fill(p: { data: Uint8Array; values: Record<string, string | boolean | string[]>; flatten?: boolean }): PdfResult;
}

const MOST = 200_000_000;
// From source the worker is a .ts file next to this one. In the built app it lies in dist.
const here = import.meta.dirname;
const worker = [join(here, 'pdf-worker.ts'), join(here, 'pdf-worker.mjs')].find((f) => existsSync(f))!;
const library = [join(here, '..', 'node_modules', 'pdfjs-dist'), join(here, '..', '..', '..', 'node_modules', 'pdfjs-dist')].find((f) => existsSync(f))!;

export function pdf<K extends keyof PdfOps>(op: K, params: Parameters<PdfOps[K]>[0], { signal, ms = 90_000 }: { signal?: AbortSignal; ms?: number } = {}): Promise<ReturnType<PdfOps[K]>> {
  const size = 'parts' in params ? params.parts.reduce((n, p) => n + p.data.length, 0) : params.data.length;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'));
    if (size > MOST) return reject(new DocError('This is too large. Cinderpanda works with PDF files up to 200 MB.'));
    const w = new Worker(worker, { workerData: { op, params, library }, env: {}, execArgv: [], stdout: true, stderr: true, resourceLimits: { maxOldGenerationSizeMb: 2048 } });
    const end = (fn: () => void) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); void w.terminate(); fn(); };
    const stop = () => end(() => reject(new Error('Cancelled')));
    const timer = setTimeout(() => end(() => reject(new DocError('This PDF took too long, so Cinderpanda stopped. It may be damaged or very large.'))), ms);
    signal?.addEventListener('abort', stop, { once: true });
    w.once('message', (m: { result?: unknown; error?: string }) => end(() => (m.error === undefined ? resolve(m.result as ReturnType<PdfOps[K]>) : reject(new DocError(m.error)))));
    w.once('error', (e: Error & { code?: string }) => end(() => reject(new DocError(e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'This PDF needs too much memory.' : `Cinderpanda could not work with this PDF: ${e.message}`))));
    w.once('exit', () => end(() => reject(new DocError('Cinderpanda could not work with this PDF.'))));
  });
}

// Pages as people write them: "1-3, 5, 8-", "last", "odd", "even", "all". The order stays as written.
export function pagesOf(text: string, count: number): number[] {
  const out: number[] = [];
  const at = (s: string) => {
    const n = s === 'last' ? count : Number(s);
    if (!Number.isInteger(n) || n < 1) throw new DocError(`"${s}" is not a page. Write pages like 1-3, 5, 8-.`);
    if (n > count) throw new DocError(`There is no page ${n}. This PDF has ${count}.`);
    return n;
  };
  for (const raw of text.toLowerCase().split(/[,;]/)) {
    const part = raw.replace(/\s+/g, '').replace(/[–—]/g, '-');
    if (!part) continue;
    if (['all', 'odd', 'even'].includes(part)) { for (let n = part === 'even' ? 2 : 1; n <= count; n += part === 'all' ? 1 : 2) out.push(n); continue; }
    const [from, to, more] = part.split('-');
    if (more !== undefined) throw new DocError(`"${raw.trim()}" is not a range of pages. Write pages like 1-3, 5, 8-.`);
    if (to === undefined) { out.push(at(from!)); continue; }
    const a = at(from || '1');
    const b = at(to || 'last');
    for (let n = a; a <= b ? n <= b : n >= b; n += a <= b ? 1 : -1) out.push(n);
  }
  if (!out.length) throw new DocError('Say which pages. Write them like 1-3, 5, 8-.');
  return [...new Set(out)];
}
