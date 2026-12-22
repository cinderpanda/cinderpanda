// The only way out to a cloud provider. A key and a conversation go exactly where the user decided
// and nowhere else: encrypted, without following redirects, and never to addresses inside the
// home network unless the user said on purpose that the server is there.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isLocalHost } from '../../shared/browser.ts';
import { lockText, type LockKind } from '../../shared/cloud.ts';
import { isPrivateIp } from '../../shared/network.ts';
import { hideSecret, redact } from '../redact.ts';

// Checks the address of a provider before it is saved, and again before every request.
export function checkBase(base: string, local: boolean): URL {
  let u: URL;
  try { u = new URL(base); } catch { throw new Error('That is not a web address. It should look like https://api.example.com/v1.'); }
  if (u.username || u.password) throw new Error('The address must not contain a name or password.');
  if (u.search || u.hash) throw new Error('The address must end with its path, without ? or #.');
  const inside = isLocalHost(u.hostname) || (isIP(u.hostname) > 0 && isPrivateIp(u.hostname));
  if (local) {
    if (!inside) throw new Error('This address is not on your own PC or network. Untick that box and use https.');
    if (!/^https?:$/.test(u.protocol)) throw new Error('The address must start with http or https.');
  } else {
    if (inside) throw new Error('This address is on your own PC or network. Tick "This server is on my own PC or network" if that is right.');
    if (u.protocol !== 'https:') throw new Error('The address must start with https, or your key could be read on the way.');
  }
  return u;
}

export interface Way { base: string; local: boolean }

// A fetch that can only reach one provider.
export function pinnedFetch({ base, local }: Way): typeof fetch {
  return async (input, init) => {
    const root = checkBase(base, local);
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== root.origin || url.username || url.password) throw new Error('Cinderpanda stopped a request to an address you did not choose.');
    // A public name can still point into the home network. The certificate check of https covers the
    // moment between this look and the connection.
    const found = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true }).catch(() => []);
    if (!local && found.some((a) => isPrivateIp(a.address))) throw new Error(`${url.hostname} leads into your own network, so Cinderpanda did not connect.`);
    if (local && found.some((a) => !isPrivateIp(a.address))) throw new Error(`${url.hostname} leads out of your own network, so Cinderpanda did not connect.`);
    return fetch(url, { ...init, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
  };
}

// An error from a provider, put so the user knows what to do. It never contains the key.
export class CloudError extends Error {
  status: number; retryAfter?: number; raw: string;
  lock?: LockKind; // set when the provider made clear that this key can't use this model, now or later
  tooBig?: boolean; // the request itself was too large, so sending it again can't work
  perMinute?: number; // tokens a minute, if the refusal named that limit
  freePlan?: boolean; // the refusal named a limit of the free plan
  constructor(message: string, status = 0, raw = '', retryAfter?: number) { super(message); this.status = status; this.raw = raw; this.retryAfter = retryAfter; }
  get temporary() { return !this.lock && !this.tooBig && (this.status === 429 || this.status === 408 || this.status === 529 || (this.status >= 500 && this.status !== 501)); }
}

const messageIn = (body: string): string => {
  try {
    let j = JSON.parse(body);
    if (Array.isArray(j)) j = j[0];
    const inner = j.error?.metadata?.raw; // OpenRouter passes the real provider's words on here
    const m = j.error?.message ?? j.message ?? j.detail ?? j.error;
    return `${typeof m === 'string' ? m : JSON.stringify(m ?? j)}${typeof inner === 'string' ? ` ${inner}` : ''}`;
  } catch { return /<html|<!doctype/i.test(body) ? '' : body; }
};
// The short codes next to the message, such as "insufficient_quota". Only Cinderpanda reads them.
const codesIn = (body: string): string => {
  try {
    let j = JSON.parse(body);
    if (Array.isArray(j)) j = j[0];
    const e = j.error ?? j;
    return [e.type, e.code, e.status, j.type, j.code, e.metadata?.limit_source, ...(Array.isArray(e.details) ? e.details.flatMap((d: any) => [d.reason, ...(d.violations ?? []).flatMap((v: any) => [v.quotaId, v.quotaMetric])]) : [])].filter((x) => typeof x === 'string' || typeof x === 'number').join(' ');
  } catch { return ''; }
};

// Works out whether a refusal means "not with this key" rather than "not right now" or "not like
// this". Anything unclear is no lock, so a model is never locked on a guess.
export function lockOf(status: number, said: string, codes: string): LockKind | undefined {
  const all = `${codes} ${said}`;
  if (![400, 402, 403, 404, 429].includes(status) || !all.trim()) return undefined; // an empty answer or a web page comes from something in between
  if (/(country|region|territory|location)\b[^.]{0,60}(not |un)supported|not (available|supported) in your (country|region|location)/i.test(all)) return 'region';
  if (/FreeTierOnly|free (tier|quota|allocated quota)[^.]{0,40}(exhausted|used up)/i.test(all)) return 'quota';
  if (status === 429 && /\blimit: 0\b/.test(said)) return 'plan'; // Google's way to say that a plan doesn't include a model
  if (status === 402) return /\b2314\b/.test(codes) ? 'plan' : 'credit';
  if (/insufficient_(quota|balance|user_quota)|credit_balance|credit balance is too low|exceeded_current_quota|(spend|usage)_limit_exceeded|Arrearage|Unpurchased/i.test(all)) return 'credit';
  if (status === 429) return undefined;
  if (status === 403) return /moderat|flagged|violat|usage (guideline|polic)/i.test(all) ? undefined : 'permission'; // about the message, not the model
  if (status === 404) return /model|no endpoints|data policy|not_found/i.test(all) ? 'gone' : undefined;
  return /model_not_found|model\b.{0,100}(does not exist|doesn't exist|not exist\b|not found|no access|do not have access)/i.test(all) ? 'gone' : undefined;
}

// "tokens per minute (TPM): Limit 8000, Requested 8987". With "Used" in between, waiting helps.
export function minuteLimit(said: string): { limit: number; requested?: number } | undefined {
  const m = /tokens per min(?:ute)?\b[^]*?limit:?\s*([\d,]+)/i.exec(said);
  if (!m) return undefined;
  const n = (x?: string) => Number(x?.replace(/,/g, '')) || undefined;
  const limit = n(m[1]);
  return limit ? { limit, requested: n(/requested:?\s*([\d,]+)/i.exec(said)?.[1]) } : undefined;
}
// "Please try again in 1m7.5s", for providers that don't put it into the header.
export const waitIn = (said: string) => { const m = /try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)(m?s))?/i.exec(said); return m && (Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) / (m[4] === 'ms' ? 1000 : 1) || undefined); };

export const tidy = (text: string, key: string) => redact(hideSecret(text, key)).replace(/\s+/g, ' ').trim().slice(0, 300);

export function explain(label: string, status: number, body: string, key: string, retryAfter?: string | null): CloudError {
  const raw = tidy(messageIn(body), key);
  const codes = codesIn(body);
  const lock = lockOf(status, raw, codes);
  const said = raw ? ` ${label} said: ${raw}` : '';
  const seconds = Number(retryAfter) || waitIn(raw) || undefined;
  const minute = minuteLimit(raw);
  const tooBig = !lock && (status === 413 || (status === 400 && /context|too long|maximum.*tokens/i.test(raw)) || (status === 429 && (/request too large/i.test(raw) || (minute?.requested ?? 0) > (minute?.limit ?? Infinity))));
  const text = lock ? `${lockText(lock, label)}${said}`
    : status === 401 ? `${label} did not accept the key. Check it in Settings, API keys.${said}`
    : status === 403 ? `${label} does not allow this with your key or account.${said}`
    : status === 404 ? `${label} does not have this model, or your account can't use it.${said}`
    : tooBig && minute ? `This request is too large for ${label}. Your plan there allows ${minute.limit} tokens a minute for this model.${said}`
    : status === 429 && !tooBig ? `You reached a limit at ${label}. Wait a little, or switch to another model.${said}`
    : tooBig ? `This chat is too long for the model.${said}`
    : status >= 500 ? `${label} has a problem right now (${status}). Try again later, or switch to another model.${said}`
    : `${label} did not accept the request (${status}).${said}`;
  return Object.assign(new CloudError(text, status, raw, seconds), { lock, tooBig: tooBig || undefined, perMinute: minute?.limit, freePlan: /FreeTier/i.test(`${codes} ${raw}`) || undefined });
}
export function unreachable(label: string, err: unknown): Error {
  const e = err as Error & { cause?: { code?: string; message?: string } };
  if (!(err instanceof TypeError)) return e;
  const why = e.cause?.message?.includes('redirect') ? 'It tried to send the request to another address, which Cinderpanda does not follow.' : e.cause?.code === 'ENOTFOUND' || e.cause?.code === 'EAI_AGAIN' ? 'The address was not found. Check your internet connection.' : /cert|ssl|tls/i.test(`${e.cause?.code} ${e.cause?.message}`) ? 'Its certificate is not valid.' : 'Check your internet connection.';
  return new CloudError(`Cinderpanda could not reach ${label}. ${why}`, 503);
}
