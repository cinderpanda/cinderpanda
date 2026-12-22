// Keeps to the tokens a key may use per minute. Providers say in every answer how much is left, so
// Cinderpanda can wait a moment by itself instead of sending a request that is sure to be refused.
export interface Allowance { limit: number; left: number; at: number }

export function allowance(h: Headers): Allowance | undefined {
  const n = (name: string) => { const v = h.get(name); return v === null || !Number.isFinite(Number(v)) ? undefined : Number(v); };
  const limit = n('x-ratelimit-limit-tokens') ?? n('x-ratelimit-limit-tokens-minute');
  if (!limit) return undefined;
  return { limit, left: n('x-ratelimit-remaining-tokens') ?? n('x-ratelimit-remaining-tokens-minute') ?? limit, at: Date.now() };
}

// How long to wait until `need` tokens are free again, in milliseconds. The allowance fills up evenly.
export function pauseFor(a: Allowance | undefined, need: number, now = Date.now()): number {
  if (!a) return 0;
  const free = Math.min(a.limit, a.left + (a.limit * (now - a.at)) / 60_000);
  return free >= need || need > a.limit ? 0 : Math.ceil(((need - free) / a.limit) * 60_000);
}
// The part of it one request may take. The answer counts too, so some is left for it.
export const SHARE = 0.72;
