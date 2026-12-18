// Gloss 1: owns a task from the user's message to the final answer.
//
// One user message creates one task and one assistant message. The model may need many rounds
// and tools to get there; all of them are steps of that task. Models never decide that a task
// is finished. Gloss 1 does, after checking that nothing is left open.
import { randomUUID } from 'node:crypto';
import { isFinal } from '../shared/types.ts';
import type { AuditEntry } from '../shared/permissions.ts';
import type { Approval, CoreEvent, Decision, ImageRef, Message, Step, StepKind, StepStatus, Target, Task, TaskState, TextPart } from '../shared/types.ts';
import { clip, fitContext, withoutTools, type Entry } from './context.ts';
import { refusal, type Guard, type Memory, type Verdict } from './guard/guard.ts';
import type { Shown, Sight } from './images.ts';
import { redact } from './redact.ts';
import type { Store } from './store.ts';
import type { ModelMessage, Provider, ToolCall, TurnResult } from './providers/types.ts';
import type { Toolset } from './toolbox.ts';
import { ToolError, type Args, type Plan, type Tool, type ToolOutput } from './tools/types.ts';
import { validateArgs } from './tools/validate.ts';

export const LIMITS = {
  rounds: 30, // model replies per run
  malformed: 3, // unreadable tool requests in a row
  continuations: 3, // replies cut off by a length limit, in a row
  repeats: 3, // identical tool requests in a row
  resultChars: 12_000, // tool output given to the model
  storedChars: 20_000, // tool output kept for the activity panel
};

interface Deps {
  store: Store;
  guard: Guard;
  trust(script: string, reason: string): void; // the user allowed this exact script for good
  pictures(entries: Entry[], sight: Sight): Promise<Shown>;
  providers: Map<string, Provider>;
  toolset(conversationId: string, messages: ModelMessage[]): Promise<Toolset>;
  systemPrompt(provider: Provider, model: string, notes: string[]): string;
  modelName(target: Target): string;
  emit(event: CoreEvent): void;
}

interface Run {
  task: Task; message: Message; abort: AbortController; emitTimer?: NodeJS.Timeout;
  turn?: AbortController; // set while a model is being asked
  next?: Target; // the model that should take over
  tools: Tool[]; // what the model was offered in the current round
  told: Set<string>; // notices already given in this run
}

export interface UserInput { text: string; images?: ImageRef[]; files?: TextPart[] }

export class Gloss {
  private runs = new Map<string, Run>(); // task id -> active run
  private approvals = new Map<string, { approval: Approval; resolve(d: Decision['choice'] | 'abort'): void }>();
  private grants = new Map<string, Set<string>>(); // conversation id -> permissions, forgotten on exit
  private closing = false;
  private deps: Deps;

  constructor(deps: Deps) { this.deps = deps; }

  // ---- commands from the interface ----

  start(conversationId: string, { text, images, files }: UserInput, providerId: string, model: string): Promise<void> {
    this.requireIdle(conversationId);
    this.requireProvider(providerId);
    const { store, emit } = this.deps;
    const now = Date.now();
    const user: Message = { id: randomUUID(), conversationId, role: 'user', content: text, images, files, createdAt: now };
    const message: Message = { id: randomUUID(), conversationId, role: 'assistant', content: '', createdAt: now + 1 };
    const task: Task = {
      id: randomUUID(), conversationId, messageId: message.id, provider: providerId, model,
      state: 'THINKING', startedAt: now, steps: [],
    };
    this.closeDanglingCalls(conversationId);
    store.addMessage(user);
    store.addMessage(message);
    store.saveTask(task);
    store.addTranscript(conversationId, task.id, { role: 'user', content: [text, ...(files ?? []).map((f) => `[Text the user attached: "${f.name}"]\n"""\n${f.text}\n"""`)].filter(Boolean).join('\n\n'), images });
    store.touchConversation(conversationId, providerId, model);
    message.task = task;
    emit({ type: 'message', message: user });
    emit({ type: 'message', message });
    emit({ type: 'conversations' });
    return this.run(task, message);
  }

  // Continues a stopped task inside the same assistant message.
  resume(taskId: string, target?: Target): Promise<void> {
    const task = this.deps.store.getTask(taskId);
    if (!task || !isFinal(task.state) || task.state === 'COMPLETED') throw new Error('This task cannot be resumed.');
    this.requireIdle(task.conversationId);
    const message = this.deps.store.getMessage(task.messageId)!;
    const last = this.deps.store.getMessages(task.conversationId).at(-1);
    if (last?.id !== message.id) throw new Error('Only the latest task can be resumed.');
    this.closeDanglingCalls(task.conversationId);
    task.error = undefined;
    task.finishedAt = undefined;
    message.task = task;
    if (target) this.requireProvider(target.provider);
    return this.run(task, message, target);
  }

  // Hands a running task to another model. A reply that is being written is dropped and asked for
  // again; a tool that is running, or an open approval, is finished first.
  switchModel(taskId: string, target: Target) {
    const run = this.runs.get(taskId);
    if (!run) throw new Error('This task is not running any more.');
    this.requireProvider(target.provider);
    const { provider, model } = run.next ?? run.task;
    if (provider === target.provider && model === target.model) return;
    run.next = target;
    run.turn?.abort();
  }

  cancel(taskId: string) { this.runs.get(taskId)?.abort.abort(); }
  isRunning(conversationId: string) { return [...this.runs.values()].some((r) => r.task.conversationId === conversationId); }
  pendingApprovals() { return [...this.approvals.values()].map((a) => a.approval); }

  decide({ approvalId, choice }: Decision) {
    const pending = this.approvals.get(approvalId);
    if (!pending) return; // already answered
    // A choice the card did not offer is never taken for more than one approval.
    if ((choice === 'conversation' && !pending.approval.grantLabel) || (choice === 'always' && !pending.approval.trustable)) choice = 'once';
    pending.resolve(choice);
  }

  async shutdown() {
    this.closing = true;
    for (const run of this.runs.values()) run.abort.abort();
    for (let i = 0; i < 50 && this.runs.size; i++) await new Promise((r) => setTimeout(r, 50));
  }

  // ---- the loop ----

  private async run(task: Task, message: Message, next?: Target): Promise<void> {
    const run: Run = { task, message, abort: new AbortController(), next, tools: [], told: new Set() };
    this.runs.set(task.id, run);
    try {
      const answer = await this.loop(run);
      this.verifyComplete(run, answer);
      message.content = answer;
      this.finish(run, 'COMPLETED');
    } catch (err) {
      if (run.abort.signal.aborted) this.finish(run, this.closing ? 'INTERRUPTED' : 'CANCELLED');
      else this.finish(run, 'FAILED', err instanceof Error ? err.message : String(err));
    }
  }

  private async loop(run: Run): Promise<string> {
    const { store } = this.deps;
    const { task, message } = run;
    let partial = ''; // text of an answer that is being continued after a length limit
    let malformed = 0;
    let continuations = 0;
    let nudged = false;
    let lastCall = '';
    let repeats = 0;

    for (let round = 1; round <= LIMITS.rounds; round++) {
      this.applySwitch(run);
      const turn = await this.askModel(run, round, partial);
      if (turn === 'switched') { round--; continue; } // the user's choice, so it costs no round

      if (turn.malformed) {
        if (++malformed > LIMITS.malformed) throw new Error('The model kept sending tool requests Ember could not read.');
        this.step(run, 'note', 'Asked the model to repeat an unreadable request', 'failed', { output: turn.malformed });
        store.addTranscript(task.conversationId, task.id, { role: 'assistant', content: turn.text });
        this.systemNote(run, `Your tool request could not be read: ${turn.malformed} Nothing was run. Send it again in the correct format.`);
        continue;
      }
      malformed = 0;

      if (turn.toolCalls.length) {
        partial = '';
        const text = turn.text.trim();
        if (text) {
          if (!message.intro && !task.steps.some((s) => s.callId)) {
            message.intro = text;
            store.updateMessage(message);
            this.emitMessage(run);
          } else this.step(run, 'note', firstLine(text), 'ok', text.includes('\n') || text.length > 140 ? { output: text } : {});
        }
        // Ids are assigned here, so a provider can never make two requests look like one.
        const calls = turn.toolCalls.map((c) => ({ ...c, id: randomUUID() }));
        store.addTranscript(task.conversationId, task.id, { role: 'assistant', content: turn.text, toolCalls: calls });
        for (const call of calls) {
          const signature = call.name + JSON.stringify(call.args);
          repeats = signature === lastCall ? repeats + 1 : 1;
          lastCall = signature;
          if (repeats > LIMITS.repeats + 1) throw new Error('The model kept repeating the same action, so Ember stopped it.');
          const { text: content, images } = await this.runCall(run, call, repeats > LIMITS.repeats);
          store.addTranscript(task.conversationId, task.id, { role: 'tool', callId: call.id, name: call.name, content, images });
        }
        continue;
      }

      if (turn.finish === 'length') {
        if (++continuations > LIMITS.continuations) throw new Error('The answer was cut off too many times.');
        partial += turn.text;
        store.addTranscript(task.conversationId, task.id, { role: 'assistant', content: turn.text });
        this.systemNote(run, 'Your message was cut off by a length limit. Continue exactly where it stopped, without repeating anything.');
        continue;
      }

      const answer = (partial + turn.text).trim();
      if (!answer) {
        if (nudged) throw new Error('The model finished without giving an answer.');
        nudged = true;
        this.systemNote(run, 'You ended without writing anything. Give the user your final answer now.');
        continue;
      }
      store.addTranscript(task.conversationId, task.id, { role: 'assistant', content: turn.text });
      return answer;
    }
    throw new Error(`Stopped after ${LIMITS.rounds} rounds without a final answer. Choose Continue to give it more.`);
  }

  private applySwitch(run: Run) {
    const { task, next } = run;
    run.next = undefined;
    if (!next || (next.provider === task.provider && next.model === task.model)) return;
    const { store, modelName } = this.deps;
    const before = modelName(task);
    const results = store.getTranscript(task.conversationId).filter((e) => e.entry.role === 'tool').length;
    Object.assign(task, { provider: next.provider, model: next.model });
    store.saveTask(task);
    store.touchConversation(task.conversationId, next.provider, next.model);
    run.told.clear();
    this.step(run, 'model', `${modelName(next)} took over from ${before}`, 'ok', {
      output: `Handed over: the whole conversation${results ? `, including ${results} tool ${results === 1 ? 'result' : 'results'}` : ''}. Finished steps are not repeated.`,
    });
    this.systemNote(run, 'A different model now continues this task. Everything above already happened. Carry on from there and do not repeat finished steps.');
    this.deps.emit({ type: 'conversations' });
  }

  // Says something about the current model once per run, where the user can see it.
  private tell(run: Run, key: string, title: string, output: string) {
    if (run.told.has(key)) return;
    run.told.add(key);
    this.step(run, 'note', title, 'ok', { output });
  }

  // Makes sure the user can always tell whether the model saw a picture or only got its text.
  private async showPictures(run: Run, entries: Entry[], sight: Sight, name: string): Promise<Entry[]> {
    const pictures = entries.flatMap((e) => (e.entry.role === 'assistant' ? [] : e.entry.images ?? [])).filter((i) => !run.told.has(`${sight}:${i.id}`));
    if (!pictures.length) return (await this.deps.pictures(entries, sight)).entries;
    const what = pictures.length === 1 ? 'picture' : `${pictures.length} pictures`;
    const step = this.step(run, 'image', sight === 'see' ? `Giving ${name} the ${what}` : `Reading the text in the ${what}`, 'running', { images: pictures, doing: 'reading' });
    try {
      const shown = await this.deps.pictures(entries, sight);
      for (const i of pictures) run.told.add(`${sight}:${i.id}`);
      const found = shown.read.filter((r) => pictures.some((p) => p.id === r.image.id)).map((r) => `${r.image.name}:\n${r.text || '(no text found)'}`).join('\n\n');
      this.endStep(run, step, 'ok', sight === 'see' ? { title: `${name} got the ${what}`, output: 'The model can see pictures, so it got the real thing, not a description.' }
        : sight === 'hand' ? { title: `Read the text in the ${what}`, output: `The message for ${name} carries this text, read on this PC. ${name} sees the ${what} only if you attach it on the website.\n\n${found}` }
        : { title: `${name} only got the text in the ${what}`, output: `${name} can't see pictures. It got this text, read on this PC, and nothing about how the ${what} looks:\n\n${found}` });
      return shown.entries;
    } catch (err) { this.endStep(run, step, 'failed', { output: errorText(err) }); throw err; }
  }

  private async askModel(run: Run, round: number, partial: string): Promise<TurnResult | 'switched'> {
    const { store, emit, modelName } = this.deps;
    const { task } = run;
    const provider = this.requireProvider(task.provider);
    const turnAbort = run.turn = new AbortController();
    const signal = AbortSignal.any([run.abort.signal, turnAbort.signal]);
    this.setState(run, 'THINKING');
    let step: Step | undefined;
    // A local model has to be loaded into memory first, which can take minutes after a restart.
    const loading = setTimeout(() => {
      if (step?.kind === 'thinking' && !step.output) { step.title = 'Loading the local model'; this.emitTask(run); }
    }, 8000);
    const name = modelName(task);
    const onText = throttle((text: string) => emit({ type: 'draft', taskId: task.id, text: partial + text }));
    try {
      const stored = store.getTranscript(task.conversationId);
      const caps = await provider.capsOf(task.model);
      let entries: Entry[] = await this.showPictures(run, stored, caps.vision ? 'see' : provider.picturesByHand ? 'hand' : 'text', name);
      signal.throwIfAborted();
      if (provider.kind !== 'relay') step = this.step(run, 'thinking', 'Thinking', 'running');
      const set = await this.deps.toolset(task.conversationId, stored.map((e) => e.entry));
      signal.throwIfAborted();
      run.tools = set.tools;
      if (!caps.tools && run.tools.length) {
        run.tools = [];
        entries = withoutTools(entries);
        set.notes.push('You have no tools with the current model. If the request needs the PC, files, programs or Roblox Studio, say so and tell the user to switch to a model that can use tools.');
        this.tell(run, 'no-tools', `${name} can't use tools`, 'It can answer from the conversation, but it can\'t look at this PC, change files or use Roblox Studio. Switch this task to another model for that.');
      }
      const system = this.deps.systemPrompt(provider, task.model, set.notes);
      const skills = set.skills.map(({ name, text }) => ({ name, text }));
      const overhead = system.length + JSON.stringify(skills).length + JSON.stringify(run.tools).length;
      const messages = fitContext(entries, provider.contextChars(overhead, task.model));
      if (messages !== entries) this.tell(run, 'trimmed', `Shortened older parts to fit ${name}`, 'This chat is longer than the model can take in at once. Older tool results or messages were shortened in the copy it gets. Nothing was deleted from the chat.');
      const turn = await provider.turn({
        taskId: task.id, conversationId: task.conversationId, model: task.model, round, system, skills, messages,
        tools: run.tools, thinking: store.getSettings().localThinking,
      }, {
        signal,
        onText: (text) => { if (signal.aborted) return; clearTimeout(loading); onText.call(text); },
        onThinking: (text) => { if (step) { step.output = clip(text, LIMITS.storedChars); this.emitTask(run); } },
        onRelay: (relay) => {
          step = this.step(run, 'relay', `Waiting for you to relay to ${relay.siteName}`, 'waiting');
          this.setState(run, 'WAITING_RELAY');
          emit({ type: 'relay', relay: { ...relay, stepId: step.id } });
        },
      });
      signal.throwIfAborted();
      if (step) this.endStep(run, step, 'ok', step.kind === 'relay' ? { title: 'Got a reply through relay' } : {});
      return turn;
    } catch (err) {
      if (step) this.endStep(run, step, signal.aborted ? 'cancelled' : 'failed');
      if (run.next && !run.abort.signal.aborted) return 'switched'; // also when the old model failed just then
      throw err;
    } finally {
      run.turn = undefined;
      clearTimeout(loading);
      onText.cancel();
      emit({ type: 'draft', taskId: task.id, text: partial });
      if (step?.kind === 'relay') emit({ type: 'relay-closed', taskId: task.id });
    }
  }

  // Runs one tool request and returns what the model should read. Only cancellation throws.
  //
  // The order never changes: check the arguments, work out what would be touched, let the guard
  // decide, ask the user if it says so, write the decision down, and only then run.
  private async runCall(run: Run, call: ToolCall, repeated: boolean): Promise<ToolOutput> {
    const { signal } = run.abort;
    signal.throwIfAborted();
    const tool = run.tools.find((t) => t.name === call.name);
    let plan: Plan;
    let args: Args;
    try {
      if (!tool) throw new ToolError(`There is no tool called "${call.name}". Available: ${run.tools.map((t) => t.name).join(', ')}.`);
      args = validateArgs(tool, call.args);
      if (repeated) throw new ToolError('You already ran this exact request several times. Use the earlier result or try something else.');
      plan = await tool.plan(args, signal);
      signal.throwIfAborted();
    } catch (err) {
      signal.throwIfAborted();
      const why = errorText(err);
      this.step(run, tool?.kind ?? 'system', `Rejected a request: ${call.name}`, 'failed', { callId: call.id, input: JSON.stringify(call.args, null, 2), output: why });
      return { text: `Error: ${why}` };
    }

    const { guard, store } = this.deps;
    const memory: Memory = { grant: plan.grant, granted: this.grants.get(run.task.conversationId), script: plan.script };
    let verdict = tool.internal ? undefined : guard.check(plan.ops, memory);
    const step = this.step(run, tool.kind, plan.title, verdict?.decision === 'ask' ? 'waiting' : verdict?.decision === 'block' ? 'blocked' : 'running', { callId: call.id, doing: tool.doing, input: plan.input });
    const record = (decision: AuditEntry['decision'], outcome: AuditEntry['outcome'], reason = verdict!.reasons.join(' ')) => store.addAudit({
      id: call.id, at: Date.now(), conversationId: run.task.conversationId, taskId: run.task.id, tool: tool.name, title: step.title,
      risk: verdict!.risk, mode: guard.mode, decision, reason, targets: verdict!.targets.map((t) => clip(redact(t), 300)).slice(0, 20), outcome,
    });
    const refuse = (v: Verdict): ToolOutput => {
      record('blocked', 'not-run');
      this.endStep(run, step, 'blocked', { output: ['Ember did not run this.', ...v.reasons, v.eligible ? 'You can allow it in Settings, Permissions.' : 'This can\'t be approved.', v.instead && `Instead: ${v.instead}`].filter(Boolean).join('\n') });
      return { text: refusal(call.id, 'blocked', v) };
    };
    if (verdict?.decision === 'block') return refuse(verdict);
    if (verdict?.decision === 'ask') {
      const choice = await this.askUser(run, step, tool, plan, args, verdict);
      if (choice === 'abort') { record('declined', 'cancelled', 'You stopped the task.'); this.endStep(run, step, 'cancelled'); signal.throwIfAborted(); }
      if (choice === 'deny') { record('declined', 'not-run'); this.endStep(run, step, 'denied'); return { text: refusal(call.id, 'declined', verdict) }; }
      // Settings may have changed while the card was open.
      const now = guard.check(plan.ops, memory);
      if (now.decision === 'block') { verdict = now; return refuse(now); }
      if (!record('approved', 'running')) return { text: 'Error: this request was already handled once.' };
    } else if (verdict && !record('allowed', 'running')) return { text: 'Error: this request was already handled once.' };

    this.setState(run, 'EXECUTING_TOOL');
    step.status = 'running';
    store.saveStep(step); // saved before running, so a crash can never hide that it started
    this.emitTask(run);
    try {
      const raw = await plan.run(signal, (text) => {
        step.output = clip(redact(text), LIMITS.storedChars);
        this.emitTask(run);
      });
      signal.throwIfAborted();
      const { text, images } = typeof raw === 'string' ? { text: raw, images: undefined } : raw;
      const result = redact(text);
      store.endAudit(call.id, 'ok');
      this.endStep(run, step, 'ok', { output: clip(result, LIMITS.storedChars), images });
      return { text: clip(result, LIMITS.resultChars) || '(finished with no output)', images };
    } catch (err) {
      // An output, even an empty one, marks that the action had started.
      if (signal.aborted) { store.endAudit(call.id, 'cancelled'); this.endStep(run, step, 'cancelled', { output: step.output ?? '' }); throw err; }
      const why = redact(errorText(err));
      store.endAudit(call.id, 'failed');
      this.endStep(run, step, 'failed', { output: clip(why, LIMITS.storedChars) });
      return { text: clip(`Error: ${why}`, LIMITS.resultChars) };
    }
  }

  private async askUser(run: Run, step: Step, tool: Tool, plan: Plan, args: Args, v: Verdict): Promise<Decision['choice'] | 'abort'> {
    const { conversationId, id: taskId } = run.task;
    const approval: Approval = {
      id: randomUUID(), taskId, conversationId, stepId: step.id, tool: tool.name, title: step.title, ...plan.show,
      mode: this.deps.guard.mode, risk: v.risk, reasons: v.reasons, targets: v.targets, undo: v.undo, details: JSON.stringify(args, null, 2),
      grantLabel: v.grantable ? plan.grant?.label : undefined, trustable: v.trustable && plan.script !== undefined,
    };
    this.setState(run, 'AWAITING_APPROVAL');
    const choice = await new Promise<Decision['choice'] | 'abort'>((resolve) => {
      const { signal } = run.abort;
      if (signal.aborted) return resolve('abort');
      signal.addEventListener('abort', () => resolve('abort'), { once: true });
      this.approvals.set(approval.id, { approval, resolve });
      this.deps.emit({ type: 'approval', approval });
    });
    this.approvals.delete(approval.id);
    this.deps.emit({ type: 'approval-closed', id: approval.id, taskId });
    if (choice === 'conversation' && approval.grantLabel && plan.grant) this.grants.set(conversationId, (this.grants.get(conversationId) ?? new Set()).add(plan.grant.key));
    if (choice === 'always' && approval.trustable) this.deps.trust(plan.script!, step.title);
    return choice;
  }

  // ---- completion and bookkeeping ----

  private verifyComplete(run: Run, answer: string) {
    this.setState(run, 'FINALIZING');
    run.abort.signal.throwIfAborted();
    if (!answer) throw new Error('There is no final answer.');
    const open = run.task.steps.filter((s) => s.status === 'running' || s.status === 'waiting');
    if (open.length) throw new Error(`Still unfinished: ${open.map((s) => s.title).join(', ')}`);
    if ([...this.approvals.values()].some((a) => a.approval.taskId === run.task.id)) throw new Error('An approval is still open.');
    if (this.unansweredCalls(run.task.conversationId).length) throw new Error('A tool request never got a result.');
  }

  private finish(run: Run, state: TaskState, error?: string) {
    const { task, message } = run;
    for (const s of task.steps) if (s.status === 'running' || s.status === 'waiting') this.endStep(run, s, 'cancelled');
    clearTimeout(run.emitTimer);
    this.runs.delete(task.id);
    task.state = state;
    task.error = error;
    task.finishedAt = Date.now();
    this.deps.store.saveTask(task);
    this.deps.store.updateMessage(message);
    this.deps.emit({ type: 'message', message: structuredClone({ ...message, task }) });
  }

  private unansweredCalls(conversationId: string): { taskId: string; call: ToolCall }[] {
    const list = this.deps.store.getTranscript(conversationId);
    const answered = new Set(list.flatMap(({ entry }) => (entry.role === 'tool' ? [entry.callId] : [])));
    return list.flatMap(({ taskId, entry }) => (entry.role === 'assistant' && entry.toolCalls
      ? entry.toolCalls.filter((c) => !answered.has(c.id)).map((call) => ({ taskId, call })) : []));
  }

  // Requests cut short by a crash or a cancel still need a result, or the model would be confused.
  private closeDanglingCalls(conversationId: string) {
    for (const { taskId, call } of this.unansweredCalls(conversationId)) {
      const step = this.deps.store.getTask(taskId)?.steps.find((s) => s.callId === call.id);
      const content = step?.status === 'ok' ? clip(step.output || '(finished with no output)', LIMITS.resultChars)
        : step?.status === 'unknown' || (step?.status === 'cancelled' && step.output !== undefined)
          ? 'Interrupted while running. It may have partly or fully finished. Check the current state before doing it again.'
          : 'Stopped before it ran.';
      this.deps.store.addTranscript(conversationId, taskId, { role: 'tool', callId: call.id, name: call.name, content });
    }
  }

  private systemNote(run: Run, text: string) {
    this.deps.store.addTranscript(run.task.conversationId, run.task.id, { role: 'user', content: `[Automatic note from Ember, not the user] ${text}` });
  }

  private step(run: Run, kind: StepKind, title: string, status: StepStatus, extra: Partial<Step> = {}): Step {
    const now = Date.now();
    const s: Step = { id: randomUUID(), taskId: run.task.id, seq: (run.task.steps.at(-1)?.seq ?? 0) + 1, kind, title, status, startedAt: now, ...extra };
    if (status !== 'running' && status !== 'waiting') s.finishedAt = now;
    run.task.steps.push(s);
    this.deps.store.saveStep(s);
    this.emitTask(run);
    return s;
  }
  private endStep(run: Run, s: Step, status: StepStatus, extra: Partial<Step> = {}) {
    Object.assign(s, extra, { status, finishedAt: Date.now() });
    this.deps.store.saveStep(s);
    this.emitTask(run);
  }
  private setState(run: Run, state: TaskState) {
    run.task.state = state;
    this.deps.store.saveTask(run.task);
    this.emitTask(run);
  }
  private emitTask(run: Run) {
    if (run.emitTimer) return;
    run.emitTimer = setTimeout(() => {
      run.emitTimer = undefined;
      if (this.runs.has(run.task.id)) this.deps.emit({ type: 'task', task: structuredClone(run.task) });
    }, 60);
  }
  private emitMessage(run: Run) {
    this.deps.emit({ type: 'message', message: structuredClone({ ...run.message, task: run.task }) });
  }
  private requireIdle(conversationId: string) {
    if (this.isRunning(conversationId)) throw new Error('Ember is still working in this conversation.');
  }
  private requireProvider(id: string): Provider {
    const p = this.deps.providers.get(id);
    if (!p) throw new Error(`Unknown model source: ${id}`);
    return p;
  }
}

const firstLine = (t: string) => { const l = t.split('\n')[0]; return l.length > 140 ? l.slice(0, 139) + '…' : l; };
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function throttle(fn: (text: string) => void, ms = 50) {
  let timer: NodeJS.Timeout | undefined;
  let latest = '';
  return {
    call: (text: string) => { latest = text; timer ??= setTimeout(() => { timer = undefined; fn(latest); }, ms); },
    cancel: () => { clearTimeout(timer); timer = undefined; },
  };
}
