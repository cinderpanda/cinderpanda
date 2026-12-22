// Removes things that look like credentials before text reaches a model or the activity panel.
// A safety net for accidents, not a guarantee. The user's own saved keys are known exactly, so
// those are always found, in whatever form they turn up.
const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[private key hidden]'],
  [/\b(sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|AQ\.[\w-]{20,}|xox[abprs]-[\w-]{10,}|gsk_\w{30,}|tgp_v1_[\w-]{20,}|xai-\w{30,}|nvapi-[\w-]{30,}|hf_\w{30,})/g, '[key hidden]'],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, '[token hidden]'],
  [/((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, '$1[hidden]'],
];
// Names of environment variables that usually hold a key, and values with a password in an address.
export const SECRET_NAME = /token|secret|passw|pwd|key|credential|private|auth/i;
// Cinderpanda's tools and scripts have no use for the user's keys, so they don't inherit them.
export const withoutSecrets = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k, v]) => !SECRET_NAME.test(k) && !/:\/\/[^/\s:@]*:[^/\s@]+@/.test(v ?? '') && redact(v ?? '') === (v ?? '')));

const known = new Set<string>();
export const rememberSecret = (key: string) => { if (key.length >= 12) known.add(key); };
export const forgetSecret = (key: string) => { known.delete(key); };

export function hideSecret(text: string, key: string): string {
  if (key.length < 12) return text;
  return [key, encodeURIComponent(key), Buffer.from(key).toString('base64').replace(/=+$/, '')].reduce((t, k) => t.split(k).join('[key hidden]'), text);
}
export function redact(text: string): string {
  let out = text;
  for (const k of known) out = hideSecret(out, k);
  return PATTERNS.reduce((t, [re, to]) => t.replace(re, to), out);
}
