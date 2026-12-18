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
import { clip, type Entry } from './context.ts';
import { redact } from './redact.ts';
import { runPowerShell } from './tools/shell.ts';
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
  constructor(dir: string, ocr = readText) {
    this.dir = dir; this.ocr = ocr; mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) if (f.includes('.temp.')) rmSync(join(dir, f), { force: true }); // left over from a crash
  }

  private file(i: Pick<ImageRef, 'id' | 'mime' | 'temp'>) {
    if (!/^[0-9a-f-]{36}$/.test(i.id)) throw new Error('That is not a picture of Ember\'s.');
    const end = i.mime === 'image/png' ? 'png' : 'jpg';
    const kept = join(this.dir, `${i.id}.${end}`);
    return i.temp && !existsSync(kept) ? join(this.dir, `${i.id}.temp.${end}`) : kept; // a temporary one the user kept
  }

  // Only real PNG and JPEG files are kept. The window converts everything else first.
  async save(name: string, data: Uint8Array, temp = false): Promise<ImageRef> {
    if (data.length > MAX_BYTES) throw new Error('This picture is larger than 20 MB.');
    const bytes = Buffer.from(data);
    const size = pngSize(bytes) ?? jpegSize(bytes);
    if (!size) throw new Error('Ember could not read this picture.');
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

  // Turns stored entries into what this model gets.
  async forModel(entries: Entry[], sight: Sight): Promise<Shown> {
    const all = entries.flatMap((e) => (e.entry.role === 'assistant' ? [] : e.entry.images ?? [])).filter((i) => this.exists(i));
    if (!entries.some((e) => e.entry.role !== 'assistant' && e.entry.images?.length)) return { entries, seen: [], read: [] };
    const newest = new Set(all.slice(-NEWEST).map((i) => i.id));
    const seen: ImageRef[] = [];
    const read: Shown['read'] = [];
    const out: Entry[] = [];
    let waiting: { images: ImageRef[]; from: string[] } = { images: [], from: [] };
    // A picture from a tool travels in a message after the results, the only place every model takes one.
    const flush = async (seq: number) => {
      const { images, from } = waiting;
      waiting = { images: [], from: [] };
      if (images.length) out.push({ seq, entry: { role: 'user', content: `[Automatic note from Ember, not the user] The ${images.length > 1 ? 'pictures' : 'picture'} from ${from.join(', ')}:`, images, pictures: await this.base64(images) } });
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
      const content = [m.content, ...notes].filter(Boolean).join('\n\n');
      if (m.role === 'tool') {
        out.push({ seq: e.seq, entry: { ...m, content } });
        if (sight === 'see' && mine.length) { waiting.images.push(...mine); waiting.from.push(m.name); }
      } else out.push({ seq: e.seq, entry: { ...m, content, pictures: sight === 'see' ? await this.base64(mine) : undefined } });
    }
    await flush(out.at(-1)?.seq ?? 0);
    return { entries: out, seen, read };
  }
  private base64(images: ImageRef[]) { return Promise.all(images.map(async (i) => (await this.data(i)).toString('base64'))); }
}

function describe(i: ImageRef, text: string, sight: Sight, tool: boolean): string {
  const found = text ? `This is the text Ember's text reader (OCR) found in it, and nothing more:\n"""\n${clip(text, OCR_CHARS)}\n"""` : 'Ember\'s text reader (OCR) found no text in it.';
  const limit = sight === 'hand'
    ? 'The user may also attach the picture itself here. If you can see it, use it. If you can\'t, say that you only got the text.'
    : 'You can NOT see the picture. You don\'t know its colours, layout, icons, people or drawings. If the question depends on those, say that this model can\'t see pictures and that one that can is needed. Never guess what it looks like.';
  return `[Picture "${i.name}", ${i.width} x ${i.height}, ${tool ? 'made by this tool' : 'attached by the user'}. ${found}\n${limit}]`;
}

function pngSize(b: Buffer) {
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString('latin1', 12, 16) !== 'IHDR') return undefined;
  return { mime: 'image/png' as const, width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
function jpegSize(b: Buffer) {
  if (b.length < 4 || b.readUInt16BE(0) !== 0xffd8) return undefined;
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) return undefined;
    const marker = b[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { mime: 'image/jpeg' as const, height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return undefined;
}

// Windows' built-in text recognition, the one behind "Text actions" in Snipping Tool. It runs on
// this PC and reads the languages installed in Windows. The language that finds the most wins.
const OCR = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$as = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*1' } | Select-Object -First 1
function Await($op, $type) { $t = $as.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait() | Out-Null; $t.Result }
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$langs = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
if (-not $langs.Count) { throw 'Windows has no language installed for reading text in pictures.' }
$f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($file)) ([Windows.Storage.StorageFile])
$s = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$d = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
$max = [Math]::Max($d.PixelWidth, $d.PixelHeight)
$scale = if ($max -lt 1600) { 2 } else { [Math]::Min(1, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / $max) }
$t = New-Object Windows.Graphics.Imaging.BitmapTransform
$t.ScaledWidth = [uint32]($d.PixelWidth * $scale); $t.ScaledHeight = [uint32]($d.PixelHeight * $scale); $t.InterpolationMode = 'Fant'
$b = Await ($d.GetSoftwareBitmapAsync('Bgra8', 'Premultiplied', $t, 'IgnoreExifOrientation', 'DoNotColorManage')) ([Windows.Graphics.Imaging.SoftwareBitmap])
$best = ''
foreach ($l in ($langs | Select-Object -First 4)) {
  $r = Await ([Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l).RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])
  $text = ($r.Lines | ForEach-Object { $_.Text }) -join [char]10
  if (($text -replace '\W').Length -gt ($best -replace '\W').Length) { $best = $text }
}
$s.Dispose()
'<<<' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($best)) + '>>>'
`;
export async function readText(file: string): Promise<string> {
  const out = await runPowerShell(`$file = '${file.replace(/'/g, "''")}'\n${OCR}`, { timeoutMs: 45_000, signal: AbortSignal.timeout(50_000) });
  const data = /<<<([A-Za-z0-9+/=\s]*)>>>/.exec(out);
  if (!data) throw new ToolError(`Windows could not read this picture. ${out.slice(-200)}`);
  return Buffer.from(data[1], 'base64').toString('utf8');
}
export async function ocrLanguages(): Promise<string[]> {
  const out = await runPowerShell('[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]\n[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.DisplayName }', { timeoutMs: 20_000, signal: AbortSignal.timeout(25_000) });
  return out.split(/\r?\n/).filter(Boolean);
}
