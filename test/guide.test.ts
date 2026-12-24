// Pawsteps without a real screen: what the model is told about a window, that nothing of it is told before
// the user said yes, and when a step counts as done. test/e2e/pawsteps.mjs does the same with a real window.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Hands } from '../src/core/remote/hands.ts';
import type { Win } from '../src/core/remote/judge.ts';
import { brief, difference, guideTools } from '../src/core/remote/guide.ts';
import { findWords, pieces } from '../src/core/remote/screen.ts';

const win = (title: string, program: string, more: Partial<Win> = {}): Win => ({ id: `${title}/${program}`, title, program, path: `C:\\Apps\\${program}.exe`, cls: 'Window', small: false, front: false, admin: false, ...more });
const ME = 'C:\\Panda\\Cinderpanda.exe';
const item = (name: string, type = 'button', more: object = {}) => ({ name, type, ref: 1, ...more }) as any;
const look = (...items: any[]) => ({ items, more: 0 }) as any;
const signal = new AbortController().signal;

function setup(windows: Win[], { views = [look(item('Rotate'))], watch = [{ clicked: true, front: true, box: {} }], found = [item('Rotate')], asked = 'Show me where', next = false, screen = [] as any[] }: { views?: any[]; watch?: any[]; found?: any[]; asked?: string; next?: boolean; screen?: any[] } = {}) {
  const orders: string[] = [];
  const shown: string[] = [];
  const hands: Hands = {
    async ask(op: string) {
      orders.push(op);
      if (op === 'windows') return windows as any;
      if (op === 'look') return (views.length > 1 ? views.shift() : views[0]) as any;
      if (op === 'find') return { found } as any;
      if (op === 'watch') return (watch.length > 1 ? watch.shift() : watch[0]) as any;
      if (op === 'picture') return { ok: screen.length > 0, w: 1000, h: 800 } as any;
      return true as any;
    },
    end() {},
  };
  const at = { program: ME, dataDir: 'C:\\Data', chat: 'a', known: new Map(), task: () => ({ id: 't1', model: 'Qwen' }), asked: () => asked, reader: async () => ({ lines: screen, turned: 0, language: 'en' }), claim() {}, show: async (op: string) => { shown.push(op); return { next: next && op === 'guide-point' }; } };
  const [see, step] = guideTools(hands, at as any);
  return { see: see!, step: step!, orders, shown };
}
const run = async (tool: any, args: object) => String(await (await tool.plan(args, signal)).run(signal, () => {}));

test('a window in few words: what is on top first, no passwords, no menu of the window icon', () => {
  const text = brief({ items: [item('Save'), item('Twin'), item('Twin'), item('Dark', 'check box', { on: false }), item('Secret', 'text field', { password: true, value: 'hunter2' }), item('Copy', 'button', { off: true }), item('Right 90', 'menu item', { part: 'Rotate' })], more: 0, away: [item('System', 'menu item'), item('Print', 'menu item')] } as any);
  assert.match(text.split('\n')[0]!, /^on top "Rotate", menu item: Right 90$/);
  assert.ok(text.includes('Twin (2 times') && text.includes('Dark (off)') && text.includes('can\'t be used now: Copy') && text.includes('Print'));
  assert.ok(!text.includes('hunter2') && !text.includes('System'));
  assert.match(brief(look()), /does not tell Windows/);
  assert.ok(brief(look(...Array.from({ length: 400 }, (_, i) => item(`A rather long button name ${i}`)))).length < 4500);
});

test('after a step only what changed is told', () => {
  const before = look(item('Rotate'), item('Dark', 'check box', { on: false }), item('Old'));
  const text = difference(before, look(item('Rotate'), item('Dark', 'check box', { on: true }), item('New')))!;
  assert.ok(text.includes('New') && text.includes('Dark (on)') && text.includes('No longer there: Old') && !text.includes('Rotate'));
  assert.match(difference(before, before)!, /Nothing/);
  assert.equal(difference(look(item('a')), look(...Array.from({ length: 30 }, (_, i) => item(`b${i}`)))), undefined);
});

test('nothing in a window, and no title, is told before the user said yes', async () => {
  const windows = [win('Letter to my doctor', 'notepad'), win('Vault', 'KeePass')];
  const { see, step, orders } = setup(windows, { found: [] });
  const plan = await step.plan({ say: 'Click "Nope".', on: 'Nope', because: 'asked' }, signal);
  assert.equal(plan.ops[0]!.op, 'guide.see');
  assert.equal(plan.ops[0]!.risk, 'moderate', 'so that it asks');
  await see.plan({}, signal);
  assert.ok(orders.every((o) => o === 'windows'), orders.join());
  await assert.rejects(see.plan({ window: 'nothing like it' }, signal) as Promise<unknown>, (e: Error) => e.message.includes('notepad') && !e.message.includes('doctor') && !/keepass/i.test(e.message));
  await assert.rejects(plan.run(signal, () => {}) as Promise<unknown>, /There is no "Nope"/);
});

test('password managers, administrators and Cinderpanda itself are never read', async () => {
  await assert.rejects(setup([win('Vault', 'KeePass')]).see.plan({}, signal) as Promise<unknown>, /keeps passwords/);
  await assert.rejects(setup([win('Registry', 'regedit', { admin: true })]).see.plan({}, signal) as Promise<unknown>, /administrator/);
  await assert.rejects(setup([win('Cinderpanda', 'Cinderpanda', { path: ME })]).see.plan({}, signal) as Promise<unknown>, /No window of another program/);
});

test('the window in front counts, not one that always stays on top', async () => {
  const windows = [win('Meter', 'meter', { top: true }), win('Small', 'small', { small: true }), win('Picture', 'mspaint'), win('Mail', 'mail')];
  const text = await run(setup(windows).see, {});
  assert.ok(text.includes('Window "Picture"') && text.includes('Other open programs: meter, small, mail') && !text.includes('"Mail"'));
});

test('the answer belongs in the chat, unless the user wants to be shown the place', async () => {
  for (const asked of ['How do I turn it?', 'What does this error mean?', 'Jak to obrócić?']) assert.match(await run(setup([win('P', 'p')], { asked }).see, {}), /Answer in the chat now/, asked);
  for (const asked of ['I can\'t find it, show me where', 'Pokaż mi gdzie', 'Wo ist das?', '¿Dónde está?', 'Où est le bouton ?', 'Dov\'è?', 'Waar zit dat?', 'Onde fica?', 'どこですか', '어디 있어요?', '在哪里?']) assert.match(await run(setup([win('P', 'p')], { asked }).see, {}), /next action is the tool show_next_step/, asked);
});

test('without being asked, it does not point on the screen at first', async () => {
  const { step, shown } = setup([win('P', 'p')], { asked: 'How do I turn it?' });
  const args = { say: 'Click "Rotate".', on: 'Rotate', because: 'asked' };
  await assert.rejects(step.plan(args, signal) as Promise<unknown>, /did not ask to be shown/);
  assert.deepEqual(shown, []);
  assert.match(await run(step, args), /Done/, 'the words of the user may be ones this does not know');
});

test('one step on the screen for each question, more only if the user wants all of them', async () => {
  const args = { say: 'Click "Rotate".', on: 'Rotate' };
  const once = setup([win('P', 'p')]);
  assert.match(await run(once.step, { ...args, because: 'stuck' }), /Done: the user clicked "Rotate"[\s\S]*in the chat/);
  assert.deepEqual([once.shown[0], once.shown.at(-1)], ['guide', 'guide-wait']);
  await assert.rejects(once.step.plan({ ...args, because: 'stuck' }, signal) as Promise<unknown>, /already showed a step/);
  const all = setup([win('P', 'p')]);
  for (let i = 0; i < 2; i++) assert.match(await run(all.step, { ...args, because: 'asked_for_every_step' }), /call show_next_step again/);
  await assert.rejects(all.step.plan({ ...args, say: 'Click "Rotate".\nThen click "Right".', because: 'asked_for_every_step' }, signal) as Promise<unknown>, /Only one step/);
});

test('a step ends with the click, Next or a dialog, and an open menu is not the end of the way', async () => {
  const args = { say: 'Click "Rotate".', on: 'Rotate', because: 'asked' };
  const quiet = { front: true, box: {} };
  assert.match(await run(setup([win('P', 'p')], { views: [look(item('Rotate')), look(item('Rotate'), item('Right 90', 'menu item', { part: 'Popup' }))] }).step, args), /clicked "Rotate"[\s\S]*Right 90[\s\S]*NOT reached yet/);
  assert.match(await run(setup([win('P', 'p')], { watch: [quiet], next: true }).step, args), /pressed Next. Check/);
  assert.match(await run(setup([win('P', 'p')], { watch: [quiet, { ...quiet, blocked: true }] }).step, args), /dialog opened/);
  await assert.rejects(run(setup([win('P', 'p')], { found: [item('Rotate', 'button', { off: true })] }).step, args), /can't be used right now/);
});

const word = (text: string, x: number, y: number) => ({ text, x, y, w: text.length * 10, h: 16 });
const SCREEN = [[word('allegro', 100, 600), word('YouTube', 400, 601), word('Media', 600, 600), word('Expert', 655, 600)], [word('Enter', 100, 40), word('address', 155, 40)]];

test('words on the screen: far apart are two things, and names are found whole first', () => {
  const read = pieces(SCREEN);
  assert.deepEqual(read.map((p) => p.map((w) => w.text).join(' ')), ['Enter address', 'allegro', 'Media Expert', 'YouTube']);
  assert.equal(findWords(read, 'youtube')[0]![0]!.x, 400);
  assert.equal(findWords(read, 'Media Expert')[0]!.length, 2);
  assert.equal(findWords(read, 'address').length, 1);
  assert.deepEqual([findWords(read, 'Reddit'), findWords(read, '...')], [[], []]);
});

test('a window that tells Windows nothing is read from the screen, and one that tells something is not', async () => {
  const silent = setup([win('Web', 'firefox')], { views: [look()], found: [], screen: SCREEN });
  const text = await run(silent.see, {});
  assert.match(text, /Read from the screen[\s\S]*\nEnter address\nallegro \| YouTube \| Media Expert\n/);
  assert.match(await run(silent.step, { say: 'Click YouTube.', on: 'YouTube', because: 'asked', window: 'no such window' }), /clicked on or next to "YouTube"/);
  await assert.rejects(run(setup([win('Web', 'firefox')], { views: [look()], found: [], screen: SCREEN }).step, { say: 'Click Reddit.', on: 'Reddit' }), /There is no "Reddit"[\s\S]*YouTube/);
  const open = setup([win('P', 'p')], { screen: SCREEN });
  await run(open.see, {});
  assert.ok(!open.orders.includes('picture'));
  assert.match(await run(setup([win('Game', 'game')], { views: [look()] }).see, {}), /can't see anything of it/);
});

test('someone who asked to be shown a place is shown it: the model is told once', async () => {
  const s = setup([win('P', 'p')]);
  assert.equal(s.step.owes!(), undefined, 'nothing was looked at yet');
  await run(s.see, {});
  assert.match(s.step.owes!()!.note, /show_next_step/);
  assert.equal(s.step.owes!(), undefined, 'only once');
  const chat = setup([win('P', 'p')], { asked: 'How do I turn this around?' });
  await run(chat.see, {});
  assert.equal(chat.step.owes!(), undefined);
});
