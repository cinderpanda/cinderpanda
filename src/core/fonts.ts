// Fonts from this PC and fonts the user imports. The bundled ones are part of the interface.
import { copyFile, mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { CustomFont } from '../shared/types.ts';
import { runPowerShell } from './tools/shell.ts';

const MAX_BYTES = 30_000_000;
const SIGNATURES = ['00010000', '4f54544f', '774f4632', '774f4646', '74727565']; // ttf, otf, woff2, woff, old Mac ttf
// Pictures instead of letters.
const SYMBOLS = /^(Marlett|Webdings|Wingdings.*|Symbol|MT Extra|Bookshelf Symbol.*|MS Reference Specialty|.*MDL2 Assets|Segoe Fluent Icons)$/i;
const FILE = /^[\w .()[\],+-]+\.(ttf|otf|woff2?)$/i;

export class Fonts {
  private dir: string;
  private list?: Promise<string[]>;
  constructor(dir: string) { this.dir = dir; }

  installed(): Promise<string[]> {
    return this.list ??= runPowerShell('Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families.Name', { timeoutMs: 20_000, signal: new AbortController().signal })
      .then((out) => [...new Set(out.split(/\r?\n/).map((l) => l.trim()).filter((n) => n && !SYMBOLS.test(n)))]).catch(() => { this.list = undefined; return []; });
  }

  async custom(): Promise<CustomFont[]> {
    const files = await readdir(this.dir).catch(() => [] as string[]);
    return files.filter((f) => FILE.test(f)).map((file) => ({ file, family: nameOf(file) }));
  }

  async add(path: string): Promise<CustomFont> {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error('This file is too large to be a font.');
    const handle = await open(path);
    const { buffer } = await handle.read(Buffer.alloc(4), 0, 4, 0).finally(() => handle.close());
    if (!SIGNATURES.includes(buffer.toString('hex'))) throw new Error('This is not a font file. Cinderpanda can use TTF, OTF, WOFF and WOFF2.');
    const file = basename(path, extname(path)).replace(/[^\w .()[\],+-]/g, '_') + extname(path).toLowerCase();
    if (!FILE.test(file)) throw new Error('Cinderpanda can use TTF, OTF, WOFF and WOFF2 files.');
    await mkdir(this.dir, { recursive: true });
    await copyFile(path, join(this.dir, file));
    return { file, family: nameOf(file) };
  }

  private path(file: string) {
    if (!FILE.test(file) || basename(file) !== file) throw new Error('Unknown font.');
    return join(this.dir, file);
  }
  async data(file: string): Promise<Uint8Array> { return new Uint8Array(await readFile(this.path(file))); }
  async remove(file: string) { await rm(this.path(file), { force: true }); }
}

const nameOf = (file: string) => basename(file, extname(file)).replace(/[-_]+/g, ' ').replace(/\[.*?\]/g, '').trim() || file;
