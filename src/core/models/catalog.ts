// Local models worth offering, chosen for Cinderpanda's work: following instructions, using tools, code.
// Sizes and quantization are from Ollama's registry (December 2026). What a model can do is
// replaced by what Ollama itself reports once the model is installed.
import type { Caps, Category } from '../../shared/types.ts';

export interface CatalogEntry {
  model: string; label: string; maker: string; params: string; quant: string; sizeGb: number; context: number;
  caps: Caps; categories: Category[]; strengths: string; limits: string; tested?: string;
}

const caps = (s: string): Caps => ({ tools: s.includes('t'), thinking: s.includes('r'), vision: s.includes('v') });
const K = 1000;

export const CATALOG: CatalogEntry[] = [
  {
    model: 'qwen3.5:4b', label: 'Qwen 3.5 4B', maker: 'Alibaba', params: '4.2B', quant: 'Q4_K_M', sizeGb: 3.3, context: 262 * K, caps: caps('trv'),
    categories: ['general', 'fast', 'lightweight'],
    strengths: 'Quick, light and dependable at simple tool use: system questions, short texts, small edits.',
    limits: 'States wrong facts with confidence and loses track in long tasks. Not for real coding.',
    tested: 'Tested with Cinderpanda: simple tool tasks in English and Polish.',
  },
  {
    model: 'qwen3.5:9b', label: 'Qwen 3.5 9B', maker: 'Alibaba', params: '9B', quant: 'Q4_K_M', sizeGb: 6.6, context: 262 * K, caps: caps('trv'),
    categories: ['general', 'reasoning', 'coding'],
    strengths: 'Clearly better than the 4B at tool use (66 against 50 on Qwen\'s own BFCL test) and at following instructions.',
    limits: 'Fills an 8 GB graphics card almost completely.',
  },
  {
    model: 'mimo-v2.6:9b', label: 'MiMo 2.6 9B', maker: 'Xiaomi', params: '9B', quant: 'Q4_K_M', sizeGb: 6.6, context: 256 * K, caps: caps('trv'),
    categories: ['coding', 'reasoning'],
    strengths: 'Qwen 3.5 9B trained further for code and multi-step work. Xiaomi reports 44.6 against 32.0 on SWE Pro.',
    limits: 'The scores are the maker\'s own. Fills an 8 GB graphics card almost completely.',
  },
  {
    model: 'ornith-1.5:9b', label: 'Ornith 1.5 9B', maker: 'Ornith', params: '9B', quant: 'Q4_K_M', sizeGb: 6.6, context: 256 * K, caps: caps('trv'),
    categories: ['coding', 'experimental'],
    strengths: 'Built for coding with tools. A second opinion next to MiMo.',
    limits: 'A young project with little independent testing.',
  },
  {
    model: 'deepseek-r1:8b', label: 'DeepSeek R1 8B', maker: 'DeepSeek', params: '8.2B', quant: 'Q4_K_M', sizeGb: 5.2, context: 128 * K, caps: caps('tr'),
    categories: ['reasoning'],
    strengths: 'Works through maths and logic step by step before it answers.',
    limits: 'Always slow to start, weaker at using tools, and from 2025. This is a small distilled version, not the DeepSeek from the website.',
  },
  {
    model: 'deepseek-r1:14b', label: 'DeepSeek R1 14B', maker: 'DeepSeek', params: '14.8B', quant: 'Q4_K_M', sizeGb: 9.0, context: 128 * K, caps: caps('tr'),
    categories: ['reasoning'],
    strengths: 'Stronger reasoning than the 8B.',
    limits: 'Needs a 12 GB graphics card to be comfortable. Weaker at using tools.',
  },
  {
    model: 'gemma4:e2b', label: 'Gemma 4 E2B', maker: 'Google', params: '4.6B, 2B active', quant: 'Q4_K_M', sizeGb: 4.6, context: 128 * K, caps: caps('trv'),
    categories: ['general', 'fast', 'lightweight'],
    strengths: 'Fast, with natural writing in many languages.',
    limits: 'Small, so complicated requests go wrong.',
  },
  {
    model: 'gemma4:e4b', label: 'Gemma 4 E4B', maker: 'Google', params: '7.5B, 4B active', quant: 'Q4_K_M', sizeGb: 6.6, context: 128 * K, caps: caps('trv'),
    categories: ['general', 'fast'],
    strengths: 'Pleasant writing and good languages, quick for its size.',
    limits: 'Not a coding specialist.',
  },
  {
    model: 'gemma4:12b', label: 'Gemma 4 12B', maker: 'Google', params: '11.9B', quant: 'Q4_K_M', sizeGb: 8.0, context: 256 * K, caps: caps('trv'),
    categories: ['general', 'reasoning', 'coding'],
    strengths: 'A strong all-rounder for writing, reasoning and code.',
    limits: 'Spills over an 8 GB graphics card, which slows it down.',
  },
  {
    model: 'nemotron-3.5-bolt:e4b', label: 'Nemotron 3.5 Bolt E4B', maker: 'NVIDIA', params: '7.5B, 4B active', quant: 'Q4_K_M', sizeGb: 7.9, context: 128 * K, caps: caps('trv'),
    categories: ['general', 'fast', 'coding'],
    strengths: 'Gemma 4 E4B trained further for long tool chains, with a helper model that speeds it up.',
    limits: 'The helper makes it larger than its size suggests.',
  },
  {
    model: 'ministral-3:8b', label: 'Ministral 3 8B', maker: 'Mistral', params: '8.9B', quant: 'Q4_K_M', sizeGb: 6.0, context: 256 * K, caps: caps('tv'),
    categories: ['general'],
    strengths: 'Good European languages and solid tool use.',
    limits: 'Has no thinking mode, so hard problems suffer.',
  },
  {
    model: 'ministral-3:14b', label: 'Ministral 3 14B', maker: 'Mistral', params: '13.9B', quant: 'Q4_K_M', sizeGb: 9.1, context: 256 * K, caps: caps('tv'),
    categories: ['general', 'coding'],
    strengths: 'More capable than the 8B at writing and code.',
    limits: 'Needs a 12 GB graphics card to be comfortable.',
  },
  {
    model: 'granite4.2:3b', label: 'Granite 4.2 3B', maker: 'IBM', params: '3.7B', quant: 'Q4_K_M', sizeGb: 2.2, context: 128 * K, caps: caps('tr'),
    categories: ['lightweight', 'fast'],
    strengths: 'Very light and tidy. Good for sorting, extracting and summarizing.',
    limits: 'Dry writing and little general knowledge.',
  },
  {
    model: 'granite4.2:8b', label: 'Granite 4.2 8B', maker: 'IBM', params: '8.8B', quant: 'Q4_K_M', sizeGb: 5.3, context: 128 * K, caps: caps('tr'),
    categories: ['general', 'coding'],
    strengths: 'Orderly tool use that leaves room on an 8 GB graphics card.',
    limits: 'Made for business tasks. Less creative.',
  },
  {
    model: 'phi4-mini:3.8b', label: 'Phi 4 Mini', maker: 'Microsoft', params: '3.8B', quant: 'Q4_K_M', sizeGb: 2.5, context: 128 * K, caps: caps('t'),
    categories: ['lightweight', 'fast'],
    strengths: 'Small, and good at maths for its size.',
    limits: 'Older. Newer models this small use tools better.',
  },
  {
    model: 'phi4-reasoning:14b', label: 'Phi 4 Reasoning', maker: 'Microsoft', params: '14.7B', quant: 'Q4_K_M', sizeGb: 11.1, context: 32 * K, caps: caps(''),
    categories: ['reasoning'],
    strengths: 'Strong at maths and logic puzzles.',
    limits: 'Cannot use tools, so it can\'t look at your PC or files. Slow on 8 GB.',
  },
  {
    model: 'llama3.1:8b', label: 'Llama 3.1 8B', maker: 'Meta', params: '8B', quant: 'Q4_K_M', sizeGb: 4.9, context: 128 * K, caps: caps('t'),
    categories: ['general'],
    strengths: 'Well known, with the most guides and custom versions.',
    limits: 'From 2024. Newer models of this size are clearly better.',
  },
  {
    model: 'lfm3:latest', label: 'LFM3 1.7B', maker: 'Liquid AI', params: '1.7B', quant: 'Q4_K_M', sizeGb: 1.1, context: 256 * K, caps: caps('tr'),
    categories: ['lightweight', 'fast', 'experimental'],
    strengths: 'Tiny, and still trained for tools. Runs while you play.',
    limits: 'Very little knowledge. Only for small, clear jobs.',
  },
  {
    model: 'bonsai-2:9b', label: 'Bonsai 2 9B', maker: 'Prism ML', params: '9B', quant: 'Q2_0, ternary', sizeGb: 3.2, context: 262 * K, caps: caps('trv'),
    categories: ['general', 'lightweight', 'experimental'],
    strengths: 'A 9B model squeezed to the size of a 4B one, so it leaves graphics memory free.',
    limits: 'A new technique. That the quality stays close to the original is the maker\'s claim.',
  },
  {
    model: 'bonsai-2:27b', label: 'Bonsai 2 27B', maker: 'Prism ML', params: '26.9B', quant: 'Q2_0, ternary', sizeGb: 8.3, context: 262 * K, caps: caps('trv'),
    categories: ['reasoning', 'coding', 'experimental'],
    strengths: 'The largest model with a chance on an 8 GB card.',
    limits: 'Spills over the graphics card, so expect it to be slow. A new technique.',
  },
  {
    model: 'gpt-oss:20b', label: 'GPT-OSS 20B', maker: 'OpenAI', params: '20.9B', quant: 'MXFP4', sizeGb: 13.8, context: 128 * K, caps: caps('tr'),
    categories: ['reasoning', 'coding'],
    strengths: 'Good reasoning and tool use. Only part of it works at a time, which softens the size.',
    limits: 'On 8 GB more than half runs on the processor. Needs nearly all free memory.',
  },
  {
    model: 'devstral-small-2:24b', label: 'Devstral Small 2', maker: 'Mistral', params: '24B', quant: 'Q4_K_M', sizeGb: 15.2, context: 256 * K, caps: caps('tv'),
    categories: ['coding'],
    strengths: 'Made for working through whole code projects with tools.',
    limits: 'Meant for a 24 GB graphics card.',
  },
  {
    model: 'qwen3.8:27b', label: 'Qwen 3.8 27B', maker: 'Alibaba', params: '27.3B', quant: 'Q4_K_M', sizeGb: 17.7, context: 262 * K, caps: caps('trv'),
    categories: ['coding', 'reasoning', 'general'],
    strengths: 'One of the best open models for a single strong graphics card.',
    limits: 'Meant for a 24 GB graphics card.',
  },
  {
    model: 'qwen3-coder:30b', label: 'Qwen 3 Coder 30B', maker: 'Alibaba', params: '30.5B, 3B active', quant: 'Q4_K_M', sizeGb: 18.6, context: 256 * K, caps: caps('t'),
    categories: ['coding'],
    strengths: 'Fast coding model for long tasks.',
    limits: 'Needs about 24 GB of graphics memory.',
  },
  {
    model: 'gemma4:26b', label: 'Gemma 4 26B', maker: 'Google', params: '25.2B', quant: 'Q4_K_M', sizeGb: 18.7, context: 256 * K, caps: caps('trv'),
    categories: ['general', 'reasoning'],
    strengths: 'Excellent writing and reasoning.',
    limits: 'Meant for a 24 GB graphics card.',
  },
];

// The AI websites reached through relay. Which model answers is up to the site and the account.
export const SITE_NOTES: Record<string, { maker: string; categories: Category[]; strengths: string }> = {
  deepseek: { maker: 'DeepSeek', categories: ['coding', 'reasoning', 'general'], strengths: 'Strong at code and reasoning, and free to use on its website.' },
  qwen: { maker: 'Alibaba', categories: ['coding', 'reasoning', 'general'], strengths: 'Alibaba\'s largest Qwen models. Good at code and many languages.' },
  kimi: { maker: 'Moonshot AI', categories: ['coding', 'reasoning', 'general'], strengths: 'Good with long texts and long tasks.' },
  gemini: { maker: 'Google', categories: ['general', 'reasoning'], strengths: 'A broad all-rounder with Google\'s search behind it.' },
  chatgpt: { maker: 'OpenAI', categories: ['general', 'coding', 'reasoning'], strengths: 'A broad all-rounder. Free accounts have message limits.' },
  claude: { maker: 'Anthropic', categories: ['coding', 'general', 'reasoning'], strengths: 'Careful with code and writing. Free accounts have message limits.' },
};
