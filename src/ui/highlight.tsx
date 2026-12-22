// Colours for code, the same in the chat and in the workspace.
import lua from 'highlight.js/lib/languages/lua';
import powershell from 'highlight.js/lib/languages/powershell';
import { common, createLowlight } from 'lowlight';
import type { ReactNode } from 'react';

// Luau, the language of Roblox Studio, is close enough to Lua to share its colours.
export const LANGUAGES = { ...common, powershell, lua, luau: lua };
const low = createLowlight(LANGUAGES);
const MOST = 150_000; // colouring a longer file would make typing in it slow

interface Node { type: string; value?: string; properties?: { className?: string[] }; children?: Node[] }
const draw = (nodes: Node[]): ReactNode[] => nodes.map((n, i) => (n.type === 'text' ? n.value : <span key={i} className={n.properties?.className?.join(' ')}>{draw(n.children ?? [])}</span>));

export function highlight(text: string, language: string): ReactNode {
  if (text.length > MOST || !low.registered(language)) return text;
  return draw(low.highlight(language, text).children as Node[]);
}
