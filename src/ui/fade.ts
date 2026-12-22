// New words of an answer fade in from left to right while it is being written. Words that are
// already there never move or flicker: each one is animated once, shortly after it appeared.
const STAGGER = 28; // ms between two words that arrive together
const SPREAD = 260; // and never more than this for all of them
const YOUNG = 800; // after this, a word is certainly done

interface Node { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[] }
interface Batch { from: number; to: number; at: number }
export type Births = Batch[];

// Chinese, Japanese and Korean are written without spaces, so there a character counts as a word.
const WORD = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]|[^\s\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+\s*|\s+/g;

const lengthOf = (n: Node): number => (n.type === 'text' ? n.value!.length : (n.children ?? []).reduce((sum, c) => sum + lengthOf(c), 0));

// A step for the Markdown renderer. `births` remembers between two renderings when which part of
// the text appeared; places are counted in the visible text.
export function fadeNew(births: Births, now = performance.now()) {
  return () => (tree: Node) => {
    const total = lengthOf(tree);
    const last = births.at(-1)?.to ?? 0;
    if (total > last) births.push({ from: last, to: total, at: now });
    while (births.length > 1 && now - births[0].at > YOUNG) births.shift();
    const fresh = births.filter((b) => now - b.at <= YOUNG);
    let at = 0;
    const wrap = (n: Node): Node[] => {
      if (n.type !== 'text') { if (n.children) n.children = n.children.flatMap(wrap); return [n]; }
      return (n.value!.match(WORD) ?? []).map((word): Node => {
        const place = at;
        at += word.length;
        const batch = fresh.find((b) => place >= b.from && place < b.to);
        const delay = batch && Math.round(Math.min((place - batch.from) / 6 * STAGGER, SPREAD * (place - batch.from) / (batch.to - batch.from)));
        return { type: 'element', tagName: 'span', properties: batch ? { className: ['word'], style: `animation-delay:${delay}ms` } : {}, children: [{ type: 'text', value: word }] };
      });
    };
    for (const block of tree.children ?? []) {
      const end = at + lengthOf(block);
      // Finished blocks are left alone. In the one being written every word keeps its own element, so
      // the browser never starts a word over.
      if (fresh.some((b) => b.to > at)) wrap(block);
      at = end;
    }
  };
}
