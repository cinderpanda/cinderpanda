// Writing on a PDF: stamps, highlights, notes and forms.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fontkit from 'fontkit';
import { degrees, PDFArray, PDFCheckBox, PDFDict, type PDFDocument, PDFDropdown, type PDFField, type PDFFont, PDFHexString, PDFName, PDFOptionList, type PDFPage, PDFRadioGroup, PDFRef, PDFSignature, PDFString, PDFTextField, rgb } from '@cantoo/pdf-lib';
import type { PdfContent, PdfField, PdfMark, PdfResult, PdfStamp } from './pdf.ts';
import { load, N, save, SIGNED, signed } from './pdf-pages.ts';
import { corners, find, open, type PageText, textOf } from './pdf-text.ts';
import { checkCount, DocError, short } from './types.ts';

const COLORS: Record<string, string> = { black: '000000', white: 'ffffff', gray: '808080', red: 'd92b2b', orange: 'f07a1f', yellow: 'ffd83d', green: '3aa655', blue: '2b6cd9', purple: '8a4fd0', pink: 'f28ab8' };
function color(name: string): [number, number, number] {
  const hex = COLORS[name.toLowerCase()] ?? name.replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) throw new DocError(`"${short(name)}" is not a color. Use ${Object.keys(COLORS).join(', ')} or a code like #ff8800.`);
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
}

// A font that has every letter of the text, so Polish, Greek, Russian, Japanese, Korean and Chinese
// come out right. The first one comes with Cinderpanda, the others with Windows. Only used letters go in.
const FONTS: [string, string?][] = [['LiberationSans-Regular.ttf'], ['C:\\Windows\\Fonts\\segoeui.ttf'], ['C:\\Windows\\Fonts\\YuGothR.ttc', 'YuGothic-Regular'], ['C:\\Windows\\Fonts\\malgun.ttf'], ['C:\\Windows\\Fonts\\msyh.ttc', 'MicrosoftYaHei']];
function fonts(doc: PDFDocument, library: string) {
  const got = new Map<string, { font: PDFFont; has: Set<number> } | undefined>();
  doc.registerFontkit(fontkit as never);
  return async (text: string): Promise<PDFFont> => {
    const letters = [...new Set(text.replace(/[\r\n\t]/g, ''))];
    let missing = letters;
    for (const [file, postscriptName] of FONTS) {
      if (!got.has(file)) {
        const path = file.includes(':') ? file : join(library, 'standard_fonts', file);
        try {
          const font = existsSync(path) ? await doc.embedFont(readFileSync(path), { subset: true, postscriptName }) : undefined;
          got.set(file, font && { font, has: new Set(font.getCharacterSet()) });
        } catch { got.set(file, undefined); }
      }
      const f = got.get(file);
      if (!f) continue;
      const lacks = letters.filter((c) => !f.has.has(c.codePointAt(0)!));
      if (!lacks.length) return f.font;
      if (lacks.length < missing.length) missing = lacks;
    }
    throw new DocError(`Cinderpanda has no font on this PC for: ${missing.slice(0, 10).join(' ')}`);
  };
}

// A page can be stored sideways and shown turned. `at` takes a place as people see it, from the
// bottom left corner, and says where that is on the page as it is stored.
export function view(page: PDFPage) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const x = Math.max(media.x, crop.x);
  const y = Math.max(media.y, crop.y);
  const w = Math.min(media.x + media.width, crop.x + crop.width) - x;
  const h = Math.min(media.y + media.height, crop.y + crop.height) - y;
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const at = (vx: number, vy: number): [number, number] => (turn === 90 ? [x + w - vy, y + vx] : turn === 180 ? [x + w - vx, y + h - vy] : turn === 270 ? [x + vy, y + h - vx] : [x + vx, y + vy]);
  return { width: turn % 180 ? h : w, height: turn % 180 ? w : h, turn, at };
}
// Two pages can share one list. What is written on one of them must not show up on the other.
function ownLists(page: PDFPage) {
  for (const k of ['Contents', 'Annots']) { const list = page.node.lookup(N(k)); if (list instanceof PDFArray) page.node.set(N(k), list.clone()); }
}
const changed = (doc: PDFDocument) => (signed(doc) ? [SIGNED] : []);

export async function stamp({ data, stamps }: { data: Uint8Array; stamps: PdfStamp[] }, library: string): Promise<PdfResult> {
  const doc = await load(data);
  const notes = changed(doc);
  const font = fonts(doc, library);
  const all = doc.getPages();
  const started = new Set<PDFPage>();
  for (const s of stamps) {
    if (!s.text?.trim() === !s.image) throw new DocError('A stamp is either a text or a picture.');
    const place = s.place ?? 'bottom';
    const [r, g, b] = color(s.color ?? (place === 'center' ? 'gray' : 'black'));
    const opacity = Math.min(1, Math.max(0.02, s.opacity ?? (place === 'center' && s.text ? 0.25 : 1)));
    const angle = s.angle ?? (place === 'center' && s.text ? 45 : 0);
    const turn = (angle * Math.PI) / 180;
    const image = s.image && (await (s.image[0] === 0x89 ? doc.embedPng(s.image) : doc.embedJpg(s.image)).catch(() => { throw new DocError('Cinderpanda can stamp PNG and JPEG pictures only.'); }));
    for (const n of s.pages ?? all.map((_, i) => i + 1)) {
      const page = all[n - 1];
      if (!page) throw new DocError(`There is no page ${n}. This PDF has ${all.length}.`);
      if (!started.has(page)) { started.add(page); ownLists(page); }
      const v = view(page);
      const lines = (s.text ?? '').replaceAll('{page}', String(n)).replaceAll('{pages}', String(all.length)).split(/\r?\n/);
      const f = image ? undefined : await font(lines.join(''));
      const wide = (size: number) => Math.max(...lines.map((l) => f!.widthOfTextAtSize(l, size)), 1);
      // A text across the page fills most of it, everything else stays as small as a page number.
      let size = s.size ?? (place === 'center' ? Math.min(120, (Math.hypot(v.width * Math.cos(turn), v.height * Math.sin(turn)) * 0.75) / wide(1)) : 10);
      if (f) size = Math.min(size, (Math.max(v.width, v.height) * 1.1) / wide(1));
      const w = image ? (v.width * Math.min(100, s.size ?? 25)) / 100 : wide(size);
      const h = image ? (w * image.height) / image.width : size * 1.2 * lines.length;
      const margin = Math.min(28, v.width / 10);
      const halfW = (Math.abs(w * Math.cos(turn)) + Math.abs(h * Math.sin(turn))) / 2 + margin;
      const halfH = (Math.abs(w * Math.sin(turn)) + Math.abs(h * Math.cos(turn))) / 2 + margin;
      const cx = place.endsWith('left') ? halfW : place.endsWith('right') ? v.width - halfW : v.width / 2;
      const cy = place.startsWith('top') ? v.height - halfH : place.startsWith('bottom') ? halfH : v.height / 2;
      const put = (dx: number, dy: number) => { const [x, y] = v.at(cx + dx * Math.cos(turn) - dy * Math.sin(turn), cy + dx * Math.sin(turn) + dy * Math.cos(turn)); return { x, y, rotate: degrees(angle + v.turn), opacity }; };
      if (image) page.drawImage(image, { ...put(-w / 2, -h / 2), width: w, height: h });
      else lines.forEach((l, i) => l && page.drawText(l, { ...put(-f!.widthOfTextAtSize(l, size) / 2, h / 2 - size * 1.2 * i - size * 0.95), size, font: f, color: rgb(r, g, b) }));
    }
  }
  return { data: await save(doc), pages: all.length, notes };
}

const KIND = { highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut', note: 'Text' } as const;

export async function mark({ data, marks, by = 'Cinderpanda', at = Date.now() }: { data: Uint8Array; marks: PdfMark[]; by?: string; at?: number }, library: string): Promise<PdfResult & { marked: number }> {
  const doc = await load(data);
  const notes = changed(doc);
  const measure = await fonts(doc, library)('a');
  const share = (s: string, n: number) => { try { return n >= s.length ? 1 : measure.widthOfTextAtSize(s.slice(0, n), 10) / measure.widthOfTextAtSize(s, 10); } catch { return n / s.length; } };
  const reader = await open(data, library);
  const pages = doc.getPages();
  const texts: PageText[] = [];
  const started = new Set<PDFPage>();
  let marked = 0;
  for (const m of marks) {
    if (!KIND[m.kind]) throw new DocError('A mark is a highlight, underline, strike or note.');
    if (m.page !== undefined && !pages[m.page - 1]) throw new DocError(`There is no page ${m.page}. This PDF has ${pages.length}.`);
    if (m.kind === 'note' && !m.note?.trim()) throw new DocError('Say what the note should say.');
    const spots: { page: number; quads: number[][] }[] = [];
    if (m.find) {
      for (let n = m.page ?? 1; n <= (m.page ?? pages.length); n++) {
        const text = (texts[n] ??= await textOf(reader, n));
        for (const hit of find(text, m.find)) spots.push({ page: n, quads: corners(text, hit, share) });
      }
      checkCount(spots.length, { find: m.find, replace: '', every: m.every });
    } else if (m.kind === 'note' && m.page) spots.push({ page: m.page, quads: [] });
    else throw new DocError('Say which text to mark.');
    for (const { page: n, quads } of spots) {
      const page = pages[n - 1]!;
      if (!started.has(page)) { started.add(page); ownLists(page); }
      draw(doc, page, m, quads, by, at);
      marked++;
    }
  }
  await reader.loadingTask.destroy();
  return { data: await save(doc), pages: pages.length, notes, marked };
}

function draw(doc: PDFDocument, page: PDFPage, m: PdfMark, quads: number[][], by: string, at: number) {
  const { context } = doc;
  const rgbOf = color(m.color ?? { highlight: 'yellow', note: 'yellow', underline: 'blue', strike: 'red' }[m.kind]);
  const c = rgbOf.map((v) => v.toFixed(3)).join(' ');
  const f = (v: number) => v.toFixed(2);
  let rect: number[];
  let ops = '';
  if (m.kind === 'note') {
    // A small sheet of paper left of the text, or in the top right corner.
    const v = view(page);
    const [a, b] = quads[0] ?? v.at(v.width - 40, v.height - 22);
    const side = quads[0] ? 18 : 0;
    rect = [a! - side, b! - 16, a! - side + 16, b!];
    const [x, y] = rect as [number, number];
    ops = `${c} rg 0.35 G 0.8 w ${f(x + 0.5)} ${f(y + 0.5)} 15 15 re B ${[4.5, 8, 11.5].map((d) => `${f(x + 3.5)} ${f(y + d)} m ${f(x + 12.5)} ${f(y + d)} l S`).join(' ')}`;
  } else {
    const xs = quads.flatMap((q) => [q[0]!, q[2]!, q[4]!, q[6]!]);
    const ys = quads.flatMap((q) => [q[1]!, q[3]!, q[5]!, q[7]!]);
    rect = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1];
    for (const q of quads) {
      const [ax, ay, bx, by2, cx, cy, dx, dy] = q as [number, number, number, number, number, number, number, number];
      const line = (t: number) => `${c} RG 1.2 w ${f(cx + (ax - cx) * t)} ${f(cy + (ay - cy) * t)} m ${f(dx + (bx - dx) * t)} ${f(dy + (by2 - dy) * t)} l S `;
      ops += m.kind === 'highlight' ? `${c} rg ${f(ax)} ${f(ay)} m ${f(bx)} ${f(by2)} l ${f(dx)} ${f(dy)} l ${f(cx)} ${f(cy)} l h f ` : line(m.kind === 'underline' ? 0.1 : 0.45);
    }
  }
  const look = context.register(context.flateStream(`/G gs ${ops}`, { Type: 'XObject', Subtype: 'Form', BBox: rect, Resources: { ExtGState: { G: m.kind === 'highlight' ? { BM: 'Multiply' } : { ca: 1 } } } } as never));
  const note = context.obj({ Type: 'Annot', Subtype: KIND[m.kind], Rect: rect, C: rgbOf, F: 4, P: page.ref, AP: { N: look } } as never) as unknown as PDFDict;
  if (quads.length && m.kind !== 'note') note.set(N('QuadPoints'), context.obj(quads.flat()));
  if (m.kind === 'note') note.set(N('Name'), N('Note'));
  if (m.note) note.set(N('Contents'), PDFHexString.fromText(m.note));
  note.set(N('T'), PDFHexString.fromText(by));
  note.set(N('M'), PDFString.fromDate(new Date(at)));
  page.node.addAnnot(context.register(note));
}

// The choices of a list, as they are shown and as the form saves them.
const choices = (f: PDFDropdown | PDFOptionList) => f.acroField.getOptions().map(({ value, display }) => ({ saved: value.decodeText(), shown: (display ?? value).decodeText() }));
const chosen = (f: PDFDropdown | PDFOptionList) => { const all = choices(f); return f.getSelected().map((v) => all.find((o) => o.saved === v)?.shown ?? v); };
const kind = (f: PDFField): PdfField['type'] => (f instanceof PDFTextField ? 'text' : f instanceof PDFCheckBox ? 'checkbox' : f instanceof PDFRadioGroup || f instanceof PDFDropdown ? 'choice' : f instanceof PDFOptionList ? 'list' : f instanceof PDFSignature ? 'signature' : 'button');

export function fieldsOf(doc: PDFDocument): Pick<PdfContent, 'fields' | 'signed' | 'adobe'> {
  const form = doc.catalog.lookup(N('AcroForm'));
  if (!(form instanceof PDFDict)) return { fields: [], signed: false };
  const adobe = !!form.lookup(N('XFA'));
  const page = new Map<unknown, number>();
  doc.getPages().forEach((p, i) => { const a = p.node.Annots(); if (a) for (const r of a.asArray()) page.set(r instanceof PDFRef ? doc.context.lookup(r) : r, i + 1); });
  const fields = doc.getForm().getFields().map((f): PdfField => {
    const type = kind(f);
    const secret = f instanceof PDFTextField && f.isPassword();
    const value = f instanceof PDFTextField ? (secret ? undefined : f.getText()) : f instanceof PDFCheckBox ? f.isChecked() : f instanceof PDFRadioGroup ? f.getSelected() : f instanceof PDFDropdown ? chosen(f)[0] : f instanceof PDFOptionList ? chosen(f) : undefined;
    const options = f instanceof PDFRadioGroup ? f.getOptions() : f instanceof PDFDropdown || f instanceof PDFOptionList ? choices(f).map((o) => o.shown) : undefined;
    return { name: f.getName(), type, value, options, page: page.get(f.acroField.getWidgets()[0]?.dict), required: f.isRequired() || undefined, locked: f.isReadOnly() || undefined, max: f instanceof PDFTextField ? f.getMaxLength() : undefined };
  });
  return { fields, signed: signed(doc), ...(adobe && !fields.length ? { adobe } : {}) };
}

export async function fill({ data, values, flatten = false }: { data: Uint8Array; values: Record<string, string | boolean | string[]>; flatten?: boolean }, library: string): Promise<PdfResult> {
  const doc = await load(data);
  const { fields: known, adobe } = fieldsOf(doc);
  if (!known.length) throw new DocError(adobe ? 'This form only works in Adobe programs. Cinderpanda can\'t fill it.' : 'This PDF has no form fields. Text can be stamped on it instead.');
  const notes = changed(doc);
  const form = doc.getForm();
  const font = fonts(doc, library);
  const fields = new Map(form.getFields().map((f) => [f.getName(), f]));
  const pick = (f: PDFField, want: string, all: string[]) => {
    const same = all.find((o) => o === want) ?? all.find((o) => o.trim().toLowerCase() === want.trim().toLowerCase());
    if (same === undefined) throw new DocError(`"${short(want)}" is not a choice of "${f.getName()}". It has: ${all.slice(0, 40).join(', ')}. Nothing was changed.`);
    return same;
  };
  const dress = async (f: PDFField, text: string) => { (f as PDFTextField).defaultUpdateAppearances(await font(text)); };
  for (const [name, value] of Object.entries(values)) {
    const f = fields.get(name);
    if (!f) throw new DocError(`There is no field called "${short(name)}". The form has: ${[...fields.keys()].slice(0, 40).join(', ')}. Nothing was changed.`);
    if (f.isReadOnly()) throw new DocError(`The field "${name}" is locked in this form. Nothing was changed.`);
    if (f instanceof PDFTextField) {
      const text = Array.isArray(value) ? value.join('\n') : typeof value === 'boolean' ? (value ? 'X' : '') : value;
      const max = f.getMaxLength();
      if (max !== undefined && text.length > max) throw new DocError(`"${short(text)}" is too long for "${name}". It takes ${max} characters. Nothing was changed.`);
      f.setText(text || undefined);
      await dress(f, text);
    } else if (f instanceof PDFCheckBox) {
      if (typeof value !== 'boolean') throw new DocError(`"${name}" is a box to tick. Use true or false. Nothing was changed.`);
      if (value) f.check(); else f.uncheck();
      if (f.needsAppearancesUpdate()) f.defaultUpdateAppearances();
    } else if (f instanceof PDFRadioGroup) {
      f.select(pick(f, String(value), f.getOptions()));
      if (f.needsAppearancesUpdate()) f.defaultUpdateAppearances();
    } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
      const all = choices(f);
      const list = (Array.isArray(value) ? value : [String(value)]).map((v) => (f instanceof PDFDropdown && f.isEditable() && !all.some((o) => o.shown.toLowerCase() === v.toLowerCase()) ? v : pick(f, v, all.map((o) => o.shown))));
      if (list.length > 1 && !f.isMultiselect()) throw new DocError(`Only one choice fits in "${name}". Nothing was changed.`);
      f.select(list);
      await dress(f, all.map((o) => o.shown).concat(list).join(''));
      // What the form saves can differ from what it shows.
      const saved = list.map((v) => PDFHexString.fromText(all.find((o) => o.shown === v)?.saved ?? v));
      f.acroField.dict.set(N('V'), saved.length === 1 ? saved[0]! : doc.context.obj(saved));
    } else throw new DocError(`"${name}" is a ${f instanceof PDFSignature ? 'signature' : 'button'}. Cinderpanda can't fill that. Nothing was changed.`);
  }
  const dict = doc.catalog.lookup(N('AcroForm'), PDFDict);
  if (dict.lookup(N('CO'))) notes.push('This form calculates some fields by itself. Cinderpanda does not do that, so check the sums.');
  if (flatten) {
    for (const f of fields.values()) {
      for (const w of f.acroField.getWidgets()) if (w.getFlags() & 0x22) w.setNormalAppearance(doc.context.register(doc.context.flateStream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] } as never))); // what is hidden stays hidden
      if ((f instanceof PDFTextField || f instanceof PDFDropdown || f instanceof PDFOptionList) && f.needsAppearancesUpdate()) await dress(f, f instanceof PDFTextField ? (f.getText() ?? '') : choices(f).map((o) => o.shown).concat(chosen(f)).join(''));
    }
    form.flatten({ updateFieldAppearances: false });
    doc.catalog.delete(PDFName.of('AcroForm'));
  }
  return { data: await save(doc), pages: doc.getPageCount(), notes };
}
