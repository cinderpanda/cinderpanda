// Puts several screenshots into one picture, side by side in a grid. One picture costs a model far
// less than four, as long as the text in it stays readable. When it wouldn't, they stay separate.
export interface Size { width: number; height: number }
export interface Cell { x: number; y: number; width: number; height: number }
export interface Sheet extends Size { columns: number; rows: number; scale: number; cells: Cell[] }

const SIDE = 2400; // the longest side models still take in without shrinking it much themselves
const GAP = 12;
export const LABEL = 30; // the strip with the number above each picture
const READABLE = 0.6; // how far a picture may shrink, compared with how a model sees it alone
const ALONE = 1920; // models shrink larger pictures anyway

export function arrange(sizes: Size[], columns?: number): Sheet | undefined {
  if (sizes.length < 2 || sizes.length > 9) return undefined;
  const w = Math.max(...sizes.map((s) => s.width));
  const h = Math.max(...sizes.map((s) => s.height));
  const tries = (columns ? [Math.min(columns, sizes.length)] : sizes.map((_, i) => i + 1)).map((c) => {
    const r = Math.ceil(sizes.length / c);
    return { c, r, scale: Math.min(1, (SIDE - GAP * (c + 1)) / (c * w), (SIDE - GAP * (r + 1) - LABEL * r) / (r * h)), empty: c * r - sizes.length };
  });
  const best = tries.sort((a, b) => b.scale - a.scale || a.empty - b.empty || Math.abs(a.c * w - a.r * h) - Math.abs(b.c * w - b.r * h))[0];
  const cw = Math.max(1, Math.floor(w * best.scale));
  const ch = Math.max(1, Math.floor(h * best.scale));
  const cells = sizes.map((s, i): Cell => {
    const fit = Math.min(cw / s.width, ch / s.height, 1);
    return { x: GAP + (i % best.c) * (cw + GAP), y: GAP + LABEL + Math.floor(i / best.c) * (ch + LABEL + GAP), width: Math.max(1, Math.floor(s.width * fit)), height: Math.max(1, Math.floor(s.height * fit)) };
  });
  return { columns: best.c, rows: best.r, scale: best.scale, cells, width: GAP + best.c * (cw + GAP), height: GAP + best.r * (ch + LABEL + GAP) };
}
// Whether one picture would really be as good as several.
export function worthCombining(sizes: Size[]): Sheet | undefined {
  const sheet = arrange(sizes);
  return sheet && sheet.cells.every((c, i) => c.width / Math.min(sizes[i].width, ALONE * Math.min(1, sizes[i].width / Math.max(sizes[i].width, sizes[i].height))) >= READABLE) ? sheet : undefined;
}

// Digits of five by seven dots, so no font is needed to number the pictures.
const DIGITS = ['0E11191513110E', '040C040404040E', '0E11010204081F', '1F02040201110E', '02060A121F0202', '1F101E0101110E', '0608101E11110E', '1F010204080808', '0E11110E11110E', '0E11110F01020C'];
export function paint(sheet: Sheet, pictures: { bits: Uint8Array; width: number; height: number }[]): Uint8Array {
  const out = new Uint8Array(sheet.width * sheet.height * 4).fill(0xf2);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const dot = (x: number, y: number) => { const at = (y * sheet.width + x) * 4; if (at >= 0 && at + 3 < out.length) { out[at] = out[at + 1] = out[at + 2] = 0x18; } };
  pictures.forEach((p, i) => {
    const { x, y, width, height } = sheet.cells[i];
    const wide = Math.min(width, p.width);
    for (let row = 0; row < Math.min(height, p.height); row++) out.set(p.bits.subarray(row * p.width * 4, (row * p.width + wide) * 4), ((y + row) * sheet.width + x) * 4);
    const code = DIGITS[(i + 1) % 10];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if ((parseInt(code.slice(r * 2, r * 2 + 2), 16) >> (4 - c)) & 1) for (let a = 0; a < 9; a++) dot(x + 2 + c * 3 + (a % 3), y - LABEL + 5 + r * 3 + Math.floor(a / 3));
  });
  return out;
}
