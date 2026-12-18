// The cloud AI providers Ember knows, and how a key is matched to one. No key is ever stored here.

// chat: the OpenAI chat format almost everyone speaks. responses: OpenAI's newer one. anthropic: Claude's own.
export type Protocol = 'chat' | 'responses' | 'anthropic';
export interface CloudProvider {
  id: string; label: string; base: string; protocol: Protocol;
  keys: string; // where the user makes a key
  // Beginnings that belong to exactly this provider. Anything less certain is in `maybe`.
  sure?: RegExp; maybe?: RegExp;
  note?: string;
}

export const CLOUD: CloudProvider[] = [
  { id: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1', protocol: 'responses', keys: 'https://platform.openai.com/api-keys', sure: /^sk-(proj|svcacct)-|T3BlbkFJ/, maybe: /^sk-/ },
  { id: 'anthropic', label: 'Anthropic', base: 'https://api.anthropic.com', protocol: 'anthropic', keys: 'https://platform.claude.com/settings/keys', sure: /^sk-ant-/ },
  { id: 'gemini', label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', protocol: 'chat', keys: 'https://aistudio.google.com/apikey', sure: /^(AIza|AQ\.)/, note: 'On the free tier, Google may use what you send to improve its products. In the EU, its terms ask apps to use the paid tier.' },
  { id: 'deepseek', label: 'DeepSeek', base: 'https://api.deepseek.com', protocol: 'chat', keys: 'https://platform.deepseek.com/api_keys', maybe: /^sk-[0-9a-f]{32}$/ },
  { id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', protocol: 'chat', keys: 'https://openrouter.ai/settings/keys', sure: /^sk-or-/, note: 'Has models that cost nothing, with a daily limit. Ember marks them as free.' },
  { id: 'mistral', label: 'Mistral', base: 'https://api.mistral.ai/v1', protocol: 'chat', keys: 'https://console.mistral.ai/api-keys', maybe: /^[A-Za-z0-9]{32}$/ },
  { id: 'groq', label: 'Groq', base: 'https://api.groq.com/openai/v1', protocol: 'chat', keys: 'https://console.groq.com/keys', sure: /^gsk_/ },
  { id: 'together', label: 'Together AI', base: 'https://api.together.xyz/v1', protocol: 'chat', keys: 'https://api.together.ai/settings/api-keys', sure: /^tgp_v1_/, maybe: /^[0-9a-f]{64}$/ },
  { id: 'xai', label: 'xAI', base: 'https://api.x.ai/v1', protocol: 'chat', keys: 'https://console.x.ai/', sure: /^xai-/ },
  { id: 'nvidia', label: 'NVIDIA', base: 'https://integrate.api.nvidia.com/v1', protocol: 'chat', keys: 'https://build.nvidia.com/settings/api-keys', sure: /^nvapi-/, note: 'NVIDIA allows its free access for trying models out, and not for personal data.' },
  { id: 'huggingface', label: 'Hugging Face', base: 'https://router.huggingface.co/v1', protocol: 'chat', keys: 'https://huggingface.co/settings/tokens', sure: /^hf_/ },
];
export const cloudById = (id: string) => CLOUD.find((c) => c.id === id);

export interface Detected { provider?: string; candidates: string[]; problem?: string }

// Works out whose key this is from its form alone. A key is never tried at several companies to
// find out, because that would hand it to the wrong ones.
export function detectKey(raw: string): Detected {
  const key = raw.trim();
  if (!key) return { candidates: [] };
  if (/\s/.test(key)) return { candidates: [], problem: 'A key has no spaces or line breaks. Copy it again.' };
  if (/^sk-ant-admin/.test(key)) return { candidates: [], problem: 'This is an Anthropic admin key. It manages an account and can\'t be used for chatting. Make a normal key instead.' };
  if (/^sk-admin-/.test(key)) return { candidates: [], problem: 'This is an OpenAI admin key. It manages an account and can\'t be used for chatting. Make a normal key instead.' };
  if (key.length < 16) return { candidates: [], problem: 'This is too short for a key.' };
  const sure = CLOUD.find((c) => c.sure?.test(key));
  if (sure) return { provider: sure.id, candidates: [sure.id] };
  return { candidates: CLOUD.filter((c) => c.maybe?.test(key)).map((c) => c.id) };
}
// For the message box: text that certainly contains a key.
export const KEY_IN_TEXT = /\b(sk-ant-[\w-]{20,}|sk-or-v1-[\w-]{20,}|sk-(?:proj|svcacct)-[\w-]{20,}|sk-[A-Za-z0-9]{32,}|AIza[\w-]{30,}|gsk_\w{30,}|tgp_v1_[\w-]{20,}|xai-\w{30,}|nvapi-[\w-]{30,}|hf_\w{30,}|gh[pousr]_\w{30,}|github_pat_\w{30,})/;

// What the settings page shows about one saved connection. The key itself never appears in it.
export interface CloudConnection {
  id: string;
  provider: string; // one of CLOUD, or 'custom'
  label: string;
  base: string;
  protocol: Protocol;
  local: boolean; // the user said on purpose that this address is on their own PC or network
  ending: string; // the last characters of the key, to tell two keys apart
  addedAt: number;
  models: CloudModel[];
  shown: string[]; // models offered in the model menu
  checkedAt?: number;
  ok?: boolean;
  detail?: string;
}
export interface CloudModel {
  id: string; label: string; context?: number; out?: number; // in tokens: taken in, and written at most
  tools: boolean; vision: boolean;
  efforts: import('./thinking.ts').Effort[];
  sure: boolean; // the provider itself stated what the model can do. Otherwise it is Ember's estimate
  free?: boolean;
  price?: [number, number]; // dollars per million tokens, in and out
  created?: number;
  learned?: boolean; // its thinking levels were corrected after it refused one
}
export interface NewConnection { provider: string; label?: string; base?: string; protocol?: Protocol; local?: boolean }
