// PowerPoint files: made from Markdown, read as Markdown, and changed in place.
import { mdTable, plain, toBlocks, type Block, type Run } from './markdown.ts';
import { checkCount, count, DocError, short, type Change } from './types.ts';
import { addRel, addType, addXml, all, attr, esc, frame, kid, kids, nearest, parseXml, relsOf, relsXml, replaceIn, setText, unzip, xmlOf, zip, type Element, type Parts } from './zip.ts';

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS = `xmlns:a="${A}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const CT = 'application/vnd.openxmlformats-officedocument.presentationml';
const WIDE = 12192000;
const HIGH = 6858000;
const LEFT = 700000;

interface Slide { title: Run[]; blocks: Block[]; cover: boolean }

// A heading of level 1 or 2 starts a slide, and so does a line of dashes. A first slide with only a
// title and a line or two becomes the cover.
export function toSlides(markdown: string): Slide[] {
  const out: Slide[] = [];
  let open = false;
  for (const b of toBlocks(markdown)) {
    if (b.type === 'rule') { open = false; continue; }
    if (b.type === 'heading' && b.level <= 2) { out.push({ title: b.runs, blocks: [], cover: false }); open = true; continue; }
    if (!open) { out.push({ title: [], blocks: [], cover: false }); open = true; }
    out.at(-1)!.blocks.push(b);
  }
  const first = out[0];
  if (first && first.title.length && first.blocks.length <= 2 && first.blocks.every((b) => b.type === 'para' && plain(b.runs).length < 160)) first.cover = true;
  return out.flatMap(split);
}
// What does not fit on one slide goes on to the next.
function split(s: Slide): Slide[] {
  const out: Slide[] = [];
  let room = 0;
  for (const b of s.blocks) {
    const need = b.type === 'table' ? Math.max(8, b.rows.length) : linesOf(b);
    if (!out.length || room + need > 17 || b.type === 'table' || out.at(-1)!.blocks.some((x) => x.type === 'table')) { out.push({ ...s, blocks: [] }); room = 0; }
    out.at(-1)!.blocks.push(b);
    room += need;
  }
  return (out.length ? out : [s]).flatMap((x) => {
    const t = x.blocks[0];
    if (t?.type !== 'table' || t.rows.length <= 13) return [x];
    return Array.from({ length: Math.ceil((t.rows.length - 1) / 12) }, (_, i) => ({ ...x, blocks: [{ ...t, rows: [t.rows[0]!, ...t.rows.slice(1 + i * 12, 13 + i * 12)] }] }));
  });
}
const linesOf = (b: Block) => (b.type === 'code' ? b.text.split('\n').length : 'runs' in b ? Math.ceil((plain(b.runs).length || 1) / 85) + plain(b.runs).split('\n').length - 1 : 1);

const run = (r: Run, link: (url: string) => string, size?: number) => r.text.split('\n').map((l) => `<a:r><a:rPr lang="en-US"${size ? ` sz="${size}"` : ''}${r.bold ? ' b="1"' : ''}${r.italic ? ' i="1"' : ''}${r.strike ? ' strike="sngStrike"' : ''} dirty="0">${r.code ? '<a:latin typeface="Consolas"/>' : ''}${r.link ? `<a:hlinkClick r:id="${link(r.link)}"/>` : ''}</a:rPr><a:t>${esc(l)}</a:t></a:r>`).join('<a:br/>');
const place = (x: number, y: number, w: number, h: number) => `<a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/>`;
const shape = (id: number, name: string, ph: string, body: string, props = '') => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${props}</p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${body || '<a:p/>'}</p:txBody></p:sp>`;

function bodyXml(blocks: Block[], link: (url: string) => string): string {
  const lines = blocks.reduce((n, b) => n + linesOf(b), 0);
  const size = lines <= 7 ? 2400 : lines <= 10 ? 2000 : lines <= 14 ? 1800 : 1600;
  const counters = new Map<number, number>();
  return blocks.map((b) => {
    if (b.type === 'code') return b.text.split('\n').map((l) => `<a:p><a:pPr marL="0" indent="0"><a:spcBef><a:spcPts val="0"/></a:spcBef><a:buNone/></a:pPr>${run({ text: l, code: true }, link, Math.min(size, 1600))}</a:p>`).join('');
    if (!('runs' in b)) return '';
    const s = b.type === 'item' && b.level ? size - 200 : size;
    const runs = (b.type === 'heading' ? b.runs.map((r) => ({ ...r, bold: true })) : b.type === 'quote' ? b.runs.map((r) => ({ ...r, italic: true })) : b.runs).map((r) => run(r, link, s)).join('');
    if (b.type !== 'item') return `<a:p><a:pPr marL="0" indent="0"><a:buNone/></a:pPr>${runs}</a:p>`;
    const n = (counters.get(b.list) ?? b.start - 1) + 1;
    counters.set(b.list, n);
    return `<a:p><a:pPr marL="${342900 + b.level * 400000}" indent="-342900">${b.ordered ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${b.start > 1 ? ` startAt="${b.start}"` : ''}/>` : '<a:buFont typeface="Arial"/><a:buChar char="•"/>'}</a:pPr>${runs}</a:p>`;
  }).join('');
}
function tableXml(rows: Run[][][], link: (url: string) => string): string {
  const n = Math.max(...rows.map((r) => r.length));
  const w = Math.floor((WIDE - 2 * LEFT) / n);
  const size = rows.length > 9 || n > 5 ? 1200 : 1600;
  const edge = (s: string) => `<a:${s} w="9525"><a:solidFill><a:srgbClr val="CFC9C4"/></a:solidFill></a:${s}>`;
  const cell = (c: Run[], head: boolean) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${c.map((r) => run(head ? { ...r, bold: true } : r, link, size)).join('')}</a:p></a:txBody><a:tcPr anchor="ctr">${['lnL', 'lnR', 'lnT', 'lnB'].map(edge).join('')}${head ? '<a:solidFill><a:srgbClr val="F1EEEB"/></a:solidFill>' : '<a:noFill/>'}</a:tcPr></a:tc>`;
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${place(LEFT, 1650000, w * n, rows.length * 360000)}</p:xfrm><a:graphic><a:graphicData uri="${A.replace('/main', '/table')}"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${`<a:gridCol w="${w}"/>`.repeat(n)}</a:tblGrid>${rows.map((r, i) => `<a:tr h="360000">${Array.from({ length: n }, (_, c) => cell(r[c] ?? [], !i)).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}
const tree = (inner: string) => `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree></p:cSld>`;
function slideXml(s: Slide, link: (url: string) => string): string {
  const title = `<a:p>${s.title.map((r) => run(r, link)).join('')}</a:p>`;
  const table = s.blocks.find((b) => b.type === 'table');
  const body = s.cover ? shape(3, 'Subtitle', 'type="subTitle" idx="1"', s.blocks.map((b) => `<a:p>${'runs' in b ? b.runs.map((r) => run(r, link)).join('') : ''}</a:p>`).join(''))
    : table?.type === 'table' ? tableXml(table.rows, link) : shape(3, 'Content', 'idx="1"', bodyXml(s.blocks, link));
  return `<p:sld ${NS}>${tree(shape(2, 'Title', s.cover ? 'type="ctrTitle"' : 'type="title"', title) + body)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const bg = (c: string) => `<p:bg><p:bgPr><a:solidFill><a:schemeClr val="${c}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
const lstStyle = (size: number, color: string, anchor = '') => `<a:bodyPr${anchor}><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="l"><a:buNone/><a:defRPr sz="${size}"><a:solidFill><a:schemeClr val="${color}"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle><a:p/>`;
const layoutShape = (id: number, ph: string, at: string, text: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${id === 2 ? 'Title' : 'Text'}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${at && `<a:xfrm>${at}</a:xfrm>`}</p:spPr><p:txBody>${text}</p:txBody></p:sp>`;
const PLAIN = '<a:bodyPr/><a:lstStyle/><a:p/>';
const layout = (type: string, name: string, inner: string, back = '') => `<p:sldLayout ${NS} type="${type}" preserve="1">${tree(inner).replace('<p:cSld>', `<p:cSld name="${name}">${back}`)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const theme = () => {
  const c = (n: string, v: string) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const font = (f: string) => `<a:latin typeface="${f}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  return `<a:theme xmlns:a="${A}" name="Cinderpanda"><a:themeElements><a:clrScheme name="Cinderpanda">${c('dk1', '1D1B1A')}${c('lt1', 'FFFFFF')}${c('dk2', '2B211C')}${c('lt2', 'F5F3F1')}${c('accent1', 'C2500F')}${c('accent2', '35606B')}${c('accent3', '7A8B3C')}${c('accent4', 'B08A2E')}${c('accent5', '7C4A6B')}${c('accent6', '55504C')}${c('hlink', '9A3F0B')}${c('folHlink', '55504C')}</a:clrScheme><a:fontScheme name="Cinderpanda"><a:majorFont>${font('Segoe UI Semibold')}</a:majorFont><a:minorFont>${font('Segoe UI')}</a:minorFont></a:fontScheme><a:fmtScheme name="Cinderpanda"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
};

export function makeSlides(markdown: string, title: string): Uint8Array {
  const slides = toSlides(markdown);
  if (!slides.length) throw new DocError('There is nothing to put on a slide.');
  const parts: Parts = {
    ...frame('ppt/presentation.xml', title, {
      'ppt/presentation.xml': `${CT}.presentation.main+xml`, 'ppt/slideMasters/slideMaster1.xml': `${CT}.slideMaster+xml`, 'ppt/slideLayouts/slideLayout1.xml': `${CT}.slideLayout+xml`, 'ppt/slideLayouts/slideLayout2.xml': `${CT}.slideLayout+xml`, 'ppt/theme/theme1.xml': 'application/vnd.openxmlformats-officedocument.theme+xml',
      ...Object.fromEntries(slides.map((_, i) => [`ppt/slides/slide${i + 1}.xml`, `${CT}.slide+xml`])),
    }),
    'ppt/presentation.xml': xmlOf(`<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${WIDE}" cy="${HIGH}"/><p:notesSz cx="${HIGH}" cy="9144000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': xmlOf(relsXml([{ id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' }, { id: 'rId2', type: 'theme', target: 'theme/theme1.xml' }, ...slides.map((_, i) => ({ id: `rId${i + 3}`, type: 'slide', target: `slides/slide${i + 1}.xml` }))])),
    'ppt/theme/theme1.xml': xmlOf(theme()),
    'ppt/slideMasters/slideMaster1.xml': xmlOf(`<p:sldMaster ${NS}>${tree(layoutShape(2, 'type="title"', place(LEFT, 520000, WIDE - 2 * LEFT, 950000), '<a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p/>') + layoutShape(3, 'type="body" idx="1"', place(LEFT, 1650000, WIDE - 2 * LEFT, 4500000), '<a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p/>')).replace('<p:cSld>', `<p:cSld>${bg('bg1')}`)}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="95000"/></a:lnSpc><a:buNone/><a:defRPr sz="3200"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${[1, 2, 3, 4, 5].map((n) => `<a:lvl${n}pPr marL="${342900 + (n - 1) * 400000}" indent="-342900" algn="l"><a:lnSpc><a:spcPct val="110000"/></a:lnSpc><a:spcBef><a:spcPts val="700"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="${2600 - n * 200}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${n}pPr>`).join('')}</p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': xmlOf(relsXml([{ id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }, { id: 'rId2', type: 'slideLayout', target: '../slideLayouts/slideLayout2.xml' }, { id: 'rId3', type: 'theme', target: '../theme/theme1.xml' }])),
    'ppt/slideLayouts/slideLayout1.xml': xmlOf(layout('title', 'Title', layoutShape(2, 'type="ctrTitle"', place(LEFT, 1700000, WIDE - 2 * LEFT, 1900000), lstStyle(4800, 'bg1', ' anchor="b"')) + layoutShape(3, 'type="subTitle" idx="1"', place(LEFT, 3800000, WIDE - 2 * LEFT, 1300000), lstStyle(2200, 'bg2')), bg('tx2'))),
    'ppt/slideLayouts/slideLayout2.xml': xmlOf(layout('obj', 'Title and content', layoutShape(2, 'type="title"', '', PLAIN) + layoutShape(3, 'idx="1"', '', PLAIN))),
    ...Object.fromEntries([1, 2].map((n) => [`ppt/slideLayouts/_rels/slideLayout${n}.xml.rels`, xmlOf(relsXml([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]))])),
  };
  slides.forEach((s, i) => {
    const links: { id: string; type: string; target: string; external?: boolean }[] = [{ id: 'rId1', type: 'slideLayout', target: `../slideLayouts/slideLayout${s.cover ? 1 : 2}.xml` }];
    parts[`ppt/slides/slide${i + 1}.xml`] = xmlOf(slideXml(s, (url) => { links.push({ id: `rId${links.length + 1}`, type: 'hyperlink', target: url, external: true }); return `rId${links.length}`; }));
    parts[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = xmlOf(relsXml(links));
  });
  return zip(parts);
}

function open(data: Uint8Array) {
  const parts = unzip(data);
  const main = relsOf(parts, '').find((r) => r.type === 'officeDocument')?.target ?? 'ppt/presentation.xml';
  const doc = parts[main] && parseXml(parts[main], 'presentation');
  if (!doc || doc.documentElement?.localName !== 'presentation') throw new DocError('This is not a PowerPoint presentation.');
  const rels = new Map(relsOf(parts, main).map((r) => [r.id, r.target]));
  const slides = all(doc, 'sldId').map((s) => rels.get(Array.from(s.attributes).find((a) => a.name === 'r:id' || (a.localName === 'id' && a.namespaceURI))?.value ?? '')).filter((p): p is string => !!p && !!parts[p]);
  return { parts, main, doc, slides };
}
const textOf = (p: Element) => all(p, '*').map((n) => (n.localName === 't' ? n.textContent : n.localName === 'br' ? '\n' : '')).join('');

export function readSlides(data: Uint8Array): string {
  const o = open(data);
  return o.slides.map((path, i) => {
    const doc = parseXml(o.parts[path], 'slide');
    const out: string[] = [];
    let title = '';
    const hidden = attr(doc.documentElement!, 'show') === '0' ? ' (hidden slide)' : '';
    const walk = (nodes: Element[]) => {
      for (const n of nodes) {
        if (n.localName === 'sp') {
          const ph = attr(all(n, 'ph')[0], 'type') ?? '';
          const body = kid(n, 'txBody');
          const lines = kids(body).filter((x) => x.localName === 'p').map((p) => ({ text: textOf(p).trim(), level: Number(attr(kid(p, 'pPr'), 'lvl') ?? 0) })).filter((x) => x.text);
          if (/title$/i.test(ph) && ph !== 'subTitle' && !title) title = lines.map((l) => l.text).join(' '); else if (!['sldNum', 'dt', 'ftr'].includes(ph)) out.push(...lines.map((l) => `${'  '.repeat(l.level)}- ${l.text}`));
        } else if (n.localName === 'graphicFrame') { const rows = all(n, 'tr').map((r) => kids(r).filter((c) => c.localName === 'tc').map((c) => all(c, 'p').map(textOf).join(' '))); if (rows.length) out.push('', mdTable(rows), ''); } else if (n.localName === 'grpSp') walk(kids(n));
        else if (n.localName === 'pic') { const alt = attr(all(n, 'cNvPr')[0], 'descr'); out.push(`- [Picture${alt ? `: ${alt}` : ''}]`); }
      }
    };
    walk(kids(all(doc, 'spTree')[0]));
    const notes = relsOf(o.parts, path).find((r) => r.type === 'notesSlide')?.target;
    const said = notes && o.parts[notes] ? all(parseXml(o.parts[notes]), 'sp').filter((s) => attr(all(s, 'ph')[0], 'type') === 'body').flatMap((s) => all(s, 'p').map(textOf)).join('\n').trim() : '';
    return [`## Slide ${i + 1}${title ? `: ${title}` : ''}${hidden}`, out.join('\n').trim(), said && `Speaker notes: ${said}`].filter(Boolean).join('\n\n');
  }).join('\n\n');
}

export function editSlides(data: Uint8Array, changes: Change[], add?: string): { data: Uint8Array; done: string[] } {
  const o = open(data);
  const done: string[] = [];
  const docs = new Map(o.slides.map((p) => [p, parseXml(o.parts[p], 'slide')]));
  for (const c of changes) {
    const list = [...docs.values()].flatMap((d) => all(d, 'p').filter((p) => p.namespaceURI === A)).map((p) => all(p, 't').filter((t) => nearest(t, 'p') === p));
    const n = list.reduce((sum, texts) => sum + count(texts.map((t) => t.textContent).join(''), c.find), 0);
    checkCount(n, c);
    for (const texts of list) replaceIn(texts, c.find, c.replace, (node, lines) => {
      const r = node.parentNode as Element;
      for (const l of lines.reverse()) {
        const next = r.cloneNode(true) as Element;
        setText(all(next, 't')[0]!, l);
        r.parentNode!.insertBefore(next, r.nextSibling);
        r.parentNode!.insertBefore(r.ownerDocument!.createElementNS(A, 'a:br'), next);
      }
    });
    done.push(`Replaced "${short(c.find)}" ${n === 1 ? 'once' : `${n} times`}.`);
  }
  for (const [p, d] of docs) o.parts[p] = xmlOf(d);
  if (add?.trim()) {
    // New slides use the deck's own layout for a title with content, so they look like the others.
    const kindOf = (p: string) => attr(parseXml(o.parts[p]).documentElement!, 'type');
    const layouts = Object.keys(o.parts).filter((p) => /^ppt\/slideLayouts\/[^/]+\.xml$/.test(p));
    const base = layouts.find((p) => kindOf(p) === 'obj') ?? layouts.find((p) => kindOf(p) === 'tx') ?? layouts[0];
    if (!base) throw new DocError('This presentation has no layout for new slides.');
    const slides = toSlides(add).map((s) => ({ ...s, cover: false }));
    let list = all(o.doc, 'sldIdLst')[0];
    if (!list) { addXml(o.doc.documentElement!, '<p:sldIdLst/>', NS, kid(o.doc.documentElement!, 'sldSz') ?? null); list = all(o.doc, 'sldIdLst')[0]!; }
    let id = Math.max(255, ...all(o.doc, 'sldId').map((s) => Number(Array.from(s.attributes).find((a) => a.name === 'id')?.value) || 0));
    let n = 1;
    for (const s of slides) {
      while (o.parts[`ppt/slides/slide${n}.xml`]) n++;
      const path = `ppt/slides/slide${n}.xml`;
      o.parts[path] = new Uint8Array();
      addRel(o.parts, path, 'slideLayout', `../slideLayouts/${base.split('/').pop()}`);
      o.parts[path] = xmlOf(slideXml(s, (url) => addRel(o.parts, path, 'hyperlink', url, true)));
      addType(o.parts, path, `${CT}.slide+xml`);
      addXml(list, `<p:sldId id="${++id}" r:id="${addRel(o.parts, o.main, 'slide', `slides/slide${n}.xml`)}"/>`, NS);
    }
    o.parts[o.main] = xmlOf(o.doc);
    done.push(`Added ${slides.length} ${slides.length === 1 ? 'slide' : 'slides'} at the end.`);
  }
  return { data: zip(o.parts), done };
}
