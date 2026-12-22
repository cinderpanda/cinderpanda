// Makes pages that look scanned: text drawn into a picture, tilted, with noise, in a PDF without any text.
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument } from '@cantoo/pdf-lib';

export type Piece = [x: number, y: number, text: string, size?: number];
export interface ScanPage { pieces: Piece[]; tilt?: number; turn?: 0 | 90 | 180 | 270; noise?: boolean; stamp?: string } // stamp: real text on top of the picture
export const prose = (x: number, y: number, lines: string[], size = 30): Piece[] => lines.map((l, i) => [x, y + i * size * 1.5, l, size]);

// 1654 x 2339 is A4 at 200 dpi, what office scanners usually make.
export function picture({ pieces, tilt = 0, turn = 0, noise = true }: ScanPage): { data: Buffer; width: number; height: number } {
  const [W, H] = [1654, 2339];
  const side = turn === 90 || turn === 270;
  const c = createCanvas(side ? H : W, side ? W : H);
  const g = c.getContext('2d');
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2); g.rotate(((turn + tilt) * Math.PI) / 180); g.translate(-W / 2, -H / 2);
  g.fillStyle = '#2a2a2e';
  for (const [x, y, text, size = 30] of pieces) { g.font = `${size}px Arial`; g.fillText(text, x, y); }
  g.setTransform(1, 0, 0, 1, 0, 0);
  let seed = 7;
  if (noise) for (let i = 0; i < 5000; i++) { seed = (seed * 48271) % 2147483647; g.fillStyle = `rgba(0,0,0,${0.1 + (seed % 5) / 20})`; g.fillRect(seed % c.width, (seed >> 7) % c.height, 2, 2); }
  return { data: c.toBuffer('image/jpeg', 80), width: c.width, height: c.height };
}
export async function scan(pages: (ScanPage | { text: string })[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const p of pages) {
    if ('text' in p) { doc.addPage([595, 842]).drawText(p.text, { x: 50, y: 700, size: 14 }); continue; }
    const s = picture(p);
    const page = doc.addPage([s.width * 0.36, s.height * 0.36]);
    page.drawImage(await doc.embedJpg(s.data), { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    if (p.stamp) page.drawText(p.stamp, { x: 40, y: 20, size: 9 });
  }
  return doc.save();
}
