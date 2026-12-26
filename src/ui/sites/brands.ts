// Logos to choose from until there is an own one. They only help to tell websites apart and don't say
// who runs one. Without a file in ../logos, the first letter is shown instead of an imitation.
export const PLACEHOLDERS: [string, string][] = [
  ['openai', 'OpenAI, ChatGPT'], ['claude', 'Anthropic, Claude'], ['gemini', 'Google Gemini'], ['microsoft', 'Microsoft Copilot'], ['perplexity', 'Perplexity'], ['deepseek', 'DeepSeek'], ['mistral', 'Mistral AI'], ['meta', 'Meta AI'], ['xai', 'xAI, Grok'],
  ['qwen', 'Qwen'], ['kimi', 'Kimi'], ['zhipu', 'Z.ai, GLM'], ['groq', 'Groq'], ['huggingface', 'Hugging Face'], ['openrouter', 'OpenRouter'], ['together', 'Together AI'], ['nvidia', 'NVIDIA'], ['ibm', 'IBM Granite'], ['ollama', 'Ollama'], ['lmstudio', 'LM Studio'],
];
export const brandName = (brand: string) => PLACEHOLDERS.find(([id]) => id === brand)?.[1] ?? brand;
