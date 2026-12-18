// The only way out to a cloud provider. A key and a conversation go exactly where the user decided
// and nowhere else: encrypted, without following redirects, and never to addresses inside the
// home network unless the user said on purpose that the server is there.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isLocalHost } from '../../shared/browser.ts';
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
    if (url.origin !== root.origin || url.username || url.password) throw new Error('Ember stopped a request to an address you did not choose.');
    // A public name can still point into the home network. The certificate check of https covers the
    // moment between this look and the connection.
    const found = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true }).catch(() => []);
    if (!local && found.some((a) => isPrivateIp(a.address))) throw new Error(`${url.hostname} leads into your own network, so Ember did not connect.`);
    if (local && found.some((a) => !isPrivateIp(a.address))) throw new Error(`${url.hostname} leads out of your own network, so Ember did not connect.`);
    return fetch(url, { ...init, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
  };
}

// An error from a provider, put so the user knows what to do. It never contains the key.
export class CloudError extends Error {
  status: number; retryAfter?: number; raw: string;
  constructor(message: string, status = 0, raw = '', retryAfter?: number) { super(message); this.status = status; this.raw = raw; this.retryAfter = retryAfter; }
  get temporary() { return this.status === 429 || this.status === 408 || this.status === 529 || (this.status >= 500 && this.status !== 501); }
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
export const tidy = (text: string, key: string) => redact(hideSecret(text, key)).replace(/\s+/g, ' ').trim().slice(0, 300);

export function explain(label: string, status: number, body: string, key: string, retryAfter?: string | null): CloudError {
  const raw = tidy(messageIn(body), key);
  const said = raw ? ` ${label} said: ${raw}` : '';
  const seconds = Number(retryAfter) || undefined;
  const text = status === 401 ? `${label} did not accept the key. Check it in Settings, API keys.${said}`
    : status === 403 ? `${label} does not allow this with your key or account.${said}`
    : status === 402 ? `Your ${label} account has no credit for this.${said}`
    : status === 404 ? `${label} does not have this model, or your account can't use it.${said}`
    : status === 429 ? `You reached a limit at ${label}. Wait a little, or switch to another model.${said}`
    : status === 413 || (status === 400 && /context|too long|maximum.*tokens/i.test(raw)) ? `This chat is too long for the model.${said}`
    : status >= 500 ? `${label} has a problem right now (${status}). Try again later, or switch to another model.${said}`
    : `${label} did not accept the request (${status}).${said}`;
  return new CloudError(text, status, raw, seconds);
}
export function unreachable(label: string, err: unknown): Error {
  const e = err as Error & { cause?: { code?: string; message?: string } };
  if (!(err instanceof TypeError)) return e;
  const why = e.cause?.message?.includes('redirect') ? 'It tried to send the request to another address, which Ember does not follow.' : e.cause?.code === 'ENOTFOUND' || e.cause?.code === 'EAI_AGAIN' ? 'The address was not found. Check your internet connection.' : /cert|ssl|tls/i.test(`${e.cause?.code} ${e.cause?.message}`) ? 'Its certificate is not valid.' : 'Check your internet connection.';
  return new CloudError(`Ember could not reach ${label}. ${why}`, 503);
}
