// What Cinderpanda itself knows about a running task: the goal, what is done, what was found out, what
// didn't work and what is left. It is built from what really happened, saved with the task, and
// given back to the model when it would otherwise lose the thread. No extra request is made for it.
import type { PlanItem, Step, Task, TaskNotes } from '../shared/types.ts';
import { clip } from './context.ts';
import { redact } from './redact.ts';

const MOST = { done: 40, found: 16, failed: 10 };
const line = (s: string, max = 160) => { const x = redact(s).replace(/\s+/g, ' ').trim(); return x.length > max ? `${x.slice(0, max - 1)}…` : x; };
const add = (list: string[], text: string, most: number) => { const x = line(text); if (x && !list.includes(x)) list.push(x); if (list.length > most) list.splice(0, list.length - most); };

export const newNotes = (goal: string): TaskNotes => ({ goal: clip(redact(goal).trim(), 900), done: [], found: [], failed: [], changed: [], rounds: 0, of: 0 });

// Called right before an action that may change something, so a stop in the middle can't hide it.
export function noteChange(n: TaskNotes, title: string) { add(n.changed ??= [], title, MOST.done); }
// What versions of the chat that are put aside did. It really happened, but nothing else tells the model.
export const asideText = (changed: string[]) => `The user changed an earlier message or asked for another answer, so a part of this chat is gone from it. These actions from that part were run and not undone:\n${bullets(changed, 14)}\nDon't assume things are as they were before. Check the current state before you do any of it again.`;
// Called after every tool that ended.
export function noteStep(n: TaskNotes, s: Step) {
  if (s.status === 'ok') add(n.done, s.title, MOST.done);
  else if (s.status === 'failed') add(n.failed, `${s.title}: ${(s.output ?? '').split('\n')[0]}`, MOST.failed);
  else if (s.status === 'blocked' || s.status === 'denied') add(n.failed, `${s.title}: ${s.status === 'blocked' ? 'not allowed by the safety check' : 'the user declined it'}`, MOST.failed);
}
export function noteFound(n: TaskNotes, found: unknown, failed: unknown) {
  const texts = (v: unknown) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map(String).slice(0, 8);
  for (const f of texts(found)) add(n.found, f, MOST.found);
  for (const f of texts(failed)) add(n.failed, f, MOST.failed);
}

const bullets = (list: string[], most: number) => [...(list.length > most ? [`- (${list.length - most} earlier ones)`] : []), ...list.slice(-most).map((x) => `- ${x}`)].join('\n');

// The state as the model gets it.
export function stateText(task: Pick<Task, 'plan' | 'notes'>): string {
  const n = task.notes!;
  const plan = (state: PlanItem['state']) => (task.plan ?? []).filter((p) => p.state === state).map((p) => p.text);
  const open = plan('open');
  return [
    `The user's request, word for word:\n"""\n${n.goal}\n"""`,
    n.done.length && `Already done, don't repeat it:\n${bullets(n.done, 14)}`,
    n.found.length && `Found out and decided:\n${bullets(n.found, 12)}`,
    n.failed.length && `Didn't work, don't try it the same way again:\n${bullets(n.failed, 6)}`,
    plan('now').length && `In progress: ${plan('now').join('; ')}`,
    open.length && `Still open:\n${bullets(open, 10)}`,
    n.of > 0 && `Replies used: ${n.rounds} of ${n.of}. Left: ${Math.max(0, n.of - n.rounds)}.`,
  ].filter(Boolean).join('\n\n');
}

// How many replies pass between two looks at the progress: a few times per task, never every reply.
export const pace = (budget: number) => Math.max(5, Math.ceil(budget / 4));
// When little is left, the model is told once, early enough to still finish.
export const reserve = (budget: number) => Math.max(2, Math.min(8, Math.ceil(budget * 0.2)));
