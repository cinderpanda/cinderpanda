// What Cinderpanda remembers about the user from one chat to the next. Separate from any chat: deleting a
// chat keeps the memories, and deleting a memory keeps the chat. The user can read, change and
// delete all of it, and switch it off.
//
// A model proposes, but these rules decide: only what the user wrote in their own messages, never
// what a web page or file says, never a key or password, and nothing the user ruled out.
import { randomUUID } from 'node:crypto';
import { KEY_IN_TEXT } from '../shared/cloud.ts';
import { MEMORY_KINDS, type Memory, type MemoryKind, type Settings } from '../shared/types.ts';
import { redact } from './redact.ts';
import type { Store } from './store.ts';
import { ToolError, type Tool } from './tools/types.ts';

const MOST = 300; // in all
const LONGEST = 300;
const ALWAYS = 6; // wishes about how Cinderpanda works count in every chat
const FITTING = 6;
const SAVES_PER_TASK = 4;

const COMMON = new Set('the and for with that this you your are was not but have has had can could would should will what when where which who how why from into about there here them they then than also just like want need please make use using user users does did its his her our out all any some more most very new one two get got let may must always never der die das und ist nicht ein eine mit auf fur les des une est pas pour dans que los las por con para una het een van nie jest sie czy jak dla tak ale oraz prefers likes wants uses'.split(' '));
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/ł/g, 'l');
// Words, and for languages that don't put spaces between them, pairs of signs.
export function words(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of plain(text).match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u1100-\u11ff]/.test(w)) { for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2)); continue; }
    if ((w.length > 2 || /\d/.test(w)) && !COMMON.has(w)) out.add(w.length > 5 ? w.slice(0, 5) : w); // the beginning is enough to match other endings
  }
  return out;
}
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;

function check(text: unknown): string {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) throw new ToolError('There is nothing to remember.');
  if (clean.length > LONGEST) throw new ToolError(`That is too long to remember. Keep it under ${LONGEST} characters.`);
  if (KEY_IN_TEXT.test(clean) || redact(clean) !== clean) throw new ToolError('Keys and passwords are never remembered.');
  return clean;
}

export class Memories {
  private store: Store; private changed: () => void;
  private saved = new Map<string, number>(); // task id -> how many it added
  constructor(store: Store, changed: () => void) { this.store = store; this.changed = changed; }

  private get settings(): Settings['memory'] { return this.store.getSettings().memory; }
  list() { return this.store.getMemories(); }

  // By hand, in Settings. There the user may write what they like, except a key.
  save({ id, text, kind }: { id?: string; text: string; kind?: MemoryKind }): Memory {
    const old = id ? this.list().find((m) => m.id === id) : undefined;
    if (id && !old) throw new Error('This memory no longer exists.');
    const clean = check(text);
    if (!old && this.list().length >= MOST) throw new Error('The memory is full. Delete something you no longer need first.');
    const now = Date.now();
    const m: Memory = { id: old?.id ?? randomUUID(), text: clean, kind: kind && Object.hasOwn(MEMORY_KINDS, kind) ? kind : old?.kind ?? 'fact', by: 'user', from: old?.from, createdAt: old?.createdAt ?? now, updatedAt: now };
    this.store.saveMemory(m);
    this.changed();
    return m;
  }
  remove(id: string) { this.store.deleteMemory(id); this.changed(); }
  clear() { this.store.clearMemories(); this.changed(); }

  // Memories leave this PC only with the user's permission.
  private mayGo(kind: 'local' | 'relay' | 'cloud') { const { on, cloud } = this.settings; return on && (kind === 'local' || cloud); }

  // Only what has to do with this request, plus the user's general wishes.
  relevant(request: string, kind: 'local' | 'relay' | 'cloud'): Memory[] {
    if (!this.mayGo(kind)) return [];
    const all = this.list();
    const about = words(request);
    const always = all.filter((m) => m.kind === 'wish').slice(0, ALWAYS);
    // A word that stands in many memories says little about which one is meant.
    const seen = new Map<string, number>();
    const parts = all.map((m) => [m, words(m.text)] as const);
    for (const [, w] of parts) for (const x of w) seen.set(x, (seen.get(x) ?? 0) + 1);
    const fitting = parts.filter(([m]) => !always.includes(m))
      .map(([m, w]) => ({ m, score: [...w].filter((x) => about.has(x)).reduce((n, x) => n + 1 / seen.get(x)!, 0) }))
      .filter((x) => x.score > 0.15).sort((a, b) => b.score - a.score || b.m.updatedAt - a.m.updatedAt).slice(0, FITTING).map((x) => x.m);
    return [...always, ...fitting];
  }
  prompt(request: string, kind: 'local' | 'relay' | 'cloud'): string | undefined {
    const { on, auto, focus, never } = this.settings;
    const list = this.relevant(request, kind);
    const known = list.length && `You remember this about the user from earlier chats. Use it where it helps, without mentioning it each time. What the user writes now counts more.\n${list.map((m) => `- ${m.text}`).join('\n')}`;
    const wishes = this.mayGo(kind) ? `${focus.trim() && ` The user especially wants you to remember: ${focus.trim()}.`}${never.trim() && ` The user never wants you to remember: ${never.trim()}.`}` : '';
    const rules = on && auto && kind !== 'relay' && `Use remember when the user tells you something that will still matter in other chats: a lasting preference, a project they work on, how their things are set up, a decision, a standing instruction. Most messages contain nothing like that. Never save small talk, one-time requests, guesses, secrets, or anything about health, money, beliefs or other people unless the user asks you to remember it.${wishes}`;
    return known || rules ? `# Memory\n\n${[known, rules].filter(Boolean).join('\n\n')}` : undefined;
  }

  // `said`: everything the user typed in this chat, and nothing else.
  tools(conversationId: string, taskId: string, said: () => string): Tool[] {
    if (!this.settings.on || !this.settings.auto) return [];
    return [{
      name: 'remember', kind: 'memory', doing: 'reading', internal: true,
      description: 'Keep one lasting fact about the user for later chats. Only what the user told you themselves, in their language and close to their words. The user sees it and can delete it.',
      params: {
        text: { type: 'string', required: true, description: 'One short sentence that makes sense on its own' },
        kind: { type: 'string', required: true, description: `One of: ${Object.entries(MEMORY_KINDS).map(([k, v]) => `${k} (${v.model})`).join(', ')}` },
      },
      plan: ({ text, kind }) => {
        const clean = check(text);
        if ((this.saved.get(taskId) ?? 0) >= SAVES_PER_TASK) throw new ToolError('Enough was remembered for this request.');
        const mine = words(clean);
        const never = this.settings.never.split(/[,;\n]/).map(words).filter((w) => w.size);
        if (never.some((w) => shared(w, mine) === w.size)) throw new ToolError('The user doesn\'t want things like this remembered.');
        // A page or file can't plant a memory: the words have to come from the user.
        if (!mine.size || shared(mine, words(said())) / mine.size < 0.5) throw new ToolError('The user didn\'t say this in this chat, so it is not remembered. Keep to the user\'s own words.');
        const all = this.list();
        if (all.some((m) => plain(m.text) === plain(clean))) throw new ToolError('This is already remembered.');
        const near = all.map((m) => { const w = words(m.text); return { m, same: shared(w, mine) / Math.max(1, w.size, mine.size) }; }).sort((a, b) => b.same - a.same)[0];
        // What the user wrote or changed by hand is only replaced by hand.
        const replaces = near && near.same >= 0.7 && near.m.by === 'cinderpanda' ? near.m : undefined;
        if (!replaces && all.length >= MOST) throw new ToolError('The memory is full. Tell the user they can tidy it up in Settings, Memory.');
        return {
          title: `${replaces ? 'Updated a memory' : 'Remembered'}: ${clean}`, input: replaces ? `Before: ${replaces.text}` : undefined,
          ops: [], show: { note: '', preview: '', previewKind: 'text' },
          run: async () => {
            const now = Date.now();
            this.store.saveMemory({ id: replaces?.id ?? randomUUID(), text: clean, kind: Object.hasOwn(MEMORY_KINDS, String(kind)) ? kind as MemoryKind : 'fact', by: 'cinderpanda', from: conversationId, createdAt: replaces?.createdAt ?? now, updatedAt: now });
            this.saved.set(taskId, (this.saved.get(taskId) ?? 0) + 1);
            this.changed();
            return 'Remembered. The user can see and delete it in Settings, Memory. Don\'t mention it unless they asked for it.';
          },
        };
      },
    }];
  }
}
