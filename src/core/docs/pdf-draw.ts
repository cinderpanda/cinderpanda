// Draws pages as pictures, for the panel beside the chat and for reading scans.
import { createRequire } from 'node:module';
import type { PdfPicture } from './pdf.ts';
import { open } from './pdf-text.ts';

// How far the lines on a scan lean, in degrees clockwise. Looked at along the right direction, lines
// of text are dark and the space between them is light, so the change from one row to the next is
// the largest. Pages on their side show it in their columns instead.
export function tiltOf({ data, width, height }: { data: Uint8ClampedArray; width: number; height: number }): number {
  const by = Math.max(1, Math.round(Math.max(width, height) / 1400));
  const [w, h] = [Math.floor(width / by), Math.floor(height / by)];
  const light = new Float32Array(w * h);
  let mean = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let j = 0; j < by; j++) for (let i = 0; i < by; i++) { const at = ((y * by + j) * width + x * by + i) * 4; sum += data[at]! + data[at + 1]! + data[at + 2]!; }
    light[y * w + x] = sum / (by * by * 3);
    mean += light[y * w + x]! / (w * h);
  }
  const dark: number[] = []; // x, y, x, y, ... from the middle of the page
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (light[y * w + x]! < mean * 0.72) dark.push(x - w / 2, y - h / 2);
  if (dark.length < 400 || dark.length > w * h * 0.8) return 0;
  const size = Math.ceil(Math.hypot(w, h)) + 2;
  const sharp = (degrees: number) => {
    const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
    const rows = new Float64Array(size); const columns = new Float64Array(size);
    for (let i = 0; i < dark.length; i += 2) { const x = dark[i]!; const y = dark[i + 1]!; rows[Math.round(y * cos - x * sin + size / 2)]!++; columns[Math.round(x * cos + y * sin + size / 2)]!++; }
    let a = 0; let b = 0;
    for (let i = 1; i < size; i++) { a += (rows[i]! - rows[i - 1]!) ** 2; b += (columns[i]! - columns[i - 1]!) ** 2; }
    return Math.max(a, b);
  };
  let best = 0;
  let most = sharp(0) * 1.03; // straight, unless something else is clearly better
  for (const [reach, step] of [[10, 0.25], [0.25, 0.05]] as const) {
    const from = best;
    for (let d = from - reach; d <= from + reach + 1e-9; d += step) { const s = sharp(d); if (s > most) { most = s; best = d; } }
  }
  return Math.round(best * 100) / 100;
}

const MOST = 12_000_000; // points of one picture

export async function draw({ data, pages, width, scan = false }: { data: Uint8Array; pages: number[]; width: number; scan?: boolean }, library: string): Promise<{ pages: number; images: PdfPicture[] }> {
  const doc = await open(data, library);
  const images: PdfPicture[] = [];
  if (pages.length) {
    const { createCanvas } = createRequire(import.meta.url)('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
    for (const n of pages) {
      const page = await doc.getPage(n);
      const full = page.getViewport({ scale: 1 });
      const scale = Math.min(width / full.width, Math.sqrt(MOST / (full.width * full.height)));
      const viewport = page.getViewport({ scale });
      let canvas = createCanvas(Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height)));
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport } as never).promise;
      if (scan) {
        const tilt = tiltOf(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height));
        if (Math.abs(tilt) >= 0.1) {
          const [w, h, a] = [canvas.width, canvas.height, (-tilt * Math.PI) / 180];
          const [sin, cos] = [Math.abs(Math.sin(a)), Math.cos(a)];
          const straight = createCanvas(Math.ceil(w * cos + h * sin), Math.ceil(h * cos + w * sin));
          const g = straight.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, straight.width, straight.height);
          g.translate(straight.width / 2, straight.height / 2); g.rotate(a); g.drawImage(canvas, -w / 2, -h / 2);
          canvas = straight;
        }
      }
      images.push({ page: n, width: canvas.width, height: canvas.height, data: new Uint8Array(scan ? canvas.toBuffer('image/jpeg', 95) : canvas.toBuffer('image/webp', 90)) });
      page.cleanup();
    }
  }
  const count = doc.numPages;
  await doc.loadingTask.destroy();
  return { pages: count, images };
}
