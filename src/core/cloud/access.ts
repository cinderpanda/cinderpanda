// Finds out what a key is really allowed to use. Being on a provider's list of models proves
// nothing: many list models that they then refuse. Some providers have a page about the account,
// which is asked first. For the others, each model in the menu gets one tiny request, and its
// answer is remembered, so nothing is sent to a model that is known to refuse.
import type { Access, CloudConnection, CloudModel, Tier } from '../../shared/cloud.ts';
import { authHeaders, getJson } from './models.ts';
import { CloudError, explain, pinnedFetch, unreachable } from './net.ts';
import { allowance } from './pace.ts';

export const MOST_CHECKS = 12; // models tried out in one go
export const AT_ONCE = 3;

// What the provider itself says about the account. `credit` false: the account can't pay for
// anything. Costs nothing. Undefined: it has no such page, or the page didn't answer.
export interface Account { tier: Tier; credit?: boolean }
export async function account(c: CloudConnection, key: string): Promise<Account | undefined> {
  const reported = `${c.label} reports this about your key.`;
  const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));
  try {
    switch (c.provider) {
      case 'openrouter': {
        const d = (await getJson(c, key, '/key'))?.data;
        if (typeof d?.is_free_tier !== 'boolean') return undefined;
        const left = num(d.limit_remaining);
        const free = d.free_model_daily_requests;
        const detail = [num(free?.remaining) !== undefined && num(free?.limit) !== undefined && `Free models today: ${free.remaining} of ${free.limit} requests left.`, left !== undefined && `Left on this key: $${left.toFixed(2)}.`].filter(Boolean).join(' ');
        return { tier: { level: d.is_free_tier ? 'free' : left !== undefined && left <= 0 ? 'empty' : 'paid', why: reported, detail: detail || undefined }, credit: !d.is_free_tier && !(left !== undefined && left <= 0) };
      }
      case 'deepseek': {
        const j = await getJson(c, key, '/user/balance');
        if (typeof j?.is_available !== 'boolean') return undefined;
        const b = j.balance_infos?.[0];
        return { tier: { level: j.is_available ? 'paid' : 'empty', why: reported, detail: b ? `Credit left: ${b.total_balance} ${b.currency}.` : undefined }, credit: j.is_available };
      }
      case 'kimi': {
        const left = num((await getJson(c, key, '/users/me/balance'))?.data?.available_balance);
        return left === undefined ? undefined : { tier: { level: left > 0 ? 'paid' : 'empty', why: reported, detail: `Credit left: ${left.toFixed(2)} USD.` }, credit: left > 0 };
      }
      case 'huggingface': {
        // The account page is on the company's main address. The key belongs to the same company.
        const at = { ...c, base: c.base.replace('https://router.huggingface.co/v1', 'https://huggingface.co') };
        const j = await getJson(at, key, '/api/whoami-v2');
        if (typeof j?.isPro !== 'boolean') return undefined;
        return { tier: { level: j.isPro ? 'pro' : j.canPay ? 'paid' : 'free', why: reported } };
      }
    }
  } catch { /* the page is a help, not a need */ }
  return undefined;
}

// What an account page means for single models, without asking about each of them.
export function applyAccount(c: CloudConnection, a: Account | undefined, models: CloudModel[]): CloudModel[] {
  if (a?.credit === undefined) return models;
  const at = Date.now();
  return models.map((m) => (m.access && !m.access.open ? m : { ...m, access: a.credit || m.free ? { open: true, at } : { open: false, at, kind: 'credit' as const } }));
}
export interface Probe { access?: Access; perMinute?: number; freePlan?: boolean; failed?: CloudError }
// One request of a few tokens. No answer, or an unclear one, leaves the model as it was.
export async function probe(c: CloudConnection, key: string, model: string, signal = AbortSignal.timeout(20_000)): Promise<Probe> {
  const base = c.base.replace(/\/+$/, '');
  const hello = [{ role: 'user', content: 'Hi' }];
  const [path, body] = c.protocol === 'anthropic' ? ['/v1/messages', { model, max_tokens: 1, messages: hello }]
    : c.protocol === 'responses' ? ['/responses', { model, max_output_tokens: 16, store: false, input: 'Hi' }]
    : ['/chat/completions', { model, max_tokens: 1, messages: hello }];
  try {
    const res = await pinnedFetch(c)(base + path, { method: 'POST', signal, headers: { ...authHeaders(c, key), 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    if (res.ok) return { access: { open: true, at: Date.now() }, perMinute: allowance(res.headers)?.limit };
    return judge(explain(c.label, res.status, text, key));
  } catch (e) { const failed = unreachable(c.label, e); return { failed: failed instanceof CloudError ? failed : new CloudError(failed.message) }; }
}
export function judge(e: CloudError): Probe {
  return { access: e.lock ? { open: false, at: Date.now(), kind: e.lock, said: e.raw || undefined } : undefined, freePlan: e.freePlan, failed: e.lock ? undefined : e };
}

// Google has no page about the plan, but its refusals name the free one. Its documentation lists
// these models as paid only, so one of them answering shows a paid plan.
const PAID_ONLY: Record<string, RegExp> = { gemini: /^gemini-(4-(carbon|neon)|3\.1-pro)/ };
export function tierFrom(c: CloudConnection, results: [string, Probe][]): Tier {
  const said = results.find(([, r]) => r.freePlan);
  if (said || (c.provider === 'mistral' && results.some(([, r]) => r.access?.kind === 'plan'))) return { level: 'free', why: `${c.label} refused a model and named the free plan as the reason.` };
  const paid = results.find(([id, r]) => r.access?.open && PAID_ONLY[c.provider]?.test(id));
  if (paid) return { level: 'paid', why: `${paid[0]} answered, which ${c.label} only offers on a paid plan.` };
  const tried = results.filter(([, r]) => r.access);
  if (tried.length && tried.every(([, r]) => r.access!.kind === 'credit')) return { level: 'empty', why: `${c.label} refused every model Cinderpanda tried, because the account has no credit.` };
  return { level: 'unknown', why: `${c.label} does not tell apps which plan a key has. Cinderpanda checks each model in the menu instead.` };
}
