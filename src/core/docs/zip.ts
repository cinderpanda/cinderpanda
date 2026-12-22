// Word, Excel and PowerPoint files are zip archives of XML. Opened with limits, because a tiny file
// can claim to hold gigabytes. Nothing in here ever touches the disk.
import { DOMParser, XMLSerializer, type Document, type Element, type Node } from '@xmldom/xmldom';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { DocError } from './types.ts';

export type { Document, Element, Node };
export type Parts = Record<string, Uint8Array>;
const MAX_PART = 80_000_000;
const MAX_ALL = 250_000_000;
const MAX_FILES = 8000;

export function unzip(data: Uint8Array): Parts {
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new DocError('This file is in an old Office format or protected by a password. Open it in Office and save it as a new, unprotected file.');
  let total = 0;
  let files = 0;
  try {
    // fflate unpacks each part into a buffer of the size the file claims, so a lie can't get past this.
    return unzipSync(data, {
      filter(f) {
        total += f.originalSize;
        if (++files > MAX_FILES || f.originalSize > MAX_PART || total > MAX_ALL) throw new DocError('This file unpacks to far more than its size suggests, so Cinderpanda did not open it.');
        return !f.name.endsWith('/');
      },
    });
  } catch (e) { throw e instanceof DocError ? e : new DocError('This file is damaged, or not what its name says.'); }
}
export const zip = (parts: Parts): Uint8Array => zipSync(parts, { level: 6 });

export function parseXml(data: Uint8Array | undefined, what = 'file'): Document {
  if (!data) throw new DocError(`A part of this ${what} is missing.`);
  const text = data[0] === 0xff && data[1] === 0xfe ? new TextDecoder('utf-16le').decode(data) : strFromU8(data);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new DocError('This file contains something Office files never have, so Cinderpanda did not open it.');
  try {
    return new DOMParser({ onError: (level, msg) => { if (level !== 'warning') throw new Error(msg); } }).parseFromString(text.replace(/^\ufeff/, ''), 'text/xml');
  } catch { throw new DocError(`This ${what} is damaged.`); }
}
export const xmlOf = (doc: Document | string): Uint8Array => strToU8(typeof doc === 'string' ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${doc}` : new XMLSerializer().serializeToString(doc));

// Characters XML can't hold are dropped. A model sometimes writes them.
export const clean = (s: unknown) => String(s).toWellFormed().replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '');
export const esc = (s: unknown) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const kids = (n: Node | undefined): Element[] => (n ? Array.from(n.childNodes).filter((c): c is Element => c.nodeType === 1) : []);
export const kid = (n: Node | undefined, name: string): Element | undefined => kids(n).find((c) => c.localName === name);
// Everything with this name below a node, in reading order.
export const all = (n: Document | Element, name: string): Element[] => Array.from(n.getElementsByTagNameNS('*', name));
export const attr = (n: Element | undefined, name: string): string | undefined => {
  for (const a of n ? Array.from(n.attributes) : []) if (a.name === name || a.localName === name) return a.value;
  return undefined;
};
export const within = (n: Node, name: string, stop?: Node): boolean => {
  for (let p = n.parentNode; p && p !== stop; p = p.parentNode) if ((p as Element).localName === name) return true;
  return false;
};
export const nearest = (n: Node, name: string): Element | undefined => {
  for (let p = n.parentNode; p; p = p.parentNode) if ((p as Element).localName === name) return p as Element;
  return undefined;
};
// Adds XML written as text. `ns` are the namespaces it uses.
export function addXml(parent: Element, xml: string, ns: string, before: Node | null = null) {
  const made = new DOMParser().parseFromString(`<x ${ns}>${xml}</x>`, 'text/xml').documentElement!;
  for (const c of Array.from(made.childNodes)) parent.insertBefore(parent.ownerDocument!.importNode(c, true), before);
}

// ---- relationships and content types ----
export interface Rel { id: string; type: string; target: string; external: boolean }
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relsPath = (part: string) => (part ? part.replace(/([^/]+)$/, '_rels/$1.rels') : '_rels/.rels');

// part '' stands for the file itself.
export function relsOf(parts: Parts, part: string): Rel[] {
  const file = parts[relsPath(part)];
  if (!file) return [];
  return all(parseXml(file), 'Relationship').map((r) => {
    const raw = attr(r, 'Target') ?? '';
    const external = attr(r, 'TargetMode') === 'External';
    const path = raw.startsWith('/') ? [] : part.split('/').slice(0, -1);
    if (!external) for (const x of raw.replace(/^\//, '').split('/')) if (x === '..') path.pop(); else if (x !== '.') path.push(x);
    return { id: attr(r, 'Id') ?? '', type: (attr(r, 'Type') ?? '').split('/').pop()!, target: external ? raw : path.join('/'), external };
  });
}
export function addRel(parts: Parts, part: string, type: string, target: string, external = false): string {
  const path = relsPath(part);
  const doc = parts[path] ? parseXml(parts[path]) : parseXml(xmlOf(`<Relationships xmlns="${PKG}/relationships"/>`));
  const used = new Set(all(doc, 'Relationship').map((r) => attr(r, 'Id')));
  let n = used.size + 1;
  while (used.has(`rId${n}`)) n++;
  addXml(doc.documentElement!, `<Relationship Id="rId${n}" Type="${REL}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`, `xmlns="${PKG}/relationships"`);
  parts[path] = xmlOf(doc);
  return `rId${n}`;
}
// Takes a part out of the file, with everything that points at it.
export function dropPart(parts: Parts, owner: string, type: string) {
  const path = relsPath(owner);
  const target = relsOf(parts, owner).find((r) => r.type === type)?.target;
  if (!target) return;
  const rels = parseXml(parts[path]);
  for (const r of all(rels, 'Relationship')) if ((attr(r, 'Type') ?? '').endsWith(`/${type}`)) r.parentNode!.removeChild(r);
  parts[path] = xmlOf(rels);
  const types = parseXml(parts['[Content_Types].xml']);
  for (const o of all(types, 'Override')) if (attr(o, 'PartName') === `/${target}`) o.parentNode!.removeChild(o);
  parts['[Content_Types].xml'] = xmlOf(types);
  delete parts[target];
}
export function addType(parts: Parts, part: string, type: string) {
  const doc = parseXml(parts['[Content_Types].xml']);
  if (all(doc, 'Override').some((o) => attr(o, 'PartName') === `/${part}`)) return;
  addXml(doc.documentElement!, `<Override PartName="/${part}" ContentType="${type}"/>`, `xmlns="${PKG}/content-types"`);
  parts['[Content_Types].xml'] = xmlOf(doc);
}

interface NewRel { id: string; type: string; target: string; external?: boolean }
export const CORE_REL = `${PKG}/relationships/metadata/core-properties`;
export const relsXml = (list: NewRel[]) => `<Relationships xmlns="${PKG}/relationships">${list.map((r) => `<Relationship Id="${r.id}" Type="${r.type.startsWith('http') ? r.type : `${REL}/${r.type}`}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
// The parts every Office file has: what is in it, where it starts, and its title. No author.
export const frame = (main: string, title: string, types: Record<string, string>): Parts => ({
  '[Content_Types].xml': xmlOf(`<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries({ ...types, 'docProps/core.xml': 'application/vnd.openxmlformats-package.core-properties+xml' }).map(([p, t]) => `<Override PartName="/${p}" ContentType="${t}"/>`).join('')}</Types>`),
  '_rels/.rels': xmlOf(relsXml([{ id: 'rId1', type: 'officeDocument', target: main }, { id: 'rId2', type: CORE_REL, target: 'docProps/core.xml' }])),
  'docProps/core.xml': xmlOf(`<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`),
});

// ---- replacing text that Office split over several runs ----
// `texts` are the text nodes of one paragraph. The new text takes the look of where the old one began.
// Works from the last place to the first, so what is still to come never moves.
export function replaceIn(texts: Element[], find: string, replace: string, newLines: (after: Element, lines: string[]) => void): number {
  const joined = texts.map((x) => x.textContent ?? '').join('');
  const places: number[] = [];
  for (let at = joined.indexOf(find); at >= 0; at = joined.indexOf(find, at + find.length)) places.push(at);
  const lines = clean(replace).split(/\r?\n/);
  for (const at of places.reverse()) {
    let pos = 0;
    let first = true;
    for (const node of texts) {
      const text = node.textContent ?? '';
      const a = Math.max(0, at - pos);
      const b = Math.min(text.length, at + find.length - pos);
      pos += text.length;
      if (b <= a) continue;
      const rest = text.slice(b);
      if (!first) setText(node, text.slice(0, a) + rest);
      else if (lines.length === 1) setText(node, text.slice(0, a) + lines[0] + rest);
      else { setText(node, text.slice(0, a) + lines[0]); newLines(node, [...lines.slice(1, -1), lines.at(-1) + rest]); }
      first = false;
    }
  }
  return places.length;
}
export function setText(node: Element, text: string) {
  node.textContent = clean(text);
  if (node.prefix === 'w') node.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
}
