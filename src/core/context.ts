import type { ModelMessage } from './providers/types.ts';

export type Entry = { seq: number; entry: ModelMessage };

const KEEP_TOOL_RESULTS = 2;
const SHORT_RESULT = 600;
const PICTURE_CHARS = 5000; // what one picture takes of a model's room, roughly

const size = (e: ModelMessage) => e.content.length
  + (e.role === 'assistant' && e.toolCalls ? JSON.stringify(e.toolCalls).length : 0) + (e.role === 'assistant' && e.native ? JSON.stringify(e.native.data).length / 2 : 0) + (e.role === 'user' ? PICTURE_CHARS * (e.pictures?.length ?? 0) : 0) + 20;
const total = (list: Entry[]) => list.reduce((n, e) => n + size(e.entry), 0);

export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.ceil(max * 0.6);
  const tail = max - head;
  return `${text.slice(0, head)}\n[… ${text.length - max} characters left out …]\n${text.slice(-tail)}`;
}

// For models without tool support: the same history, with requests and results as plain text.
export function withoutTools(entries: Entry[]): Entry[] {
  return entries.map(({ seq, entry: e }): Entry => {
    if (e.role === 'tool') return { seq, entry: { role: 'user', content: `[Result of ${e.name}, gathered earlier]\n${e.content}` } };
    if (e.role !== 'assistant' || !e.toolCalls?.length) return { seq, entry: e };
    const used = e.toolCalls.map((c) => `(used ${c.name}: ${clip(JSON.stringify(c.args), 600)})`).join('\n');
    return { seq, entry: { role: 'assistant', content: [e.content, used].filter(Boolean).join('\n') } };
  });
}

// Makes a conversation fit a model's window. Only the copy sent to the model shrinks;
// the stored conversation is never changed.
export function fitContext(entries: Entry[], budget: number): Entry[] {
  if (total(entries) <= budget) return entries;

  // Shorten everything but the newest tool results.
  let seen = 0;
  let list = [...entries].reverse().map((e) => {
    if (e.entry.role !== 'tool' || ++seen <= KEEP_TOOL_RESULTS) return e;
    return { ...e, entry: { ...e.entry, content: clip(e.entry.content, SHORT_RESULT) } };
  }).reverse();

  // Then drop whole turns from the start, always keeping the newest one.
  let dropped = false;
  while (total(list) > budget) {
    const next = list.findIndex((e, i) => i > 0 && e.entry.role === 'user');
    if (next < 0) break;
    list = list.slice(next);
    dropped = true;
  }
  if (dropped && list[0]?.entry.role === 'user') {
    list[0] = {
      ...list[0],
      entry: { role: 'user', content: '[Earlier messages were left out to save space.]\n\n' + list[0].entry.content },
    };
  }
  // A single turn can still be too long. Cut the remaining results evenly.
  if (total(list) > budget) {
    const tools = list.filter((e) => e.entry.role === 'tool').length || 1;
    const fixed = list.filter((e) => e.entry.role !== 'tool').reduce((n, e) => n + size(e.entry), 0);
    const each = Math.max(200, Math.floor((budget - fixed) / tools) - 60);
    list = list.map((e) => (e.entry.role === 'tool'
      ? { ...e, entry: { ...e.entry, content: clip(e.entry.content, each) } } : e));
  }
  // A pasted text can be too long all by itself.
  if (total(list) > budget) {
    const longest = Math.max(...list.map((e) => e.entry.content.length));
    const room = Math.max(1000, longest - (total(list) - budget) - 100);
    list = list.map((e) => (e.entry.content.length > room ? { ...e, entry: { ...e.entry, content: clip(e.entry.content, room) } } : e));
  }
  return list;
}
