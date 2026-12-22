// Scripts that run beside the chat: downloads, builds, renders, small servers. The guard and the user
// have decided about a script before it gets here, exactly as for one the chat waits for.
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import type { CoreEvent, Job } from '../shared/types.ts';
import { redact } from './redact.ts';
import type { Store } from './store.ts';
import { endLeftovers, runPowerShell } from './tools/shell.ts';
import { ToolError, type Tool } from './tools/types.ts';

export const JOB_LIMITS = { atOnce: 3, hours: 12, waitMs: 20 * 60_000, keep: 20_000, tell: 2500 };

// The end of an output is the part that matters. Cut at a line, so half a password is never missed by redact.
export function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = text.slice(-max);
  return `…\n${end.slice(end.indexOf('\n') + 1)}`;
}
const lasted = (j: Job) => { const s = Math.round(((j.endedAt ?? Date.now()) - j.startedAt) / 1000); return s < 90 ? `${s} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`; };
const STATE: Record<Job['state'], string> = { running: 'is still running', done: 'has finished', failed: 'has failed', stopped: 'was stopped by the user or by you', interrupted: 'was cut off because Cinderpanda closed. It may have partly finished' };
export const jobText = (j: Job, max: number) => `Background job ${j.number} ("${j.title}") ${STATE[j.state]} after ${lasted(j)}.\n${j.output ? `The end of its output:\n"""\n${tail(j.output, max)}\n"""` : 'It has no output so far.'}`;

export class Jobs {
  private live = new Map<string, { job: Job; stop: AbortController; ended: Promise<void> }>();
  private store: Store;
  private emit: (e: CoreEvent) => void;
  private changed: () => void;
  private closing = false;
  constructor(store: Store, emit: (e: CoreEvent) => void, changed: () => void = () => {}) {
    this.store = store;
    this.emit = emit;
    this.changed = changed;
    // After a crash, a script can still be running without anyone seeing it.
    const lost = store.interruptJobs();
    if (lost.length) void endLeftovers(lost);
  }

  list(conversationId: string): Job[] { return this.store.getJobs(conversationId).map((j) => this.live.get(j.id)?.job ?? j); }
  chats(): string[] { return [...new Set([...this.live.values()].map((l) => l.job.conversationId))]; }
  get running() { return this.live.size; }
  room() { if (this.live.size >= JOB_LIMITS.atOnce) throw new ToolError(`${JOB_LIMITS.atOnce} background jobs are running already. Wait until one ends, or run this without background.`); }

  start(conversationId: string, title: string, script: string): Job {
    this.room();
    if (this.closing) throw new ToolError('Cinderpanda is closing.');
    const job: Job = { id: randomUUID(), conversationId, number: Math.max(0, ...this.store.getJobs(conversationId).map((j) => j.number)) + 1, title, script, state: 'running', output: '', startedAt: Date.now() };
    this.store.saveJob(job); // before it runs, so a crash can't hide that it started
    const stop = new AbortController();
    let saved = Date.now();
    let timer: NodeJS.Timeout | undefined;
    const show = () => { timer = undefined; this.emit({ type: 'job', job: { ...job } }); };
    const ended = runPowerShell(script, {
      id: job.id, timeoutMs: JOB_LIMITS.hours * 3_600_000, signal: stop.signal, cwd: homedir(), endOnly: true,
      onOutput: (text) => {
        job.output = redact(tail(text, JOB_LIMITS.keep)).trim();
        if (Date.now() - saved > 10_000) { saved = Date.now(); this.store.saveJob(job); }
        timer ??= setTimeout(show, 500);
      },
    }).then(() => { job.state = 'done'; }, (e: Error) => {
      job.state = !stop.signal.aborted ? 'failed' : this.closing ? 'interrupted' : 'stopped';
      if (job.state === 'failed') job.output = `${job.output}\n[${redact(e.message.split('\n')[0]!)}]`.trim();
    }).then(() => {
      clearTimeout(timer);
      job.endedAt = Date.now();
      this.live.delete(job.id);
      this.store.saveJob(job);
      show();
      this.changed();
    });
    this.live.set(job.id, { job, stop, ended });
    show();
    this.changed();
    return job;
  }

  // What the model hasn't heard yet about jobs that ended. Each is told once.
  news(conversationId: string): string | undefined {
    const list = this.list(conversationId).filter((j) => j.state !== 'running' && !j.told);
    for (const j of list) this.heard(j);
    return list.length ? list.map((j) => jobText(j, JOB_LIMITS.tell)).join('\n\n') : undefined;
  }
  private heard(j: Job) { if (j.state === 'running' || j.told) return; j.told = true; this.store.saveJob(j); this.emit({ type: 'job', job: { ...j } }); }
  // The user has seen how it ended. The model still hears about it.
  dismiss(id: string) { const j = this.store.getJob(id); if (j && !this.live.has(id)) { j.dismissed = true; this.store.saveJob(j); this.emit({ type: 'job', job: j }); } }

  async stop(id: string) { const l = this.live.get(id); if (!l) return; l.stop.abort(); await l.ended; }
  async stopAll(conversationId?: string) { await Promise.all([...this.live.values()].filter((l) => !conversationId || l.job.conversationId === conversationId).map((l) => this.stop(l.job.id))); }
  async shutdown() { this.closing = true; await this.stopAll(); }

  // Only offered in chats that have jobs, and it only reaches the jobs of its own chat.
  tools(conversationId: string): Tool[] {
    const all = this.list(conversationId);
    if (!all.length) return [];
    return [{
      name: 'background_job', kind: 'system', doing: 'executing', internal: true,
      description: `Look at a background job of this chat, wait for it, or stop it. Jobs: ${all.slice(-6).map((j) => `${j.number} "${j.title}" (${j.state})`).join(', ')}. You are told by itself when one ends, so don't look again and again. Wait only if you need its result now.`,
      params: {
        action: { type: 'string', required: true, description: 'read, wait or stop' },
        job: { type: 'integer', required: true, description: 'The number of the job' },
      },
      plan: ({ action, job: number }) => {
        const job = this.list(conversationId).find((j) => j.number === number);
        if (!job) throw new ToolError(`This chat has no background job ${number}. It has: ${all.map((j) => j.number).join(', ')}.`);
        if (!['read', 'wait', 'stop'].includes(action)) throw new ToolError('action has to be read, wait or stop.');
        return {
          title: action === 'read' ? `Looking at job ${number}` : action === 'wait' ? `Waiting for job ${number}` : `Stopping job ${number}`,
          ops: [], show: { note: '', preview: '', previewKind: 'text' },
          run: async (signal, onOutput, helper) => {
            if (action === 'stop') await this.stop(job.id);
            const until = Date.now() + JOB_LIMITS.waitMs;
            const now = () => this.list(conversationId).find((j) => j.id === job.id) ?? job;
            while (action === 'wait' && now().state === 'running' && Date.now() < until && !helper?.enough()) {
              await new Promise((r) => setTimeout(r, 300));
              signal.throwIfAborted(); // stops the waiting, not the job
              onOutput(now().output);
            }
            const j = now();
            this.heard(j);
            return `${jobText(j, 9000)}${action === 'wait' && j.state === 'running' ? '\nIt goes on without you. Don\'t wait again: finish your answer now and say that it is still running. The user sees when it ends.' : ''}`;
          },
        };
      },
    }];
  }
}
