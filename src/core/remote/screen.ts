// Some windows don't tell Windows what is in them: games, some programs, and browsers where that is switched
// off. Then Pawsteps takes a picture of that one window and Windows' own text recognition reads it. All of
// that happens on this PC, the picture is deleted right away, and no model gets to see it, only the words.
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Reading, Word } from '../ocr.ts';
import type { Hands } from './hands.ts';
import type { Item, Look } from './remote.ts';

export type Reader = (file: string, signal: AbortSignal) => Promise<Reading | undefined>;
export interface Spot { x: number; y: number; w: number; h: number } // in real pixels, from the corner of the window
const PAD = 7;
const WIDE_GAP = 1.6; // times the height of the line: further apart than words of one sentence

const around = (words: Word[]): Spot => {
  const [x, y] = [Math.min(...words.map((w) => w.x)), Math.min(...words.map((w) => w.y))];
  return { x, y, w: Math.max(...words.map((w) => w.x + w.w)) - x, h: Math.max(...words.map((w) => w.y + w.h)) - y };
};
const bare = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// Things next to each other are one line to the text recognition, but two buttons to a person.
export function pieces(lines: Word[][]): Word[][] {
  const out: Word[][] = [];
  for (const line of lines) {
    let piece: Word[] = [];
    for (const w of [...line].sort((a, b) => a.x - b.x)) {
      const last = piece.at(-1);
      if (last && w.x - (last.x + last.w) > WIDE_GAP * Math.max(last.h, w.h)) { out.push(piece); piece = []; }
      piece.push(w);
    }
    if (piece.length) out.push(piece);
  }
  return out.filter((p) => bare(p.map((w) => w.text).join('')).length > 1).sort((a, b) => a[0]!.y - b[0]!.y || a[0]!.x - b[0]!.x);
}

// A name in what was read: the whole piece first, then words inside of one, then a part of a word.
export function findWords(read: Word[][], on: string): Word[][] {
  const want = bare(on);
  if (!want) return [];
  const whole = read.filter((p) => bare(p.map((w) => w.text).join('')) === want);
  if (whole.length) return whole;
  const inside: Word[][] = [];
  for (const p of read) for (let i = 0; i < p.length; i++) {
    let text = '';
    for (let j = i; j < p.length && text.length < want.length; j++) { text += bare(p[j]!.text); if (text === want) { inside.push(p.slice(i, j + 1)); i = j; break; } }
  }
  if (inside.length || want.length < 4) return inside;
  return read.flatMap((p) => p.filter((w) => bare(w.text).includes(want)).map((w) => [w]));
}

export async function readScreen(hands: Hands, id: string, reader: Reader, signal: AbortSignal): Promise<{ words: Word[][]; wide: number; high: number }> {
  const file = join(tmpdir(), `cinderpanda-${randomUUID()}.png`);
  try {
    const { ok, w: wide, h: high } = await hands.ask<{ ok: boolean; w: number; h: number }>('picture', { id, file }, signal);
    return { words: ok ? pieces((await reader(file, signal))?.lines ?? []) : [], wide, high };
  } finally { await rm(file, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); }
}

export const asLook = (words: Word[][]): Look => ({ items: words.map((p) => ({ name: p.map((w) => w.text).join(' '), type: 'text', spot: around(p) })), more: 0, read: true });

export function asItem(words: Word[], wide: number, high: number): Item {
  const s = around(words);
  const [x, y] = [(s.x + s.w / 2) / wide, (s.y + s.h / 2) / high];
  return {
    name: words.map((w) => w.text).join(' '), type: 'text', at: `${y < 0.33 ? 'top' : y > 0.67 ? 'bottom' : 'middle'} ${x < 0.33 ? 'left' : x > 0.67 ? 'right' : 'center'}`,
    spot: { x: s.x - PAD, y: s.y - PAD, w: s.w + 2 * PAD, h: s.h + 2 * PAD },
  };
}
