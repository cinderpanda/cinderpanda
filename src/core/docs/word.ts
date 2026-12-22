// Word files: made from Markdown, read as Markdown, and changed in place so the rest keeps its look.
import { mdTable, toBlocks, type Block, type Run } from './markdown.ts';
import { checkCount, count, DocError, short, type Change } from './types.ts';
import { addRel, addType, addXml, all, attr, esc, frame, kid, kids, nearest, parseXml, relsOf, relsXml, replaceIn, setText, unzip, within, xmlOf, zip, type Element } from './zip.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS = `xmlns:w="${W}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const ACCENT = '9A3F0B';

interface Look { heading(level: number): string; link(url: string): string; number(list: number, ordered: boolean, start: number): number }

const run = (r: Run, look: Look) => {
  const props = [r.code && '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>', r.bold && '<w:b/>', r.italic && '<w:i/>', r.strike && '<w:strike/>', r.link && `<w:color w:val="${ACCENT}"/><w:u w:val="single"/>`].filter(Boolean).join('');
  const x = `<w:r>${props && `<w:rPr>${props}</w:rPr>`}${r.text.split('\n').map((l) => `<w:t xml:space="preserve">${esc(l)}</w:t>`).join('<w:br/>')}</w:r>`;
  return r.link ? `<w:hyperlink r:id="${look.link(r.link)}">${x}</w:hyperlink>` : x;
};
const para = (runs: Run[], look: Look, props = '') => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${runs.map((r) => run(r, look)).join('')}</w:p>`;

function blockXml(b: Block, look: Look): string {
  switch (b.type) {
    case 'heading': return para(b.runs, look, `<w:pStyle w:val="${look.heading(b.level)}"/>`);
    case 'para': return para(b.runs, look);
    case 'item': return para(b.runs, look, `<w:numPr><w:ilvl w:val="${b.level}"/><w:numId w:val="${look.number(b.list, b.ordered, b.start)}"/></w:numPr><w:spacing w:after="60"/>`);
    case 'quote': return para(b.runs.map((r) => ({ ...r, italic: true })), look, '<w:pBdr><w:left w:val="single" w:sz="12" w:space="10" w:color="B9B2AD"/></w:pBdr><w:ind w:left="360"/>');
    case 'code': return `${b.text.split('\n').map((l) => para([{ text: l, code: true }], look, '<w:shd w:val="clear" w:color="auto" w:fill="F5F3F1"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>')).join('')}<w:p/>`;
    case 'rule': return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CFC9C4"/></w:pBdr></w:pPr></w:p>';
    case 'table': {
      const n = Math.max(...b.rows.map((r) => r.length));
      const width = Math.floor(9026 / n);
      const line = (s: string) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="CFC9C4"/>`;
      const cell = (c: Run[], head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F1EEEB"/>' : ''}</w:tcPr>${para(head ? c.map((x) => ({ ...x, bold: true })) : c, look, '<w:spacing w:after="0"/>')}</w:tc>`;
      const rows = b.rows.map((r, i) => `<w:tr><w:trPr><w:cantSplit/>${i ? '' : '<w:tblHeader/>'}</w:trPr>${Array.from({ length: n }, (_, c) => cell(r[c] ?? [], !i)).join('')}</w:tr>`).join('');
      return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('')}</w:tblBorders><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(n)}</w:tblGrid>${rows}</w:tbl><w:p/>`;
    }
  }
}

const level = (i: number, ordered: boolean) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][i % 3] : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${i + 1}.` : ['•', '◦', '▪'][i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * 425}" w:hanging="360"/></w:pPr></w:lvl>`;
const abstract = (id: number, ordered: boolean) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${[0, 1, 2, 3, 4, 5].map((i) => level(i, ordered)).join('')}</w:abstractNum>`;
const num = (id: number, base: number, start: number) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${base}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`;
const SIZES = [36, 28, 24, 22, 22, 22];
const headingStyle = (n: number, id = `Heading${n}`) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${n === 1 ? 120 : 280}" w:after="100" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${SIZES[n - 1]}"/></w:rPr></w:style>`;

export function makeWord(markdown: string, title: string): Uint8Array {
  const links: { id: string; type: string; target: string; external: boolean }[] = [];
  const lists = new Map<number, { id: number; xml: string }>();
  const look: Look = {
    heading: (n) => `Heading${n}`,
    link(url) { const id = `rIdL${links.length + 1}`; links.push({ id, type: 'hyperlink', target: url, external: true }); return id; },
    number(list, ordered, start) {
      let x = lists.get(list);
      if (!x) { const id = lists.size + 1; lists.set(list, x = { id, xml: num(id, ordered ? 1 : 0, start) }); }
      return x.id;
    },
  };
  const body = toBlocks(markdown).map((b) => blockXml(b, look)).join('');
  return zip({
    ...frame('word/document.xml', title, { 'word/document.xml': `${CT}.document.main+xml`, 'word/styles.xml': `${CT}.styles+xml`, 'word/numbering.xml': `${CT}.numbering+xml` }),
    'word/_rels/document.xml.rels': xmlOf(relsXml([{ id: 'rId1', type: 'styles', target: 'styles.xml' }, { id: 'rId2', type: 'numbering', target: 'numbering.xml' }, ...links])),
    'word/document.xml': xmlOf(`<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`),
    'word/styles.xml': xmlOf(`<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${[1, 2, 3, 4, 5, 6].map((n) => headingStyle(n)).join('')}</w:styles>`),
    'word/numbering.xml': xmlOf(`<w:numbering ${NS}>${abstract(0, false)}${abstract(1, true)}${[...lists.values()].map((x) => x.xml).join('')}</w:numbering>`),
  });
}

function open(data: Uint8Array) {
  const parts = unzip(data);
  const main = relsOf(parts, '').find((r) => r.type === 'officeDocument')?.target ?? 'word/document.xml';
  const doc = parts[main] && parseXml(parts[main], 'Word document');
  if (!doc || !all(doc, 'body').length) throw new DocError('This is not a Word document.');
  return { parts, main, doc, rels: relsOf(parts, main) };
}
type Open = ReturnType<typeof open>;
const partOf = (o: Open, type: string) => { const p = o.rels.find((r) => r.type === type && !r.external)?.target; return p && o.parts[p] ? p : undefined; };

// The text of one paragraph. Text deleted in tracked changes is left out. Hidden text is marked,
// because a person who reads the document would not see it.
function textOf(p: Element): string {
  let out = '';
  for (const n of all(p, '*')) {
    const inRun = (n.parentNode as Element | null)?.localName === 'r';
    if (!inRun || nearest(n, 'p') !== p || within(n, 'del', p) || within(n, 'Fallback', p)) continue;
    if (n.localName === 't') {
      const text = n.textContent ?? '';
      const hidden = kid(kid(n.parentNode!, 'rPr'), 'vanish');
      out += hidden && !/^(0|false)$/.test(attr(hidden, 'val') ?? '') ? `[hidden text: ${text}]` : text;
    } else if (n.localName === 'tab') out += '\t'; else if (n.localName === 'br' || n.localName === 'cr') out += '\n';
  }
  return out;
}

export function readWord(data: Uint8Array): string {
  const o = open(data);
  const headings = new Map<string, number>(); // style id -> level
  const based = new Map<string, string>(); // style id -> the style it builds on
  const s = partOf(o, 'styles');
  for (const x of s ? all(parseXml(o.parts[s]), 'style') : []) {
    const id = attr(x, 'styleId') ?? '';
    const n = /^(heading|title)\s*(\d)?$/i.exec(attr(kid(x, 'name'), 'val') ?? '');
    // Templates have headings of their own, under any name. The level in the outline gives them away.
    const level = attr(kid(kid(x, 'pPr'), 'outlineLvl'), 'val');
    if (n) headings.set(id, Number(n[2] ?? 1)); else if (level !== undefined && level !== null && attr(x, 'type') !== 'character') headings.set(id, Number(level) < 9 ? Number(level) + 1 : 0);
    based.set(id, attr(kid(x, 'basedOn'), 'val') ?? '');
  }
  const levelOf = (id: string, deep = 0): number => headings.get(id) ?? (deep < 10 && based.get(id) ? levelOf(based.get(id)!, deep + 1) : 0);
  const out: string[] = [];
  let inList = false;
  const put = (text: string, item = false) => { if (item && inList) out[out.length - 1] += `\n${text}`; else out.push(text); inList = item; };
  const walk = (nodes: Element[]) => {
    for (const n of nodes) {
      if (n.localName === 'p') {
        const text = textOf(n).trim();
        if (!text) continue;
        const pr = kid(n, 'pPr');
        const own = attr(kid(pr, 'outlineLvl'), 'val');
        const head = own ? (Number(own) < 9 ? Number(own) + 1 : 0) : levelOf(attr(kid(pr, 'pStyle'), 'val') ?? '');
        const list = kid(pr, 'numPr');
        if (head) put(`${'#'.repeat(Math.min(6, head))} ${text}`); else if (list) put(`${'  '.repeat(Number(attr(kid(list, 'ilvl'), 'val') ?? 0))}- ${text}`, true); else put(text);
        for (const box of all(n, 'txbxContent')) if (!within(box, 'Fallback', n)) walk(kids(box));
      } else if (n.localName === 'tbl') put(mdTable(kids(n).filter((r) => r.localName === 'tr').map((r) => kids(r).filter((c) => c.localName === 'tc').map((c) => all(c, 'p').map(textOf).filter(Boolean).join(' ')))));
      else if (n.localName === 'sdt') walk(kids(kid(n, 'sdtContent')));
      else if (n.localName === 'ins' || n.localName === 'customXml') walk(kids(n));
    }
  };
  walk(kids(all(o.doc, 'body')[0]));
  const extra = (type: string, tag: string, name: string) => {
    const p = partOf(o, type);
    const list = (p ? all(parseXml(o.parts[p]), tag) : []).filter((x) => !attr(x, 'type')).map((x) => [attr(x, 'author'), all(x, 'p').map(textOf).join(' ').trim()].filter(Boolean).join(': ')).filter(Boolean);
    if (list.length) out.push(`## ${name}\n\n${list.map((x) => `- ${x}`).join('\n')}`);
  };
  extra('footnotes', 'footnote', 'Footnotes');
  extra('comments', 'comment', 'Comments');
  return out.join('\n\n');
}

// Changes text wherever it is, also in headers, footers and tables, and adds new text at the end or
// after a paragraph.
export function editWord(data: Uint8Array, changes: Change[], add?: { markdown: string; after?: string }): { data: Uint8Array; done: string[] } {
  const o = open(data);
  const done: string[] = [];
  const places = o.rels.filter((r) => ['header', 'footer', 'footnotes', 'endnotes'].includes(r.type) && o.parts[r.target]).map((r) => r.target);
  const docs = new Map([[o.main, o.doc], ...new Set(places)].map((p) => (typeof p === 'string' ? [p, parseXml(o.parts[p])] as const : p as [string, typeof o.doc])));
  for (const c of changes) {
    const find = c.find.replace(/\r\n/g, '\n');
    const list = [...docs.values()].flatMap((d) => all(d, 'p')).filter((p) => p.namespaceURI === W && !within(p, 'Fallback')).map((p) => all(p, 't').filter((t) => nearest(t, 'p') === p));
    const n = list.reduce((sum, texts) => sum + count(texts.map((t) => t.textContent).join(''), find), 0);
    checkCount(n, c);
    for (const texts of list) replaceIn(texts, find, c.replace, (node, lines) => {
      for (const l of lines.reverse()) {
        const t = node.cloneNode(false) as Element;
        setText(t, l);
        node.parentNode!.insertBefore(t, node.nextSibling);
        node.parentNode!.insertBefore(node.ownerDocument!.createElementNS(W, 'w:br'), t);
      }
    });
    done.push(`Replaced "${short(c.find)}" ${n === 1 ? 'once' : `${n} times`}.`);
  }
  if (add?.markdown.trim()) {
    const body = all(o.doc, 'body')[0]!;
    let before: Element | null = kids(body).findLast((x) => x.localName === 'sectPr') ?? null;
    if (add.after) {
      const hits = kids(body).filter((x) => x.localName === 'p' && textOf(x).includes(add.after!));
      if (hits.length !== 1) throw new DocError(hits.length ? `"${short(add.after)}" is in ${hits.length} paragraphs. Use more of the text. Nothing was changed.` : `No paragraph contains "${short(add.after)}". Nothing was changed.`);
      before = hits[0]!.nextSibling as Element | null;
    }
    const look = lookOf(o);
    addXml(body, toBlocks(add.markdown).map((b) => blockXml(b, look)).join(''), NS, before);
    look.finish();
    done.push(add.after ? `Added text after "${short(add.after)}".` : 'Added text at the end.');
  }
  for (const [p, d] of docs) o.parts[p] = xmlOf(d);
  return { data: zip(o.parts), done };
}

// Headings and lists for a document that has its own styles, whatever they are called there.
function lookOf(o: Open): Look & { finish(): void } {
  const s = partOf(o, 'styles');
  const styles = s ? parseXml(o.parts[s]) : undefined;
  const n = partOf(o, 'numbering');
  const numbering = parseXml(n ? o.parts[n] : xmlOf(`<w:numbering ${NS}/>`));
  const root = numbering.documentElement!;
  const max = (tag: string, id: string) => Math.max(0, ...all(numbering, tag).map((x) => Number(attr(x, id)) || 0));
  const bases = new Map<boolean, number>();
  const lists = new Map<number, number>();
  return {
    heading(level) {
      if (!styles) return `Heading${level}`;
      const found = all(styles, 'style').find((x) => (attr(kid(x, 'name'), 'val') ?? '').toLowerCase() === `heading ${level}`);
      if (found) return attr(found, 'styleId')!;
      addXml(styles.documentElement!, headingStyle(level, `CinderpandaHeading${level}`), NS);
      return `CinderpandaHeading${level}`;
    },
    link: (url) => addRel(o.parts, o.main, 'hyperlink', url, true),
    number(list, ordered, start) {
      const known = lists.get(list);
      if (known) return known;
      let base = bases.get(ordered);
      if (base === undefined) {
        base = max('abstractNum', 'abstractNumId') + 1;
        bases.set(ordered, base);
        addXml(root, abstract(base, ordered), NS, kids(root).find((x) => !['abstractNum', 'numPicBullet'].includes(x.localName!)) ?? null);
      }
      const id = max('num', 'numId') + 1;
      addXml(root, num(id, base, start), NS, kid(root, 'numIdMacAtCleanup') ?? null);
      lists.set(list, id);
      return id;
    },
    finish() {
      if (s && styles) o.parts[s] = xmlOf(styles);
      if (!lists.size) return;
      const path = n ?? `${o.main.split('/').slice(0, -1).join('/')}/numbering.xml`;
      o.parts[path] = xmlOf(numbering);
      if (!n) { addRel(o.parts, o.main, 'numbering', 'numbering.xml'); addType(o.parts, path, `${CT}.numbering+xml`); }
    },
  };
}
