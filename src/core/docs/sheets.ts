// Excel files and CSV: made from rows, read as rows, and changed cell by cell so that everything
// else in the file, such as charts and colours, stays as it is.
import { DocError, short, type Cell, type Sheet } from './types.ts';
import { addRel, addType, addXml, all, attr, dropPart, esc, frame, kid, kids, parseXml, relsOf, relsXml, unzip, within, xmlOf, zip, type Document, type Element } from './zip.ts';

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS = `xmlns="${S}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const MAX_CELLS = 1_000_000;

export const colName = (n: number): string => (n < 0 ? '' : colName(Math.floor(n / 26) - 1) + String.fromCharCode(65 + (n % 26)));
const colIndex = (s: string) => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export function refOf(ref: string): [row: number, col: number] {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(ref.trim());
  const at: [number, number] = m ? [Number(m[2]) - 1, colIndex(m[1]!)] : [-1, -1];
  if (at[0] < 0 || at[0] > 1_048_575 || at[1] < 0 || at[1] > 16_383) throw new DocError(`"${short(ref)}" is not a cell. It should look like B7.`);
  return at;
}

// Formulas can fetch from the web, start programs or read other files as soon as Excel opens them.
// Those never get into a file Cinderpanda writes.
const DANGEROUS = /\b(WEBSERVICE|FILTERXML|IMAGE|RTD|CALL|REGISTER(\.ID)?|EXEC|IMPORT(DATA|XML|HTML|FEED|RANGE)|STOCKHISTORY|SQL\.REQUEST|CUBE\w+|HYPERLINK|PY)\s*\(|\||\[[^\]]*\.(xl\w*|csv|ods)[^\]]*\]|\\\\|https?:/i;
function checkFormula(f: string) {
  // Ordinary text inside quotes is left out of the check, so that a title like "a | b" is fine.
  if (DANGEROUS.test(f.replace(/"[^"]*"/g, (x) => (/https?:|\\\\/i.test(x) ? x : '""')))) throw new DocError(`Cinderpanda does not write this formula, because it can reach outside the spreadsheet: ${short(f)}`);
  if (f.length > 8000) throw new DocError('This formula is too long for Excel.');
}

// ---- dates ----
const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);
function toSerial(text: string): number | undefined {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?$/.exec(text);
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0)) as [number, number, number, number, number, number];
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return y < 1901 || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d ? undefined : (t.getTime() - EPOCH) / DAY;
}
function fromSerial(n: number, clock: boolean, base1904: boolean): string {
  const t = new Date(Math.round(((n + (base1904 ? 1462 : 0)) * DAY + EPOCH) / 1000) * 1000);
  if (Number.isNaN(t.getTime())) return String(n);
  const iso = t.toISOString();
  if (clock && n >= 0 && n < 1) return iso.slice(11, 19);
  return clock || n % 1 ? iso.slice(0, 19).replace('T', ' ').replace(/:00$/, '') : iso.slice(0, 10);
}

// ---- making ----
// Cell looks, in this order: plain, heading, date, date with time.
const STYLES = `<styleSheet ${NS}><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1EEEB"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf xfId="0" numFmtId="164" applyNumberFormat="1"/><xf xfId="0" numFmtId="165" applyNumberFormat="1"/></cellXfs></styleSheet>`;

// Everything below <c>, and its type. `date` is set for dates, which need a look of their own.
// Text only becomes a formula when the caller says so: text from another file never does.
function content(v: Cell, formulas: boolean): { type?: string; xml: string; date?: 2 | 3 } {
  if (v === null || v === '') return { xml: '' };
  if (typeof v === 'boolean') return { type: 'b', xml: `<v>${v ? 1 : 0}</v>` };
  if (typeof v === 'number') return Number.isFinite(v) ? { xml: `<v>${v}</v>` } : { xml: '' };
  if (formulas && /^=./.test(v)) { checkFormula(v); return { xml: `<f>${esc(v.slice(1))}</f>` }; }
  const date = toSerial(v);
  if (date !== undefined) return { xml: `<v>${date}</v>`, date: v.length > 10 ? 3 : 2 };
  if (v.length > 32_767) throw new DocError('A cell can hold 32,767 characters at most.');
  return { type: 'inlineStr', xml: `<is><t xml:space="preserve">${esc(v)}</t></is>` };
}
const cellXml = (v: Cell, row: number, col: number, style: number, formulas: boolean) => {
  const c = content(v, formulas);
  const s = style || c.date;
  return c.xml || style ? `<c r="${colName(col)}${row + 1}"${s ? ` s="${s}"` : ''}${c.type ? ` t="${c.type}"` : ''}>${c.xml}</c>` : '';
};
function sheetName(name: string, used: Set<string>) {
  const base = String(name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet';
  let n = base;
  for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base.slice(0, 30 - String(i).length)} ${i}`;
  used.add(n.toLowerCase());
  return n;
}
function sheetXml(rows: Cell[][], first: boolean, styled: boolean, formulas: boolean): string {
  if (rows.reduce((n, r) => n + r.filter((c) => c !== null && c !== '').length, 0) > MAX_CELLS) throw new DocError('This is too much for one spreadsheet.');
  const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const top = rows[0] ?? [];
  const head = styled && rows.length > 1 && top.length > 1 && top.every((c) => typeof c === 'string' && c && !c.startsWith('='));
  const wide = Array.from({ length: width }, (_, c) => Math.min(60, Math.max(9, ...rows.slice(0, 200).map((r) => String(r[c] ?? '').length + 2))));
  return `<worksheet ${NS}><sheetViews><sheetView${first ? ' tabSelected="1"' : ''} workbookViewId="0">${head ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews>${width ? `<cols>${wide.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cellXml(v, y, x, head && !y ? 1 : 0, formulas)).join('')}</row>`).join('')}</sheetData>${head ? `<autoFilter ref="A1:${colName(width - 1)}${rows.length}"/>` : ''}</worksheet>`;
}
export function makeSheets(sheets: Sheet[], title: string, formulas = true): Uint8Array {
  if (!sheets.length) throw new DocError('A spreadsheet needs at least one sheet.');
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const path = (i: number) => `xl/worksheets/sheet${i + 1}.xml`;
  return zip({
    ...frame('xl/workbook.xml', title, { 'xl/workbook.xml': `${CT}.sheet.main+xml`, 'xl/styles.xml': `${CT}.styles+xml`, ...Object.fromEntries(sheets.map((_, i) => [path(i), `${CT}.worksheet+xml`])) }),
    'xl/workbook.xml': xmlOf(`<workbook ${NS}><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`),
    'xl/_rels/workbook.xml.rels': xmlOf(relsXml([...sheets.map((_, i) => ({ id: `rId${i + 1}`, type: 'worksheet', target: `worksheets/sheet${i + 1}.xml` })), { id: `rId${sheets.length + 1}`, type: 'styles', target: 'styles.xml' }])),
    'xl/styles.xml': xmlOf(STYLES),
    ...Object.fromEntries(sheets.map((s, i) => [path(i), xmlOf(sheetXml(s.rows, !i, true, formulas))])),
  });
}

// ---- reading ----
function open(data: Uint8Array) {
  const parts = unzip(data);
  const main = relsOf(parts, '').find((r) => r.type === 'officeDocument')?.target ?? 'xl/workbook.xml';
  if (/\.bin$/.test(main)) throw new DocError('This is a binary Excel file (xlsb). Save it as xlsx first.');
  const doc = parts[main] && parseXml(parts[main], 'spreadsheet');
  if (!doc || doc.documentElement?.localName !== 'workbook') throw new DocError('This is not an Excel file.');
  const rels = relsOf(parts, main);
  const sheets = all(doc, 'sheet').map((s) => {
    const id = Array.from(s.attributes).find((a) => a.name !== 'sheetId' && a.localName === 'id')?.value;
    return { name: attr(s, 'name') ?? '', hidden: /hidden/i.test(attr(s, 'state') ?? ''), path: rels.find((r) => r.id === id && r.type === 'worksheet')?.target ?? '' };
  }).filter((s) => parts[s.path]);
  return { parts, main, doc, rels, sheets };
}
type Open = ReturnType<typeof open>;
type Looks = ('date' | 'time' | undefined)[];
const partOf = (o: Open, type: string) => { const p = o.rels.find((r) => r.type === type)?.target; return p && o.parts[p] ? p : undefined; };

// Which cell looks mean "this number is a date".
function dateLooks(o: Open): Looks {
  const p = partOf(o, 'styles');
  if (!p) return [];
  const doc = parseXml(o.parts[p]);
  const own = new Map(all(doc, 'numFmt').map((n) => [attr(n, 'numFmtId'), attr(n, 'formatCode') ?? '']));
  return kids(all(doc, 'cellXfs')[0]).map((x) => {
    const id = attr(x, 'numFmtId') ?? '0';
    if (['14', '15', '16', '17'].includes(id)) return 'date';
    if (['18', '19', '20', '21', '22', '45', '46', '47'].includes(id)) return 'time';
    const code = (own.get(id) ?? '').replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
    return /[hs]/i.test(code) ? 'time' : /[yd]/i.test(code) ? 'date' : undefined;
  });
}
export interface ReadSheet extends Sheet { hidden: boolean; formulas: number }
// `formulas` shows =A1+B1 instead of the result.
export function readSheets(data: Uint8Array, formulas = false): ReadSheet[] {
  const o = open(data);
  const looks = dateLooks(o);
  const base1904 = /^(1|true)$/.test(attr(all(o.doc, 'workbookPr')[0], 'date1904') ?? '');
  const p = partOf(o, 'sharedStrings');
  const strings = p ? all(parseXml(o.parts[p]), 'si').map((si) => all(si, 't').filter((t) => !within(t, 'rPh', si)).map((t) => t.textContent).join('')) : [];
  let cells = 0;
  const valueOf = (c: Element): Cell => {
    const v = kid(c, 'v')?.textContent ?? '';
    const f = kid(c, 'f');
    if (f && (formulas || !v)) return f.textContent ? `=${f.textContent}` : v || '=(shared formula)';
    switch (attr(c, 't')) {
      case 's': return strings[Number(v)] ?? '';
      case 'inlineStr': return all(c, 't').map((t) => t.textContent).join('');
      case 'b': return v === '1';
      case 'str': case 'e': case 'd': return v;
    }
    if (v === '') return null;
    const look = looks[Number(attr(c, 's') ?? 0)];
    return look ? fromSerial(Number(v), look === 'time', base1904) : Number(v);
  };
  return o.sheets.map(({ name, hidden, path }) => {
    const rows: Cell[][] = [];
    let found = 0;
    let y = -1;
    for (const r of all(parseXml(o.parts[path], 'sheet'), 'row')) {
      y = attr(r, 'r') ? Number(attr(r, 'r')) - 1 : y + 1;
      if (!(y >= 0 && y <= 1_048_575)) throw new DocError('This spreadsheet is damaged.');
      let x = -1;
      for (const c of kids(r)) {
        if (c.localName !== 'c') continue;
        x = attr(c, 'r') ? refOf(attr(c, 'r')!)[1] : x + 1;
        if (kid(c, 'f')) found++;
        const value = valueOf(c);
        if (value === null || value === '') continue;
        const row = rows[y] ??= [];
        cells += Math.max(1, x - row.length + 1);
        if (cells > MAX_CELLS * 2) throw new DocError('This spreadsheet is too large for Cinderpanda to read.');
        while (row.length < x) row.push(null);
        row[x] = value;
      }
    }
    return { name, hidden, formulas: found, rows: Array.from(rows, (r) => r ?? []) };
  });
}

// ---- changing ----
export interface SheetChange { set?: { sheet?: string; cell: string; value: Cell }[]; append?: { sheet?: string; rows: Cell[][] }; add?: Sheet }
export function editSheets(data: Uint8Array, change: SheetChange): { data: Uint8Array; done: string[] } {
  const o = open(data);
  const looks = dateLooks(o);
  const done: string[] = [];
  const opened = new Map<string, { name: string; doc: Document; body: Element; rows: Map<number, Element> }>();
  const pick = (name?: string) => {
    const s = name ? o.sheets.find((x) => x.name.toLowerCase() === name.toLowerCase()) : o.sheets[0];
    if (!s) throw new DocError(name ? `There is no sheet called "${short(name)}". There is: ${o.sheets.map((x) => x.name).join(', ')}. Nothing was changed.` : 'This file has no sheet with cells.');
    let at = opened.get(s.path);
    if (!at) {
      const doc = parseXml(o.parts[s.path], 'sheet');
      const body = all(doc, 'sheetData')[0];
      if (!body) throw new DocError('This spreadsheet is damaged.');
      opened.set(s.path, at = { name: s.name, doc, body, rows: new Map(kids(body).map((r) => [Number(attr(r, 'r')), r])) });
    }
    return at;
  };
  const write = ({ body, rows }: ReturnType<typeof pick>, y: number, x: number, v: Cell, like?: string) => {
    let row = rows.get(y + 1);
    if (!row) {
      const next = kids(body).find((r) => Number(attr(r, 'r')) > y + 1) ?? null;
      addXml(body, `<row r="${y + 1}"/>`, NS, next);
      rows.set(y + 1, row = (next ? next.previousSibling : body.lastChild) as Element);
    }
    let next: Element | null = null;
    let old: Element | undefined;
    for (const c of kids(row)) {
      const at = refOf(attr(c, 'r') ?? 'A1')[1];
      if (at === x) old = c; else if (at > x) { next = c; break; }
    }
    const c = content(v, true);
    let style = old ? attr(old, 's') : like;
    // A date needs a look that shows it as one. A cell that has one keeps its own.
    if (c.date && !looks[Number(style ?? 0)]) style = String(dateStyle(o, looks, c.date));
    addXml(row, `<c r="${colName(x)}${y + 1}"${style ? ` s="${style}"` : ''}${c.type ? ` t="${c.type}"` : ''}>${c.xml}</c>`, NS, old ?? next);
    if (old) row.removeChild(old);
    row.removeAttribute('spans');
  };
  for (const s of change.set ?? []) {
    const [y, x] = refOf(s.cell);
    const at = pick(s.sheet);
    write(at, y, x, s.value);
    done.push(`${at.name}!${colName(x)}${y + 1} = ${s.value === null || s.value === '' ? '(empty)' : short(String(s.value))}`);
  }
  if (change.append?.rows.length) {
    const at = pick(change.append.sheet);
    const filled = kids(at.body).filter((r) => kids(r).some((c) => kids(c).length));
    const last = filled.at(-1);
    let y = last ? Number(attr(last, 'r')) : 0;
    // New rows look like the last one, unless that is the row with the headings.
    const like = new Map(kids(filled.length > 1 ? last : undefined).map((c) => [refOf(attr(c, 'r') ?? 'A1')[1], attr(c, 's')]));
    for (const r of change.append.rows) { r.forEach((v, x) => { if (v !== null && v !== '') write(at, y, x, v, like.get(x)); }); y++; }
    done.push(`Added ${change.append.rows.length} ${change.append.rows.length === 1 ? 'row' : 'rows'} to ${at.name}.${all(at.doc, 'tablePart').length ? ' The table there does not include them yet: in Excel, drag its corner down.' : ''}`);
  }
  for (const [path, { doc }] of opened) {
    for (const d of all(doc, 'dimension')) d.parentNode!.removeChild(d);
    o.parts[path] = xmlOf(doc);
  }
  // Results worked out before may be wrong now, so they go, and Excel works them out when it opens the file.
  for (const s of o.sheets) {
    const doc = parseXml(o.parts[s.path]);
    for (const f of all(doc, 'f')) {
      const c = f.parentNode as Element;
      for (const v of kids(c)) if (v.localName === 'v') c.removeChild(v);
      c.removeAttribute('t');
    }
    o.parts[s.path] = xmlOf(doc);
  }
  if (change.add) addSheet(o, looks, change.add, done);
  dropPart(o.parts, o.main, 'calcChain');
  const root = o.doc.documentElement!;
  const calc = kid(root, 'calcPr');
  const after = ['oleSize', 'customWorkbookViews', 'pivotCaches', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'];
  if (calc) calc.setAttribute('fullCalcOnLoad', '1'); else addXml(root, '<calcPr fullCalcOnLoad="1"/>', NS, kids(root).find((k) => after.includes(k.localName!)) ?? null);
  o.parts[o.main] = xmlOf(o.doc);
  return { data: zip(o.parts), done };
}
function addSheet(o: Open, looks: Looks, sheet: Sheet, done: string[]) {
  const name = sheetName(sheet.name, new Set(all(o.doc, 'sheet').map((s) => (attr(s, 'name') ?? '').toLowerCase())));
  let n = 1;
  while (o.parts[`xl/worksheets/sheet${n}.xml`]) n++;
  const path = `xl/worksheets/sheet${n}.xml`;
  const xml = sheetXml(sheet.rows, false, false, true);
  // The looks for dates have other numbers in this file than in one Cinderpanda made.
  const dates = new Map(([2, 3] as const).filter((d) => xml.includes(` s="${d}"><v>`)).map((d) => [String(d), dateStyle(o, looks, d)]));
  o.parts[path] = xmlOf(xml.replace(/(<c r="[A-Z]+\d+") s="([23])"/g, (_, c, d) => `${c} s="${dates.get(d)}"`));
  addType(o.parts, path, `${CT}.worksheet+xml`);
  const id = Math.max(0, ...all(o.doc, 'sheet').map((s) => Number(attr(s, 'sheetId')) || 0)) + 1;
  addXml(all(o.doc, 'sheets')[0]!, `<sheet name="${esc(name)}" sheetId="${id}" r:id="${addRel(o.parts, o.main, 'worksheet', `/${path}`)}"/>`, NS);
  done.push(`Added the sheet ${name}.`);
}
// Finds a date look in the file, or adds one.
function dateStyle(o: Open, looks: Looks, kind: 2 | 3): number {
  const want = kind === 2 ? 'date' : 'time';
  const known = looks.indexOf(want);
  if (known >= 0) return known;
  const p = partOf(o, 'styles');
  const doc = p && parseXml(o.parts[p]);
  const xfs = doc && all(doc, 'cellXfs')[0];
  if (!p || !doc || !xfs) throw new DocError("This file has no cell styles, so Cinderpanda can't write a date into it.");
  addXml(xfs, `<xf numFmtId="${kind === 2 ? 14 : 22}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`, NS);
  const n = kids(xfs).length;
  xfs.setAttribute('count', String(n));
  o.parts[p] = xmlOf(doc);
  looks[n - 1] = want;
  return n - 1;
}

// ---- CSV ----
// Excel in many countries still writes CSV in the old Windows letters. These two cover most of Europe.
const oldLetters = () => (/^(pl|cs|sk|hu|sl|hr|ro)/.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'windows-1250' : 'windows-1252');
export function decode(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data).replace(/^\ufeff/, '');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data).replace(/^\ufeff/, ''); } catch { return new TextDecoder(oldLetters()).decode(data); }
}
export function readCsv(data: Uint8Array): Cell[][] {
  const text = decode(data);
  const head = text.slice(0, 5000).split(/\r?\n/).slice(0, 5).join('\n').replace(/"[^"]*"/g, '');
  const sep = [',', ';', '\t', '|'].map((c) => [c, head.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: Cell[][] = [[]];
  let cell = '';
  let quoted = false;
  let cells = 0;
  let all = 0; // with the empty ones
  const end = () => { rows.at(-1)!.push(cell); all++; if (cell) cells++; cell = ''; if (cells > MAX_CELLS || all > MAX_CELLS * 4) throw new DocError('This table is too large for Cinderpanda to read.'); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) end(); else if (c === '\n') { end(); rows.push([]); } else if (c !== '\r') cell += c;
  }
  if (cell || rows.at(-1)!.length) end(); else rows.pop();
  return rows;
}
// For a real spreadsheet: plain numbers become numbers. Codes like 007 and long card or account
// numbers stay text, because they would lose digits.
export const typed = (rows: Cell[][]): Cell[][] => rows.map((r) => r.map((v) => (typeof v === 'string' && /^-?(0|[1-9]\d{0,14})(\.\d{1,12})?$/.test(v) && v.replace(/\D/g, '').length <= 15 ? Number(v) : v)));
// A text that starts like a formula would be run by Excel, so it gets an apostrophe in front.
const safe = (v: Cell) => { const s = String(v ?? ''); return typeof v === 'string' && (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?[\d\s.,%]+$/.test(s))) ? `'${s}` : s; };
export const makeCsv = (rows: Cell[][]): Uint8Array => new TextEncoder().encode(`\ufeff${rows.map((r) => r.map((v) => { const s = safe(v); return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n')}\r\n`);
