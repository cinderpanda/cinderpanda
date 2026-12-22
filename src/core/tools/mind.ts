// Tools that help a model work, without touching anything outside the chat: a plan the user can
// see, and a search through the parts of a long chat that no longer fit into the model's window.
import type { PlanItem } from '../../shared/types.ts';
import { clip, type Entry } from '../context.ts';
import { ToolError, type Tool } from './types.ts';

const NOTHING = { ops: [], show: { note: '', preview: '', previewKind: 'text' as const } };

export const PLAN_TOOL = 'update_plan';
export function planTool(onPlan: (items: PlanItem[], found: unknown, failed: unknown) => void): Tool {
  return {
    name: PLAN_TOOL, kind: 'plan', doing: 'reading', internal: true,
    description: 'Show the user your plan for a task with three or more real steps, and keep it current. Send the whole list each time. Exactly one step is "now" while you work, and all are "done" at the end. Call it together with other tools. Don\'t use it for simple requests. Cinderpanda keeps what you write here for the whole task, also when the chat gets too long for you to see all of it.',
    params: { steps: { type: 'array', required: true, description: 'All steps in order', schema: { type: 'array', description: 'All steps in order', items: { type: 'object', required: ['text', 'state'], properties: { text: { type: 'string', description: 'The step, in at most ten words, in the user\'s language' }, state: { type: 'string', enum: ['open', 'now', 'done'] } } } } },
      found: { type: 'array', description: 'New facts and decisions you will still need, one short sentence each', schema: { type: 'array', description: 'New facts and decisions you will still need, one short sentence each', items: { type: 'string' } } },
      failed: { type: 'array', description: 'Ways that turned out not to work, and why', schema: { type: 'array', description: 'Ways that turned out not to work, and why', items: { type: 'string' } } } },
    plan({ steps, found, failed }) {
      const items = (steps as unknown[]).slice(0, 20).map((s) => { const x = s as Partial<PlanItem>; return { text: String(x?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 140), state: x?.state === 'done' || x?.state === 'now' ? x.state : 'open' as const }; }).filter((s) => s.text);
      if (!items.length) throw new ToolError('The plan has no steps.');
      return { title: 'Updated the plan', ...NOTHING, run: async () => { onPlan(items, found, failed); return 'The user sees the plan.'; } };
    },
  };
}

export function recallTool(entries: Entry[]): Tool {
  return {
    name: 'search_this_chat', kind: 'skill', doing: 'searching', internal: true,
    description: 'Search the full text of this chat, including old messages and tool results that were shortened or left out to save space. Use it before you say that you don\'t remember something.',
    params: { words: { type: 'string', required: true, description: 'One to four words that should appear' } },
    plan: ({ words }) => ({
      title: `Searching this chat for: ${words}`.slice(0, 120), ...NOTHING,
      run: async () => {
        const wanted = String(words).toLowerCase().split(/\s+/).filter((w) => w.length > 1);
        const hits = entries.map(({ seq, entry }) => {
          const low = entry.content.toLowerCase();
          return { seq, entry, at: Math.min(...wanted.map((w) => low.indexOf(w)).filter((i) => i >= 0)), score: wanted.filter((w) => low.includes(w)).length };
        }).filter((h) => h.score).sort((a, b) => b.score - a.score || b.seq - a.seq).slice(0, 4);
        if (!hits.length) return 'Nothing in this chat contains these words.';
        return hits.map(({ entry: e, at }) => `${e.role === 'user' ? 'The user wrote' : e.role === 'tool' ? `Result of ${e.name}` : 'You wrote'}:\n${clip(e.content.slice(Math.max(0, at - 500), at + 1800), 2300)}`).join('\n\n---\n\n');
      },
    }),
  };
}
