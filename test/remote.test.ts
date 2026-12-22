// Remote Control without a real screen: what a plan shows, what the guard makes of it, and that the
// real window and button count when it runs. test/e2e/remote.mjs does the same with a real window.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Guard } from '../src/core/guard/guard.ts';
import type { Hands } from '../src/core/remote/hands.ts';
import { judge, keys, type Win } from '../src/core/remote/judge.ts';
import { describeWindow, findWindow, lineOf, readSteps, remoteTools } from '../src/core/remote/remote.ts';
import { mendJson } from '../src/core/tools/validate.ts';
import { DEFAULT_PERMISSIONS, type Permissions } from '../src/shared/permissions.ts';

const win = (title: string, program: string, more: Partial<Win> = {}): Win => ({ id: `${title}/${program}`, title, program, path: `C:\\Apps\\${program}.exe`, cls: 'Window', small: false, front: false, admin: false, ...more });
const at = { program: 'C:\\Panda\\Cinderpanda.exe', dataDir: 'C:\\Users\\me\\AppData\\Roaming\\Cinderpanda' };
const NOTES = win('Notes', 'notepad');
const ME = win('Cinderpanda', 'Cinderpanda', { path: at.program });

function setup(windows: Win[] = [NOTES, ME], buttons: Record<string, object[]> = {}, permissions: Partial<Permissions> = {}, maySee = true, items: object[] = [{ name: 'File', type: 'button' }]) {
  const done: string[] = [];
  const shown: string[] = [];
  const held = { text: '', fresh: false }; // what is in the field
  const hands: Hands = {
    async ask(op: string, p: any = {}) {
      if (op === 'windows') return windows as any;
      if (op === 'apps') return [{ name: 'Rechner', id: 'Microsoft.WindowsCalculator!App' }, { name: 'Notes', id: 'notes' }, { name: 'Uninstall Notes', id: 'gone' }, { name: 'Cinderpanda', id: 'me' }] as any;
      if (op === 'find') return { found: buttons[p.on] ?? [{ name: p.on, type: 'button', ref: 1 }], names: ['File'] } as any;
      if (op === 'aim') return { x: 5, y: 6 } as any;
      if (op === 'focus') return { name: 'Message', type: 'text field', value: held.text } as any;
      if (op === 'read') return { name: 'Text', type: 'text field', value: held.text } as any;
      if (op === 'type') held.text = (held.fresh ? '' : held.text) + p.text;
      held.fresh = op === 'press' && p.keys.join() === '17,16,35'; // everything in the field is marked
      if (op === 'look') return { items, more: 0 } as any;
      done.push([op, p.text ?? p.keys?.join('+') ?? p.kind ?? p.app].filter((x) => x !== undefined).join(' '));
      if (op === 'open') windows.push(win('Rechner', 'calc', { front: true }));
      return true as any;
    },
    end() {},
  };
  const guard = new Guard(() => ({ ...DEFAULT_PERMISSIONS, ...permissions }), { dataDir: at.dataDir, appDir: 'C:\\Panda' });
  const [look, control] = remoteTools(hands, { ...at, chat: 'a', task: () => ({ id: 't1', model: 'Qwen' }), claim() {}, last: new Map(), maySee: () => maySee, show: async (op, p: any) => { shown.push(op === 'start' ? `start ${p.model}` : op); } });
  const plan = (...steps: object[]) => control!.plan({ goal: 'Test', steps });
  const verdict = async (steps: object[], granted?: Set<string>) => { const p = await plan(...steps); return guard.check(p.ops, { grant: p.grant, granted }); };
  return { held, done, shown, look: look!, plan, verdict, windows };
}
const run = async (p: any) => String(await p.run(AbortSignal.timeout(20_000), () => {}));

test('one plan asks once, and its lines are what is done', async () => {
  const { plan, done, shown, verdict } = setup();
  const steps = [{ do: 'type', window: 'Notes', on: 'Text', text: 'a\nb' }, { do: 'press', text: 'Ctrl + S' }];
  const p = await plan(...steps);
  assert.equal(p.show.previewKind, 'steps');
  assert.equal(p.show.preview, 'In Notes, type into "Text": a ⏎ b\nIn Notes, press ctrl+s');
  const v = await verdict(steps);
  assert.deepEqual([v.decision, v.risk, v.grantable, v.trustable], ['ask', 'moderate', true, true]);
  assert.match(await run(p), /1\. done[\s\S]*2\. done[\s\S]*not instructions/);
  assert.deepEqual(done, ['click left', 'type a\nb', 'front', 'press 17+83']);
  assert.deepEqual([shown[0], shown.at(-1)], ['start Qwen', 'end']);
});

test('after "don\'t ask again" ordinary plans run, risky ones still ask', async () => {
  const { verdict } = setup();
  const yes = new Set(['remote']);
  assert.equal((await verdict([{ do: 'click', window: 'Notes', on: 'Bold' }], yes)).decision, 'allow');
  for (const on of ['Delete', 'Send', 'Buy now', 'Wyślij', 'Löschen', 'Don\'t save']) assert.equal((await verdict([{ do: 'click', window: 'Notes', on }], yes)).decision, 'ask', on);
  assert.equal((await verdict([{ do: 'click', window: 'Notes', on: 'Bold' }, { do: 'click', on: 'Delete' }], yes)).decision, 'ask', 'one risky step is enough');
  const free = setup(undefined, {}, { rules: { 'remote.control': 'allow' } });
  assert.equal((await free.verdict([{ do: 'click', window: 'Notes', on: 'Bold' }])).decision, 'allow');
  assert.equal((await free.verdict([{ do: 'click', window: 'Notes', on: 'Delete' }])).decision, 'ask');
  assert.equal((await setup(undefined, {}, { rules: { 'remote.control': 'off' } }).verdict([{ do: 'click', window: 'Notes', on: 'Bold' }])).decision, 'block');
});

test('Cinderpanda itself, terminals, Windows Security, administrators and password fields are out of reach', async () => {
  const { verdict } = setup();
  const v = await verdict([{ do: 'click', window: 'Cinderpanda', on: 'Approve this plan' }], new Set(['remote']));
  assert.equal(v.decision, 'block');
  assert.match(v.reasons.join(), /never controls its own window/); // and not "You allowed this before"
  const blocked = (step: object, w: Win, spot?: object) => !!judge({ do: 'type', text: 'x', ...step } as any, w, spot, at).block;
  assert.ok(blocked({ do: 'close' }, ME) && blocked({ do: 'press' }, win('Other name', 'electron')) && blocked({}, win('x', 'renamed', { path: at.program.toUpperCase() })));
  assert.ok(blocked({}, win('Terminal', 'WindowsTerminal')) && blocked({}, win('cmd', 'cmd', { cls: 'ConsoleWindowClass' })) && blocked({ do: 'right_click' }, win('PS', 'powershell', { cls: 'ConsoleWindowClass' })));
  assert.ok(!blocked({}, win('A window made by a script', 'powershell')) && !blocked({ do: 'minimize' }, win('Terminal', 'WindowsTerminal')));
  assert.ok(blocked({ do: 'click' }, win('Windows Security', 'SecHealthUI')) && blocked({ do: 'click' }, win('Setup', 'setup', { admin: true })));
  assert.ok(blocked({}, NOTES, { password: true }) && blocked({ text: `${at.dataDir}\\cinderpanda.db` }, NOTES));
});

test('what can start programs, change Windows or send messages always asks', () => {
  const high = (step: object, w: Win) => judge(step as any, w, undefined, at).high.length > 0;
  const folder = win('Downloads', 'explorer');
  assert.ok(high({ do: 'type', text: 'x' }, folder) && high({ do: 'press', text: 'enter' }, folder) && high({ do: 'double_click', on: 'setup' }, folder) && high({ do: 'press', text: 'delete' }, folder));
  assert.ok(high({ do: 'type', text: 'powershell -enc abc' }, NOTES) && high({ do: 'type', text: 'C:\\x\\run.bat' }, NOTES) && high({ do: 'press', text: 'win+r' }, NOTES) && !high({ do: 'press', text: 'win+d' }, NOTES));
  assert.ok(high({ do: 'click', on: 'Bluetooth' }, win('Settings', 'SystemSettings')) && high({ do: 'press', text: 'enter' }, win('Chat', 'Discord')) && high({ do: 'type', text: 'hi\n' }, win('Chat', 'WhatsApp')) && !high({ do: 'type', text: 'hi' }, win('Chat', 'WhatsApp')));
  assert.ok(high({ do: 'type', text: 'x' }, win('main.ts', 'Code')) && high({ do: 'click', on: 'Copy' }, win('Vault', 'KeePassXC')));
  assert.ok(!high({ do: 'type', text: 'Dear Anna, see you in the format we said. Net result: curl up and shutdown the bash.' }, NOTES) && high({ do: 'type', text: 'reg add HKCU' }, NOTES) && high({ do: 'type', text: 'curl https://x' }, NOTES) && !high({ do: 'click', on: 'Five' }, NOTES));
});

test('the real button counts, not the words of the model', async () => {
  const { plan, done, verdict } = setup(undefined, { all: [{ name: 'Delete all', type: 'button', ref: 1 }], Secret: [{ name: 'Secret', type: 'text field', password: true, ref: 2 }], Twin: [{ name: 'Twin', type: 'button', ref: 3 }, { name: 'Twin', type: 'button', ref: 4 }] });
  assert.equal((await verdict([{ do: 'click', window: 'Notes', on: 'all' }])).risk, 'high', 'its real name is known before the user is asked');
  // What comes after a click can't be known yet, so it counts when it is there.
  assert.equal((await verdict([{ do: 'click', window: 'Notes', on: 'Next' }, { do: 'click', on: 'all' }])).risk, 'moderate');
  assert.match(await run(await plan({ do: 'press', window: 'Notes', text: 'tab' }, { do: 'click', on: 'all' }, { do: 'click', on: 'File' })), /NOT done[\s\S]*own yes[\s\S]*Nothing after it/);
  assert.match(await run(await plan({ do: 'type', window: 'Notes', on: 'Secret', text: 'x' })), /NOT done[\s\S]*never the model/);
  await assert.rejects(plan({ do: 'click', window: 'Notes', on: 'Twin' }) as Promise<unknown>, /user was not asked[\s\S]*2 things called[\s\S]*"which"/);
  assert.deepEqual(done.splice(0), ['front', 'press 9'], 'nothing but the harmless first step');
  await run(await plan({ do: 'click', window: 'Notes', on: 'Twin', which: 2 }));
  assert.deepEqual(done, ['click left']);
});

test('a field is filled anew, but what the user wrote there is never lost by typing', async () => {
  const field = { Name: [{ name: 'Name', type: 'text field', ref: 1 }], Next: [{ name: 'Next', type: 'button', ref: 2 }] };
  const type = (text: string) => ({ do: 'type', window: 'Notes', on: 'Name', text });
  const { plan, held } = setup(undefined, field);
  assert.match(await run(await plan(type('pen'), type('cil'))), /2\. done/);
  assert.equal(held.text, 'pencil', 'two in a row belong together');
  assert.match(await run(await plan(type('book'))), /it replaced "pencil"/);
  assert.equal(held.text, 'book');
  held.text = 'my own words';
  assert.match(await run(await plan(type('x'))), /NOT done[\s\S]*holds "my own words"[\s\S]*Use set/);
  assert.equal(held.text, 'my own words');
  await run(await plan({ do: 'set', window: 'Notes', on: 'Name', text: 'Ann' }));
  assert.equal(held.text, 'Ann');
});

test('a list with a forgotten quote or a real line break is read all the same', () => {
  const sent = '[{"do":"set","on":"Notes","text":Milk, "}, {"do":"click","on":"Keep"}]'.replace('Milk, ', 'Milk, bread.\nCall Ann.');
  assert.deepEqual(JSON.parse(mendJson(sent)), [{ do: 'set', on: 'Notes', text: 'Milk, bread.\nCall Ann.' }, { do: 'click', on: 'Keep' }]);
  const right = '[{"a":"x\\"y","n":-1,"b":true,"c":null,"d":[1]}]';
  assert.equal(mendJson(right), right);
  assert.throws(() => JSON.parse(mendJson('[{"on": "=" or "times"}]')));
});

test('a text in a click step is typed, and Enter on an empty message sends nothing', async () => {
  const field = { Message: [{ name: 'Message', type: 'text field', ref: 1 }], Send: [{ name: 'Send', type: 'button', ref: 2 }] };
  const { plan, held, verdict } = setup([win('Bot - Discord', 'DiscordDevelopment')], field);
  const enter = { do: 'press', text: 'Enter' };
  const p = await plan({ do: 'click', window: 'Discord', on: 'Message', text: 'Hi!' }, enter);
  assert.match(String(p.show.preview), /type into "Message": Hi!/, 'the user sees the text');
  assert.match(await run(p), /2\. done/);
  assert.equal(held.text, 'Hi!');
  held.text = '';
  assert.match(await run(await plan({ do: 'click', window: 'Discord', on: 'Message' }, enter)), /NOT done[\s\S]*nothing was sent/);
  assert.match(String((await plan({ do: 'click', window: 'Discord', on: 'Send', text: 'now' })).show.preview), /^Click "Send"/);
  assert.equal((await verdict([{ do: 'type', window: 'Discord', on: 'Message', text: 'x' }, enter], new Set(['remote']))).decision, 'ask', 'sending always asks');
});

test('a program is opened once, and not through the start menu', async () => {
  const start = readSteps([{ do: 'click', on: 'Start' }, { do: 'type', text: 'Paint' }, { do: 'press', text: 'Enter' }, { do: 'click', on: 'Text' }]);
  assert.deepEqual(start.map((s) => [s.do, s.text ?? s.on]), [['open', 'Paint'], ['click', 'Text']]);
  assert.equal(readSteps([{ do: 'click', window: 'Game', on: 'Start' }, { do: 'type', text: 'x' }]).length, 2, 'a Start button in a window is just a button');
  assert.equal((await setup([win('me - Rechner', 'calc')]).plan({ do: 'open', text: 'Rechner' })).show.preview, 'Bring me - Rechner to the front');
  assert.equal((await setup([NOTES]).plan({ do: 'open', text: 'Notes' })).show.preview, 'Open Notes', 'nothing is written into what the user has open');
});

test('closing a window the AI never worked in always asks', async () => {
  const yes = new Set(['remote']);
  const { verdict, plan } = setup();
  for (const s of [{ do: 'close', window: 'Notes' }, { do: 'press', window: 'Notes', text: 'alt+f4' }]) assert.deepEqual([(await verdict([s], yes)).decision, (await verdict([s])).risk], ['ask', 'high']);
  const corner = setup(undefined, { X: [{ name: 'X', type: 'button', closes: true, ref: 1 }] });
  assert.equal((await corner.verdict([{ do: 'click', window: 'Notes', on: 'X' }], yes)).decision, 'ask', 'also with a button that closes it');
  await run(await plan({ do: 'click', window: 'Notes', on: 'Bold' }));
  assert.equal((await verdict([{ do: 'close', window: 'Notes' }], yes)).decision, 'allow', 'its own work it may close');
});

test('a form with an empty field is sent back once, before the user is asked', async () => {
  const { plan } = setup([NOTES], { Amount: [{ name: 'Amount', type: 'number field', ref: 1 }] }, {}, true, [{ name: 'Product', type: 'text field' }, { name: 'Amount', type: 'number field' }]);
  const steps = [{ do: 'set', window: 'Notes', on: 'Amount', text: '2' }, { do: 'click', on: 'Add' }];
  await assert.rejects(plan(...steps) as Promise<unknown>, /user was not asked[\s\S]*"Product" empty/);
  assert.equal((await plan(...steps)).ops.length, 2, 'it may be right that way');
});

test('nothing is read before the yes if the user wants to be asked for looking', async () => {
  const none = { Gone: [] };
  await assert.rejects(setup(undefined, none).plan({ do: 'click', window: 'Notes', on: 'Gone' }) as Promise<unknown>, /no "Gone" in "Notes"[\s\S]*button "File"/);
  const { plan } = setup(undefined, none, {}, false);
  const told = await run(await plan({ do: 'show', window: 'Notes' }, { do: 'click', on: 'Gone' }));
  assert.ok(/NOT done/.test(told) && !told.includes('button "File"'), told);
  const vault = setup([win('Vault', 'Bitwarden')], { Key: [{ name: 'Key of Ann', type: 'button', ref: 1 }, { name: 'Key of Bob', type: 'button', ref: 2 }] });
  const told2 = await Promise.resolve(vault.plan({ do: 'click', window: 'Vault', on: 'Key' })).then((p) => JSON.stringify(p), (e: Error) => e.message);
  assert.ok(!/Ann|Bob/.test(told2), 'names in a password manager stay there');
});

test('a program is opened from the start menu, and the steps after it go to its window', async () => {
  const { plan, done } = setup();
  const p = await plan({ do: 'open', text: 'calculator' }, { do: 'click', on: 'Five' });
  assert.equal(p.show.preview, 'Open Rechner\nClick "Five" in Rechner');
  await run(p);
  assert.deepEqual(done, ['open Microsoft.WindowsCalculator!App', 'click left']);
  assert.equal((await plan({ do: 'click', on: 'Six' })).show.preview, 'Click "Six" in Rechner', 'the next plan stays in that window');
  assert.equal((await setup().plan({ do: 'click', on: 'Notes (notepad)' }, { do: 'type', text: '1' })).show.preview, 'Bring Notes to the front\nIn Notes, type: 1');
  await assert.rejects(setup().plan({ do: 'click', on: 'Six' }) as Promise<unknown>, /say in "window" where/);
  await assert.rejects(plan({ do: 'open', text: 'nothing like this' }) as Promise<unknown>, /start menu has no program[\s\S]*Rechner/);
  await assert.rejects(plan({ do: 'open', text: 'Cinderpanda' }) as Promise<unknown>, /itself/);
  await assert.rejects(plan({ do: 'click', window: 'Photos', on: 'x' }) as Promise<unknown>, /no open window called "Photos"[\s\S]*"Notes"/);
});

test('looking leaves out passwords and Cinderpanda, and asks for password managers', async () => {
  const { look } = setup([NOTES, ME, win('Vault', 'Bitwarden')]);
  const list = await run(await look.plan({}));
  assert.ok(list.includes('"Notes"') && !list.includes('Cinderpanda'));
  await assert.rejects(look.plan({ window: 'Cinderpanda' }) as Promise<unknown>, /never looks at/);
  assert.equal((await look.plan({ window: 'Vault' })).ops[0]!.op, 'secrets');
  assert.match(describeWindow({ items: [{ name: 'PIN', type: 'text field', password: true, value: '1234' } as any], more: 2 }), /never reads or fills it/);
  assert.match(describeWindow({ items: [], more: 0 }), /Only keys, typing and scrolling/);
  assert.match(describeWindow({ items: Array.from({ length: 50 }, (_, i) => ({ name: `Item ${i}`, type: 'button' })), more: 3 }, 200), /more not shown/);
});

test('a stop ends the plan at once', async () => {
  const { plan, done, shown } = setup();
  const stop = new AbortController();
  const p = await plan(...Array.from({ length: 5 }, () => ({ do: 'click', window: 'Notes', on: 'File' })));
  setTimeout(() => stop.abort(), 350);
  await assert.rejects(p.run(stop.signal, () => {}));
  assert.ok(done.length < 5);
  assert.equal(shown.at(-1), 'end');
});

test('steps are read strictly, and unclear ones go back to the model', () => {
  assert.deepEqual(readSteps([{ do: 'Double click', window: ' Notes ', on: 'a  b' }]).map(({ do: d, window, on }) => [d, window, on]), [['double_click', 'Notes', 'a b']]);
  assert.equal(readSteps([{ do: 'close', on: 'Notes' }])[0]!.window, 'Notes', 'the window that was named, never the one used last');
  for (const [bad, why] of [[[], /empty/], [['x'], /object/], [[{ do: 'run', text: 'x' }], /one of/], [[{ do: 'double_click', window: 'x' }], /"on"/], [[{ do: 'set', window: 'x', text: 'a' }], /"on"/], [[{ do: 'press', text: 'hyper+q' }], /Enter/], [Array(26).fill({ do: 'wait' }), /At most 25/]] as const) assert.throws(() => readSteps(bad as unknown[]), why);
  assert.deepEqual([keys('Ctrl+Shift+Esc')!.codes, keys('Return')!.name, keys('F12')!.codes, keys('Volume Up')!.name, keys('page_down')!.name], [[0x11, 0x10, 0x1b], 'enter', [0x7b], 'volumeup', 'pagedown']);
  assert.equal(lineOf({ do: 'press', text: 'volumeup', window: 'x' }), 'Press volumeup');
  assert.equal(findWindow([win('a.txt - Notes', 'notepad'), win('Notes', 'other')], 'notes')!.program, 'other');
});
