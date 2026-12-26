// Gloss 1: owns a task from the user's message to the final answer.
//
// One user message creates one task and one assistant message. The model may need many rounds
// and tools to get there; all of them are steps of that task. Models never decide that a task
// is finished. Gloss 1 does, after checking that nothing is left open.
import { randomUUID } from 'node:crypto';
import { changedBy, isFinal } from '../shared/types.ts';
import type { AuditEntry } from '../shared/permissions.ts';
import type { Approval, CoreEvent, Decision, DocRef, ImageRef, Message, Step, StepKind, StepStatus, Target, Task, TaskState, TextPart } from '../shared/types.ts';
import { applyDepth, atLeast, DEPTH, EFFORT_LABEL, explainDepth, fitDepth, roundsFor, type Depth, type ThinkingLimits } from '../shared/thinking.ts';
import { fitAuto } from './gauge.ts';
import { isCut, ownWords } from './attached.ts';
import { isRequest, clip, fitContext, withoutTools, type Cut, type Entry } from './context.ts';
import { refusal, type Guard, type Memory, type Verdict } from './guard/guard.ts';
import type { Shown, Sight } from './images.ts';
import { asideText, newNotes, noteChange, noteFound, noteStep, pace, reserve, stateText } from './progress.ts';
import { redact } from './redact.ts';
import { Waking } from './waking.ts';
import type { Store } from './store.ts';
import { TooMuch, type ModelMessage, type Provider, type ToolCall, type TurnResult, type Usage } from './providers/types.ts';
import { slim, type Toolset } from './toolbox.ts';
import { ToolError, type Args, type Helper, type Plan, type Tool, type ToolOutput } from './tools/types.ts';
import { PLAN_TOOL, planTool, recallTool } from './tools/mind.ts';
import { validateArgs } from './tools/validate.ts';

export const LIMITS = {
  ending: 3, // replies a model gets to finish after it reached a limit
  malformed: 3, // unreadable tool requests in a row
  continuations: 3, // replies cut off by a length limit, in a row
  repeats: 3, // identical tool requests in a row
  same: 2, // times the same request may give the same result while nothing else changes
  failing: 3, // failures of one tool in a row before the model is told to step back
  resultChars: 12_000, // tool output given to the model
  storedChars: 20_000, // tool output kept for the activity panel
  thinkingChars: 200_000, // what an AI website shows of its thinking
};

interface Deps {
  store: Store;
  guard: Guard;
  trust(script: string, reason: string): void; // the user allowed this exact script for good
  pictures(entries: Entry[], sight: Sight): Promise<Shown>;
  forget(images: ImageRef[]): void; // deletes temporary pictures
  providers: Map<string, Provider>;
  toolset(conversationId: string, messages: ModelMessage[], depth: Depth, sight: 'here' | 'cloud' | 'text', taskId: string, lean: boolean): Promise<Toolset>;
  systemPrompt(provider: Provider, task: Task, notes: string[], lean: boolean): string;
  limits(): ThinkingLimits;
  reasoning?(): boolean; // the user wants to see what providers offer about a model's reasoning
  lift?(conversationId: string, answer: string): string; // moves long code out of an answer into the workspace
  fuller?(conversationId: string, entries: Entry[], room: number): Entry[]; // attached documents with more of their text, for the same kind of model
  files?(conversationId: string, room: number): string | undefined; // the workspace, for a model that has no tools to read it
  meter?: { start(task: Task, engine: string): { tokens(n: number): void; stop(usage?: Usage): void } }; // watches the PC while a local model works
  modelName(target: Target): string;
  jobs?(conversationId: string): string | undefined; // what the model hasn't heard yet about background jobs
  changed?(): void; // a task began or ended
  emit(event: CoreEvent): void;
}

interface Run {
  task: Task; message: Message; abort: AbortController; emitTimer?: NodeJS.Timeout;
  turn?: AbortController; // set while a model is being asked
  next?: Target; // the model that should take over
  tools: Tool[]; // what the model was offered in the current round
  told: Set<string>; // notices already given in this run
  startedAt: number;
  waitedBefore: number; // the time limit doesn't count the user's own time
  tokens: number; // used with cloud providers in this run
  used: number; // tools that really ran
  work: Depth; // how thoroughly to work. Differs from the thinking mode only for models that can't think
  cut: Cut; // what is left out of this model's copy of the chat
  squeeze: number; // how often the request had to be made smaller for this model
  calm?: boolean; // the next reply is asked for without thinking, because the last one thought too long
  room: number; // characters one tool result may have
  seen: Map<string, { result: string; same: number; changes: number }>; // requests made in this task
  changes: number; // actions so far that could have changed something
  failing: { tool: string; n: number };
  limit?: string; // set once the task had to stop early
}

export interface UserInput { text: string; images?: ImageRef[]; files?: TextPart[]; docs?: DocRef[]; docText?: string; depth?: Depth; work?: Depth; auto?: boolean; replaces?: string }
const depthOf = (t: Task): Depth => t.depth ?? 'medium';

// Each time a request turns out to be too large, the next one gets this much of the usual room.
const STUDIO_CHANGES = /^(Creating|Editing|Writing|Moving|Renaming|Inserting|Running Luau|Making|Saving|Starting|Stopping) ?/;
const WRITING = 'Writing a longer piece, such as a file';
const SQUEEZE = [1, 0.5, 0.28];
// A model on this PC that only knows thinking on and off can lose itself in it. After this many
// characters without a word of the answer, Cinderpanda asks for the answer.
const THINK_MOST: Partial<Record<Depth, number>> = { none: 5000, simple: 5000, medium: 14_000, high: 45_000 };
const SMALL_ROOM = 12_000; // tokens. Below this, a model gets short instructions

const CHECK = `Before the user sees this answer, check it once. Compare every claim in it with the tool results above. If something important was never confirmed and a tool can confirm it, use the tool now. If the answer holds, reply with the single word CHECKED. If not, write the complete corrected answer, without mentioning this check.`;
// Small models like to repeat the answer and add the word. It must never reach the user.
const PC_STEP = /^Controlling the PC: /;
const atPc = (task: Task) => task.steps.some((s) => s.callId && PC_STEP.test(s.title)) && !task.steps.some((s) => s.callId && s.kind === 'roblox');
const HOLDS = /\s*[*_"'`([]*\bCHECKED\b\W*$/;

// "I will check that now", and then nothing. Only short texts at the start of a task are looked at.
const PROMISES = /\b(I will|I['’]ll|I['’]m going to|I am going to|let me)( now| first| quickly| just)? (check|look|read|search|open|find|scan|measure|analy[sz]e|inspect|examine|investigate|research|gather|start|begin|run|take a look|see what)|\bich (werde|prüfe|schaue|sehe|suche|lese|öffne|überprüfe)\b|(?<!\p{L})(sprawdzę|sprawdzam|poszukam|przeszukam|przejrzę|zajrzę|otworzę|zobaczę|przeanalizuję)(?!\p{L})|\bje vais (vérifier|regarder|chercher|lire|ouvrir|analyser|examiner)|\bvoy a (comprobar|revisar|buscar|leer|abrir|mirar|analizar)|\bvou (verificar|procurar|ler|abrir|olhar|analisar|pesquisar)|\b(controllo|verifico|cerco|apro) (subito|ora)\b|\bik (ga|zal|controleer|kijk|zoek)\b/iu;
// The same about making something: "I'm inserting it and cloning it 100 times".
const BUILDS = /\b(I will|I['’]ll|I['’]m going to|I am going to|let me)( now| first| then| just)? (create|make|add|insert|place|put|build|clone|fix|change|edit|update|write|set up)\b|\bI['’]?( a)?m (now )?(creating|making|adding|inserting|placing|building|cloning|fixing|changing|searching)\b|\bich (erstelle|füge|baue|platziere|lege|setze|klone|ändere|behebe)\b|(?<!\p{L})(szukam|wstawiam|wstawię|tworzę|stworzę|utworzę|klonuję|sklonuję|dodaję|dodam|buduję|zbuduję|zrobię|umieszczam|umieszczę|kładę|położę|postawię|ustawiam|ustawię|zmieniam|zmienię|naprawiam|naprawię|poprawiam|poprawię|zaczynam|zacznę)(?!\p{L})|\bje (vais (créer|ajouter|insérer|placer|construire|corriger|modifier)|crée|place|insère|construis)\b|\b(voy a|vou) (crear|criar|añadir|adicionar|insertar|inserir|colocar|construir|corregir|corrigir|cambiar|mudar)\b|\b(creo|inserisco|aggiungo|posiziono|costruisco|correggo) (subito|ora|adesso)\b|\bik (maak|plaats|bouw|voeg|verander)\b/iu;
const SUMMARY = /summar|sum (it |this |that )?up|tl;?dr|overview|(key|main) points|what('s| is) (it|this|that) about|streszcz|podsum|o czym (jest|to)|zusammenfass|fass .*zusammen|überblick|worum geht|resum|résum|aperçu|riassum|sintesi|samenvat|overzicht|要約|まとめ|概要|요약|总结|總結|概括|摘要/i;
const CLAIMS = new RegExp([
  "\\bI(?:'ve|\u2019ve| have)? (?:(?:just|now|also|successfully) )?(?:changed|updated|edited|saved|created|added|fixed|replaced|removed|renamed|modified|set|inserted|placed|built|made|cloned|put|moved)\\b",
  '(?:zmieniłe|zmieniła|zaktualizowałe|zaktualizowała|dodałe|dodała|naprawiłe|naprawiła|poprawiłe|poprawiła|zapisałe|zapisała|utworzyłe|utworzyła|usunąłe|usunęła|wstawiłe|wstawiła|postawiłe|postawiła|położyłe|położyła|ustawiłe|ustawiła|zbudowałe|zbudowała|stworzyłe|stworzyła|sklonowałe|sklonowała|umieściłe|umieściła|zrobiłe|zrobiła|przeniosłe|przeniosła)m',
  '\\bich habe\\b[^.!?]{0,90}\\b(?:geändert|aktualisiert|gespeichert|hinzugefügt|erstellt|korrigiert|ersetzt|entfernt|angepasst|eingefügt|platziert|gebaut|aufgestellt|behoben)',
  "j['\u2019]ai (?:modifié|changé|ajouté|créé|corrigé|enregistré|remplacé|supprimé|mis à jour|inséré|placé|construit)", '\\bhe (?:cambiado|actualizado|añadido|creado|corregido|guardado|reemplazado|eliminado|modificado|insertado|colocado|construido|puesto)',
  '\\bho (?:cambiato|aggiornato|aggiunto|creato|corretto|salvato|sostituito|rimosso|modificato|inserito|posizionato|costruito|messo)', '\\b(?:alterei|atualizei|adicionei|criei|corrigi|salvei|substituí|removi|mudei|inseri|coloquei|construí)\\b', '\\bik heb\\b[^.!?]{0,90}\\b(?:gewijzigd|aangepast|bijgewerkt|toegevoegd|gemaakt|opgeslagen|vervangen|verwijderd|geplaatst|gebouwd|ingevoegd)',
].join('|'), 'i');

export class Gloss {
  private runs = new Map<string, Run>(); // task id -> active run
  private approvals = new Map<string, { approval: Approval; resolve(d: Decision['choice'] | 'abort'): void }>();
  private grants = new Map<string, Set<string>>(); // conversation id -> permissions, forgotten on exit
  private closing = false;
  private waking = new Waking();
  private perToken = new Map<string, number>(); // characters per token, measured for each model
  private deps: Deps;

  constructor(deps: Deps) { this.deps = deps; }

  // ---- commands from the interface ----

  start(conversationId: string, { text, images, files, docs, docText, depth, work, auto, replaces }: UserInput, providerId: string, model: string): Promise<void> {
    this.requireIdle(conversationId);
    this.requireProvider(providerId);
    const { store, emit } = this.deps;
    const now = Math.max(Date.now(), store.lastTime(conversationId) + 2);
    const user: Message = { id: randomUUID(), conversationId, role: 'user', content: text, images, files, docs, createdAt: now };
    const message: Message = { id: randomUUID(), conversationId, role: 'assistant', content: '', createdAt: now + 1 };
    const task: Task = {
      id: randomUUID(), conversationId, messageId: message.id, provider: providerId, model, depth: depth ?? 'medium', work, auto,
      state: 'THINKING', startedAt: Date.now(), steps: [],
      notes: newNotes(text || [...files ?? [], ...docs ?? []].map((f) => f.name).join(', ') || 'Look at the attached pictures.'),
    };
    this.closeDanglingCalls(conversationId);
    const before = store.getMessages(conversationId);
    const from = replaces ? before.findIndex((m) => m.id === replaces && m.role === 'user') : before.length;
    if (from < 0) throw new Error('This message is not in the chat any more.');
    const last = before.slice(0, from).findLast((m) => m.task)?.task;
    store.addTurn(user, message, task, replaces);
    if (replaces) emit({ type: 'replaced', conversationId, ids: before.slice(from).map((m) => m.id) });
    store.addTranscript(conversationId, task.id, { role: 'user', content: [text, ...(files ?? []).map((f) => `[Text the user attached: "${f.name}"]\n"""\n${f.text}\n"""`), docText].filter(Boolean).join('\n\n'), images });
    // "Go on" in a new message has to find where the last task got stuck, also after a restart.
    const stuck = last?.notes && last.steps.some((s) => s.callId) && (last.state !== 'COMPLETED' || last.unfinished || last.plan?.some((p) => p.state !== 'done'));
    if (stuck) store.addTranscript(conversationId, task.id, { role: 'user', content: note(`The task before this message did not get to its end. If the user wants to go on with it, start from here and don't begin again. If they ask for something else, leave it alone.\n\n${clip(stateText({ ...last, notes: { ...last.notes!, of: 0 } }), 2500)}`) });
    this.tellAside(conversationId, task);
    store.touchConversation(conversationId, providerId, model);
    message.task = task;
    emit({ type: 'message', message: replaces ? store.getMessages(conversationId).find((m) => m.id === user.id)! : user });
    emit({ type: 'message', message });
    emit({ type: 'conversations' });
    return this.run(task, message);
  }

  // Going back in a chat takes nothing back that was done on this PC. So the model hears about it, once.
  private tellAside(conversationId: string, task: Task) {
    const { store } = this.deps;
    const shown = store.getMessages(conversationId).flatMap((m) => m.task ?? []);
    const known = new Set(shown.flatMap((t) => [t.id, ...(t.notes?.aside ?? [])]));
    const aside = store.getMessages(conversationId, true).flatMap((m) => (m.task && !known.has(m.task.id) && changedBy(m.task).length ? m.task : []));
    if (!aside.length) return;
    task.notes!.aside = aside.map((t) => t.id);
    store.saveTask(task);
    store.addTranscript(conversationId, task.id, { role: 'user', content: note(asideText(aside.flatMap(changedBy))) });
  }

  // Shows another version of a question, with all that followed it.
  showVersion(messageId: string): Message[] {
    const { store } = this.deps;
    const id = store.getMessage(messageId)?.conversationId;
    if (!id) throw new Error('This message is not in the chat any more.');
    this.requireIdle(id);
    store.chooseVersion(messageId);
    return store.getMessages(id);
  }

  // Continues a stopped task inside the same assistant message.
  resume(taskId: string, target?: Target, depth?: Depth): Promise<void> {
    const task = this.deps.store.getTask(taskId);
    if (!task || !isFinal(task.state) || (task.state === 'COMPLETED' && !task.unfinished)) throw new Error('This task cannot be resumed.');
    this.requireIdle(task.conversationId);
    const message = this.deps.store.getMessage(task.messageId)!;
    const last = this.deps.store.getMessages(task.conversationId).at(-1);
    if (last?.id !== message.id) throw new Error('Only the latest task can be resumed.');
    this.closeDanglingCalls(task.conversationId);
    task.error = undefined;
    task.unfinished = undefined;
    const asked = this.deps.store.getMessages(task.conversationId).filter((m) => m.role === 'user').at(-1);
    task.notes ??= newNotes(asked?.content ?? '');
    for (const s of task.steps) if (s.callId && (s.status === 'unknown' || (s.status === 'cancelled' && s.output !== undefined))) noteFound(task.notes, [], [`${s.title}: was interrupted and may have partly finished. Check before doing it again`]);
    if (task.steps.some((s) => s.callId)) this.deps.store.addTranscript(task.conversationId, task.id, { role: 'user', content: note(`This task stopped and the user chose to continue it. Go on from here. Don't start over.\n\n${stateText({ ...task, notes: { ...task.notes, of: 0 } })}`) });
    // The clock goes on from the time already worked, without the pause in between.
    task.startedAt = Date.now() - Math.max(0, (task.finishedAt ?? task.startedAt) - task.startedAt);
    task.finishedAt = undefined;
    if (depth) Object.assign(task, { depth, auto: undefined, work: undefined });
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

  chats(): string[] { return [...new Set([...this.runs.values()].map((r) => r.task.conversationId))]; }
  cancelAll() { for (const run of this.runs.values()) run.abort.abort(); }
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
    const run: Run = { task, message, abort: new AbortController(), next, tools: [], told: new Set(), startedAt: Date.now(), waitedBefore: task.waited ?? 0, tokens: 0, used: 0, work: depthOf(task), cut: {}, squeeze: 0, room: LIMITS.resultChars, seen: new Map(), changes: 0, failing: { tool: '', n: 0 } };
    this.recallRequests(run);
    this.runs.set(task.id, run);
    this.deps.changed?.();
    try {
      const answer = await this.loop(run);
      this.verifyComplete(run, answer);
      message.content = this.lift(run, answer);
      task.unfinished = run.limit; // an answer at a limit is not the same as being done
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
    let nudged = 0; // how often it ended without a word
    let lastCall = '';
    let repeats = 0;
    let together = 0; // steps the user did themselves, which don't use up the limit
    let ending = 0; // replies since a limit was reached
    let limit: string | undefined;
    let promised = false;
    let looks = 0; // how often a small model was shown what is done in Studio and what was asked
    let lookedAt = -1; // how many changes there were then
    let whole = false; // it was already asked to do what it only announced
    let unproven = false; // it was already asked to do what it only reported
    let draft: string | undefined; // a finished answer that is being checked
    let draftTurn: TurnResult | undefined;
    let checked = false;
    let before = ''; // the answer before it was checked

    for (let round = 1; ; round++) {
      await this.applySwitch(run);
      let { work } = await this.fit(run);
      // More steps than a simple request needs: it wasn't one.
      if (round > roundsFor(work, this.deps.limits()) && await this.raise(run)) work = (await this.fit(run)).work;
      const budget = roundsFor(work, this.deps.limits());
      Object.assign(task.notes!, { rounds: Math.min(round - 1, budget), of: budget });
      const reached = limit ?? this.reachedLimit(run, round);
      if (reached && !limit) {
        limit = run.limit = reached;
        this.step(run, 'note', 'Reached the limit for this task', 'ok', { output: `${reached} Cinderpanda asked for the best answer with what is known. What was done is saved, so Continue goes on from here.` });
        this.systemNote(run, `You have reached the limit for this task: ${reached} Don't use any more tools. Give the user the best final answer you can from what you know, and say plainly what is done, what is unfinished and what was not checked. Never call it finished if it isn't.\n\n${stateText(task)}`);
      }
      if (limit && ++ending > LIMITS.ending) throw new Error(`Stopped without a final answer. ${limit} Choose Continue to give it more.`);
      const news = draft === undefined && !partial ? this.deps.jobs?.(task.conversationId) : undefined;
      if (news) this.systemNote(run, news);
      const turn = await this.askModel(run, round, partial, draft);
      if (turn === 'again') { round--; continue; } // another model, or a smaller request. Costs no round
      if (turn.unfinished) run.limit = turn.unfinished;
      if (limit && turn.toolCalls.length) { this.systemNote(run, 'No more tools. Write the final answer as plain text now.'); continue; }

      if (draft !== undefined) {
        const answer = draft;
        draft = undefined;
        const said = turn.text.trim();
        if (!turn.toolCalls.length) {
          // A short remark instead of a complete answer must not replace the answer.
          const kept = !said || turn.malformed || turn.finish === 'length' || HOLDS.test(said) || (/^\W*CHECKED\b/i.test(said) && said.length < 200);
          const final = kept ? answer : said.length < answer.length * 0.3 ? `${answer}\n\n${said}` : said;
          this.remember(run, kept ? draftTurn! : turn, this.lift(run, final));
          return final;
        }
        this.remember(run, draftTurn!, draftTurn!.text);
        this.systemNote(run, CHECK);
      }

      if (turn.malformed) {
        if (++malformed > LIMITS.malformed) throw new Error('The model kept sending tool requests Cinderpanda could not read.');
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
          } else this.progress(run, text);
        }
        // Ids are assigned here, so a provider can never make two requests look like one.
        const calls = turn.toolCalls.map((c) => ({ ...c, id: randomUUID() }));
        this.remember(run, turn, turn.text, calls);
        for (const call of calls) {
          const same = signature(call);
          repeats = same === lastCall ? repeats + 1 : 1;
          lastCall = same;
          if (repeats > LIMITS.repeats + 1) throw new Error('The model kept repeating the same action, so Cinderpanda stopped it.');
          const { text: content, images } = await this.runCall(run, call, repeats > LIMITS.repeats);
          store.addTranscript(task.conversationId, task.id, { role: 'tool', callId: call.id, name: call.name, content, images });
        }
        if (run.failing.n === LIMITS.failing) await this.raise(run);
        const helped = task.steps.at(-1)?.status === 'ok' && turn.toolCalls.every((c) => run.tools.find((t) => t.name === c.name)?.withUser);
        if (helped && ++together <= 40) round--;
        else this.lookBack(run, round, budget);
        continue;
      }

      if (turn.finish === 'length') {
        if (++continuations > LIMITS.continuations) throw new Error('The answer was cut off too many times.');
        partial += turn.text;
        this.remember(run, turn, turn.text);
        this.systemNote(run, 'Your message was cut off by a length limit. Continue exactly where it stopped, without repeating anything.');
        continue;
      }

      // Small models sometimes report a change they never made. What really ran decides, not what they say.
      if (!limit && !unproven && !partial && this.claimsTooMuch(run, turn.text)) {
        unproven = true;
        this.step(run, 'note', 'Asked the model to really do what it reported', 'ok');
        this.remember(run, turn, turn.text);
        this.systemNote(run, `You say that something was changed, but in this task no tool has changed anything, so it is not done. ${task.steps.some((s) => s.kind === 'roblox') ? 'Do the next step now with the right roblox_ tool: insert the asset, build with Luau, or write the script' : task.steps.some((s) => s.callId && /^Looking at /.test(s.title)) && run.tools.some((t) => t.name === 'control_pc') ? 'Do it now with control_pc, all steps in one plan' : run.tools.some((t) => t.name === 'change_document') ? 'Do it now with the right tool for this kind of file' : run.tools.some((t) => t.name === 'edit_file') ? 'Do it now with edit_file or write_file' : 'Do it now with the right tool'}, then answer again. If nothing had to be changed, say so plainly.`);
        continue;
      }
      if (!limit && !promised && !partial && this.onlyPromises(run, turn.text)) {
        promised = true;
        this.step(run, 'note', 'Asked the model to really do what it announced', 'ok');
        this.remember(run, turn, turn.text);
        this.systemNote(run, `You only said what you are going to do, and ended there. Nothing was done yet. Use the right tool now, then give the user the result. If no tool is needed, give the complete answer now.`);
        continue;
      }
      const owed = !limit && !partial ? run.tools.map((t) => t.owes?.()).find(Boolean) : undefined;
      if (owed) {
        this.step(run, 'note', owed.step, 'ok');
        this.remember(run, turn, turn.text);
        this.systemNote(run, owed.note);
        continue;
      }
      if (!limit && !whole && !partial && !run.used && this.onlyBeginning(run)) {
        whole = true;
        this.step(run, 'note', 'Asked the model to read the whole document', 'ok');
        this.remember(run, turn, turn.text);
        this.systemNote(run, 'You saw only the beginning of the attached document, so that is not a summary of it. Call summarize_document with its path now, then answer from the notes. If the user asked about something else, just give your answer again.');
        continue;
      }
      let answer = (partial + turn.text).trim();
      // Work in Studio takes several steps, and small models like to stop after one and tell the rest.
      // So they see what was asked next to what really ran, until that changes nothing any more.
      if (!limit && !partial && answer && looks < (atPc(task) ? 2 : 4) && lookedAt !== run.changes && this.halfBuilt(run)) {
        looks++; lookedAt = run.changes; checked = true;
        before = answer.replace(HOLDS, '') || before;
        const pc = atPc(task);
        const done = pc ? task.steps.filter((x) => PC_STEP.test(x.title)).flatMap((x) => (x.output ?? '').split('\n').filter((l) => /^\d+\. done: /.test(l)).map((l) => `- ${l.replace(/^\d+\. done: /, '')}`)) : task.steps.filter((x) => x.kind === 'roblox' && x.callId && x.status === 'ok' && STUDIO_CHANGES.test(x.title)).map((x) => `- ${x.title}`);
        this.remember(run, turn, turn.text);
        this.systemNote(run, `The user asked: "${clip(task.notes?.goal ?? '', 600)}"\nWhat really ${pc ? 'was done on the PC' : 'changed in Studio'}: ${done.length ? `\n${done.slice(-(pc ? 16 : 8)).join('\n')}` : 'nothing yet'}\n${pc ? 'What is not in this list did not happen, also if you said so.\n' : ''}Is every part of the request there now? If something is missing, do the next step right now with a tool. Don't announce it and don't ask whether you should. If all of it is done, or only the user can decide how to go on, reply with the single word CHECKED.`);
        continue;
      }
      if (unproven && this.claimsTooMuch(run, answer)) this.step(run, 'note', 'Careful: nothing was changed in this task, whatever the answer says', 'failed');
      if (checked) answer = answer.replace(HOLDS, '') || (HOLDS.test(answer) ? before : '');
      if (!answer) {
        // It often thought the answer and then forgot to write it, so it is asked again without thinking.
        if (++nudged > 2) throw new Error('The model finished without giving an answer.');
        run.calm = true;
        this.systemNote(run, `You ended without writing anything. ${run.changes ? 'Tell the user in one to three sentences what was done and what the result is' : run.used && /[?？]\s*$/.test(task.notes?.goal ?? '') ? 'You looked, so answer the question of the user now. Change nothing' : run.used ? 'So far you only looked, nothing was changed. If the user asked for something to be done, do it now with the right tool. If they only wanted to know something, give the answer' : 'Give the user your final answer now'}, in the language of the user.`);
        continue;
      }
      // The two highest modes look at their own answer once more, if tools were needed to get there.
      if (!checked && !limit && !partial && run.used >= 2 && atLeast(depthOf(task), 'ultra') && this.requireProvider(task.provider).kind !== 'relay') {
        checked = true;
        draft = before = answer;
        draftTurn = turn;
        continue;
      }
      this.remember(run, turn, partial ? turn.text : this.lift(run, checked ? answer : turn.text));
      return answer;
    }
  }

  // A summary was asked for, and the model wrote it from the few pages that came with the message.
  private onlyBeginning(run: Run): boolean {
    if (!run.tools.some((t) => t.name === 'summarize_document') || this.requireProvider(run.task.provider).kind === 'relay') return false;
    const said = this.deps.store.getTranscript(run.task.conversationId).map((e) => e.entry).filter(isRequest).map((e) => e.content);
    const typed = ownWords(said.at(-1) ?? '').trim();
    return said.some(isCut) && (!typed || SUMMARY.test(typed)); // a document without a word is asking for that too
  }

  private onlyPromises(run: Run, text: string): boolean {
    const said = text.trim();
    if (run.used) return false;
    return run.tools.length > 0 && said.length < 400 && !said.includes('?') && !said.includes('```') && (BUILDS.test(said) || PROMISES.test(said)) && this.requireProvider(run.task.provider).kind !== 'relay';
  }

  private halfBuilt(run: Run): boolean {
    const { task } = run;
    if (!run.tools.length || this.requireProvider(task.provider).kind !== 'local' || !(atPc(task) || task.steps.some((s) => s.kind === 'roblox' && s.callId))) return false;
    if (task.steps.some((s) => s.status === 'denied' || s.status === 'blocked')) return false; // the user said no
    return run.changes > 0 || !/[?？]\s*$/.test(task.notes?.goal ?? ''); // a question needs no change
  }

  private claimsTooMuch(run: Run, text: string): boolean {
    const { task } = run;
    // In Studio only a step that changes the place counts, whatever else ran. Looking for an asset and
    // then stopping is half of the work, however it is worded.
    const studio = task.steps.filter((s) => s.kind === 'roblox' && s.callId);
    if (run.tools.length && studio.length && this.requireProvider(task.provider).kind !== 'relay') {
      return !studio.some((s) => s.status === 'ok' && STUDIO_CHANGES.test(s.title)) && !text.includes('?') && !text.includes('```') && (CLAIMS.test(text) || /^Searching the Creator Store/.test(studio.at(-1)!.title));
    }
    if (!run.tools.length || run.changes || task.steps.some((s) => s.status === 'ok' && /^(Creating|Replacing|Editing) /.test(s.title)) || this.requireProvider(task.provider).kind === 'relay') return false;
    // Looking at a window and then telling what was done in it.
    if (task.steps.some((s) => s.callId && s.status === 'ok' && /^Looking at (?!the page)/.test(s.title)) && run.tools.some((t) => t.name === 'control_pc') && CLAIMS.test(text)) return true;
    // Code in the answer itself is something to show for it. And it has to be about files at all.
    return !text.includes('```') && CLAIMS.test(text) && (/\w\.[a-z][a-z0-9]{0,5}\b/i.test(text) || !!this.deps.files?.(task.conversationId, 1e6));
  }

  private lift(run: Run, answer: string) { return this.deps.lift?.(run.task.conversationId, answer) ?? answer; }

  private remember(run: Run, turn: TurnResult, content: string, toolCalls?: ToolCall[]) {
    const { task } = run;
    this.deps.store.addTranscript(task.conversationId, task.id, { role: 'assistant', content, toolCalls, native: turn.native === undefined ? undefined : { by: `${task.provider}/${task.model}`, data: turn.native } });
  }

  // Every task ends at some point, also in Max. Returns the reason in plain words.
  private reachedLimit(run: Run, round: number): string | undefined {
    const { task } = run;
    const { maxMinutes, cloudTokens } = this.deps.limits();
    const depth = run.work;
    const rounds = roundsFor(depth, this.deps.limits());
    if (round > rounds) return `It used all ${rounds} rounds of the mode ${DEPTH[depthOf(task)].label}.`;
    const minutes = (Date.now() - run.startedAt - ((task.waited ?? 0) - run.waitedBefore)) / 60_000;
    if (depth === 'max' && minutes > maxMinutes) return `It worked for ${maxMinutes} minutes, the time set for Max.`;
    if (run.tokens > cloudTokens * 1000) return `It used more than ${cloudTokens},000 tokens with a cloud provider.`;
    return undefined;
  }

  // A model that can't think has only No Think, which says nothing about how thorough the user
  // wants Cinderpanda to be. It works with the usual care and the usual number of steps.
  private async fit(run: Run) {
    const { task } = run;
    const provider = this.requireProvider(task.provider);
    const efforts = await provider.effortsOf?.(task.model) ?? [];
    const depth = depthOf(task);
    run.work = task.work ?? (depth === 'none' && !efforts.length ? 'medium' : depth);
    return { work: run.work, efforts };
  }

  // Moves a task up when it turns out to be harder than it looked. Only where Cinderpanda chose the mode.
  private async raise(run: Run): Promise<boolean> {
    const { task } = run;
    const next: Depth | undefined = !task.auto ? undefined : atLeast(run.work, 'high') ? undefined : atLeast(run.work, 'medium') ? 'high' : 'medium';
    if (!next) return false;
    task.work = next;
    task.depth = fitDepth(next, (await this.fit(run)).efforts);
    this.step(run, 'note', `This is harder than it looked. Now working in the mode ${DEPTH[next].label}`, 'ok');
    this.deps.store.saveTask(task);
    return true;
  }

  // Now and then, Cinderpanda reminds the model of the goal, of what is done and of what is left to spend.
  // The reminder is written from what really happened, so it costs no extra request.
  private lookBack(run: Run, round: number, budget: number) {
    const { task, failing } = run;
    const left = budget - round;
    Object.assign(task.notes!, { rounds: round, of: budget });
    const little = reserve(budget);
    if (left === little) {
      this.step(run, 'note', `Almost at the limit: ${round} of ${budget} replies used`, 'ok');
      this.systemNote(run, `Only ${left} replies are left for this task. Look at what you have, then take the simplest way that still leads to the goal. Don't start over and don't open new questions. Keep the last reply for your answer.\n\n${stateText(task)}`);
    } else if (round % pace(budget) === 0 && left > little + 1) {
      this.step(run, 'note', `Looked at the progress: ${round} of ${budget} replies used`, 'ok');
      this.systemNote(run, `Progress check. Keep to the request below. If you already know enough, answer now: more replies are allowed, not wanted. Otherwise take the shortest way to what is missing, and name the facts you will need later with ${PLAN_TOOL}.\n\n${stateText(task)}`);
    } else if (failing.n === LIMITS.failing) {
      this.systemNote(run, `${failing.tool} failed ${failing.n} times in a row. Stop trying variations. Say to yourself why it fails, then choose a different and simpler way, or tell the user what is in the way.`);
    }
    this.deps.store.saveTask(task);
  }

  // After a pause, what was already asked in this task still counts as asked.
  private recallRequests(run: Run) {
    const asked = new Map<string, string>();
    for (const { taskId, entry: e } of this.deps.store.getTranscript(run.task.conversationId)) {
      if (taskId !== run.task.id) continue;
      if (e.role === 'assistant') for (const c of e.toolCalls ?? []) asked.set(c.id, signature(c));
      const of = e.role === 'tool' && asked.get(e.callId);
      if (of) this.keepResult(run, of, (e as { content: string }).content);
    }
  }
  private keepResult(run: Run, of: string, result: string) {
    const before = run.seen.get(of);
    run.seen.set(of, { result, changes: run.changes, same: before && before.result === result && before.changes === run.changes ? before.same + 1 : 1 });
  }

  private progress(run: Run, text: string) { this.step(run, 'note', firstLine(text), 'ok', text.includes('\n') || text.length > 140 ? { output: text } : {}); }

  private async applySwitch(run: Run) {
    const { task, next } = run;
    run.next = undefined;
    if (!next || (next.provider === task.provider && next.model === task.model)) return;
    const { store, modelName } = this.deps;
    const { kind } = this.requireProvider(next.provider);
    const cloud = kind === 'cloud';
    const before = modelName(task);
    const results = store.getTranscript(task.conversationId).filter((e) => e.entry.role === 'tool').length;
    Object.assign(task, { provider: next.provider, model: next.model });
    store.saveTask(task);
    store.touchConversation(task.conversationId, next.provider, next.model);
    run.told.clear();
    run.cut = {}; // the next model may have more room
    run.squeeze = 0;
    // The mode is fitted anew, because the next model may know other levels.
    const wanted = task.work ?? depthOf(task);
    const efforts = await this.requireProvider(next.provider).effortsOf?.(next.model) ?? [];
    task.depth = task.auto ? fitAuto(wanted, efforts) : fitDepth(depthOf(task), efforts);
    store.saveTask(task);
    this.step(run, 'model', `${modelName(next)} took over from ${before}`, 'ok', {
      output: `Handed over: the whole conversation${results ? `, including ${results} tool ${results === 1 ? 'result' : 'results'}` : ''}. Finished steps are not repeated.${cloud ? ' From here on, this chat is sent to that provider.' : kind === 'website' ? ' From here on, this chat is sent to that website.' : ''}`,
    });
    this.systemNote(run, `You are now ${modelName(next)}, and you continue this task from ${before}. Everything above already happened. Carry on from there and do not repeat finished steps.`);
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
      const found = shown.read.filter((r) => pictures.some((p) => p.id === r.image.id)).map((r) => `${r.image.name}:\n${r.image.temp ? '(not kept here, because screenshots are deleted after use)' : r.text || '(no text found)'}`).join('\n\n');
      this.endStep(run, step, 'ok', sight === 'see' ? { title: `${name} got the ${what}`, output: 'The model can see pictures, so it got the real thing, not a description.' }
        : sight === 'hand' ? { title: `Read the text in the ${what}`, output: `The message for ${name} carries this text, read on this PC. ${name} sees the ${what} only if you attach it on the website.\n\n${found}` }
        : { title: `${name} only got the text in the ${what}`, output: `${name} can't see pictures. It got this text, read on this PC, and nothing about how the ${what} looks:\n\n${found}` });
      return shown.entries;
    } catch (err) { this.endStep(run, step, 'failed', { output: errorText(err) }); throw err; }
  }

  private async askModel(run: Run, round: number, partial: string, draft?: string): Promise<TurnResult | 'again'> {
    const { store, emit, modelName } = this.deps;
    const { task } = run;
    const provider = this.requireProvider(task.provider);
    const turnAbort = run.turn = new AbortController();
    const signal = AbortSignal.any([run.abort.signal, turnAbort.signal]);
    this.setState(run, 'THINKING');
    let step: Step | undefined;
    let meter: ReturnType<NonNullable<Deps['meter']>['start']> | undefined;
    let heard = () => {}; // called as soon as the model says anything
    const name = modelName(task);
    const target = `${task.provider}/${task.model}`;
    const depth = depthOf(task);
    let wrote = false;
    // While an answer is being checked, the user can already read it.
    const onText = throttle((text: string) => emit({ type: 'draft', taskId: task.id, text: draft ?? partial + text }));
    if (draft !== undefined) emit({ type: 'draft', taskId: task.id, text: draft });
    try {
      const stored = store.getTranscript(task.conversationId);
      const caps = await provider.capsOf(task.model);
      let entries: Entry[] = await this.showPictures(run, stored, caps.vision ? 'see' : provider.picturesByHand ? 'hand' : 'text', name);
      signal.throwIfAborted();
      const { efforts, work } = await this.fit(run);
      const applied = run.calm && efforts.includes('none') ? { effort: 'none' as const, how: 'exact' as const } : applyDepth(depth, efforts);
      const why = explainDepth(depth, efforts, name);
      const last = stored.at(-1)?.entry;
      // Says only what is really going on: what the model is being asked to do in this round.
      const title = draft !== undefined ? 'Checking the answer' : last?.role === 'tool' ? 'Going through the results' : applied.effort === 'none' || !(applied.effort || caps.thinking) ? 'Answering' : 'Thinking';
      const reasoning = (provider.kind === 'website' || !!this.deps.reasoning?.()) && !!await provider.showsReasoning?.(task.model) && applied.effort !== 'none';
      if (provider.kind !== 'relay') step = this.step(run, 'thinking', title, 'running', { note: [`Mode: ${DEPTH[depth].label}.`, applied.effort && `Sent to the model: thinking ${EFFORT_LABEL[applied.effort]}.`, why].filter(Boolean).join(' ') });
      if (applied.how === 'nearest' || applied.how === 'always') this.tell(run, `depth:${depth}`, `${name} has no level for ${DEPTH[depth].label}`, why);
      const perToken = this.perToken.get(target) ?? 3;
      const whole = provider.contextChars(0, task.model, perToken);
      const lean = provider.kind === 'local' || whole / perToken < SMALL_ROOM;
      run.room = Math.round(Math.min(LIMITS.resultChars, Math.max(1500, whole * SQUEEZE[run.squeeze] * 0.3)));
      const set = await this.deps.toolset(task.conversationId, stored.map((e) => e.entry), work, !caps.vision ? 'text' : provider.kind === 'cloud' || provider.kind === 'website' ? 'cloud' : 'here', task.id, lean);
      const others = store.modelsOf(task.conversationId).filter((m) => m.provider !== task.provider || m.model !== task.model).map((m) => modelName(m)).filter((n) => n !== name);
      if (others.length) set.notes.push(`Earlier in this chat other models answered: ${others.join(', ')}. You are not one of them. What an earlier reply said about its own model is out of date: if asked, you run on ${name}.`);
      signal.throwIfAborted();
      // Small models choose worse from longer lists, so this comes only where it helps.
      run.tools = atLeast(work, lean ? 'high' : 'medium') || run.used >= 3 ? [...set.tools, planTool((items, found, failed) => { task.plan = items; noteFound(task.notes!, found, failed); this.deps.store.saveTask(task); this.emitTask(run); })] : [...set.tools];
      if (!caps.tools && run.tools.length) {
        run.tools = [];
        entries = withoutTools(this.deps.fuller?.(task.conversationId, entries, run.room * 1.5) ?? entries);
        const files = this.deps.files?.(task.conversationId, run.room * 2);
        if (files) set.notes.push(files);
        set.notes.push('You have no tools with the current model. If the request needs the PC, files, programs or Roblox Studio, say so and tell the user to switch to a model that can use tools.');
        if (provider.kind !== 'website') this.tell(run, 'no-tools', `${name} can't use tools`, 'It can answer from the conversation, but it can\'t look at this PC, change files or use Roblox Studio. Switch this task to another model for that.');
      }
      const system = this.deps.systemPrompt(provider, { ...task, depth: work }, set.notes, lean);
      const skills = set.skills.map(({ name, text }) => ({ name, text }));
      const specs = () => run.tools.map((t) => slim(t, lean));
      const overhead = () => system.length + JSON.stringify(skills).length + JSON.stringify(specs()).length;
      if (draft !== undefined) entries = [...entries, { seq: 1e9, entry: { role: 'assistant', content: draft } }, { seq: 1e9 + 1, entry: { role: 'user', content: `[Automatic note from Cinderpanda, not the user] ${CHECK}` } }];
      if (set.hint && draft === undefined && run.tools.length && last?.role === 'user' && !last.content.startsWith(note(''))) entries = [...entries, { seq: 1e9, entry: { role: 'user', content: note(set.hint) } }];
      const fitted = () => fitContext(entries, Math.max(2000, provider.contextChars(overhead(), task.model, perToken) - whole * (1 - SQUEEZE[run.squeeze])), run.cut, () => stateText({ ...task, notes: { ...task.notes!, of: 0 } }));
      let messages = fitted();
      if (messages !== entries && run.tools.length) {
        run.tools.push(recallTool(stored.slice(0, -1))); // what was cut can still be looked up
        messages = fitted();
      }
      if (run.cut.from !== undefined || run.cut.skipTo !== undefined || run.cut.shortBefore !== undefined) this.tell(run, 'trimmed', `Shortened older parts to fit ${name}`, 'This chat is longer than the model can take in at once. Older tool results or messages were shortened in the copy it gets. Nothing was deleted from the chat, and the model can search all of it.');
      if (provider.kind === 'local') meter = this.deps.meter?.start(task, (await provider.status()).label);
      const stopWatch = this.waking.watch({ provider, model: task.model, target, name, tell: (said) => { if (step?.kind === 'thinking') { step.title = said ?? title; this.emitTask(run); } } });
      heard = () => { stopWatch(); heard = () => {}; if (step?.kind === 'thinking' && step.title !== title && step.title !== WRITING) { step.title = title; this.emitTask(run); } };
      const turn = await provider.turn({
        taskId: task.id, conversationId: task.conversationId, model: task.model, round, system, skills, messages,
        tools: specs(), effort: applied.effort, reasoning, tight: run.squeeze > 0,
      }, {
        signal,
        onText: (text) => { if (signal.aborted) return; heard(); wrote ||= !!text.trim(); onText.call(text); },
        onThinking: (chars) => {
          heard();
          if (!wrote && !run.calm && provider.kind === 'local' && applied.effort !== 'none' && efforts.includes('none') && chars > (THINK_MOST[work] ?? Infinity)) { run.calm = true; turnAbort.abort(); }
        },
        onQuiet: () => { heard(); if (step?.kind === 'thinking' && step.title !== WRITING) { step.title = WRITING; this.emitTask(run); } },
        onTokens: (n) => { heard(); meter?.tokens(n); },
        onReasoning: (text) => { if (step && reasoning) { step.reasoning = clip(redact(text), provider.kind === 'website' ? LIMITS.thinkingChars : LIMITS.storedChars); this.emitTask(run); } },
        onProgress: (text) => this.progress(run, text),
        onNotice: (key, title, detail) => this.tell(run, key, title, detail),
        onRelay: (relay) => {
          step = this.step(run, 'relay', `Waiting for you to relay to ${relay.siteName}`, 'waiting');
          this.setState(run, 'WAITING_RELAY');
          emit({ type: 'relay', relay: { ...relay, stepId: step.id } });
        },
        onHold: (person) => {
          const since = Date.now();
          const hold = this.step(run, 'relay', person ? `Waiting for you on the website ${name}` : `Waiting for you to sign in to ${name}`, 'waiting');
          this.setState(run, 'WAITING_RELAY');
          emit({ type: 'site-wait', wait: { taskId: task.id, conversationId: task.conversationId, site: task.model, name, person } });
          return (went) => {
            this.endStep(run, hold, went ? 'ok' : 'cancelled', went ? { title: person ? `You took care of it on ${name}` : `You are signed in to ${name}` } : {});
            task.waited = (task.waited ?? 0) + Date.now() - since;
            emit({ type: 'site-go', taskId: task.id });
            if (went) this.setState(run, 'THINKING');
          };
        },
      });
      heard();
      this.waking.answered(target);
      signal.throwIfAborted();
      run.calm = false;
      if (turn.served && provider.kind === 'cloud' && !sameModel(task.model, turn.served)) this.tell(run, `served:${turn.served}`, `The provider answered with ${turn.served}`, `Cinderpanda asked for ${task.model}. Which model really answers is decided by the provider.`);
      if (turn.usage) {
        const { input, output } = turn.usage;
        // How long a token is differs between models and languages, so it is measured.
        const ratio = (overhead() + JSON.stringify(messages.map((m) => ({ ...m.entry, native: undefined, images: undefined }))).length) / (input || 1);
        if (input > 300 && ratio > 1.2 && ratio < 6 && !messages.some((m) => m.entry.role === 'user' && m.entry.pictures?.length)) this.perToken.set(target, Math.min(4.2, ratio * 0.95));
        task.usage = { input: (task.usage?.input ?? 0) + input, output: (task.usage?.output ?? 0) + output };
        meter?.stop(turn.usage);
        if (provider.kind === 'cloud') run.tokens += input + output;
      }
      if (step) this.endStep(run, step, 'ok', step.kind === 'relay' ? { title: 'Got a reply through relay' } : {});
      return turn;
    } catch (err) {
      heard();
      if (!signal.aborted) this.waking.failed(target);
      if (step) this.endStep(run, step, signal.aborted ? 'cancelled' : 'failed');
      if (run.next && !run.abort.signal.aborted) return 'again'; // also when the old model failed just then
      if (run.calm && turnAbort.signal.aborted && !run.abort.signal.aborted) { this.tell(run, 'calm', `${name} thought for very long, so Cinderpanda asked for the answer`, 'It had not begun to answer yet. Choose a higher thinking mode if it should think longer.'); return 'again'; }
      const { tooBig, heavy } = err as { tooBig?: boolean; heavy?: boolean };
      if ((tooBig || err instanceof TooMuch) && !run.abort.signal.aborted && run.squeeze < (heavy ? 1 : SQUEEZE.length - 1)) {
        run.squeeze++;
        run.cut = {};
        this.step(run, 'note', `Trying again with a smaller request for ${name}`, 'ok', { output: `${errorText(err)}\n\nCinderpanda shortens older parts and keeps what the task needs. Nothing is deleted from the chat.` });
        return 'again';
      }
      throw err;
    } finally {
      run.turn = undefined;
      heard();
      meter?.stop();
      onText.cancel();
      emit({ type: 'draft', taskId: task.id, text: draft ?? partial });
      if (step?.kind === 'relay') task.waited = (task.waited ?? 0) + Date.now() - step.startedAt;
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
      if (!tool) throw new ToolError(`There is no tool called "${call.name}".${run.tools.some((t) => t.name === 'use_skill' && t.params.name?.description.split(/[ ,]+/).includes(call.name)) ? ` It is a skill: load it with use_skill first, and its tools come with it.` : ''} Available: ${run.tools.map((t) => t.name).join(', ')}.`);
      args = validateArgs(tool, call.args);
      if (repeated) throw new ToolError('You already ran this exact request several times. Use the earlier result or try something else.');
      const before = tool.name === PLAN_TOOL ? undefined : run.seen.get(signature(call));
      if (before && before.same >= LIMITS.same && before.changes === run.changes) throw new ToolError(`You already did exactly this ${before.same} times in this task, nothing changed in between, and the result stayed the same. Use it, or take a different way. It was:\n${clip(before.result, 1500)}`);
      plan = await tool.plan(args, signal);
      signal.throwIfAborted();
    } catch (err) {
      signal.throwIfAborted();
      const why = errorText(err);
      noteStep(run.task.notes!, this.step(run, tool?.kind ?? 'system', `Rejected a request: ${call.name}`, 'failed', { callId: call.id, input: JSON.stringify(call.args, null, 2), output: why }));
      this.failed(run, call.name);
      return { text: `Error: ${why}` };
    }

    if (tool.name === PLAN_TOOL) return { text: String(await plan.run(signal, () => {})) }; // the plan itself is what the user sees

    const { guard, store } = this.deps;
    const memory: Memory = { grant: plan.grant, granted: this.grants.get(run.task.conversationId), script: plan.script };
    const inside = tool.internal || (plan.inside && !plan.ops.length);
    let verdict = inside ? undefined : guard.check(plan.ops, memory);
    const step = this.step(run, tool.kind, plan.title, verdict?.decision === 'ask' ? 'waiting' : verdict?.decision === 'block' ? 'blocked' : 'running', { callId: call.id, doing: tool.doing, input: plan.input });
    const record = (decision: AuditEntry['decision'], outcome: AuditEntry['outcome'], reason = verdict!.reasons.join(' ')) => store.addAudit({
      id: call.id, at: Date.now(), conversationId: run.task.conversationId, taskId: run.task.id, tool: tool.name, title: step.title,
      risk: verdict!.risk, mode: guard.mode, decision, reason, targets: verdict!.targets.map((t) => clip(redact(t), 300)).slice(0, 20), outcome,
    });
    const refuse = (v: Verdict): ToolOutput => {
      record('blocked', 'not-run');
      this.endStep(run, step, 'blocked', { output: ['Cinderpanda did not run this.', ...v.reasons, v.eligible ? 'You can allow it in Settings, Permissions.' : 'This can\'t be approved.', v.instead && `Instead: ${v.instead}`].filter(Boolean).join('\n') });
      noteStep(run.task.notes!, step);
      return { text: refusal(call.id, 'blocked', v) };
    };
    if (verdict?.decision === 'block') return refuse(verdict);
    if (verdict?.decision === 'ask') {
      const choice = await this.askUser(run, step, tool, plan, args, verdict);
      if (choice === 'abort') { record('declined', 'cancelled', 'You stopped the task.'); this.endStep(run, step, 'cancelled'); signal.throwIfAborted(); }
      if (choice === 'deny') { record('declined', 'not-run'); this.endStep(run, step, 'denied'); noteStep(run.task.notes!, step); return { text: refusal(call.id, 'declined', verdict) }; }
      // Settings may have changed while the card was open.
      const now = guard.check(plan.ops, memory);
      if (now.decision === 'block') { verdict = now; return refuse(now); }
      if (!record('approved', 'running')) return { text: 'Error: this request was already handled once.' };
    } else if (verdict && !record('allowed', 'running')) return { text: 'Error: this request was already handled once.' };

    this.setState(run, 'EXECUTING_TOOL');
    const changes = !!plan.changes || (!tool.internal && plan.ops.some((o) => !o.op.endsWith('.read') && !o.op.endsWith('.see')));
    if (changes) { noteChange(run.task.notes!, step.title); store.saveTask(run.task); }
    step.status = 'running';
    store.saveStep(step); // saved before running, so a crash can never hide that it started
    this.emitTask(run);
    try {
      const began = Date.now();
      const raw = await plan.run(signal, (text) => {
        step.output = clip(redact(text), LIMITS.storedChars);
        this.emitTask(run);
      }, this.helper(run, step));
      if (tool.withUser) run.task.waited = (run.task.waited ?? 0) + Date.now() - began;
      signal.throwIfAborted();
      const { text, images, show }: ToolOutput = typeof raw === 'string' ? { text: raw } : raw;
      const result = redact(text);
      if (!tool.internal) run.used++;
      if (changes) run.changes++;
      run.failing = { tool: '', n: 0 };
      store.endAudit(call.id, 'ok');
      this.endStep(run, step, 'ok', { output: clip(result, LIMITS.storedChars), images: images ?? show });
      noteStep(run.task.notes!, step);
      const told = (tool.fit ?? clip)(result, run.room) || '(finished with no output)';
      this.keepResult(run, signature(call), told);
      return { text: told, images };
    } catch (err) {
      // An output, even an empty one, marks that the action had started.
      if (signal.aborted) { store.endAudit(call.id, 'cancelled'); this.endStep(run, step, 'cancelled', { output: step.output ?? '' }); throw err; }
      const why = redact(errorText(err));
      store.endAudit(call.id, 'failed');
      this.endStep(run, step, 'failed', { output: clip(why, LIMITS.storedChars) });
      noteStep(run.task.notes!, step);
      this.failed(run, tool.name);
      const told = clip(`Error: ${why}`, run.room);
      this.keepResult(run, signature(call), told);
      return { text: told };
    }
  }

  // For a tool that needs a text read. If the user changes the model meanwhile, the new one goes on.
  private helper(run: Run, step: Step): Helper | undefined {
    const target = () => run.next ?? run.task;
    const now = () => this.requireProvider(target().provider);
    if (now().kind === 'relay' || now().kind === 'website') return undefined;
    return {
      room: run.room,
      reader: () => {
        const { provider, model } = target();
        const cloud = now().kind === 'cloud';
        return { key: `${provider}/${model}`, room: now().contextChars(0, model, Math.min(3, this.perToken.get(`${provider}/${model}`) ?? 3)), most: cloud ? 48_000 : 16_000, together: cloud ? 3 : 1 };
      },
      enough: () => (now().kind === 'website' ? 'The model was changed to one that can only chat.' : now().kind === 'relay' ? 'The model was changed to one that only gets messages by hand.' : this.reachedLimit(run, 0)),
      say: (text) => { step.note = text; this.emitTask(run); },
      ask: async (system, text, signal) => {
        const { provider: id, model } = target();
        const provider = now();
        if (provider.kind === 'relay') throw new Error('This model only gets messages by hand.');
        if (provider.kind === 'website') throw new Error('The model was changed to one that can only chat.');
        const meter = provider.kind === 'local' ? this.deps.meter?.start(run.task, (await provider.status()).label) : undefined;
        let usage: Usage | undefined;
        try {
          const turn = await provider.turn({
            taskId: randomUUID(), conversationId: 'read', model, round: 1, system, skills: [], tools: [],
            effort: applyDepth('none', await provider.effortsOf?.(model) ?? []).effort, messages: [{ seq: 1, entry: { role: 'user', content: redact(text) } }],
          }, { signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]), onText() {}, onThinking() {}, onTokens: (n) => meter?.tokens(n), onRelay() {} });
          usage = turn.usage;
          return turn.text;
        } finally {
          meter?.stop(usage);
          if (usage && id === run.task.provider && model === run.task.model) run.task.usage = { input: (run.task.usage?.input ?? 0) + usage.input, output: (run.task.usage?.output ?? 0) + usage.output };
          if (usage && provider.kind === 'cloud') run.tokens += usage.input + usage.output;
        }
      },
    };
  }

  private failed(run: Run, tool: string) { run.failing = { tool, n: run.failing.tool === tool ? run.failing.n + 1 : 1 }; }

  private async askUser(run: Run, step: Step, tool: Tool, plan: Plan, args: Args, v: Verdict): Promise<Decision['choice'] | 'abort'> {
    const { conversationId, id: taskId } = run.task;
    const approval: Approval = {
      id: randomUUID(), taskId, conversationId, stepId: step.id, tool: tool.name, title: step.title, ...plan.show,
      mode: this.deps.guard.mode, risk: v.risk, reasons: v.reasons, targets: v.targets, undo: v.undo, details: JSON.stringify(args, null, 2),
      grantLabel: v.grantable ? plan.grant?.label : undefined, trustable: v.trustable && plan.script !== undefined,
    };
    this.setState(run, 'AWAITING_APPROVAL');
    const since = Date.now();
    const choice = await new Promise<Decision['choice'] | 'abort'>((resolve) => {
      const { signal } = run.abort;
      if (signal.aborted) return resolve('abort');
      signal.addEventListener('abort', () => resolve('abort'), { once: true });
      this.approvals.set(approval.id, { approval, resolve });
      this.deps.emit({ type: 'approval', approval });
    });
    this.approvals.delete(approval.id);
    run.task.waited = (run.task.waited ?? 0) + Date.now() - since;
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
    this.deps.changed?.();
    this.deps.forget(task.steps.flatMap((s) => s.images ?? []).filter((i) => i.temp));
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
    this.deps.store.addTranscript(run.task.conversationId, run.task.id, { role: 'user', content: note(text) });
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
    if (this.isRunning(conversationId)) throw new Error('Cinderpanda is still working in this conversation.');
  }
  private requireProvider(id: string): Provider {
    const p = this.deps.providers.get(id);
    if (!p) throw new Error(id.startsWith('cloud-') ? 'The connection to this model was removed. Choose another model.' : `Unknown model source: ${id}`);
    return p;
  }
}

const note = (text: string) => `[Automatic note from Cinderpanda, not the user] ${text}`;
const signature = (c: Pick<ToolCall, 'name' | 'args'>) => c.name + JSON.stringify(Object.entries(c.args).sort(([a], [b]) => (a < b ? -1 : 1)));
// "openai/gpt-oss-120b" and "gpt-oss-120b-2026-01-01" are the same model. "qwen3" isn't "gpt".
const sameModel = (asked: string, served: string) => { const [a, b] = [asked, served].map((x) => x.toLowerCase().replace(/^.*\//, '').replace(/[:@].*$/, '').replace(/[^a-z0-9]/g, '')); return a.includes(b) || b.includes(a); };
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
