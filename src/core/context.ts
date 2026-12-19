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

// What the user wrote, as opposed to notes and results that only travel as a user message. An
// automatic note must never count as a new request, or the real one could be cut away before it.
const AUTOMATIC = ['[Automatic note from Ember', '[Result of '];
export const isRequest = (e: ModelMessage) => e.role === 'user' && !AUTOMATIC.some((a) => e.content.startsWith(a));

// What was left out so far. Kept for the length of a task, so the copy a model gets stays the same
// from one round to the next and grows only at its end. A model that already read the beginning
// then doesn't have to read it again, which on a home PC is most of the waiting.
export interface Cut { from?: number; skipTo?: number; shortBefore?: number; state?: string }
const ROOM = 0.65; // once something has to go, this much stays, so it isn't needed again right away
const KEEP_ROUNDS = 2;

// Makes a conversation fit a model's window. Only the copy sent to the model shrinks; the stored
// conversation is never changed. The newest request always stays. `state` describes what happened
// in the steps that are left out.
export function fitContext(entries: Entry[], budget: number, cut: Cut = {}, state?: () => string): Entry[] {
  let list = apply(entries, cut);
  if (total(list) <= budget) return cut.from === undefined && cut.skipTo === undefined && cut.shortBefore === undefined ? entries : list;

  // Shorten everything but the newest tool results.
  cut.shortBefore = entries.filter((e) => e.entry.role === 'tool').at(-KEEP_TOOL_RESULTS)?.seq ?? 0;
  list = apply(entries, cut);
  const target = budget * ROOM;
  // Then drop whole turns from the start, always keeping the newest one.
  const requests = entries.filter((e) => isRequest(e.entry));
  const newest = requests.at(-1);
  for (const r of requests) {
    if (total(list) <= target) break;
    if (r.seq <= (cut.from ?? entries[0].seq)) continue;
    cut.from = r.seq;
    list = apply(entries, cut);
  }
  // A long task is one single turn. Its oldest steps go next, and their summary takes their place.
  const rounds = entries.filter((e) => e.seq > (newest?.seq ?? -1) && e.entry.role === 'assistant').slice(1, -KEEP_ROUNDS + 1 || undefined);
  let shortened = false;
  for (const r of rounds) {
    if (total(list) <= target) break;
    if (!newest || r.seq <= (cut.skipTo ?? 0)) continue;
    if (!shortened) { shortened = true; cut.state = state?.(); }
    cut.skipTo = r.seq;
    list = apply(entries, cut);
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

function apply(entries: Entry[], { from, skipTo, shortBefore, state }: Cut): Entry[] {
  const newest = entries.filter((e) => isRequest(e.entry)).at(-1)?.seq;
  const list = entries.filter((e) => (from === undefined || e.seq >= from) && !(skipTo !== undefined && newest !== undefined && e.seq > newest && e.seq < skipTo))
    .map((e) => (shortBefore !== undefined && e.entry.role === 'tool' && e.seq < shortBefore ? { ...e, entry: { ...e.entry, content: clip(e.entry.content, SHORT_RESULT) } } : e));
  const before = from === undefined ? '' : '[Earlier messages were left out to save space.]\n\n';
  const after = skipTo === undefined ? '' : `\n\n[The first steps of this task were left out here to save space. Ember kept this record of them.]\n${state ?? ''}`;
  return list.map((e, i) => ((i === 0 && before) || (e.seq === newest && after)) && e.entry.role === 'user' ? { ...e, entry: { ...e.entry, content: `${i === 0 ? before : ''}${e.entry.content}${e.seq === newest ? after : ''}` } } : e);
}
