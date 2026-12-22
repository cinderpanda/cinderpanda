// Which terms count, and whether the user accepted them. The core asks here before it does any work, so
// the window can't leave this out. The website may bring newer terms. What it sends is only ever shown as
// plain text, and if it can't be reached, the terms that are already here count.
import { TERMS, type Terms, type TermsState } from '../shared/terms.ts';
import { pinnedFetch, type Way } from './cloud/net.ts';

const MOST = 200_000; // bytes
const DAY = 86_400_000;

export interface SavedTerms { accepted?: { updated: string; at: number }; newest?: Terms }
interface Records { get(): SavedTerms; save(s: SavedTerms): void }

// No control characters, and none that turn the direction of writing around and so could show another text.
const plain = (x: unknown, most: number): string => {
  if (typeof x !== 'string') throw new Error('not a text');
  const text = x.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim();
  if (!text || text.length > most) throw new Error('empty or too long');
  return text;
};
const list = (x: unknown, most: number): unknown[] => { if (!Array.isArray(x) || !x.length || x.length > most) throw new Error('not a list'); return x; };

export function parseTerms(json: string, now = Date.now()): Terms {
  const o = JSON.parse(json) as { updated?: unknown; sections?: unknown };
  const updated = plain(o?.updated, 10);
  const at = Date.parse(`${updated}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(updated) || Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== updated) throw new Error('not a date');
  if (at > now + DAY) throw new Error('in the future'); // a mistyped year must not hide all later versions
  return { updated, sections: list(o.sections, 40).map((s) => { const { title, text } = (s ?? {}) as Record<string, unknown>; return { title: plain(title, 200), text: list(text, 40).map((x) => plain(x, 4000)) }; }) };
}

export class TermsBook {
  private records: Records;
  constructor(records: Records) { this.records = records; }

  state(): TermsState {
    const { accepted, newest } = this.records.get();
    const terms = newest && newest.updated > TERMS.updated ? newest : TERMS;
    return { terms, accepted, due: !accepted || accepted.updated < terms.updated };
  }
  accept(updated: string): TermsState {
    const { terms } = this.state();
    if (updated !== terms.updated) throw new Error('The terms were updated just now. Please read the new ones.');
    this.records.save({ ...this.records.get(), accepted: { updated, at: Date.now() } });
    return this.state();
  }

  // Once per start, in the background. True when there are newer ones than before.
  async look({ base, local }: Way): Promise<boolean> {
    try {
      const res = await pinnedFetch({ base, local })(`${base}/terms.json`, { signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json', 'user-agent': 'Cinderpanda' }, cache: 'no-store' });
      if (!res.ok) { await res.body?.cancel().catch(() => {}); return false; }
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) { size += part.length; if (size > MOST) return false; parts.push(part); }
      const found = parseTerms(Buffer.concat(parts).toString('utf8'));
      if (found.updated <= this.state().terms.updated) return false;
      this.records.save({ ...this.records.get(), newest: found });
      return true;
    } catch { return false; } // offline, no such page yet, or not what it should be
  }
}
