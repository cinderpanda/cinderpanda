// Whose model or service something is. Only shown when that is certain; everything else gets a
// plain symbol, so no model carries a logo that isn't its own.
import { Cloud, Cpu, Globe, HardDrive } from 'lucide-react';
import type { ProviderStatus } from '../shared/types.ts';

const files = import.meta.glob<string>('./logos/*.svg', { eager: true, query: '?url', import: 'default' });
const LOGOS = new Map(Object.entries(files).map(([path, url]) => { const [, name, color] = /([a-z]+)(-color)?\.svg$/.exec(path)!; return [name, { url, color: !!color }]; }));

// In "maker/model" names the part before the slash decides. Otherwise the name has to begin with the model family.
const MAKERS: [RegExp, string][] = [
  [/^openai$/, 'openai'], [/^anthropic$/, 'claude'], [/^google$/, 'gemma'], [/^deepseek(-ai)?$/, 'deepseek'], [/^qwen|^alibaba/, 'qwen'], [/^moonshot(ai)?/, 'kimi'], [/^mistral(ai)?$/, 'mistral'],
  [/^meta(-llama)?$/, 'meta'], [/^microsoft$/, 'microsoft'], [/^ibm(-granite)?$/, 'ibm'], [/^nvidia$/, 'nvidia'], [/^(x-ai|xai(-org)?)$/, 'xai'], [/^(z-ai|zai(-org)?|zhipu\w*)$/, 'zhipu'],
];
const FAMILIES: [RegExp, string][] = [
  [/^(gpt-|o\d|chatgpt|codex)/, 'openai'], [/^claude/, 'claude'], [/^gemini/, 'gemini'], [/^gemma/, 'gemma'], [/^deepseek/, 'deepseek'], [/^(qwen|qwq|qvq)/, 'qwen'], [/^(kimi|moonshot)/, 'kimi'],
  [/^(mistral|ministral|devstral|codestral|magistral|pixtral|voxtral)/, 'mistral'], [/^(llama)/, 'meta'], [/^phi[-\d]/, 'microsoft'], [/^granite/, 'ibm'], [/^nemotron/, 'nvidia'], [/^grok/, 'xai'], [/^glm/, 'zhipu'],
];
export function brandOf(model: string): string | undefined {
  const id = model.toLowerCase().replace(/^(models|accounts\/[^/]+\/models)\//, '');
  const slash = id.lastIndexOf('/');
  if (slash < 0) return FAMILIES.find(([re]) => re.test(id))?.[1];
  const maker = MAKERS.find(([re]) => re.test(id.slice(0, slash).split('/').at(-1)!))?.[1];
  return maker === 'gemma' && id.includes('gemini') ? 'gemini' : maker;
}

const RUNTIME: Record<string, string> = { ollama: 'ollama', lmstudio: 'lmstudio' };
export function Logo({ brand, kind, size = 16 }: { brand?: string; kind?: ProviderStatus['kind'] | 'model'; size?: number }) {
  const logo = brand ? LOGOS.get(RUNTIME[brand] ?? brand) : undefined;
  if (!logo) { const Icon = kind === 'relay' ? Globe : kind === 'cloud' ? Cloud : kind === 'local' ? HardDrive : Cpu; return <Icon size={size} className="logo generic" aria-hidden />; }
  if (logo.color) return <img className="logo" src={logo.url} width={size} height={size} alt="" />;
  return <span className="logo mono" style={{ width: size, height: size, maskImage: `url("${logo.url}")` }} aria-hidden />;
}
