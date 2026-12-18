// What the browser panel, the main process and the browser tools tell each other.

export interface BrowserState {
  open: boolean;
  url: string;
  title: string;
  loading: boolean;
  back: boolean;
  forward: boolean;
  tabs: { id: number; title: string; url: string; active: boolean }[];
}

// What is really behind an element, read from the page itself right before a step is judged.
export interface BrowserFacts {
  url: string;
  tag: string;
  type: string;
  name: string;
  hint: string; // autocomplete, name and id, to recognise password and card fields
  href?: string;
  disabled: boolean;
  editable: boolean;
  options?: string[];
  submits: boolean;
  form?: { method: string; action: string; secret: boolean; fields: number; search: boolean };
}

// AI websites whose terms don't let a program use them. Ember works with these only through relay
// mode, where the user does everything on the site.
const AI_SITES = ['chat.deepseek.com', 'qwen.ai', 'kimi.com', 'kimi.ai', 'gemini.google.com', 'aistudio.google.com', 'chatgpt.com', 'chat.openai.com', 'claude.ai', 'copilot.microsoft.com', 'perplexity.ai', 'grok.com', 'meta.ai', 'chat.mistral.ai', 'poe.com', 'character.ai'];
export const isAiSite = (host: string) => AI_SITES.some((s) => host === s || host.endsWith(`.${s}`));

// Addresses inside the user's home network or on this PC.
export const isLocalHost = (host: string) => /^(localhost|127(\.\d+){3}|0\.0\.0\.0|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|169\.254(\.\d+){2}|\[.*\])$/i.test(host) || /\.(local|lan|home|internal|localhost)$/i.test(host) || !host.includes('.');
