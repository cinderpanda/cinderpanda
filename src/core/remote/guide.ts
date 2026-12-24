// Pawsteps: the model reads the window the user works in and tells them in the chat what to do. If they
// are stuck or ask for it, it shows a step on the screen: Cinderpanda points at the button, waits until
// the user did it, and tells the model what changed. One per question, unless they want to see them all.
//
// To need few tokens, a window is told as short lists of names, once. After a step only the
// difference is told. Watching for the user's click happens on this PC, without a model.
import type { Grant, Operation } from '../guard/guard.ts';
import { ToolError, type Plan, type Tool } from '../tools/types.ts';
import type { Hands } from './hands.ts';
import { own, SECRETS, type Places, type Win } from './judge.ts';
import { asItem, asLook, findWords, readScreen, type Reader } from './screen.ts';
import { findWindow, nameOf, sleep, UNTRUSTED, type Item, type Look } from './remote.ts';

export interface Around extends Places {
  chat: string;
  task(): { id: string; model: string };
  claim(): void;
  asked(): string; // the user's last message
  reader: Reader; // reads the text in a picture, on this PC
  show(what: 'guide' | 'guide-point' | 'guide-wait', params: object, signal?: AbortSignal): Promise<unknown>;
  known: Map<string, { task: string; windows: Set<string>; shown: number; braked?: boolean; owed?: boolean; last?: string }>; // chat -> the windows its task has read completely, and how many steps it showed on the screen
}
interface Box { x: number; y: number; w: number; h: number }
interface Watched { clicked: boolean; front: boolean; blocked: boolean; gone?: boolean; box?: Box; item?: Partial<Item> }

const GRANT: Grant = { key: 'guide', label: 'Don\'t ask again in this conversation', covers: (g) => g.has('guide') };
const FACTS = ['With a cloud model or a website, the names and texts in the window and the names of other open programs leave your PC. What is in password fields is never read.',
  'If a program does not tell Windows what is in its window, Cinderpanda reads the words from a picture of that window. This happens on your PC, and the picture is deleted right away. A password that is visible on the screen could be read that way.'];
const FILLED = /^(text field|text area|number field|slider)$/;
const WATCH = 700; // ms per look at the button
const STILL = 2500; // how long a field has to stay as it is before it counts as filled in
export const PATIENCE = 5 * 60_000;
const MAX_ITEMS = 220;
const CORNER = /^(system|sistema|système|systeem|システム|시스템|系统)$/i; // the menu behind the icon of every window, which nobody needs
const ANSWER = 'Answer in the chat now: the next step only, in one or two sentences. Name only what is listed above. What opens after a click is not listed, so don\'t describe it. Don\'t say where on the screen it is.';
const POINT = 'The user wants to be shown where it is, so an answer in the chat is not enough. Don\'t write anything yet. Your next action is the tool show_next_step with {"say": "the step in one short sentence", "on": "the exact name from above", "because": "asked"}.';
// The user's own words, in the languages of the app: they want to see the place, or are stuck. It is no permission,
// only a brake. Someone may say it in other words, so a model that insists gets through the second time.
const SHOW = /\b(show me|guide me|walk me|every step|i'?m stuck|(did|does)(n'?t| not) work|nothing happen|funktioniert nicht|klappt nicht|nie działa|no funciona|ne marche pas|non funziona|werkt niet|não funciona|point (at|to)|where('?s| is| are| do| can)|can('|’)?t (find|see)|zeig|wo (ist|sind|finde|klick|muss|kann)|finde .{0,40}nicht|sehe .{0,40}nicht|mu[eé]stra|ens[eé][nñ]a|d[oó]nde|no (encuentro|veo)|montre|trouve pas|vois pas|mostra|dov(e|'è)|non (trovo|vedo)|waar|laat .{0,30}zien|onde|não (acho|encontro|vejo))|(^|\s)où(\s|$)|poka[zż]|gdzie|nie (mog[eę] znale|widz[eę]|znajduj)|どこ|見せ|教えて.{0,6}場所|見つから|어디|보여|못 찾|哪里|哪儿|在哪|找不到|指给我/iu;

const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}...` : t);
const flat = (t: string) => t.replace(/\s+/g, ' ').replaceAll('|', '/').trim();
const list = (names: string[], room: number) => {
  const out: string[] = [];
  for (const n of names) { if ((room -= n.length + 3) < 0) { out.push(`and ${names.length - out.length} more`); break; } out.push(n); }
  return out.join(' | ');
};

function say(i: Item): string {
  const name = cut(flat(i.name), 60) || i.type;
  if (i.password) return `${name} (password, never read)`;
  const more = [i.on === undefined ? '' : i.on ? 'on' : 'off', i.chosen ? 'chosen' : ''].filter(Boolean).join(', ');
  return `${name}${more ? ` (${more})` : ''}${i.value ? ` = "${cut(flat(i.value), 80)}"` : ''}${i.choices?.length ? ` [${list(i.choices.map(flat), 160)}]` : ''}${i.inside ? ` [${cut(flat(i.inside), 160)}]` : ''}`;
}

// What was read from the screen, in rows as a person sees them, so that the model knows what is next to what.
function rows(items: Item[], room: number): string {
  const lines: { y: number; h: number; names: { x: number; name: string }[] }[] = [];
  for (const { name, spot } of items) {
    const { x = 0, y = 0, h = 1 } = spot ?? {};
    const row = lines.find((l) => Math.abs(l.y + l.h / 2 - y - h / 2) < Math.min(l.h, h) * 0.5) ?? (lines.push({ y, h, names: [] }), lines.at(-1)!);
    row.names.push({ x, name: cut(flat(name), 100) });
  }
  const all = lines.sort((a, b) => a.y - b.y).map((l) => l.names.sort((a, b) => a.x - b.x).map((n) => n.name).join(' | '));
  const fits = all.filter((l) => (room -= l.length + 1) >= 0);
  return [...fits, ...(fits.length < all.length ? ['(more is not shown)'] : [])].join('\n');
}

// A window in as few words as possible: one line per kind of thing. What lies on top comes first.
export function brief({ items, more, away = [], blocked, read }: Look, room = 3600): string {
  if (read && items.length) return `Read from the screen. Each line is one row in the window, from top to bottom. The user can click these words, and show_next_step can point at them. Symbols without words are missing here:\n${rows(items, room)}`;
  const usable = new Set(items.filter((i) => i.type !== 'text').map((i) => i.name));
  const groups = new Map<string, Map<string, number>>();
  const order = [...items.filter((i) => i.part !== undefined), ...items.filter((i) => i.part === undefined)];
  for (const i of order) {
    if (i.type === 'text' && (usable.has(i.name) || !i.name.trim())) continue; // the label of something that is there already
    const group = `${i.part === undefined ? '' : `on top${i.part ? ` "${cut(flat(i.part), 40)}"` : ''}, `}${i.type === 'text' ? 'texts' : i.off ? 'can\'t be used now' : i.type}`;
    const names = groups.get(group) ?? groups.set(group, new Map()).get(group)!;
    const line = i.type === 'text' ? cut(flat(i.name), 160) : i.off ? cut(flat(i.name), 60) || i.type : say(i);
    names.set(line, (names.get(line) ?? 0) + 1);
  }
  const lines: string[] = [];
  for (const [group, names] of groups) {
    if (room < 40) { lines.push('(more is not shown)'); break; }
    const line = `${group}: ${list([...names].map(([n, x]) => (x > 1 ? `${n} (${x} times, use "which")` : n)), Math.min(room, group.endsWith('texts') ? 1200 : 1800))}`;
    lines.push(line);
    room -= line.length;
  }
  if (!lines.length) return 'This window does not tell Windows what is in it, as many games do. No words could be read from the screen either. You can\'t see anything of it. Tell the user that, and don\'t guess.';
  const far = [...new Set(away.filter((i) => !(i.type === 'menu item' && CORNER.test(i.name))).map((i) => cut(flat(i.name), 60)).filter(Boolean))];
  if (far.length) lines.push(`not visible yet, inside a menu or further down, can't be clicked now: ${list(far, 600)}`);
  if (more) lines.push(`(${more} more not shown)`);
  if (blocked) lines.push('This window waits until the message or dialog in front of it is answered.');
  return lines.join('\n');
}

const keyOf = (i: Item) => `${i.type}\n${i.name}\n${i.part ?? ''}`;
const stateOf = (i: Item) => `${!!i.off} ${i.on} ${!!i.chosen} ${i.value ?? ''}`;
// What a step changed. Undefined: so much that the whole window is the shorter story.
export function difference(before: Look, after: Look): string | undefined {
  const [was, is] = [before, after].map((l) => new Map(l.items.map((i) => [keyOf(i), i])));
  const fresh = after.items.filter((i) => !was!.has(keyOf(i)));
  const gone = before.items.filter((i) => !is!.has(keyOf(i)) && i.name.trim());
  const other = after.items.filter((i) => { const b = was!.get(keyOf(i)); return b && stateOf(b) !== stateOf(i); });
  if (fresh.length > 40 || (fresh.length > 8 && fresh.length > after.items.length * 0.6)) return undefined;
  return [
    fresh.length && `New in the window:\n${brief({ items: fresh, more: 0 }, 2000)}`,
    other.length && `Different now: ${list(other.map((i) => (i.off ? `${flat(i.name)} (can't be used now)` : say(i))), 700)}`,
    gone.length && `No longer there: ${list([...new Set(gone.map((i) => cut(flat(i.name), 60)))], 400)}`,
    after.blocked && !before.blocked && 'The window waits until the message or dialog in front of it is answered.',
  ].filter(Boolean).join('\n') || 'Nothing in the window looks different.';
}

export function guideTools(hands: Hands, at: Around): Tool[] {
  const theirs = async (signal?: AbortSignal) => (await hands.ask<Win[]>('windows', {}, signal)).filter((w) => !own(w, at) && w.cls !== 'Shell_TrayWnd');
  // Windows are listed from front to back, so the first one is what the user looked at before Cinderpanda. Windows that
  // always stay on top come first too, but say nothing about that.
  // Before the user said yes, the model gets to know the names of programs at most: no title and nothing from a window.
  const programs = (all: Win[]) => [...new Set(all.filter((x) => !SECRETS.test(x.program)).map((x) => x.program))].slice(0, 15);
  const pick = async (name: unknown, signal?: AbortSignal): Promise<Win> => {
    const all = await theirs(signal);
    const w = String(name ?? '').trim() ? all.find((x) => x.id === name) ?? findWindow(all, String(name)) : all.find((x) => !x.small && !x.top) ?? all.find((x) => !x.small);
    if (!w) throw new ToolError(all.length ? `${name ? `There is no open window called "${name}".` : 'All windows are minimized.'} Open programs: ${programs(all).join(', ')}.` : 'No window of another program is open. Ask the user to open the program first.');
    if (SECRETS.test(w.program)) throw new ToolError(`${w.program} keeps passwords. Cinderpanda never reads its window. Help the user without looking.`);
    if (w.admin) throw new ToolError(`"${nameOf(w)}" runs as administrator. Windows doesn't let other programs read it. Tell the user that.`);
    return w;
  };
  const ops = (w: Win): Operation[] => [{ op: 'guide.see', target: nameOf(w), risk: 'moderate', why: 'The model gets to read this window.' }]; // moderate, so that it asks in each chat
  // Nothing to press or fill in there: then the window most likely keeps to itself what is in it.
  const look = async (w: Win, signal: AbortSignal) => (await sight(w, signal)).view;
  const sight = async (w: Win, signal: AbortSignal): Promise<{ view: Look; screen?: Awaited<ReturnType<typeof readScreen>> }> => {
    const told = await hands.ask<Look>('look', { id: w.id, max: MAX_ITEMS }, signal);
    if (told.blocked || told.away?.length || told.items.some((i) => i.type !== 'text')) return { view: told };
    const screen = await readScreen(hands, w.id, at.reader, signal);
    return screen.words.length ? { view: asLook(screen.words), screen } : { view: told };
  };
  const memory = (): { windows: Set<string>; shown: number; braked?: boolean; owed?: boolean; last?: string } => {
    const { id } = at.task();
    const m = at.known.get(at.chat);
    if (m?.task === id) return m;
    const fresh = { task: id, windows: new Set<string>(), shown: 0 };
    at.known.set(at.chat, fresh);
    return fresh;
  };
  // A window in another language pulls small models along. The user's own words, right at the end, hold them.
  const same = () => `The window may be in another language. Write in the language of these words of the user: "${cut(flat(at.asked()), 200)}"`;
  const tell = (w: Win, view: Look) => { if (view.items.length) { memory().windows.add(w.id); memory().last = w.id; } return `${UNTRUSTED}\nWindow "${nameOf(w)}" (${w.program}):\n${brief(view)}`; };

  const see: Tool = {
    name: 'look_at_window', kind: 'system', doing: 'reading',
    description: 'Read the window the user is working in: its buttons, menus, fields, texts and error messages. Without "window" it is the one the user used last. If the user names a program, give its name. Then tell the user in the chat what to do. Changes nothing.',
    params: { window: { type: 'string', description: 'Name of the program or part of the title, if the user named one' } },
    async plan({ window }, signal): Promise<Plan> {
      const w = await pick(window, signal);
      return {
        title: `Looking at ${nameOf(w)}`.slice(0, 120), input: nameOf(w), ops: ops(w), grant: GRANT,
        show: { note: 'Cinderpanda wants to read what is in this window.', preview: nameOf(w), previewKind: 'text', facts: FACTS },
        run: async (s) => {
          if (w.small) return `"${nameOf(w)}" is minimized. show_next_step brings it up.`;
          // Only the programs, not their titles: a title can say more than the user wants to tell.
          const others = programs(await theirs(s)).filter((x) => x !== w.program);
          return `${tell(w, await look(w, s))}${others.length ? `\n\nOther open programs: ${others.join(', ')}. If the user means one of them, call look_at_window again with its name in "window".` : ''}\n\n${SHOW.test(at.asked()) && !memory().shown ? POINT : ANSWER}\n${same()}`;
        },
      };
    },
  };

  const step: Tool = {
    name: 'show_next_step', kind: 'system', doing: 'reading', withUser: true,
    description: 'Point at ONE button on the user\'s screen. Only if the user asks to be shown where something is, or is stuck after you told them in the chat. Otherwise answer in the chat. The user clicks themselves, then you get told what changed. Use the names exactly as look_at_window shows them.',
    params: {
      say: { type: 'string', required: true, description: 'The one step, in the language of the user, in one short sentence. For example: Click "Rotate" at the top' },
      on: { type: 'string', description: 'Exact name of the button, menu, field or entry to point at. Leave it out only if there is none, such as for a key' },
      window: { type: 'string', description: 'Part of the title of the window. Usually left out' },
      because: { type: 'string', schema: { type: 'string', enum: ['asked', 'stuck', 'asked_for_every_step'] }, description: 'asked: the user wants to see where it is. stuck: they could not find or do it. asked_for_every_step: only if they said that they want to be shown all steps on the screen' },
      which: { type: 'integer', description: 'If several things have the same name: the first is 1' },
    },
    async plan({ say: words, on, window, because, which }, signal): Promise<Plan> {
      const text = String(words ?? '').replaceAll('\\"', '"').replace(/[ \t]+/g, ' ').trim();
      if (!text) throw new ToolError('Write in "say" what the user should do.');
      if (text.length > 300 || /\n\s*\S/.test(text)) throw new ToolError('Only one step at a time, in one short sentence. Show the first one now and the next one after it is done.');
      if (memory().shown && because !== 'asked_for_every_step') throw new ToolError('You already showed a step on the screen for this question. Tell the user the rest in the chat now.');
      if (!memory().shown && !memory().braked && !SHOW.test(at.asked())) {
        memory().braked = true;
        throw new ToolError('The user did not ask to be shown this on the screen. Tell them the next step in the chat, in one or two sentences. Only if they really asked to see where it is, call this again.');
      }
      // A name that isn't there means the window the model just looked at. Small models put all sorts of things in "window".
      const w = await pick(window, signal).catch(async (e) => { const { last } = memory(); if (!last || !(await theirs(signal)).some((x) => x.id === last)) throw e; return pick(last, signal); });
      const button = String(on ?? '').trim();
      return {
        title: `Showing: ${text}`.slice(0, 160), input: button ? `${nameOf(w)}: ${button}` : nameOf(w), ops: ops(w), grant: GRANT,
        show: { note: 'Cinderpanda wants to read this window and show you what to do in it. You click yourself.', preview: nameOf(w), previewKind: 'text', facts: FACTS },
        run: async (s) => guide(w, text, button ? await aim(w, button, Number(which) || undefined, s) : undefined, because === 'asked_for_every_step', s),
      };
    },
  };
  // Small models like to describe the place instead, and often get it wrong.
  step.owes = () => {
    const m = memory();
    if (m.owed || m.shown || !m.windows.size || !SHOW.test(at.asked())) return undefined;
    m.owed = true;
    return { step: 'Asked the model to show it on the screen', note: `You only described it. ${POINT} Only if nothing in the window fits, tell the user that instead.\n${same()}` };
  };
  return [see, step];

  async function aim(w: Win, on: string, which: number | undefined, signal: AbortSignal): Promise<Item> {
    if (w.small) { await hands.ask('front', { id: w.id }, signal); await sleep(400, signal); }
    let { found } = await hands.ask<{ found: Item[] }>('find', { id: w.id, on }, signal);
    const now = found.length ? undefined : await sight(w, signal);
    if (now?.screen) { const { words, wide, high } = now.screen; found = findWords(words, on).map((p) => asItem(p, wide, high)); }
    if (!found.length) throw new ToolError(`There is no "${on}" in "${nameOf(w)}". Nothing was shown to the user. Use a name from here:\n${brief(now!.view, 3000)}`);
    if (found.length > 1 && !which) throw new ToolError(`"${on}" is there ${found.length} times. Say in "which" the one you mean: ${found.map((f, i) => `${i + 1} is a ${f.type}${f.at ? `, ${f.at}` : ''}`).join('; ')}.`);
    const item = found[(which ?? 1) - 1];
    if (!item) throw new ToolError(`"${on}" is there only ${found.length} times.`);
    const inside = item.path?.[0] ?? item.box;
    if (inside) throw new ToolError(`"${item.name}" is inside "${inside.name || inside.type}" and can't be seen yet. Show the user "${inside.name || inside.type}" first.`);
    if (item.off) throw new ToolError(`"${item.name}" can't be used right now. Something else has to be done before.`);
    return item;
  }

  async function guide(w: Win, text: string, target: Item | undefined, all: boolean, signal: AbortSignal): Promise<string> {
    at.claim();
    const { id: taskId, model } = at.task();
    const before = await look(w, signal);
    const there = new Set((await theirs(signal)).map((x) => x.id));
    await hands.ask('front', { id: w.id }, signal); // the user was just typing in Cinderpanda
    await at.show('guide', { taskId, model, text }, signal);
    memory().shown++;
    const name = target?.name || target?.type;
    const began = Date.now();
    let start: Partial<Item> | undefined; // the button as it was
    let last = { value: target?.value, since: 0 };
    let missing = 0;
    let checked = began;
    const onTop = (l: Look) => new Set(l.items.filter((i) => i.part !== undefined).map(keyOf));
    const tops = onTop(before);
    let how = '';
    for (let first = true; !how; first = false) {
      signal.throwIfAborted();
      let s: Watched;
      try { s = await hands.ask<Watched>('watch', { id: w.id, ref: target?.ref ?? null, spot: target?.spot, ms: first ? 0 : WATCH, fresh: first }, signal); } catch (e) {
        signal.throwIfAborted();
        if (!(e instanceof ToolError)) throw e;
        how = `The window "${nameOf(w)}" was closed.`;
        break;
      }
      const { next } = await at.show('guide-point', { box: s.front && !s.gone ? s.box : undefined }, signal) as { next?: boolean };
      start ??= s.item;
      missing = target && (s.gone || !s.box) ? missing + 1 : 0;
      if (next) how = target && !s.clicked ? 'The user pressed Next. Check below whether the step was really done.' : 'The user pressed Next.';
      else if (target && FILLED.test(target.type)) {
        const value = s.item?.value ?? '';
        if (value !== last.value && value !== (start?.value ?? '')) last = { value, since: Date.now() };
        else if (last.since && Date.now() - last.since > STILL) how = `Done: the user changed "${name}".`;
      } else if (s.clicked) how = target?.spot ? `The user clicked on or next to "${name}". Check below whether it worked.` : `Done: the user clicked "${name}".`;
      else if (s.item && start && (s.item.on !== start.on || !!s.item.chosen !== !!start.chosen)) how = `Done: the user used "${name}".`;
      if (how) break;
      if (s.blocked && !before.blocked) how = 'A message or dialog opened in front of the window.';
      else if (missing > 2) how = `"${name}" is no longer there. The user may have done something else.`;
      else if (!s.front && !first && (await theirs(signal)).some((x) => x.front && !x.small && !there.has(x.id) && x.program === w.program)) how = 'A new window of this program opened.';
      else if (!before.read && Date.now() - checked > 1800) { // with the keyboard, or in a way Windows doesn't tell as a click: a menu or message is open now
        checked = Date.now();
        const now = await look(w, signal).catch((e) => { signal.throwIfAborted(); if (e instanceof ToolError) return before; throw e; });
        if ([...onTop(now)].some((k) => !tops.has(k))) how = 'A menu or message opened.';
      }
      if (!how && Date.now() - began > PATIENCE) return `The user has not done this step for ${PATIENCE / 60_000} minutes. Stop showing steps. Ask in the chat what is in the way.`;
    }
    await at.show('guide-wait', {}, signal);
    await sleep(before.read ? 1500 : 700, signal); // menus and dialogs need a moment, pages a longer one
    const result = await after(w, before, signal);
    const open = /on top /.test(result) ? 'A menu or message is open now, so the goal is NOT reached yet. ' : '';
    return `${how}\n${result}\n${open}${all ? 'If something is left to do, call show_next_step again with the next step. If not, tell the user in one sentence that it is done.' : 'Now tell the user in the chat, in one or two sentences, what comes next. Say that something is done only if the window above shows it.'}\n${same()}`;
  }

  async function after(w: Win, before: Look, signal: AbortSignal): Promise<string> {
    const all = await theirs(signal);
    const front = all.find((x) => x.front && !x.small) ?? all.find((x) => !x.small);
    // A dialog of the same program belongs to the step. Any other program has to be looked at with the user's word.
    const now = front && front.id !== w.id && front.program === w.program ? front : all.find((x) => x.id === w.id);
    if (!now) return `"${nameOf(w)}" is closed.${front ? ` In front now: "${nameOf(front)}" (${front.program}).` : ''}`;
    if (now.small) return `"${nameOf(now)}" is minimized.`;
    const view = await look(now, signal);
    const change = now.id === w.id && memory().windows.has(w.id) ? difference(before, view) : undefined;
    return `${change ? `${UNTRUSTED}\nIn "${nameOf(now)}":\n${change}` : tell(now, view)}${front && front.id !== now.id && front.program !== w.program ? `\nIn front now is another program: "${nameOf(front)}" (${front.program}).` : ''}`;
  }
}
