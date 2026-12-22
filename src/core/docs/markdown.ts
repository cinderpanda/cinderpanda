// Models write documents as Markdown. This turns it into simple blocks, from which Word files,
// slides and pages for PDF are made.
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

export interface Run { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; link?: string }
export type Block =
  | { type: 'heading'; level: number; runs: Run[] }
  | { type: 'para'; runs: Run[] }
  | { type: 'item'; level: number; ordered: boolean; list: number; start: number; runs: Run[] }
  | { type: 'quote'; runs: Run[] }
  | { type: 'code'; text: string }
  | { type: 'table'; rows: Run[][][] }
  | { type: 'rule' };

export function toBlocks(markdown: string): Block[] {
  const out: Block[] = [];
  let lists = 0;
  const walk = (nodes: any[], quoted = false) => {
    for (const n of nodes) {
      switch (n.type) {
        case 'heading': out.push({ type: 'heading', level: n.depth, runs: runsOf(n.children) }); break;
        case 'paragraph': out.push({ type: quoted ? 'quote' : 'para', runs: runsOf(n.children) }); break;
        case 'list': list(n, 0); break;
        case 'blockquote': case 'footnoteDefinition': walk(n.children, true); break;
        case 'code': out.push({ type: 'code', text: n.value }); break;
        case 'thematicBreak': out.push({ type: 'rule' }); break;
        case 'table': out.push({ type: 'table', rows: n.children.map((r: any) => r.children.map((c: any) => runsOf(c.children))) }); break;
        case 'html': { const text = n.value.replace(/<[^>]*>/g, '').trim(); if (text) out.push({ type: 'para', runs: [{ text }] }); break; }
      }
    }
  };
  const list = (n: any, level: number) => {
    const id = ++lists;
    for (const item of n.children) {
      const [first, ...rest] = item.children;
      const mark = typeof item.checked === 'boolean' ? [{ text: item.checked ? '☑ ' : '☐ ' }] : [];
      const head = first?.type === 'paragraph';
      out.push({ type: 'item', level: Math.min(level, 5), ordered: !!n.ordered, list: id, start: n.start ?? 1, runs: [...mark, ...(head ? runsOf(first.children) : [])] });
      for (const r of head ? rest : item.children) if (r.type === 'list') list(r, level + 1); else walk([r]);
    }
  };
  walk(fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }).children);
  return out;
}

function runsOf(nodes: any[], look: Omit<Run, 'text'> = {}): Run[] {
  return nodes.flatMap((n): Run[] => {
    switch (n.type) {
      case 'text': return [{ text: n.value.replace(/\n/g, ' '), ...look }];
      case 'strong': return runsOf(n.children, { ...look, bold: true });
      case 'emphasis': return runsOf(n.children, { ...look, italic: true });
      case 'delete': return runsOf(n.children, { ...look, strike: true });
      case 'inlineCode': return [{ text: n.value, ...look, code: true }];
      case 'break': return [{ text: '\n', ...look }];
      case 'link': return runsOf(n.children, /^(https?:|mailto:)/i.test(n.url) ? { ...look, link: n.url } : look);
      case 'image': return [{ text: `[Picture: ${n.alt || 'without a description'}]`, ...look }]; // never loaded from the web
      case 'html': return /^<br\s*\/?>$/i.test(n.value) ? [{ text: '\n', ...look }] : [];
      default: return n.children ? runsOf(n.children, look) : n.value ? [{ text: n.value, ...look }] : [];
    }
  });
}
export const plain = (runs: Run[]) => runs.map((r) => r.text).join('');

// Keeps a cell in its cell.
export const inCell = (s: unknown) => String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
export const mdTable = (rows: unknown[][]): string => {
  const width = Math.max(1, ...rows.map((r) => r.length));
  const line = (r: unknown[]) => `| ${Array.from({ length: width }, (_, i) => inCell(r[i])).join(' | ')} |`;
  return [line(rows[0] ?? []), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n');
};

// ---- a page, for printing to PDF ----
const h = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (runs: Run[]) => runs.map((r) => {
  let x = h(r.text).replace(/\n/g, '<br>');
  if (r.code) x = `<code>${x}</code>`;
  if (r.bold) x = `<b>${x}</b>`;
  if (r.italic) x = `<i>${x}</i>`;
  if (r.strike) x = `<s>${x}</s>`;
  return r.link ? `<a href="${h(r.link)}">${x}</a>` : x;
}).join('');

export function toHtml(markdown: string, title: string, css = ''): string {
  const counters = new Map<number, number>();
  const body = toBlocks(markdown).map((b) => {
    switch (b.type) {
      case 'heading': return `<h${b.level}>${inline(b.runs)}</h${b.level}>`;
      case 'para': return `<p>${inline(b.runs)}</p>`;
      case 'quote': return `<blockquote>${inline(b.runs)}</blockquote>`;
      case 'code': return `<pre>${h(b.text)}</pre>`;
      case 'rule': return '<hr>';
      case 'item': {
        const n = (counters.get(b.list) ?? b.start - 1) + 1;
        counters.set(b.list, n);
        return `<div class="li" style="margin-left:${1.6 + b.level * 1.4}em"><span>${b.ordered ? `${n}.` : b.level % 2 ? '◦' : '•'}</span>${inline(b.runs)}</div>`;
      }
      case 'table': return `<table>${b.rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`)).join('')}</tr>`).join('')}</table>`;
    }
  }).join('\n');
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>${h(title)}</title><style>\n${CSS}${css}\n</style></head><body>\n${body}\n</body></html>\n`;
}
const CSS = `body{font:11pt/1.5 "Segoe UI","Microsoft YaHei UI","Yu Gothic UI","Malgun Gothic",sans-serif;color:#1d1b1a;max-width:46em;margin:0 auto}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.3em 0 .45em;break-after:avoid}h1{font-size:21pt;margin-top:0}h2{font-size:15pt}h3{font-size:12.5pt}h4,h5,h6{font-size:11pt}
p{margin:0 0 .7em}.li{position:relative;margin-bottom:.3em}.li span{position:absolute;right:100%;margin-right:.45em;white-space:nowrap}.li+p,.li+table{margin-top:.7em}
blockquote{margin:0 0 .7em;padding-left:1em;border-left:2px solid #b9b2ad;color:#55504c}pre,code{font-family:"Cascadia Code",Consolas,monospace;font-size:.9em}
pre{background:#f5f3f1;padding:.8em 1em;white-space:pre-wrap;overflow-wrap:anywhere}
table{border-collapse:collapse;margin:.4em 0 1em;width:100%}th,td{border:1px solid #cfc9c4;padding:.35em .6em;text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{background:#f1eeeb}tr{break-inside:avoid}hr{border:0;border-top:1px solid #cfc9c4;margin:1.2em 0}a{color:#9a3f0b}`;
