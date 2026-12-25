// Themes. A theme is nine colours; everything else is worked out from them, and every text colour
// is moved until it is readable on the surface it sits on. So no theme, including the user's own,
// can end up with text that cannot be read.
import { m } from './i18n/mark.ts';
import type { Appearance, Theme, ThemeColors, Typography } from '../shared/types.ts';

type Rgb = [number, number, number];
const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const toHex = (c: Rgb) => '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

// OKLab keeps steps in lightness even to the eye, which plain RGB mixing does not.
function toLab(hex: string): Rgb {
  const [r, g, b] = toRgb(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab([L, a, b]: Rgb): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return toHex([4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => gam(Math.max(0, v))) as Rgb);
}
export function mix(a: string, b: string, t: number): string {
  const x = toLab(a); const y = toLab(b);
  return fromLab(x.map((v, i) => v + (y[i] - v) * t) as Rgb);
}
const luminance = (hex: string) => { const [r, g, b] = toRgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const worst = (c: string, on: string[]) => Math.min(...on.map((s) => contrast(c, s)));

// Moves a colour toward black or white, whichever works, until it reaches the ratio on every surface.
export function readable(color: string, on: string[], ratio: number): string {
  if (worst(color, on) >= ratio) return color;
  const ends = ['#000000', '#ffffff'].sort((a, b) => worst(b, on) - worst(a, on));
  for (let t = 0.04; t < 1; t += 0.04) { const c = mix(color, ends[0], t); if (worst(c, on) >= ratio) return c; }
  return ends[0];
}

const ORANGE = '#e8601c';
const ORANGE_DARK = '#f4732b';
const theme = (id: string, name: string, group: string, dark: boolean, c: Partial<ThemeColors> & Pick<ThemeColors, 'bg' | 'side' | 'text' | 'line'>): Theme => ({
  id, name, group, dark,
  colors: { chat: c.bg, reply: c.chat ?? c.bg, accent: dark ? ORANGE_DARK : ORANGE, accent2: dark ? '#c9a4ff' : '#6d4bb0', bubble: mix(c.chat ?? c.bg, c.accent ?? (dark ? ORANGE_DARK : ORANGE), dark ? 0.17 : 0.12), ...c },
});

export const THEMES: Theme[] = [
  theme('cinder-day', 'Cinder Day', m('Light'), false, { bg: '#fcfbfa', side: '#f5f1ee', line: '#e5dcd5', text: '#2b1a14' }),
  theme('sky', 'Sky', m('Light'), false, { bg: '#fafcff', side: '#eef3fa', line: '#d8e1ec', text: '#17202e', bubble: '#e3edfa', accent2: '#2563c9' }),
  theme('sage', 'Sage', m('Light'), false, { bg: '#fafcf9', side: '#eef3ec', line: '#d9e2d5', text: '#1c261b', bubble: '#e4eede', accent2: '#39764a' }),
  theme('cinder-night', 'Cinder Night', m('Dark'), true, { bg: '#1a1412', side: '#15100e', line: '#372c27', text: '#f4e9e1' }),
  theme('midnight', 'Midnight', m('Dark'), true, { bg: '#11151d', side: '#0c1017', line: '#262e3b', text: '#e6ebf3', bubble: '#1f2a3d', accent2: '#8ab4ff' }),
  theme('forest', 'Forest', m('Dark'), true, { bg: '#121815', side: '#0d1310', line: '#27332c', text: '#e5eee8', bubble: '#1e2e25', accent2: '#8fd3a6' }),
  theme('porcelain', 'Porcelain', m('Neutral'), false, { bg: '#fbfbfb', side: '#f2f2f2', line: '#dedede', text: '#1d1d1d', bubble: '#ebebeb', accent2: '#555555' }),
  theme('graphite', 'Graphite', m('Neutral'), true, { bg: '#1e1e1e', side: '#171717', line: '#343434', text: '#ececec', bubble: '#2f2f2f', accent2: '#b5b5b5' }),
  theme('terracotta', 'Terracotta', m('Warm'), false, { bg: '#fbf3ea', side: '#f3e5d6', line: '#e2cdb7', text: '#3a2115', bubble: '#f5d9c0', accent: '#d2511a', accent2: '#8a5a1f' }),
  theme('cocoa', 'Cocoa', m('Warm'), true, { bg: '#2a1d17', side: '#221712', line: '#4a372d', text: '#f7e8da', bubble: '#4a2d1b', accent2: '#e6bd6a' }),
  theme('blank', 'Blank', m('Minimal'), false, { bg: '#ffffff', side: '#ffffff', line: '#ececec', text: '#191919', bubble: '#f4f4f4', accent2: '#555555' }),
  theme('ink', 'Ink', m('Minimal'), true, { bg: '#0b0b0b', side: '#0b0b0b', line: '#232323', text: '#ededed', bubble: '#1b1b1b', accent2: '#a8a8a8' }),
  theme('contrast-light', 'Bright Contrast', m('High contrast'), false, { bg: '#ffffff', side: '#f0f0f0', line: '#767676', text: '#000000', bubble: '#ffe3d1', accent: '#c23f00', accent2: '#4b00a8' }),
  theme('contrast-dark', 'Dark Contrast', m('High contrast'), true, { bg: '#000000', side: '#000000', line: '#8c8c8c', text: '#ffffff', bubble: '#3a1c08', accent: '#ff8a3d', accent2: '#d9b8ff' }),
];

export const COLOR_NAMES: [keyof ThemeColors, string][] = [
  ['accent', m('Accent')], ['accent2', m('Second accent')], ['bg', m('Background')], ['side', m('Sidebar')], ['chat', m('Conversation')],
  ['bubble', m('Your messages')], ['reply', m('Cinderpanda\'s messages')], ['line', m('Borders')], ['text', m('Text')],
];

export const findTheme = (id: string, a: Appearance): Theme | undefined => [...a.custom, ...THEMES].find((x) => x.id === id);
export function activeTheme(a: Appearance, dark: boolean): Theme {
  return findTheme(dark ? a.dark : a.light, a) ?? THEMES.find((x) => x.id === (dark ? 'cinder-night' : 'cinder-day'))!;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function themeVars({ colors: c, dark }: Theme, look: Pick<Appearance, 'contrast' | 'radius' | 'density'>): Record<string, string> {
  const push = (clamp(look.contrast, 0, 100) - 50) / 50; // -1 to 1
  const raised = dark ? mix(c.bg, '#ffffff', 0.055) : mix(c.bg, '#ffffff', 0.7);
  const sunken = dark ? mix(c.bg, '#000000', 0.28) : mix(c.bg, c.text, 0.045);
  const line = push >= 0 ? mix(c.line, c.text, push * 0.45) : mix(c.line, c.bg, -push * 0.5);
  const pages = [c.bg, c.chat, raised, sunken];
  const hoverOn = (s: string) => mix(s, c.text, dark ? 0.09 : 0.065);
  const text = readable(c.text, [...pages, ...pages.map(hoverOn)], push > 0.5 ? 10 : 7);
  const min = push > 0.5 ? 7 : 4.5;
  const soft = (on: string[], base: string, t: number) => readable(mix(base, on[0], t - push * 0.12), on, min);
  const picked = hoverOn(raised); // behind the chosen one in a list
  const accentText = readable(c.accent, [...pages, c.side, picked], min);
  const wash = mix(c.chat, c.accent, dark ? 0.17 : 0.12);
  const onSide = readable(c.text, [c.side, hoverOn(c.side)], 7);
  const good = readable(dark ? '#7cc797' : '#2f7d4f', [...pages, picked], 4.5);
  const bad = readable(dark ? '#ff9187' : '#b3261e', [...pages, picked], 4.5);
  const badWash = mix(c.bg, bad, 0.12);
  return {
    '--bg': c.bg, '--chat': c.chat, '--side': c.side, '--raised': raised, '--sunken': sunken, '--hover': hoverOn(raised), '--line': line,
    '--text': text, '--soft': soft([...pages, hoverOn(raised)], text, 0.3), '--faint': soft([...pages, hoverOn(raised)], text, 0.42),
    '--on-side': onSide, '--side-soft': soft([c.side, hoverOn(c.side)], onSide, 0.36), '--side-hover': hoverOn(c.side),
    '--bubble': c.bubble, '--on-bubble': readable(c.text, [c.bubble], 7), '--reply': c.reply,
    '--cinder': c.accent, '--cinder-text': accentText, '--cinder-wash': wash, '--on-wash': readable(c.accent, [wash], 4.5),
    '--on-cinder': contrast(c.accent, '#2a1006') >= 4.5 ? '#2a1006' : readable('#ffffff', [c.accent], 4.5),
    '--second': readable(c.accent2, pages, min), '--good': good, '--bad': bad, '--bad-wash': badWash, '--on-bad-wash': readable(bad, [badWash], 4.5),
    '--code-a': readable(c.accent, [sunken], 4.5), '--code-b': readable(good, [sunken], 4.5), '--code-c': readable(c.accent2, [sunken], 4.5), '--code-d': readable(mix(text, sunken, 0.42), [sunken], 4.5),
    '--shadow': dark ? '0 1px 2px rgb(0 0 0 / .3), 0 10px 32px rgb(0 0 0 / .28)' : `0 1px 2px ${c.text}0d, 0 8px 28px ${c.text}14`,
    '--r': `${clamp(look.radius, 0, 20)}px`, '--d': { compact: '.8', comfortable: '1', spacious: '1.22' }[look.density] ?? '1',
    'color-scheme': dark ? 'dark' : 'light',
  };
}

const fontStack = (family: string, fallback: string) => `${JSON.stringify(family + ' Variable')}, ${JSON.stringify(family)}, ${fallback}`;
export function typeVars(f: Typography): Record<string, string> {
  return {
    '--ui': fontStack(f.ui, '"Segoe UI", sans-serif'), '--read': fontStack(f.read, '"Segoe UI", sans-serif'), '--mono': fontStack(f.code, 'Consolas, monospace'),
    '--ui-size': `${clamp(f.uiSize, 12, 20)}px`, '--read-size': `${clamp(f.readSize, 13, 24)}px`, '--code-size': `${clamp(f.codeSize, 11, 20)}px`,
    '--w': String(clamp(f.weight, 300, 600)), '--lh': String(clamp(f.lineHeight, 1.3, 2.1)),
  };
}

export const DEFAULT_LOOK = { contrast: 50, radius: 10, density: 'comfortable' as const };
export const DEFAULT_TYPE: Typography = { ui: 'Geist', read: 'Geist', code: 'JetBrains Mono', uiSize: 15, readSize: 16, codeSize: 13, weight: 400, lineHeight: 1.65 };
