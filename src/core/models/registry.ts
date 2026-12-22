// Looks a model up before it is downloaded: how large it is, who made it, and whether it would
// really run on this PC. Only the small description is fetched, never the model.
import type { ModelFound } from '../../shared/types.ts';
import { safetyOf } from './safety.ts';

const MANIFEST = 'application/vnd.docker.distribution.manifest.v2+json';
const NONE = 'Ollama\'s library has no model with that name.';
export const NO_CLOUD = 'That model runs on Ollama\'s paid cloud, so Cinderpanda will not use it.';
export const isCloud = (name: string) => /[:-]cloud$/i.test(name);

// Ollama would fetch from any server named in front of a model. Cinderpanda allows two.
export function parseModel(input: string) {
  const name = input.trim();
  if (!/^[a-z0-9][\w.-]*(\/[a-z0-9][\w.-]*){0,2}(:[\w.-]+)?$/i.test(name)) throw new Error('That is not a model name. It should look like qwen3.5:9b.');
  if (isCloud(name)) throw new Error(NO_CLOUD);
  const [path, tag = 'latest'] = name.split(':') as [string, string?];
  const parts = path.split('/');
  const face = parts.length === 3;
  if (face && !/^(hf\.co|huggingface\.co)$/i.test(parts[0]!)) throw new Error('Cinderpanda downloads models only from Ollama\'s library and from Hugging Face.');
  const base = face ? 'https://huggingface.co/v2' : 'https://registry.ollama.ai/v2';
  const repo = face ? parts.slice(1).join('/') : parts.length === 2 ? path : `library/${path}`;
  return { name, base, repo, tag };
}

export async function lookUp(input: string, get: typeof fetch = fetch): Promise<ModelFound> {
  const { name, base, repo, tag } = parseModel(input);
  const ask = async (path: string, accept = '*/*') => {
    const res = await get(`${base}/${repo}/${path}`, { headers: { accept }, signal: AbortSignal.timeout(15_000) }).catch(() => { throw new Error(`Cinderpanda could not reach ${new URL(base).host}. Check your internet connection.`); });
    if (res.status === 404 || res.status === 400 || res.status === 401) throw new Error(NONE);
    if (!res.ok) throw new Error(`Cinderpanda could not reach ${new URL(base).host}.`);
    const text = await res.text();
    if (text.length > 2_000_000) throw new Error(NONE);
    try { return JSON.parse(text); } catch { throw new Error(NONE); }
  };
  const m = await ask(`manifests/${tag}`, MANIFEST) as { config?: { digest?: string }; layers?: { mediaType?: string; size?: number }[] };
  const layers = m.layers ?? [];
  const config = /^sha256:[0-9a-f]{64}$/.test(m.config?.digest ?? '') ? await ask(`blobs/${m.config!.digest}`) as Record<string, unknown> : {};
  // A cloud model has an address instead of weights.
  if (config.remote_host || config.remote_model || !layers.some((l) => l.mediaType?.endsWith('.model'))) throw new Error(NO_CLOUD);
  return { model: name, sizeGb: layers.reduce((n, l) => n + (Number(l.size) || 0), 0) / 1e9, safety: safetyOf('local', 'ollama', 'Ollama', name) };
}
