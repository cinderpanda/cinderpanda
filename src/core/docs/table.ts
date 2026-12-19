// Works out sums, averages and groups. A language model is bad at arithmetic, so it gets the results
// from here instead of adding up rows in its head.
import { mdTable } from './markdown.ts';
import { DocError, short, type Cell } from './types.ts';

export interface Question {
  columns?: string[]; // what to work out. Nothing: every column
  group_by?: string;
  where?: { column: string; is: string; value?: Cell }[];
  sort?: string; // a column, with a minus in front for the largest first
  limit?: number;
}

// "1 234,50 zł", "$1,234.50", "12 %". Which sign is the decimal one is decided for a whole column,
// because "1,234" alone could be either.
const BARE = /^[-+(]?\s*(?:[$€£¥]|zł|PLN|USD|EUR|GBP|CHF)?\s*[-+]?\d[\d\s.,'’\u00a0\u202f]*(?:%|[$€£¥]|zł|PLN|USD|EUR|GBP|CHF|Kč|kr)?\)?$/i;
function numbers(values: Cell[]): (number | undefined)[] {
  const texts = values.filter((v): v is string => typeof v === 'string' && BARE.test(v.trim())).map((v) => v.replace(/[^\d.,]/g, ''));
  // How many texts can only be read with this sign as the decimal one.
  const proof = (dec: string, other: string) => texts.filter((x) => {
    const parts = x.split(dec);
    return parts.length === 2 && !parts[1]!.includes(other) && (parts[0]!.includes(other) || parts[1]!.length !== 3);
  }).length;
  const dec = proof(',', '.') > proof('.', ',') ? ',' : '.';
  return values.map((v) => {
    if (typeof v === 'number') return v;
    if (typeof v !== 'string' || !BARE.test(v.trim())) return undefined;
    const n = Number(v.replace(/[^\d.,]/g, '').split(dec === ',' ? '.' : ',').join('').replace(dec, '.'));
    return Number.isNaN(n) ? undefined : /^\s*\(|-/.test(v) ? -n : n;
  });
}
const round = (n: number) => Number(n.toPrecision(12));
const show = (n: number) => String(round(n));
const sum = (list: (number | undefined)[]) => list.reduce<number>((a, b) => a + (b ?? 0), 0);
const blank = (v: Cell | undefined) => v === null || v === undefined || v === '';
// Empty ones always come last.
const compare = (a: Cell | undefined, b: Cell | undefined, way: number) => (blank(a) ? (blank(b) ? 0 : 1) : blank(b) ? -1 : way * (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))));

interface Column { name: string; at: number; values: Cell[]; nums: (number | undefined)[]; numeric: boolean }

export function analyze(rows: Cell[][], q: Question, headerRow = 1): string {
  const head = rows[headerRow - 1];
  if (!head?.length) throw new DocError('There is no row with column names there.');
  let body = rows.slice(headerRow).filter((r) => r.some((c) => !blank(c)));
  if (!body.length) throw new DocError('There are no rows below the column names.');
  const names = Array.from({ length: body.reduce((n, r) => Math.max(n, r.length), head.length) }, (_, i) => String(head[i] ?? '').trim() || `Column ${i + 1}`);
  const find = (name: string) => {
    const n = name.trim().toLowerCase();
    const same = names.findIndex((x) => x.toLowerCase() === n);
    const near = same >= 0 ? [same] : names.flatMap((x, i) => (n && x.toLowerCase().includes(n) ? [i] : []));
    if (near.length !== 1) throw new DocError(`${near.length ? 'More than one column matches' : 'There is no column called'} "${short(name)}". The columns are: ${names.join(', ')}.`);
    return near[0]!;
  };
  const column = (at: number): Column => {
    const values = body.map((r) => r[at] ?? null);
    const nums = numbers(values);
    const filled = values.filter((v) => !blank(v)).length;
    return { name: names[at]!, at, values, nums, numeric: filled > 0 && nums.filter((n) => n !== undefined).length >= filled * 0.8 };
  };
  const total = body.length;
  const said: string[] = [];
  for (const w of q.where ?? []) {
    const c = column(find(w.column));
    const keep = test(w.is, w.value ?? null, c);
    body = body.filter((_, i) => keep(i));
    said.push(`${c.name} ${w.is} ${w.value ?? ''}`.trim());
  }
  const out = [`${body.length} rows${said.length ? ` of ${total}, where ${said.join(' and ')}` : ''}, ${names.length} columns.`];
  if (!body.length) return out[0]!;
  const notes: string[] = [];
  const skipped = (c: Column) => {
    const bad = c.values.filter((v, i) => !blank(v) && c.nums[i] === undefined);
    if (bad.length) notes.push(`${c.name}: ${bad.length} ${bad.length === 1 ? 'value is' : 'values are'} not a number and not counted, for example "${short(String(bad[0]))}".`);
  };
  const pick = (q.columns?.length ? q.columns.map(find) : names.map((_, i) => i)).map(column);
  const limit = Math.min(200, Math.max(1, q.limit ?? 50));
  const way = q.sort?.startsWith('-') ? -1 : 1;
  const sort = q.sort?.replace(/^-/, '');

  if (q.group_by) {
    const key = column(find(q.group_by));
    const measures = pick.filter((c) => c.at !== key.at && c.numeric);
    if (q.columns?.length) for (const c of pick) if (!c.numeric && c.at !== key.at) notes.push(`${c.name} holds no numbers, so only rows were counted for it.`);
    measures.forEach(skipped);
    const groups = new Map<string, number[]>();
    key.values.forEach((v, i) => { const k = blank(v) ? '(empty)' : String(v).trim(); const at = groups.get(k); if (at) at.push(i); else groups.set(k, [i]); });
    const header = [key.name, 'Rows', ...measures.flatMap((c) => [`${c.name}: sum`, `${c.name}: average`])];
    const table = [...groups].map(([k, at]): Cell[] => [k, at.length, ...measures.flatMap((c) => { const n = at.flatMap((i) => c.nums[i] ?? []); return n.length ? [round(sum(n)), round(sum(n) / n.length)] : [null, null]; })]);
    const by = sort ? header.findIndex((h) => h.toLowerCase() === sort.toLowerCase() || h.toLowerCase().startsWith(`${sort.toLowerCase()}:`)) : -1;
    if (by >= 0) table.sort((a, b) => compare(a[by], b[by], way)); else table.sort((a, b) => compare(a[measures.length ? 2 : 1], b[measures.length ? 2 : 1], -1));
    out.push(mdTable([header, ...table.slice(0, limit)]));
    if (table.length > limit) out.push(`${table.length - limit} more groups are not shown.`);
    if (measures.length) out.push(`All rows together: ${measures.map((c) => `${c.name} sum ${show(sum(c.nums))}`).join('; ')}.`);
  } else if (sort) {
    const key = column(find(sort));
    const value = (i: number) => (key.numeric ? key.nums[i] : key.values[i]);
    const at = body.map((_, i) => i).sort((a, b) => compare(value(a), value(b), way));
    out.push(mdTable([pick.map((c) => c.name), ...at.slice(0, limit).map((i) => pick.map((c) => c.values[i] ?? null))]));
    if (at.length > limit) out.push(`${at.length - limit} more rows are not shown.`);
  } else {
    for (const c of pick) {
      const empty = c.values.filter(blank).length;
      const tail = empty ? `, ${empty} empty` : '';
      if (c.numeric) {
        const n = c.nums.filter((x): x is number => x !== undefined).sort((a, b) => a - b);
        const half = Math.floor(n.length / 2);
        const middle = n.length % 2 ? n[half]! : (n[half - 1]! + n[half]!) / 2;
        out.push(`- ${c.name}: ${n.length} numbers${tail}. Sum ${show(sum(n))}, average ${show(sum(n) / n.length)}, median ${show(middle)}, smallest ${show(n[0]!)}, largest ${show(n.at(-1)!)}`);
        skipped(c);
      } else {
        const seen = new Map<string, number>();
        for (const v of c.values) if (!blank(v)) seen.set(String(v), (seen.get(String(v)) ?? 0) + 1);
        const top = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([v, n]) => `${short(v)} (${n})`).join(', ');
        out.push(`- ${c.name}: ${c.values.length - empty} texts${tail}, ${seen.size} different${top ? `. Most common: ${top}` : ''}`);
      }
    }
  }
  return [...out, ...notes].join('\n');
}

function test(is: string, value: Cell, c: Column): (i: number) => boolean {
  const want = String(value ?? '').trim().toLowerCase();
  const text = (i: number) => String(c.values[i] ?? '').trim().toLowerCase();
  const [num] = numbers([value]);
  const math = c.numeric && num !== undefined;
  const same = (i: number) => (math ? c.nums[i] === num : text(i) === want);
  // Nothing in the cell: neither larger nor smaller.
  const way = (i: number): number => { const n = c.nums[i]; return math ? (n === undefined ? NaN : n - num!) : text(i) ? text(i).localeCompare(want) : NaN; };
  switch (is.trim().toLowerCase()) {
    case '=': case '==': case 'is': case 'equals': return same;
    case '!=': case '<>': case 'is not': return (i) => !same(i);
    case '>': return (i) => way(i) > 0;
    case '>=': return (i) => way(i) >= 0;
    case '<': return (i) => way(i) < 0;
    case '<=': return (i) => way(i) <= 0;
    case 'contains': return (i) => text(i).includes(want);
    case 'starts with': return (i) => text(i).startsWith(want);
    case 'empty': return (i) => !text(i);
    case 'not empty': return (i) => !!text(i);
    default: throw new DocError(`"${short(is)}" is not a comparison. Use =, !=, >, >=, <, <=, contains, starts with, empty or not empty.`);
  }
}
