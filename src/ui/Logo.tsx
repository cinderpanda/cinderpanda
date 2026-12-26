// Whose model or service something is. Only shown when that is certain; everything else gets a
// plain symbol, so no model carries a logo that isn't its own.
import { Cloud, Cpu, Globe, HardDrive } from 'lucide-react';
import type { ProviderStatus } from '../shared/types.ts';
import type { Site } from '../shared/website.ts';
import { logoOf, useSites } from './sites/store.ts';
import { brandName } from './sites/brands.ts';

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
// name: for a letter in its place, when there is no picture. `site:<id>` is the logo of one of the user's websites.
export function Logo({ brand, kind, name, size = 16 }: { brand?: string; kind?: ProviderStatus['kind'] | 'model'; name?: string; size?: number }) {
  if (brand?.startsWith('site:')) return <LogoOfSite id={brand.slice(5)} size={size} />;
  const logo = brand ? LOGOS.get(RUNTIME[brand] ?? brand) : undefined;
  if (!logo && name) return <Letters name={name} size={size} />;
  if (!logo) { const Icon = kind === 'relay' || kind === 'website' ? Globe : kind === 'cloud' ? Cloud : kind === 'local' ? HardDrive : Cpu; return <Icon size={size} className="logo generic" aria-hidden />; }
  if (logo.color) return <img className="logo" src={logo.url} width={size} height={size} alt="" />;
  return <span className="logo mono" style={{ width: size, height: size, maskImage: `url("${logo.url}")` }} aria-hidden />;
}

export const Letters = ({ name, size }: { name: string; size: number }) => <span className="site-letters" style={{ width: size, height: size, fontSize: size * .52 }} aria-hidden>{[...name.trim()][0]?.toUpperCase() ?? '?'}</span>;
export function SiteLogo({ site, size }: { site: Site; size: number }) {
  const { logos } = useSites();
  const own = logoOf(site, logos);
  if (own) return <img className="site-logo" src={own} width={size} height={size} alt="" />;
  return site.logo.kind === 'brand' ? <Logo brand={site.logo.brand} name={brandName(site.logo.brand)} size={size} /> : <Letters name={site.name} size={size} />;
}
function LogoOfSite({ id, size }: { id: string; size: number }) {
  const site = useSites().list.find((x) => x.site.id === id)?.site;
  return site ? <SiteLogo site={site} size={size} /> : <Globe size={size} className="logo generic" aria-hidden />;
}
