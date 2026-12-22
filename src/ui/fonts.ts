// The fonts that come with Cinderpanda. All use the SIL Open Font License and are stored with the app,
// so nothing is fetched from the internet. Each loads only when it is shown.
import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/cascadia-code';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/figtree';
import '@fontsource-variable/fira-code';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource-variable/hanken-grotesk';
import '@fontsource-variable/ibm-plex-sans';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/lexend';
import '@fontsource-variable/literata';
import '@fontsource-variable/lora';
import '@fontsource-variable/manrope';
import '@fontsource-variable/merriweather';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/nunito-sans';
import '@fontsource-variable/onest';
import '@fontsource-variable/open-sans';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/public-sans';
import '@fontsource-variable/red-hat-text';
import '@fontsource-variable/roboto';
import '@fontsource-variable/roboto-mono';
import '@fontsource-variable/rubik';
import '@fontsource-variable/source-code-pro';
import '@fontsource-variable/source-sans-3';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/work-sans';
import type { CustomFont } from '../shared/types.ts';
import { api } from './bridge.ts';

export type FontKind = 'Sans' | 'Serif' | 'Code' | 'On this PC' | 'Yours';
export interface Font { family: string; kind: FontKind; file?: string }

const bundled = (kind: FontKind, names: string): Font[] => names.split(', ').map((family) => ({ family, kind }));
export const BUNDLED: Font[] = [
  ...bundled('Sans', 'Geist, Inter, Figtree, DM Sans, Manrope, Plus Jakarta Sans, Public Sans, Source Sans 3, Work Sans, Onest, Hanken Grotesk, Instrument Sans, Nunito Sans, Open Sans, Roboto, IBM Plex Sans, Red Hat Text, Rubik, Lexend, Atkinson Hyperlegible Next'),
  ...bundled('Serif', 'Literata, Source Serif 4, Newsreader, Lora, Merriweather'),
  ...bundled('Code', 'JetBrains Mono, Geist Mono, Fira Code, Cascadia Code, Source Code Pro, Roboto Mono'),
];

const loaded = new Set<string>();
export async function loadCustomFonts(list: CustomFont[]) {
  await Promise.all(list.filter((f) => !loaded.has(f.file)).map(async (f) => {
    loaded.add(f.file);
    try { document.fonts.add(await new FontFace(f.family, (await api('fontData', { file: f.file })).slice().buffer).load()); } catch { loaded.delete(f.file); }
  }));
}

// A code font gives every letter the same width. Measured, because installed fonts don't say.
const canvas = document.createElement('canvas').getContext('2d')!;
export function isMono(family: string): boolean {
  canvas.font = `40px ${JSON.stringify(family)}, sans-serif`;
  return Math.abs(canvas.measureText('iiiii').width - canvas.measureText('WWWWW').width) < 1;
}
