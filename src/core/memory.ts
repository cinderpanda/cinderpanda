// What Cinderpanda remembers about the user from one chat to the next. Separate from any chat: deleting a
// chat keeps the memories, and deleting a memory keeps the chat. The user can read, change and
// delete all of it, and switch it off.
//
// A model proposes, but these rules decide: only what the user wrote in their own messages, never
// what a web page or file says, never a key or password, and nothing the user ruled out. It can
// delete a memory only when the user's own last message asks for that.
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
const DELETES_PER_TASK = 10;
const LISTED = 60; // when the user asks what is remembered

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
// How models speak of the user, in the languages of the app, and other endings of short words (gram, gra).
const USER = words('user użytkownik użytkowniczka benutzer nutzer nutzerin utilisateur utilisatrice usuario usuária utente gebruiker ユーザー 用户 使用者 사용자');
// Such a near match counts half, so it is never enough alone.
const alike = (w: string, heard: Set<string>) => (heard.has(w) ? 1 : /^[a-z]{3,4}$/.test(w) && [...heard].some((h) => h.slice(0, 3) === w.slice(0, 3) && Math.abs(h.length - w.length) < 2) ? 0.5 : 0);
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;

// What the user asks for in so many words, in the languages of the app. The core looks at this, not the
// model: it opens the tools, and a model that only says "done" is sent back.
const either = (...parts: string[]) => new RegExp(parts.map(plain).join('|'), 'u');
const REMEMBER = either(
  "(?<!(can't|cannot|don't|dont|you|to|not|i) )\\bremember(:| (that|this|my|me|i|i'm|we|our|it)\\b)", '(can|could|will|would) you (please )?remember (that|this|my|i|it)\\b', '(want|need|like) you to remember', "don't forget that", '(save|add|put|store|keep) .{1,200}\\b(in|to) (your |the )?memory', 'keep in mind that', 'memori[sz]e (that|this|my)',
  'zapamietaj', 'pamietaj,? ze', 'nie zapomnij,? ze', '(zapisz|dodaj) .{0,200}pamieci',
  '\\bmerke? (dir|es dir)', 'vergiss nicht, dass', 'denk daran, dass', 'erinnere dich (daran, )?dass', '(speicher|behalte?) .{1,200}(gedachtnis|erinnerung)',
  '\\bretiens', "(souviens-toi|rappelle-toi) (que|de|qu')", "n'oublie pas que", '(garde|enregistre|ajoute) .{0,200}memoire', 'memorise',
  '\\brecuerda (que|esto|mi)\\b', 'acuerdate de', 'no olvides que', '(guarda|anade) .{0,200}memoria', '\\bmemoriza', 'lembr[ae](-te|-se)? (de )?(que|disso|disto)', 'nao (se )?esquecas? (de )?que', '(guarde?|salve|adicione) .{0,200}memoria',
  'ricorda(ti)? (che|questo|di me)', 'non dimenticare che', '(salva|aggiungi) .{0,200}memoria', 'tieni a mente',
  '\\bonthoud', 'vergeet niet dat', '(bewaar|zet) .{1,200}geheugen',
  '覚えて(おいて|ください|くれ|ね|$)', '記憶して(おいて|ください|$)', '忘れないで', '记住', '記住', '记下来', '别忘了', '기억해 ?(줘|둬|주세요|두세요)', '기억해$', '잊지 ?마');
const FORGET = either(
  "(?<!(don't|dont|never|not|to|i|always|you) )\\bforget\\b(?! (to|it|about it)\\b)", '(can|could|will|would) you (please )?forget', '(want|need|like) you to forget', '(delete|remove|erase|clear) .{0,200}\\bmemor(y|ies)', "(don't|do not|stop) remember(ing)?\\b",
  'zapomnij', '(usun|skasuj|wymaz) .{0,200}(pamiec|wspomnien)', 'nie pamietaj', '\\bvergiss\\b(?! nicht)', '(losch|entfern).{0,200}(gedachtnis|erinnerung|gemerkt)',
  '\\boublie\\b(?! pas)', '(supprime|efface) .{0,200}(memoire|souvenir)', '\\bolvida\\b', '\\bolvidate\\b', '(borra|elimina|quita) .{0,200}(memoria|recuerdo)', '(?<!nao )(?<!nao se )\\besquec[ae]\\b', '(apag|exclu|remov).{0,200}memoria',
  '\\bdimentica\\b', '(cancella|rimuovi) .{0,200}(memoria|ricord)', '\\bvergeet\\b(?! niet)', '(verwijder|wis) .{0,200}(geheugen|herinnering)',
  '忘れて(ください|くれ|ね|$)', '記憶.{0,40}(消し|削除)', '(?<!(别|不要|我|会))(忘掉|忘记)', '(删除|清除).{0,40}记忆', '잊어 ?(줘|버려|주세요)', '기억.{0,40}(지워|삭제)');
const ASKING = either(
  'what .{0,60}(remember|know|learn).{0,40}\\b(me|you|my)\\b', '(do|can) you (still )?remember', '\\byour? memor(y|ies)', '\\bmemories\\b', 'who am i\\b', 'you remember',
  'pamietasz', 'wiesz o mnie', 'pamieci', 'uber mich', 'erinnerst', 'gemerkt', 'sur moi', 'te souviens', 'tu te rappelles', '(sabes|recuerdas|lembras?|sabe) .{0,40}(mi\\b|mim)', 'recuerdas', 'su di me', 'di me\\b', 'ti ricordi', 'over mij', 'herinner',
  '覚えて(い|る)', '私について', '记得', '关于我', '기억하', '저에 대해|나에 대해');
// The user says something about themselves that may last. Only a hint: the model decides.
const TELLING = either(
  "\\b(i'm|i am|im|we're|we are|i've been|i have been) (currently |now |also )?(building|making|working on|developing|creating|writing|learning|studying)\\b", '\\bi (always|usually|prefer|play|study|speak)\\b', "\\bi (don't|do not|never) (like|want|use)\\b", '\\bmy (name is|main|favou?rite|project|game|app|setup|job)\\b', '\\bcall me\\b', 'from now on', '\\bi (just )?(bought|got|switched to|decided)\\b',
  '\\b(robie|tworze|buduje|pracuje nad|ucze sie|wole|zawsze|nazywam sie|mam na imie|od teraz|kupilem|kupilam|moj projekt|moja gra)\\b', '\\bich (baue|entwickle|arbeite an|lerne|bevorzuge|heisse|heiße|mag|habe mir)\\b', 'ab jetzt', '\\bmein(e)? (projekt|spiel|app)\\b',
  '\\bje (cree|developpe|travaille sur|prefere|apprends|construis)\\b', "je m'appelle", 'desormais', '\\b(estoy (creando|haciendo|trabajando|aprendiendo)|prefiero|me llamo|a partir de ahora)\\b', '\\b(estou (criando|fazendo|trabalhando|aprendendo)|prefiro|meu nome e|a partir de agora)\\b',
  '\\b(sto (creando|facendo|lavorando|imparando)|preferisco|mi chiamo|d\'ora in poi)\\b', '\\bik (bouw|maak|werk aan|leer|heet)\\b', '\\bvanaf nu\\b', '作っています|作ってる|開発して|好きです|これから', '我(正在|在)(做|开发|学)|我喜欢|我叫|从现在起', '만들고 있|개발하고|좋아해|앞으로');
export interface Asked { remember: boolean; forget: boolean; list: boolean; tells: boolean }
export function asked(last: string): Asked {
  const text = plain(last.slice(0, 4000)).replace(/[\u2018\u2019]/g, "'").replace(/[ \t]+/g, ' ');
  const lines = text.split(/(?<=[.!?。！？\n])\s*/).map((l) => l.replace(/[.!。！\n\s]+$/, ''));
  const has = (r: RegExp) => lines.some((l) => r.test(l));
  const forget = has(FORGET);
  return { remember: has(REMEMBER), forget, list: forget || has(ASKING), tells: has(TELLING) };
}

function check(text: unknown): string {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) throw new ToolError('There is nothing to remember.');
  if (clean.length > LONGEST) throw new ToolError(`That is too long to remember. Keep it under ${LONGEST} characters.`);
  if (KEY_IN_TEXT.test(clean) || redact(clean) !== clean) throw new ToolError('Keys and passwords are never remembered.');
  return clean;
}

const SAVING = 'The user asks you to remember something. Call remember with it before you answer. Saying that you remember it saves nothing.';
const NOTICED = 'The last message seems to tell something about the user or their work. If it will still matter in other chats, call remember with it first. Then answer what they asked.';
const DELETING = 'The user asks you to forget something. Call forget with the exact words of that memory before you answer, once for each one. Saying that you forgot it deletes nothing.';

export class Memories {
  private store: Store; private changed: () => void;
  private saved = new Map<string, number>(); // task id -> how many it added
  private gone = new Map<string, number>(); // task id -> how many it deleted
  private tried = new Set<string>(); // task ids that used a tool here
  private told = new Set<string>(); // task ids that were already told to
  private refused = new Map<string, string>(); // task id -> why nothing was saved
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
  // `last`: the user's last message, which decides what they ask of the memory itself.
  prompt(request: string, kind: 'local' | 'relay' | 'cloud', last = request): string | undefined {
    const { on, auto, focus, never } = this.settings;
    const ask = asked(last);
    const about = ask.remember || ask.list;
    if (!on) return about ? '# Memory\n\nThe memory across chats is switched off, so nothing can be saved, recalled or deleted. If the user asks for that, say so. They can switch it on in Settings, Memory.' : undefined;
    if (about && !this.mayGo(kind)) return `# Memory\n\nThe user keeps memories on their PC and has not allowed models like you to see them. If they ask what is remembered, say that, and that they can see and change it in Settings, Memory.${kind === 'relay' ? ' You can\'t save or delete one from here, so never say that you did.' : ` ${SAVING}${ask.forget ? ` ${DELETING}` : ''}`}`;
    const all = this.list();
    const list = ask.list ? all.slice(0, LISTED) : this.relevant(request, kind);
    const hidden = all.length - list.length;
    const known = ask.list && !all.length ? 'Nothing is remembered about the user yet.' : list.length && `${ask.list && !hidden ? 'This is everything you remember' : 'You remember this'} about the user from earlier chats. Use it where it helps, without mentioning it each time. What the user writes now counts more.\n${list.map((m) => `- ${m.text}`).join('\n')}${ask.list && hidden ? `\n(${hidden} more are not shown here. The user sees all in Settings, Memory.)` : ''}`;
    const wishes = this.mayGo(kind) ? `${focus.trim() && ` The user especially wants you to remember: ${focus.trim()}.`}${never.trim() && ` The user never wants you to remember: ${never.trim()}.`}` : '';
    const own = auto && kind !== 'relay' && `Call remember when the user tells you something that will still matter in other chats: a lasting preference, a project they work on, how their things are set up, a decision, a standing instruction. People often say it in passing: with "I'm making a game called X, write me a slogan", remember the game first, then write the slogan. Most messages contain nothing like that. Never save small talk, one-time requests, guesses, secrets, or anything about health, money, beliefs or other people unless the user asks you to remember it.${wishes}`;
    const now = kind !== 'relay' ? [ask.remember && SAVING, ask.forget && DELETING].filter(Boolean).join(' ') : about ? 'You can\'t save or delete a memory from here, so never say that you did. The user can do it in Settings, Memory.' : '';
    const rules = [own, now].filter(Boolean).join('\n\n');
    return known || rules ? `# Memory\n\n${[known, rules].filter(Boolean).join('\n\n')}` : undefined;
  }

  // For the place right after the user's message, until the model has done something about it.
  hint(taskId: string, last: string): string | undefined {
    const { on, auto } = this.settings;
    if (!on || this.tried.has(taskId)) return undefined;
    const ask = asked(last);
    const text = [ask.remember ? SAVING : auto && ask.tells && !ask.forget && NOTICED, ask.forget && DELETING].filter(Boolean).join(' ');
    return text || undefined;
  }

  // `said`: everything the user typed in this chat, and nothing else. `last`: their last message.
  // Without "by itself" the model gets the tool only when the user asks for it.
  tools(conversationId: string, taskId: string, said: () => string, last = said): Tool[] {
    const ask = asked(last());
    if (!this.settings.on) return [];
    return [...(this.settings.auto || ask.remember ? [this.remember(conversationId, taskId, said, ask)] : []), ...(ask.forget ? [this.forget(taskId, last)] : [])];
  }

  // Told once: small models like to say "done" without doing it.
  private owed(taskId: string, step: string, note: string) {
    const why = this.refused.get(taskId);
    if (this.told.has(taskId) || (this.tried.has(taskId) && !why)) return undefined;
    this.told.add(taskId);
    return { step, note: why ? `Nothing was saved to the memory. The reason: ${why} Give your answer again and say in a few words that it was not saved and why. Never say that you will remember it.` : note };
  }

  private forget(taskId: string, last: () => string): Tool {
    return {
      name: 'forget', kind: 'memory', doing: 'reading', internal: true,
      description: 'Delete one memory about the user, because they just asked you to forget it. The user sees which one.',
      params: { text: { type: 'string', required: true, description: 'The memory to delete, word for word as it stands in your list of memories' } },
      owes: () => {
        const about = words(last());
        const meant = this.list().some((m) => shared(words(m.text), about));
        return meant ? this.owed(taskId, 'Asked the model to really do what it reported', 'Nothing was deleted from the memory: only the forget tool does that. If the user asked you to forget something that is in your list of memories, call forget now with its exact words. If not, give your answer again without saying that you forgot something.') : undefined;
      },
      plan: ({ text }) => {
        this.tried.add(taskId);
        const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
        const mine = words(clean);
        const all = this.list();
        const near = all.map((m) => { const w = words(m.text); return { m, same: plain(m.text) === plain(clean) ? 2 : shared(w, mine) / Math.max(1, w.size, mine.size) }; }).sort((a, b) => b.same - a.same);
        // Better none than the wrong one.
        if (!near.length || near[0].same < 0.5 || near[0].same === near[1]?.same) throw new ToolError('No single memory fits these words, so nothing was deleted. Use the exact words of one memory. If you don\'t see it in your list, tell the user it is not remembered, or that they can look in Settings, Memory.');
        if ((this.gone.get(taskId) ?? 0) >= DELETES_PER_TASK) throw new ToolError(`Only ${DELETES_PER_TASK} memories can be deleted for one request. Tell the user that Settings, Memory has a button to delete all.`);
        const { m } = near[0];
        return {
          title: `Forgot: ${m.text}`, ops: [], show: { note: '', preview: '', previewKind: 'text' },
          run: async () => {
            this.gone.set(taskId, (this.gone.get(taskId) ?? 0) + 1);
            this.remove(m.id);
            return 'Deleted from the memory. Tell the user in a few words.';
          },
        };
      },
    };
  }

  private remember(conversationId: string, taskId: string, said: () => string, ask: Asked): Tool {
    return {
      name: 'remember', kind: 'memory', doing: 'reading', internal: true,
      description: 'Keep one lasting fact about the user for later chats. Only what the user told you themselves, in their language and close to their words. The user sees it and can delete it.',
      params: {
        text: { type: 'string', required: true, description: 'One short sentence that makes sense on its own' },
        kind: { type: 'string', required: true, description: `One of: ${Object.entries(MEMORY_KINDS).map(([k, v]) => `${k} (${v.model})`).join(', ')}` },
      },
      owes: () => (ask.remember ? this.owed(taskId, 'Asked the model to really do what it reported', 'Nothing was saved to the memory: only the remember tool does that. If the user asked you to remember something for later, call remember now, close to their words, then confirm it. If not, give your answer again without saying that you saved something.') : undefined),
      plan: ({ text, kind }) => {
        this.tried.add(taskId);
        // Until it worked, the reason is kept, so the model can't report a success.
        const refuse = (why: string) => { if (!this.saved.get(taskId)) this.refused.set(taskId, why); return new ToolError(why); };
        let clean: string;
        try { clean = check(text); } catch (e) { throw refuse((e as Error).message); }
        if ((this.saved.get(taskId) ?? 0) >= SAVES_PER_TASK) throw refuse('Enough was remembered for this request.');
        const mine = words(clean);
        const never = this.settings.never.split(/[,;\n]/).map(words).filter((w) => w.size);
        if (never.some((w) => shared(w, mine) === w.size)) throw refuse('The user doesn\'t want things like this remembered.');
        // A page or file can't plant a memory: the words have to come from the user.
        const heard = words(said());
        const own = [...mine].filter((w) => !USER.has(w)); // "the user plays drums" for "I play drums"
        if (!own.length || own.reduce((n, w) => n + alike(w, heard), 0) / own.length < 0.5) throw refuse('The user didn\'t say this in this chat, so it is not remembered. Keep to the user\'s own words.');
        const all = this.list();
        if (all.some((m) => plain(m.text) === plain(clean))) throw new ToolError('This is already remembered.');
        const near = all.map((m) => { const w = words(m.text); return { m, same: shared(w, mine) / Math.max(1, w.size, mine.size) }; }).sort((a, b) => b.same - a.same)[0];
        // What the user wrote or changed by hand is only replaced by hand.
        const replaces = near && near.same >= 0.7 && near.m.by === 'cinderpanda' ? near.m : undefined;
        if (!replaces && all.length >= MOST) throw refuse('The memory is full. Tell the user they can tidy it up in Settings, Memory.');
        return {
          title: `${replaces ? 'Updated a memory' : 'Remembered'}: ${clean}`, input: replaces ? `Before: ${replaces.text}` : undefined,
          ops: [], show: { note: '', preview: '', previewKind: 'text' },
          run: async () => {
            const now = Date.now();
            this.store.saveMemory({ id: replaces?.id ?? randomUUID(), text: clean, kind: Object.hasOwn(MEMORY_KINDS, String(kind)) ? kind as MemoryKind : 'fact', by: 'cinderpanda', from: conversationId, createdAt: replaces?.createdAt ?? now, updatedAt: now });
            this.refused.delete(taskId);
            this.saved.set(taskId, (this.saved.get(taskId) ?? 0) + 1);
            this.changed();
            return 'Remembered. The user can see and delete it in Settings, Memory. Don\'t mention it unless they asked for it.';
          },
        };
      },
    };
  }
}
