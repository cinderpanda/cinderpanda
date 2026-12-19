// Asks a provider which models a key can use, and works out what each one can do. What the provider
// states itself is used as it is. The rest is estimated from the model's name and corrected later,
// when the provider rejects a setting (see provider.ts).
import type { CloudConnection, CloudModel } from '../../shared/cloud.ts';
import type { Effort } from '../../shared/thinking.ts';
import { explain, pinnedFetch, unreachable } from './net.ts';

type Raw = Record<string, any>;
const THREE: Effort[] = ['low', 'medium', 'high'];
const SWITCH: Effort[] = ['none', 'on'];

export function authHeaders(c: Pick<CloudConnection, 'protocol'>, key: string): Record<string, string> {
  return c.protocol === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { authorization: `Bearer ${key}` };
}

export async function getJson(c: CloudConnection, key: string, path: string, headers = authHeaders(c, key)): Promise<any> {
  const base = c.base.replace(/\/+$/, '');
  let res: Response;
  try { res = await pinnedFetch(c)(path.startsWith('https:') ? path : base + path, { headers: { ...headers, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }); } catch (e) {
    throw (e as Error).name === 'TimeoutError' ? new Error(`${c.label} did not answer in time.`) : unreachable(c.label, e);
  }
  const text = await res.text();
  if (!res.ok) throw explain(c.label, res.status, text, key, res.headers.get('retry-after'));
  try { return JSON.parse(text); } catch { throw new Error(`${c.label} answered, but not like an AI provider does. Check the address.`); }
}

const pretty = (id: string) => id.split('/').pop()!.replace(/[-_]/g, ' ').replace(/\b(gpt|glm|oss|vl)\b/gi, (w) => w.toUpperCase()).replace(/(^| )([a-z])/g, (_m, s, l) => s + l.toUpperCase());

// ---- estimates from names ----
function openAiEfforts(id: string): Effort[] {
  if (/^o\d/.test(id)) return THREE;
  const v = /^gpt-(\d+)(?:\.(\d+))?/.exec(id);
  if (!v || Number(v[1]) < 5 || /chat/.test(id)) return [];
  const version = Number(v[1]) + Number(v[2] ?? 0) / 10;
  if (/pro/.test(id)) return ['medium', 'high', 'xhigh'];
  if (version >= 6) return [...(/luna|terra/.test(id) ? ['none' as const] : []), ...THREE, 'xhigh', 'max'];
  if (version >= 5.2) return ['none', ...THREE, 'xhigh'];
  return version > 5 ? ['none', ...THREE] : ['minimal', ...THREE];
}
function geminiEfforts(id: string): Effort[] {
  // From Google's table of thinking levels. Only the 2.5 Flash models can stop thinking.
  if (/2\.5-flash/.test(id)) return ['none', ...THREE];
  if (/helium/.test(id)) return ['minimal', ...THREE, 'xhigh'];
  if (/gemini-4-(neon|hydrogen)/.test(id)) return [...THREE, 'xhigh'];
  if (/gemini-3-pro/.test(id)) return ['low', 'high'];
  if (/gemini-3(\.[156])?-flash/.test(id)) return ['minimal', ...THREE];
  return THREE;
}
// Open models, which many providers offer under similar names.
export function openModelEfforts(id: string, provider: string): Effort[] {
  if (/gpt-oss/i.test(id)) return THREE;
  if (provider === 'groq') return /qwen3\.[5-9]/i.test(id) ? ['none', ...THREE] : /muse-spark/i.test(id) ? [...THREE, 'xhigh'] : [];
  if (provider === 'mistral') return /large-4/.test(id) ? THREE : /glm/i.test(id) ? ['low', 'high', 'max'] : /(small|medium)/.test(id) ? ['none', 'high'] : [];
  if (provider === 'xai') { const v = /grok-(\d+)\.(\d+)/.exec(id); if (!v) return []; const n = Number(v[1]) * 100 + Number(v[2]); return n >= 406 ? [...THREE, 'xhigh'] : n >= 405 ? THREE : n === 403 ? ['none', 'low', 'medium'] : []; }
  if (provider === 'kimi') return /kimi-k3/.test(id) ? ['low', 'high', 'max'] : /k2\.7-code|thinking/.test(id) ? ['on'] : /k2\.[56]/.test(id) ? SWITCH : [];
  if (provider === 'qwen') return /glm-5\.[34]|kimi-k2\.7-code|minimax|-r1|qwq|thinking/i.test(id) ? ['on'] : /^qwen(4|3\.[5-9]|-(plus|flash|turbo|max))|deepseek-v[34]|kimi-k[23]/i.test(id) ? SWITCH : [];
  if (provider === 'together') return /glm-5\.3/i.test(id) ? ['low', 'medium', 'high', 'max'] : /glm-5|kimi-k[23]|minimax-m3|qwen3\.[5-9]|deepseek-v3/i.test(id) ? SWITCH : /deepseek-r1|qwq|cogito/i.test(id) ? ['on'] : [];
  return [];
}
const SEES = /^qwen(4|3\.[5-9])|gpt-(4o|4\.1|[5-9])|^o[134]|vision|[-_]vl\b|pixtral|llama-4|gemma-[34]|qwen3\.[5-9]/i;
const NOT_CHAT = /embed|whisper|tts|audio|realtime|transcri|image|moderation|guard|rerank|dall-e|sora|search|similarity|ocr|voxtral|orpheus|playai|instruct-\d{4}|babbage|davinci|computer|robotics|live|native|veo|imagen|lyria/i;

const base = (id: string, over: Partial<CloudModel>): CloudModel => ({ id, label: pretty(id), tools: true, vision: SEES.test(id), efforts: [], sure: false, ...over });

export async function discover(c: CloudConnection, key: string): Promise<CloudModel[]> {
  const list = await read(c, key);
  const seen = new Set<string>();
  return list.filter((m) => m.id.length < 200 && !seen.has(m.id) && seen.add(m.id)).sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).slice(0, 1500);
}

async function read(c: CloudConnection, key: string): Promise<CloudModel[]> {
  const rows = (j: any): Raw[] => { const l = Array.isArray(j) ? j : j.data; if (!Array.isArray(l)) throw new Error(`${c.label} sent no list of models.`); return l.filter((m) => typeof m?.id === 'string'); };

  switch (c.provider) {
    case 'gemini': {
      const j = await getJson(c, key, `${c.base.replace(/\/openai\/?$/, '')}/models?pageSize=1000`, { 'x-goog-api-key': key });
      return (j.models as Raw[] ?? []).filter((m) => /^models\/(gemini|gemma)/.test(m.name) && m.supportedGenerationMethods?.includes('generateContent') && !NOT_CHAT.test(m.name)).map((m) => {
        const id = String(m.name).slice(7);
        return base(id, { label: m.displayName || pretty(id), context: m.inputTokenLimit, vision: true, efforts: m.thinking ? geminiEfforts(id) : [], created: Number(/(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0) * 10 });
      });
    }
    case 'openrouter': {
      await getJson(c, key, '/key'); // the list itself is public, so this is what really checks the key
      const all = rows(await getJson(c, key, '/models'));
      // This second list leaves out what the account's own settings or limits rule out.
      const mine = await getJson(c, key, '/models/user').then((j) => new Set(rows(j).map((m) => m.id as string)), () => undefined);
      return all.filter((m) => (m.architecture?.output_modalities ?? ['text']).includes('text')).map((m) => {
        const r = m.reasoning as Raw | undefined;
        const levels = r && (r.supported_efforts === null ? ['minimal', ...THREE, 'xhigh', 'max'] : r.supported_efforts as Effort[] | undefined);
        const efforts = !r ? [] : [...(r.mandatory ? [] : ['none']), ...(levels?.length ? levels.filter((l) => l !== 'none') : ['on'])] as Effort[];
        const price = [Number(m.pricing?.prompt) * 1e6, Number(m.pricing?.completion) * 1e6] as [number, number];
        return base(m.id, {
          label: m.name ?? pretty(m.id), context: m.context_length, sure: true, created: m.created, efforts,
          tools: !!m.supported_parameters?.includes('tools'), vision: !!m.architecture?.input_modalities?.includes('image'), free: price[0] === 0 && price[1] === 0, ...(mine && !mine.has(m.id) ? { access: { open: false, at: Date.now(), kind: 'permission' as const } } : {}), price: price.every((p) => p >= 0) ? price : undefined,
        });
      });
    }
    case 'deepseek': return rows(await getJson(c, key, '/models')).map((m) => {
      const levels = (m.effort?.supported_levels ?? ['low', 'high', 'max']) as Effort[];
      return base(m.id, { label: m.name ?? pretty(m.id), context: m.context_window, vision: !!m.input_modalities?.includes('image'), efforts: ['none', ...levels.filter((l) => l !== 'none')], sure: !!m.effort });
    });
    case 'kimi': return rows(await getJson(c, key, '/models')).filter((m) => !NOT_CHAT.test(m.id)).map((m) => base(m.id, { context: m.context_length, vision: !!m.supports_image_in, created: m.created, efforts: m.supports_reasoning === false ? [] : openModelEfforts(m.id, 'kimi') }));
    case 'mistral': return rows(await getJson(c, key, '/models')).filter((m) => m.capabilities?.completion_chat && !NOT_CHAT.test(m.id) && !(m.deprecation && Date.parse(m.deprecation) < Date.now())).map((m) => base(m.id, {
      label: m.name && m.name !== m.id ? m.name : pretty(m.id), context: m.max_context_length, tools: !!m.capabilities.function_calling, vision: !!m.capabilities.vision, created: m.created,
      efforts: m.capabilities.reasoning === false ? [] : openModelEfforts(m.id, 'mistral'),
    }));
  }
  if (c.protocol === 'anthropic') {
    const j = await getJson(c, key, '/v1/models?limit=1000');
    return rows(j).map((m) => {
      const e = m.capabilities?.effort as Raw | undefined;
      const levels = [...THREE, 'xhigh', 'max'].filter((l) => e?.[l]?.supported) as Effort[];
      const types = m.capabilities?.thinking?.types as Raw | undefined;
      return base(m.id, {
        label: m.display_name ?? pretty(m.id), context: m.max_input_tokens, out: m.max_tokens, vision: m.capabilities?.image_input?.supported ?? true, sure: !!m.capabilities, created: Date.parse(m.created_at) / 1000 || undefined,
        efforts: levels.length ? [...(claudeCanStop(m.id) ? ['none' as const] : []), ...levels] : types?.enabled?.supported ? ['none', ...THREE, 'max'] : [],
      });
    });
  }
  return rows(await getJson(c, key, '/models'))
    .filter((m) => !NOT_CHAT.test(m.id) && (c.provider !== 'openai' || /^(gpt-[4-9]|o\d|chatgpt)/.test(m.id)) && m.active !== false && (!m.type || /chat|language|model|moe|llm/i.test(m.type)))
    .map((m) => base(m.id, {
      label: m.display_name ?? pretty(m.id), context: m.context_window ?? m.context_length ?? m.max_model_len ?? m.meta?.n_ctx, created: m.created,
      efforts: c.provider === 'openai' ? openAiEfforts(m.id) : openModelEfforts(m.id, c.provider),
      ...(c.provider === 'openai' && /^(gpt-4-|gpt-4$|chatgpt)/.test(m.id) ? { tools: !/chatgpt/.test(m.id) } : {}),
    }));
}

// Which Claude models accept "no thinking". The newest large ones always think.
export const claudeCanStop = (id: string) => /haiku|sonnet|opus-(4|5$|5-2)/.test(id) && !/opus-5-5/.test(id);

// What the model menu offers at first: a handful of new ones, and with OpenRouter the free ones,
// so that nobody spends money by accident.
export function firstChoice(c: Pick<CloudConnection, 'provider'>, models: CloudModel[], most = 6): string[] {
  const usable = models.filter((m) => m.tools && m.access?.open !== false);
  const dated = (id: string) => /-\d{4}-\d{2}-\d{2}$|-\d{8}$|-\d{4}$|preview|exp/.test(id);
  const pool = c.provider === 'openrouter' ? usable.filter((m) => m.free) : [...usable.filter((m) => !dated(m.id)), ...usable.filter((m) => dated(m.id))];
  return (pool.length ? pool : usable.length ? usable : models).slice(0, most).map((m) => m.id);
}
