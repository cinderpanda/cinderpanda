// Taking out, ordering, turning and joining pages.
//
// Pages are moved inside their own file, not copied into a new one, so links, forms, bookmarks and
// attachments survive. What belongs to a page that was taken out is really removed from the file.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFObject, PDFObjectCopier, PDFPageTree, PDFRef, PDFStream, PDFString } from '@cantoo/pdf-lib';
import type { PagePlan, PdfPart, PdfResult } from './pdf.ts';
import { DocError } from './types.ts';

export const N = (s: string) => PDFName.of(s);
export const textOfObject = (o: unknown) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFName ? o.decodeText() : undefined);

export async function load(data: Uint8Array): Promise<PDFDocument> {
  let doc: PDFDocument;
  try { doc = await PDFDocument.load(data, { updateMetadata: false, ignoreEncryption: true, parseSpeed: 2000 }); } catch { throw new DocError('This is not a PDF, or it is damaged.'); }
  if (doc.context.trailerInfo.Encrypt) throw new DocError('This PDF is locked or protected against changes. Cinderpanda doesn\'t change those. Save a copy without protection first.');
  let n = 0;
  try { n = doc.getPageCount(); } catch { /* said below */ }
  if (!n) throw new DocError('This is not a PDF, or it is damaged.');
  return doc;
}
export const save = (doc: PDFDocument) => doc.save({ updateFieldAppearances: false, addDefaultPage: false });

// A signature says that nothing changed since it was made.
export function signed(doc: PDFDocument): boolean {
  const look = (list: PDFObject | undefined, depth = 0): boolean => list instanceof PDFArray && depth < 20 && list.asArray().some((r) => {
    const f = doc.context.lookup(r);
    return f instanceof PDFDict && ((f.lookup(N('FT')) === N('Sig') && !!f.lookup(N('V'))) || look(f.lookup(N('Kids')), depth + 1));
  });
  const form = doc.catalog.lookup(N('AcroForm'));
  return form instanceof PDFDict && look(form.lookup(N('Fields')));
}
export const SIGNED = 'It had a digital signature, which is no longer valid after this change.';

// Every page gets what it inherited, and the tree of pages becomes one flat list.
function pageRefs(doc: PDFDocument): PDFRef[] {
  const seen = new Set<PDFRef>();
  return doc.getPages().map(({ node, ref }) => {
    for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) { const v = node.getInheritableAttribute(N(key)); if (v && !node.get(N(key))) node.set(N(key), v); }
    const own = seen.has(ref) ? doc.context.register(node.clone()) : ref;
    seen.add(own);
    return own;
  });
}
function setPages(doc: PDFDocument, refs: PDFRef[]) {
  const root = PDFPageTree.withContext(doc.context);
  root.set(N('Kids'), doc.context.obj(refs));
  root.set(N('Count'), PDFNumber.of(refs.length));
  const tree = doc.context.register(root);
  for (const r of refs) doc.context.lookup(r, PDFDict).set(N('Parent'), tree);
  doc.catalog.set(N('Pages'), tree);
  doc['pageCache'].invalidate();
}

// Links can name their target. The names are looked up once and written out, so they still work
// after the list of names is gone.
function targets(doc: PDFDocument): (o: PDFObject | undefined) => PDFArray | undefined {
  const { context, catalog } = doc;
  const names = new Map<string, PDFObject>();
  const old = catalog.lookup(N('Dests'));
  if (old instanceof PDFDict) for (const [k, v] of old.entries()) names.set(k.decodeText(), v);
  const walk = (node: PDFObject | undefined, depth: number) => {
    if (!(node instanceof PDFDict) || depth > 30) return;
    const list = node.lookup(N('Names'));
    if (list instanceof PDFArray) for (let i = 0; i + 1 < list.size(); i += 2) names.set(textOfObject(list.lookup(i)) ?? '', list.get(i + 1));
    const kids = node.lookup(N('Kids'));
    if (kids instanceof PDFArray) for (const k of kids.asArray()) walk(context.lookup(k), depth + 1);
  };
  const all = catalog.lookup(N('Names'));
  if (all instanceof PDFDict) walk(all.lookup(N('Dests')), 0);
  const array = (o: PDFObject | undefined, depth = 0): PDFArray | undefined => {
    const v = o instanceof PDFRef ? context.lookup(o) : o;
    if (v instanceof PDFArray) return v;
    if (depth > 3) return undefined;
    if (v instanceof PDFDict) return array(v.get(N('D')), depth + 1);
    const name = textOfObject(v);
    return name === undefined ? undefined : array(names.get(name), depth + 1);
  };
  return array;
}
// Writes the target of a link or bookmark out. Returns false when it led to a page that is gone.
function settle(o: PDFDict, target: ReturnType<typeof targets>, gone: Set<PDFRef>): boolean {
  const action = o.lookup(N('A'));
  const goes = action instanceof PDFDict && action.lookup(N('S')) === N('GoTo');
  const raw = goes ? action.get(N('D')) : o.get(N('Dest'));
  if (!raw) return true;
  const to = target(raw);
  if (!to) return true;
  const page = to.get(0);
  if (page instanceof PDFRef && gone.has(page)) return false;
  if (goes) action.set(N('D'), to); else o.set(N('Dest'), to);
  return true;
}
function bookmarks(doc: PDFDocument, target: ReturnType<typeof targets>, gone: Set<PDFRef>) {
  const root = doc.catalog.lookup(N('Outlines'));
  if (!(root instanceof PDFDict)) return;
  const seen = new Set<PDFObject>();
  // Keeps an entry when its page is still there or something below it is.
  const walk = (parent: PDFDict, depth: number): number => {
    const kept: PDFRef[] = [];
    for (let ref = parent.get(N('First')); ref instanceof PDFRef && depth < 40;) {
      const item: PDFObject | undefined = doc.context.lookup(ref);
      if (!(item instanceof PDFDict) || seen.has(item)) break;
      seen.add(item);
      const next = item.get(N('Next'));
      const here = settle(item, target, gone);
      const below = walk(item, depth + 1);
      if (!here) { item.delete(N('Dest')); item.delete(N('A')); }
      if (here || below) kept.push(ref);
      ref = next;
    }
    chain(doc, parent, kept);
    return kept.length;
  };
  if (!walk(root, 0)) doc.catalog.delete(N('Outlines'));
}
function chain(doc: PDFDocument, parent: PDFDict, items: PDFRef[]) {
  for (const k of ['First', 'Last', 'Count']) parent.delete(N(k));
  if (!items.length) return;
  parent.set(N('First'), items[0]!);
  parent.set(N('Last'), items.at(-1)!);
  parent.set(N('Count'), PDFNumber.of(items.length));
  items.forEach((r, i) => {
    const d = doc.context.lookup(r, PDFDict);
    for (const [k, v] of [['Prev', items[i - 1]], ['Next', items[i + 1]]] as const) if (v) d.set(N(k), v); else d.delete(N(k));
  });
}

const without = (list: PDFObject | undefined, gone: (r: PDFObject) => boolean) => { if (list instanceof PDFArray) for (let i = list.size() - 1; i >= 0; i--) if (gone(list.get(i))) list.remove(i); return list instanceof PDFArray ? list.size() : 0; };

// The fields of a form that stood on a page that is gone, with everything typed into them.
function dropFields(doc: PDFDocument, page: PDFDict) {
  const annots = page.lookup(N('Annots'));
  const form = doc.catalog.lookup(N('AcroForm'));
  if (!(annots instanceof PDFArray)) return;
  for (const ref of annots.asArray()) {
    if (!(ref instanceof PDFRef)) continue;
    let at: PDFRef = ref;
    for (let i = 0; i < 30; i++) {
      const up = (doc.context.lookup(at) as PDFDict | undefined)?.get?.(N('Parent'));
      const parent = up instanceof PDFRef ? doc.context.lookup(up) : undefined;
      if (!(parent instanceof PDFDict)) { if (form instanceof PDFDict) { without(form.lookup(N('Fields')), (r) => r === at); without(form.lookup(N('CO')), (r) => r === at); } break; }
      if (without(parent.lookup(N('Kids')), (r) => r === at)) break;
      doc.context.delete(at);
      at = up as PDFRef;
    }
    doc.context.delete(ref);
  }
}
// Leaves only what can still be reached, so nothing of a removed page stays hidden in the file.
function sweep(doc: PDFDocument) {
  const { context } = doc;
  const kept = new Set<PDFRef>();
  const todo: (PDFObject | undefined)[] = [context.trailerInfo.Root, context.trailerInfo.Info];
  while (todo.length) {
    const o = todo.pop();
    if (o instanceof PDFRef) { if (!kept.has(o)) { kept.add(o); todo.push(context.lookup(o)); } }
    else if (o instanceof PDFDict) for (const [, v] of o.entries()) todo.push(v);
    else if (o instanceof PDFArray) todo.push(...o.asArray());
    else if (o instanceof PDFStream) todo.push(o.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!kept.has(ref)) context.delete(ref);
}

function rearrange(doc: PDFDocument, plan: PagePlan[]): string[] {
  const refs = pageRefs(doc);
  for (const { page, turn = 0 } of plan) {
    if (!refs[page - 1]) throw new DocError(`There is no page ${page}. This PDF has ${refs.length}.`);
    if (turn % 90) throw new DocError('Pages can be turned by 90, 180 or 270 degrees.');
  }
  if (!plan.length) throw new DocError('Nothing would be left. Keep at least one page.');
  if (new Set(plan.map((p) => p.page)).size < plan.length) throw new DocError('Name each page only once.');
  const notes = signed(doc) ? [SIGNED] : [];
  const next = plan.map((p) => refs[p.page - 1]!);
  plan.forEach(({ turn = 0 }, i) => {
    const node = doc.context.lookup(next[i]!, PDFDict);
    const now = node.lookup(N('Rotate'));
    if (turn) node.set(N('Rotate'), PDFNumber.of((((now instanceof PDFNumber ? now.asNumber() : 0) + turn) % 360 + 360) % 360));
  });
  const gone = new Set(refs.filter((r) => !next.includes(r)));
  const target = targets(doc);
  const { catalog, context } = doc;
  if (gone.size) {
    for (const r of next) {
      const page = context.lookup(r, PDFDict);
      const annots = page.lookup(N('Annots'));
      without(annots, (a) => { const d = context.lookup(a); return d instanceof PDFDict && !settle(d, target, gone); });
      page.delete(N('B'));
    }
    bookmarks(doc, target, gone);
    const open = catalog.lookup(N('OpenAction'));
    const to = open instanceof PDFDict ? target(open.get(N('D'))) : open instanceof PDFArray ? open : undefined;
    if (to && gone.has(to.get(0) as PDFRef)) catalog.delete(N('OpenAction'));
    for (const r of gone) { dropFields(doc, context.lookup(r, PDFDict)); context.delete(r); }
    // These can repeat the words of every page, also of those that are gone.
    for (const k of ['StructTreeRoot', 'MarkInfo', 'Threads', 'Dests', 'PieceInfo']) catalog.delete(N(k));
    const names = catalog.lookup(N('Names'));
    if (names instanceof PDFDict) names.delete(N('Dests'));
  }
  if (next.some((r, i) => r !== refs[i])) catalog.delete(N('PageLabels'));
  setPages(doc, next);
  sweep(doc);
  return notes;
}

export async function arrange({ data, pages }: { data: Uint8Array; pages: PagePlan[] }): Promise<PdfResult> {
  const doc = await load(data);
  const notes = rearrange(doc, pages);
  return { data: await save(doc), pages: pages.length, notes };
}

export async function split({ data, groups }: { data: Uint8Array; groups: number[][] }): Promise<PdfResult[]> {
  if (!groups.length || groups.length > 300) throw new DocError('A PDF can be split into up to 300 parts at once.');
  const out: PdfResult[] = [];
  for (const g of groups) out.push(await arrange({ data, pages: g.map((page) => ({ page })) }));
  return out;
}

export async function merge({ parts }: { parts: PdfPart[] }): Promise<PdfResult> {
  if (parts.length < 2 || parts.length > 300) throw new DocError('Name between 2 and 300 PDF files to put together.');
  const out = await PDFDocument.create({ updateMetadata: false });
  const { context } = out;
  const pages: PDFRef[] = [];
  const marks: PDFRef[] = [];
  const fields: PDFObject[] = [];
  const taken = new Set<string>();
  const fonts = context.obj({});
  const layers: Record<'OCGs' | 'OFF' | 'Order', PDFObject[]> = { OCGs: [], OFF: [], Order: [] };
  const notes = new Set<string>();
  const outline = context.obj({ Type: 'Outlines' }) as PDFDict;
  const outlineRef = context.register(outline);
  for (const part of parts) {
    const doc = await load(part.data).catch((e) => { throw new DocError(`${part.name}: ${e.message}`); });
    if (signed(doc)) notes.add('At least one of them had a digital signature, which doesn\'t count for the new file.');
    if (part.pages) rearrange(doc, part.pages.map((page) => ({ page })));
    const refs = pageRefs(doc);
    const target = targets(doc);
    const none = new Set<PDFRef>();
    for (const r of refs) { const a = doc.context.lookup(r, PDFDict).lookup(N('Annots')); if (a instanceof PDFArray) for (const x of a.asArray()) { const d = doc.context.lookup(x); if (d instanceof PDFDict) settle(d, target, none); } }
    bookmarks(doc, target, none);
    const copier = PDFObjectCopier.for(doc.context, context);
    const mine = refs.map((r) => copier.copy(r));
    pages.push(...mine);

    // One bookmark for each file, with the file's own bookmarks below it.
    const own = doc.catalog.get(N('Outlines'));
    const item = own instanceof PDFRef ? copier.copy(own) : context.register(context.obj({}));
    const entry = context.lookup(item, PDFDict);
    entry.delete(N('Type'));
    entry.set(N('Title'), PDFHexString.fromText(part.name.replace(/\.pdf$/i, '')));
    entry.set(N('Parent'), outlineRef);
    entry.set(N('Dest'), context.obj([mine[0]!, 'Fit']));
    const inside = entry.lookup(N('Count'));
    if (inside instanceof PDFNumber) entry.set(N('Count'), PDFNumber.of(-Math.abs(inside.asNumber()))); // closed
    marks.push(item);

    const form = doc.catalog.lookup(N('AcroForm'));
    if (form instanceof PDFDict) {
      const list = form.lookup(N('Fields'));
      const names: string[] = [];
      for (const f of list instanceof PDFArray ? list.asArray() : []) {
        if (!(f instanceof PDFRef) || !(doc.context.lookup(f) instanceof PDFDict)) continue;
        const copy = copier.copy(f);
        const dict = context.lookup(copy, PDFDict);
        // Two fields with one name would always show the same text.
        const name = textOfObject(dict.lookup(N('T'))) ?? '';
        let free = name;
        for (let i = 2; taken.has(free); i++) free = `${name} ${i}`;
        names.push(free);
        if (free !== name) dict.set(N('T'), PDFHexString.fromText(free));
        fields.push(copy);
      }
      names.forEach((n) => taken.add(n));
      const dr = form.lookup(N('DR'));
      const has = dr instanceof PDFDict ? dr.lookup(N('Font')) : undefined;
      if (has instanceof PDFDict) for (const [k, v] of has.entries()) if (!(fonts as PDFDict).get(k)) (fonts as PDFDict).set(k, copier.copy(v));
      if (form.lookup(N('XFA'))) notes.add('One of the forms had a second, older version of itself for Adobe programs. It was left out.');
    }
    const oc = doc.catalog.lookup(N('OCProperties'));
    if (oc instanceof PDFDict) {
      const d = oc.lookup(N('D'));
      const add = (to: PDFObject[], o: PDFObject | undefined) => { if (o instanceof PDFArray) to.push(...o.asArray().map((x) => copier.copy(x))); };
      add(layers.OCGs, oc.lookup(N('OCGs')));
      if (d instanceof PDFDict) { add(layers.OFF, d.lookup(N('OFF'))); add(layers.Order, d.lookup(N('Order'))); }
    }
    const names = doc.catalog.lookup(N('Names'));
    if (names instanceof PDFDict && names.lookup(N('EmbeddedFiles'))) notes.add('Files attached inside the PDFs were not taken over.');
  }
  setPages(out, pages);
  chain(out, outline, marks);
  out.catalog.set(N('Outlines'), outlineRef);
  if (fields.length) out.catalog.set(N('AcroForm'), context.register(context.obj({ Fields: fields, DR: { Font: fonts }, DA: PDFString.of('/Helv 0 Tf 0 g') } as never)));
  if (layers.OCGs.length) out.catalog.set(N('OCProperties'), context.obj({ OCGs: layers.OCGs, D: { OFF: layers.OFF, Order: layers.Order } } as never));
  sweep(out);
  return { data: await save(out), pages: pages.length, notes: [...notes] };
}
