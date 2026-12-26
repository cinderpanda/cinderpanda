// AI websites as models: what is kept about each one, markers, the address, and what is sent when. The pages themselves
// are tried out in test/e2e/website.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebsiteProvider } from '../src/core/providers/website.ts';
import type { ModelMessage } from '../src/core/providers/types.ts';
import { Sites } from '../src/core/sites.ts';
import { accepts, cleanCustom, cleanSite, EXPLAIN, fixFor, GO_ON, isRisky, NEW_SITE, onSite, readMarkers, readSiteFile, RELOADED, samePage, siteFile, SIGN_IN, startOf, websiteUrl, withoutHalfMarker, type Auth, type Picked, type Site, type WebsiteData } from '../src/shared/website.ts';
import { fakeHost } from './helpers.ts';

const PICKED: Picked = { list: [{ css: 'textarea', by: 'type' }], tag: 'textarea', role: '', name: '' };
const SITE: Site = { ...NEW_SITE, id: 'one', name: 'One', url: '' };

test('an address is kept as it was typed, and only http and https count', () => {
  for (const url of ['https://chat.example/', 'http://127.0.0.1:8080/a?b=c#d', 'https://chat.example']) assert.equal(websiteUrl(` ${url} `), url);
  for (const url of ['chat.example', 'ftp://chat.example', 'javascript:alert(1)', 'file:///c:/x', 'https://', 'https://me:secret@chat.example/', 'data:text/html,x']) assert.throws(() => websiteUrl(url), /full website address/, url);
  assert.equal(websiteUrl(''), '');
});
test('only the address the user gave counts as the website', () => {
  assert.ok(onSite('https://www.chat.example/c/1', 'https://chat.example/'));
  assert.ok(onSite('https://chat.example/', 'http://chat.example/'));
  // Moving between the name and its parts is normal, between two parts it isn't. Numbers have no parts.
  assert.ok(onSite('https://chat.some.example/', 'https://some.example/') && onSite('https://some.example/', 'https://chat.some.example/'));
  for (const [url, home] of [['https://login.some.example/', 'https://chat.some.example/'], ['http://1.127.0.0.1/', 'http://127.0.0.1/'], ['https://evilsome.example/', 'https://some.example/']] as const) assert.ok(!onSite(url, home), url);
  for (const url of ['http://chat.example/', 'https://chat.example.evil.test/', 'https://login.example/', 'https://chat.example:8443/', 'about:blank', '']) assert.ok(!onSite(url, 'https://chat.example/'), url);
  assert.ok(samePage('https://chat.example/c/1/', 'https://www.chat.example/c/1'));
  assert.ok(!samePage('https://chat.example/#/1', 'https://chat.example/#/2'));
});
test('settings stay in their limits, and bad values keep the old ones', () => {
  const w = cleanSite(SITE, { id: 'other', name: '  ', url: 'https://a.example', maxSteps: 999, requestTimeout: NaN, responseTimeout: 1, search: 'maybe' as any, reading: { answer: ' .x ', other: 'y' } as any, actions: { input: PICKED, send: { list: [] } as any, evil: PICKED } as any,
    custom: [{ id: 'a', name: 'Fast', run: 'on', text: '', when: 'message' }, { id: 'a', name: 'Same id' }, { id: 'b', name: 'Delete chat', run: 'click', text: '', when: 'message' }, { id: 'c', name: 'Odd', run: 'explode', when: 'always' }] as any });
  assert.deepEqual([w.id, w.name, w.maxSteps, w.requestTimeout, w.responseTimeout, w.search, w.reading.answer, 'other' in w.reading, Object.keys(w.actions)], ['one', 'One', 50, 60, 10, 'keep', '.x', false, ['input']]);
  assert.deepEqual(w.custom.map((c) => [c.id, c.steps[0]!.run, c.when]), [['a', 'on', 'message'], ['b', 'click', 'manual'], ['c', 'click', 'manual']], 'something that deletes never happens by itself');
  for (const name of ['Delete chat', 'Log out', 'Kup teraz', 'Usuń czat', '削除', 'Pay now']) assert.ok(isRisky({ name }), name);
  for (const name of ['Search', 'Display', 'Payload view', 'Research', 'Model']) assert.ok(!isRisky({ name }), name);
});
test('the address of one chat is told apart from where the website begins', () => {
  for (const [url, start] of [['https://a.example/c/68f1c2aa-1111-4222-8333-abcdefabcdef', 'https://a.example/'], ['https://a.example/chat/9f8e7d6c5b4a3f21', 'https://a.example/'], ['https://a.example/a/chat/s/68f1c2aa-1111-4222-8333-abcdefabcdef', 'https://a.example/'], ['https://a.example/app/9f8e7d6c5b4a3f21?x=1', 'https://a.example/app'], ['https://a.example/?id=68f1c2aa-1111-4222-8333-abcdefabcdef', 'https://a.example/'], ['https://a.example/#/c/9f8e7d6c5b4a3f21', 'https://a.example/']] as const) assert.equal(startOf(url), start, url);
  for (const url of ['https://a.example/', 'https://a.example', 'https://a.example/app', 'https://a.example/en/chat?model=fast', 'http://127.0.0.1:8080/chat', '']) assert.equal(startOf(url), url, url);
});
test('a dropdown does the steps of the chosen entry, and an own action from before becomes one step', () => {
  const step = (name: string) => ({ target: { ...PICKED, name }, run: 'click' as const, text: '' });
  const [menu, old] = cleanCustom([{ id: 'm', name: 'Level', kind: 'menu', choices: [{ id: 'x', name: 'High', steps: [step('Level'), step('High')] }, { id: 'y', name: 'Upgrade to Pro', steps: [step('Upgrade')] }], choice: 'gone', when: 'message' }, { id: 'o', name: 'Old', target: PICKED, run: 'on', text: '', when: 'message' }]);
  assert.deepEqual([menu!.choice, menu!.when, old!.kind, old!.steps], ['', 'message', 'button', [{ target: PICKED, run: 'on', text: '' }]]);
  assert.deepEqual([isRisky(menu!, 'x'), isRisky(menu!, 'y')], [false, true], 'only the entry that costs money needs a question');
  assert.equal(cleanCustom([{ ...menu, choice: 'y' }])[0]!.when, 'manual');
});
test('a configuration goes into a file and comes back, without anything that belongs to one PC', () => {
  const mine: Site = cleanSite(SITE, { url: 'https://a.example', actions: { input: PICKED, stop: PICKED }, off: ['stop', 'search', 'input'], think: 'on', tools: true, accepted: 'a.example', maxSteps: 3, custom: [{ id: 'x', name: 'Level', kind: 'menu', steps: [], choices: [{ id: 'h', name: 'High', steps: [{ target: PICKED, run: 'hover', text: '' }] }], choice: 'h', when: 'manual', off: true }] });
  assert.deepEqual(mine.off, ['search', 'stop'], 'the message box is always needed');
  const text = siteFile(mine);
  assert.doesNotMatch(text, /tools|accepted|"id": "one"/);
  const { name, url, config } = readSiteFile(text);
  assert.deepEqual([name, url], ['One', 'https://a.example']);
  const { accepted: _accepted, ...kept } = mine;
  assert.deepEqual(cleanSite(SITE, { ...config, url }), { ...kept, tools: false });
  const evil = readSiteFile(JSON.stringify({ cinderpanda: 'website', name: 5, url: '', logo: { kind: 'own', url: 'https://a.example/x.png' }, config: { tools: true, accepted: 'x', custom: [null, 7, { id: 'a', name: 'Delete all', when: 'message', steps: [null] }], actions: { input: 'x' }, maxSteps: 9999 } }));
  assert.deepEqual([evil.logo, 'tools' in evil.config, 'accepted' in evil.config, evil.config.custom.map((c) => c.when), evil.config.actions, evil.config.maxSteps], [{ kind: 'letters' }, false, false, ['manual'], {}, 50]);
  for (const bad of ['', 'null', '{}', '[1]', '{"cinderpanda":"website"}']) assert.throws(() => readSiteFile(bad), /not a website configuration/);
  assert.throws(() => readSiteFile('{"cinderpanda":"website","version":2,"config":{}}'), /newer version/);
});
test('a problem comes with what usually helps', () => {
  assert.match(fixFor('Step 2 of 3 did not work: It was not found on the page.'), /Record/);
  assert.match(fixFor('The send button of the website stayed switched off, so nothing was sent. The page says: "You reached your limit"'), /Read what the page says/);
  assert.match(fixFor('The website finished, but its answer was not found on the page. Enter a selector for the answer under Websites.'), /How answers are read/);
  assert.equal(fixFor('Something nobody knows'), '');
});
test('a marker counts on a line of its own or at the end, never inside a sentence or code', () => {
  for (const [text, marker, rest] of [
    ['Done.\n\n`<AGENT_COMPLETE>`', 'complete', 'Done.'], ['Next\n<AGENT_CONTINUE>', 'continue', 'Next'], ['Next **<agent_continue>**', 'continue', 'Next'], ['A &lt;AGENT_WAITING&gt;', 'waiting', 'A'], ['\\<AGENT_ERROR\\>', 'error', ''],
    ['Use `<AGENT_CONTINUE>` to go on.', undefined, 'Use `<AGENT_CONTINUE>` to go on.'], ['```\n<AGENT_CONTINUE>\n```', undefined, '```\n<AGENT_CONTINUE>\n```'], ['No marker', undefined, 'No marker'],
    ['a\n<AGENT_CONTINUE>\nb\n<AGENT_ERROR>', 'error', 'a\nb'], ['a\n<AGENT_CONTINUE>\n<AGENT_COMPLETE>', 'complete', 'a'], ['a\n<AGENT_COMPLETE>\n<AGENT_WAITING>', 'waiting', 'a'],
  ] as const) assert.deepEqual(readMarkers(text), { text: rest, marker }, text);
  assert.equal(withoutHalfMarker('Hello\n\n`<AGENT_COM').trim(), 'Hello');
});
test('files go only where the file field takes them', () => {
  assert.ok(accepts('', 'a.zip', 'application/zip'));
  assert.ok(accepts('.pdf, image/*', 'A.PDF', 'application/pdf') && accepts('.pdf, image/*', 'a.png', 'image/png'));
  assert.ok(!accepts('.pdf, image/*', 'a.docx', 'application/x'));
});

// A page that answers at once. `script` says what, `over` changes single steps.
type Over = Partial<Record<string, (p: any) => unknown>>;
function world(script: string[], settings: Partial<Site> = {}, over: Over = {}) {
  let data: WebsiteData = { threads: {} };
  const site: Site = { ...SITE, id: 'test', name: 'test', url: 'https://chat.example/', explain: false, ...settings };
  const ops: string[] = [];
  const sent: string[] = [];
  const page = { url: 'https://chat.example/', texts: [] as string[], token: '', answer: '', n: 0, on: false, thinking: '', folded: false, accept: '.pdf,.png' as string | null, auth: 'ready' as Auth };
  const status = () => ({ url: page.url, checks: { input: { status: 'valid', why: '', by: 'chosen', usable: true } }, file: page.accept === null ? null : { accept: page.accept, multiple: true }, busy: false, auth: page.auth });
  const steps: Record<string, (p: any) => unknown> = {
    open: status, status, fill: () => ({}), attach: () => ({}), act: () => ({}), unfold: () => { page.folded = false; return {}; },
    newChat: () => { page.url = 'https://chat.example/'; page.texts = []; return status(); },
    go: (p) => { page.url = p.url; return status(); },
    submit: (p) => { sent.push(p.text); page.texts.push(p.text); page.token = p.token; page.answer = script.shift() ?? 'nothing more'; if (page.url === 'https://chat.example/') page.url = `https://chat.example/c/${++page.n}`; return {}; },
    look: () => ({ url: page.url, token: page.token, text: page.answer, thinking: page.thinking, folded: page.folded, echo: true, busy: false, sawBusy: true, quiet: 5000, failure: '', alert: '', answerSelector: '.a', auth: page.auth }),
    has: (p) => ({ found: page.texts.includes(p.text) }), rejoin: (p) => { const found = page.texts.includes(p.text); if (found) page.token = p.token; return { found }; },
  };
  const deps = {
    host: fakeHost({ website: async (op, p) => { ops.push(op); return (over[op] ?? steps[op]!)(p); } }), protocol: 'RULES {{tools}}', learned() {},
    sites: { all: () => [site], get: (id: string) => (id === site.id ? site : undefined), saved: () => ({ auth: page.auth, checks: { think: { status: 'valid' as const, why: '', by: 'found' as const, usable: true, on: page.on } } }), data: () => structuredClone(data), keepData: (_: string, d: WebsiteData) => { data = structuredClone(d); } }, files: async () => [] as { name: string; data: Uint8Array }[],
  };
  const p = new WebsiteProvider(deps);
  const notices: string[] = [];
  const holds: string[] = [];
  const thoughts: string[] = [];
  const TOOL = { name: 'read_file', description: 'Reads a file', params: { path: { type: 'string', description: 'Which one', required: true } } } as any;
  const turn = (messages: ModelMessage[], signal = new AbortController().signal, id = 'c') => p.turn({ taskId: 't', conversationId: id, model: 'test', round: 1, system: 'SECRET SYSTEM', skills: [], tools: site.tools ? [TOOL] : [], messages: messages.map((entry, i) => ({ seq: i + 1, entry })) }, { signal, onText() {}, onThinking() {}, onReasoning: (t) => { thoughts.push(t); }, onRelay() {}, onNotice: (k) => { notices.push(k); }, onHold: (person) => { holds.push(person ? 'person' : 'sign-in'); return (went) => { holds.push(went ? 'went on' : 'gave up'); }; } });
  return { p, turn, sent, ops, page, steps, notices, holds, thoughts, deps, site, data: () => data };
}
const me = (content: string, more = {}): ModelMessage => ({ role: 'user', content, ...more });
const ai = (content: string): ModelMessage => ({ role: 'assistant', content });

test('only the user\'s words are sent, each once, and follow-ups stay in the same chat', async () => {
  const w = world(['One', 'Two']);
  assert.equal((await w.turn([me('Hi'), me('[Automatic note from Cinderpanda, not the user] secret')])).text, 'One');
  assert.equal((await w.turn([me('Hi'), ai('One'), me('And now?')])).text, 'Two');
  assert.deepEqual(w.sent, ['Hi', 'And now?']);
  assert.equal(w.ops.filter((o) => o === 'newChat').length, 1);
});
test('markers send the next step, up to the limit', async () => {
  const w = world(['A\n<AGENT_CONTINUE>', 'B\n<AGENT_CONTINUE>', 'C\n<AGENT_COMPLETE>'], { explain: true });
  assert.deepEqual(await w.turn([me('Go')]), { text: 'A\n\nB\n\nC', toolCalls: [], finish: 'stop' });
  assert.deepEqual(w.sent, [`Go\n\n${EXPLAIN}`, GO_ON, GO_ON]);
  const none = await world(['A\n<AGENT_CONTINUE>'], { maxSteps: 0 }).turn([me('Go')]);
  assert.match(none.unfinished!, /limit of 0/);
  // Choosing Continue goes on where it stopped, and keeps what was said.
  const x = world(['A\n<AGENT_CONTINUE>', 'B\n<AGENT_COMPLETE>'], { maxSteps: 0 });
  await x.turn([me('Go')]);
  assert.equal((await x.turn([me('Go'), ai('A')])).text, 'A\n\nB');
  assert.deepEqual(x.sent, ['Go', GO_ON]);
});
test('a message that was sent is never sent again, one that was not is', async () => {
  const w = world(['Late'], {}, {});
  const stop = new AbortController();
  const look = w.steps.look!;
  w.steps.look = (p) => { stop.abort(); return look(p); };
  await assert.rejects(w.turn([me('Hi')], stop.signal), /Cancelled|aborted/);
  w.steps.look = look;
  assert.equal((await w.turn([me('Hi')])).text, 'Late');
  assert.deepEqual(w.sent, ['Hi']);

  let refuse = true;
  const k = world(['Yes'], { explain: true });
  const submit = k.steps.submit!;
  k.steps.submit = (p) => (refuse ? { problem: 'kept' } : submit(p));
  await assert.rejects(k.turn([me('Hi')]), /did not take the message/);
  refuse = false;
  assert.equal((await k.turn([me('Hi')])).text, 'Yes');
  assert.deepEqual(k.sent, [`Hi\n\n${EXPLAIN}`], 'the first message that arrives explains the markers');
});
test('a chat that is gone on the website starts anew with what was said, and says so', async () => {
  const w = world(['One', 'Two']);
  await w.turn([me('Hi')]);
  w.page.texts = ['someone else'];
  w.page.token = '';
  assert.equal((await w.turn([me('Hi'), ai('One'), me('More')])).text, 'Two');
  assert.match(w.sent[1]!, /^Our conversation so far:\n\n## Me\nHi\n\n## Earlier answer\nOne\n\nMy new message:\n\nMore$/);
  assert.ok(w.notices.includes('website-lost'));
});
test('a chat that gets its address late, or another one, stays the same chat', async () => {
  // The address changes only after the answer was complete.
  const w = world(['One', 'Two']);
  await w.turn([me('Hi')]);
  w.page.url = 'https://chat.example/chat/9f8e7d6c5b4a3f21';
  assert.equal((await w.turn([me('Hi'), ai('One'), me('More')])).text, 'Two');
  assert.deepEqual([w.sent, w.notices.includes('website-lost'), w.data().threads.c!.url], [['Hi', 'More'], false, 'https://chat.example/chat/9f8e7d6c5b4a3f21']);
  // The message is taken off the page while the answer is written, at the same address.
  const x = world(['Long']);
  const look = x.steps.look!;
  let n = 0;
  x.steps.look = (p) => { n++; return { ...look(p) as object, echo: n === 1, quiet: n > 8 ? 5000 : 0, busy: n <= 8 }; };
  assert.equal((await x.turn([me('Hi')])).text, 'Long');
});
test('writing that loads the page anew begins again, and the message is sent once', async () => {
  const w = world(['One']);
  const fill = w.steps.fill!;
  let n = 0;
  w.steps.fill = (p) => { if (!n++) { w.page.url = 'https://chat.example/c/9f8e7d6c5b4a3f21'; throw new Error(RELOADED); } return fill(p); };
  const submit = w.steps.submit!;
  let m = 0;
  w.steps.submit = (p) => (m++ ? submit(p) : { problem: 'moved' });
  assert.equal((await w.turn([me('Hi')])).text, 'One');
  assert.deepEqual([w.sent, n], [['Hi'], 3]);
});
test('a problem on the page is passed on in its own words', async () => {
  const w = world(['One']);
  w.steps.submit = () => ({ problem: 'off', say: 'You reached your limit' });
  await assert.rejects(w.turn([me('Hi')]), /stayed switched off, so nothing was sent\. The page says: "You reached your limit"/);
});
test('pictures the page doesn\'t take are never silently left out', async () => {
  const w = world(['ok']);
  await w.turn([me('Look', { pictures: ['iVBORxx'] })]);
  assert.ok(w.ops.includes('attach'));
  const x = world(['ok']);
  x.page.accept = null;
  assert.equal(x.p.capsOf('test').vision, true);
  await assert.rejects(x.turn([me('Look', { pictures: ['iVBORxx'] })]), /doesn't take this picture, so nothing was sent/);
  assert.deepEqual(x.sent, []);
  assert.equal(x.p.capsOf('test').vision, false, 'from now on it gets the text in the picture');
});
test('documents go as files when the page takes them, otherwise as their text without remarks for tools', async () => {
  const doc = 'Sum it up\n\n[Document the user attached: "a.pdf" (PDF). The document tools open it as attached/a.pdf. More.]\n"""\nInside\n"""';
  const w = world(['ok']);
  w.deps.files = async () => [{ name: 'a.pdf', data: new Uint8Array([1]) }];
  await w.turn([me(doc)]);
  assert.deepEqual(w.sent, ['Sum it up\n\n[Attached document: a.pdf]']);
  const x = world(['ok']);
  x.page.accept = '.png';
  x.deps.files = w.deps.files;
  await x.turn([me(doc)]);
  assert.deepEqual(x.sent, ['Sum it up\n\n[Attached document: a.pdf]\n"""\nInside\n"""']);
  assert.ok(x.notices.includes('website-docs'));
});
test('chats take turns, and one that gives up lets the others go on', async () => {
  const w = world(['One', 'Three']);
  const stop = new AbortController();
  const a = w.turn([me('1')], undefined, 'a');
  const b = w.turn([me('2')], stop.signal, 'b');
  const c = w.turn([me('3')], undefined, 'c');
  stop.abort();
  await assert.rejects(b, /Cancelled/);
  assert.equal((await a).text, 'One');
  assert.equal((await c).text, 'Three');
  assert.deepEqual(w.sent, ['1', '3']);
});

// ---- signing in ----
test('a message waits for the sign-in and is then sent once', async () => {
  const w = world(['Hello']);
  w.page.auth = 'out';
  setTimeout(() => { w.page.auth = 'in'; }, 900);
  assert.equal((await w.turn([me('Hi')])).text, 'Hello');
  assert.deepEqual([w.sent, w.holds], [['Hi'], ['sign-in', 'went on']]);
});
test('a sign-in that runs out halfway pauses, and only what did not arrive is sent again', async () => {
  // It was sent, and the page asks for a sign-in instead of showing the answer.
  const w = world(['Late']);
  const look = w.steps.look!;
  let first = true;
  w.steps.look = (p) => { if (first) { first = false; w.page.auth = 'out'; setTimeout(() => { w.page.auth = 'in'; }, 800); throw new Error(RELOADED); } return look(p); };
  assert.equal((await w.turn([me('Hi')])).text, 'Late');
  assert.deepEqual([w.sent, w.holds], [['Hi'], ['sign-in', 'went on']]);
  // The page went to a sign-in when Send was pressed, and the message never got there.
  const x = world(['Now']);
  const submit = x.steps.submit!;
  let refuse = true;
  x.steps.submit = (p) => { if (refuse) { refuse = false; x.page.auth = 'person'; setTimeout(() => { x.page.auth = 'in'; }, 800); throw new Error(SIGN_IN); } return submit(p); };
  assert.equal((await x.turn([me('Hi')])).text, 'Now');
  assert.deepEqual(x.sent, ['Hi']);
  assert.equal(x.holds.at(-1), 'went on');
});
test('stopping while it waits for a sign-in ends the waiting and sends nothing', async () => {
  const w = world(['Never']);
  w.page.auth = 'out';
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  await assert.rejects(w.turn([me('Hi')], stop.signal), /Cancelled|aborted/);
  assert.deepEqual([w.sent, w.holds], [[], ['sign-in', 'gave up']]);
});

// ---- own steps and tools ----
test('the user\'s own steps are done when they should be, and one that fails is said', async () => {
  const step = (id: string, when: 'manual' | 'newChat' | 'message', target: Picked | undefined = PICKED) => ({ id, name: id, kind: 'button' as const, steps: target ? [{ target, run: 'click' as const, text: '' }] : [], choices: [], choice: '', when });
  const done: string[] = [];
  const w = world(['One', 'Two'], { search: 'on', custom: [step('start', 'newChat'), step('each', 'message'), step('never', 'manual'), { ...step('empty', 'message'), steps: [] }] }, { act: (p) => { done.push(p.on === undefined ? p.id : `${p.id} ${p.on}`); return p.id === 'each' ? { problem: 'It was not found on the page.' } : {}; } });
  await w.turn([me('Hi')]);
  await w.turn([me('Hi'), ai('One'), me('More')]);
  assert.deepEqual(done, ['start', 'search true', 'each', 'search true', 'each']);
  assert.ok(w.notices.includes('website-act:each') && w.sent.length === 2);
});
test('thinking is handed over apart from the answer, in full, and its switch is set before each message', async () => {
  const set: unknown[] = [];
  const w = world(['One\n<AGENT_CONTINUE>', 'Two'], { think: 'on', search: 'off' }, { act: (p) => { set.push([p.id, p.on]); return {}; } });
  const submit = w.steps.submit!;
  let n = 0;
  w.steps.submit = (p) => { w.page.thinking = `Part of thought ${++n}`; w.page.folded = true; return submit(p); };
  w.steps.unfold = () => { w.page.folded = false; w.page.thinking = `All of thought ${n}`; return {}; };
  assert.equal((await w.turn([me('Hi')])).text, 'One\n\nTwo');
  assert.equal(w.thoughts.at(-1), 'All of thought 1\n\nAll of thought 2');
  assert.deepEqual(set, [['think', true], ['search', false], ['think', true], ['search', false]]);
  assert.equal(w.p.capsOf('test').thinking, true);
  const x = world(['One'], {}, { act: (p) => { set.push(p.id); return {}; } });
  await x.turn([me('Hi')]);
  assert.equal(set.length, 4, 'what the user never set stays as it is');
  assert.equal(x.p.capsOf('test').thinking, false);
});
test('with tools, the website gets the rules once, and its requests come back as tool calls', async () => {
  const w = world([], { tools: true });
  const submit = w.steps.submit!;
  const answers = [(c: string) => `I look.\n\n@tool read_file\n@arg path\nC:/a.txt\n@end\n\n[cinderpanda:${c}:continue]`, (c: string) => `It says hello.\n\n[cinderpanda:${c}:done]`];
  w.steps.submit = (p) => { const r = submit(p); w.page.answer = answers.shift()!(/Reply code: (\w+)/.exec(p.text)![1]!); return r; };
  const one = await w.turn([me('Read a.txt')]);
  assert.match(w.sent[0]!, /SECRET SYSTEM[\s\S]*RULES[\s\S]*read_file[\s\S]*## User\nRead a\.txt/);
  assert.equal(w.p.capsOf('test').tools, true);
  assert.deepEqual(one.toolCalls.map((c) => [c.name, c.args]), [['read_file', { path: 'C:/a.txt' }]], JSON.stringify(one));
  const two = await w.turn([me('Read a.txt'), { role: 'assistant', content: one.text, toolCalls: one.toolCalls }, { role: 'tool', name: 'read_file', callId: one.toolCalls[0]!.id, content: 'hello' }]);
  assert.equal(two.text, 'It says hello.');
  assert.match(w.sent[1]!, /## Result of read_file\nhello/);
  assert.ok(!/RULES|SECRET/.test(w.sent[1]!), 'told only once');
});

// ---- what is kept ----
function shelf(old?: any) {
  const rows = new Map<string, string>(Object.entries(old ?? {}).map(([k, v]) => [k, JSON.stringify(v)]));
  let changes = 0;
  const open = () => new Sites({ value: (k) => (rows.has(k) ? JSON.parse(rows.get(k)!) : undefined), keep: (k, v) => { rows.set(k, JSON.stringify(v)); }, drop: (k) => { rows.delete(k); }, together: (fn) => fn() }, () => { changes++; });
  return { rows, open, sites: open(), changes: () => changes };
}
test('nothing is there before the user adds it', () => { assert.deepEqual(shelf().sites.list(), []); });
test('a switch pressed on the page itself counts where one is set from here, and only there', () => {
  const s = shelf();
  const { id } = s.sites.add({ url: 'https://a.example/', name: '' }).site;
  assert.equal(s.sites.get(id)!.name, 'a.example', 'without a name it is called by its address');
  s.sites.save(id, { think: 'on' });
  s.sites.note(id, { flipped: { think: false, search: true } });
  assert.deepEqual([s.sites.get(id)!.think, s.sites.get(id)!.search], ['off', 'keep']);
  // The button that stops an answer is taken over when it was seen, but never in place of a chosen one.
  s.sites.note(id, { stop: PICKED });
  s.sites.note(id, { stop: { ...PICKED, tag: 'button' } });
  assert.deepEqual(s.sites.get(id)!.actions.stop, PICKED);
});
test('websites don\'t touch each other: adding, changing, copying and deleting', () => {
  const s = shelf();
  const a = s.sites.add({ url: 'https://some.example/', name: 'Work' }).site;
  const b = s.sites.add({ url: 'https://some.example/', name: 'Home' }).site;
  assert.notEqual(a.id, b.id);
  s.sites.save(a.id, { actions: { input: PICKED }, name: 'Work 1', id: 'x', accepted: 'evil' } as any);
  assert.deepEqual(s.sites.get(b.id), b);
  assert.deepEqual([s.sites.get(a.id)!.name, s.sites.get(a.id)!.accepted], ['Work 1', undefined]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1]);
  s.sites.setLogo(a.id, png);
  assert.throws(() => s.sites.setLogo(b.id, new TextEncoder().encode('<svg onload=alert(1)>')), /could not be used/);
  s.sites.keepData(a.id, { threads: { c: { site: 'some.example', url: 'u', seq: 1, tail: '' } } });
  s.sites.note(a.id, { auth: 'in' });
  const c = s.sites.duplicate(a.id, 'Work 1 (2)').site;
  assert.deepEqual(s.sites.list().map((x) => x.site.name), ['Work 1', 'Work 1 (2)', 'Home'], 'the copy stands next to it');
  assert.deepEqual([c.actions.input, s.sites.logo(c.id)], [PICKED, s.sites.logo(a.id)]);
  assert.deepEqual([s.sites.data(c.id).threads, s.sites.saved(c.id).auth], [{}, 'unknown'], 'a session of its own');
  s.sites.save(c.id, { logo: { kind: 'letters' } });
  assert.ok(s.sites.logo(a.id) && !s.sites.logo(c.id), 'the logos are independent from then on');
  s.sites.remove(a.id);
  assert.ok(![...s.rows.keys()].some((k) => k.includes(a.id)), 'nothing is left of it');
  assert.deepEqual(s.open().list().map((x) => x.site.name), ['Work 1 (2)', 'Home']);
  assert.throws(() => s.sites.save(a.id, {}), /no longer there/);
  for (let i = 0; i < 60; i++) s.sites.add({ url: 'https://some.example/', name: `N${i}` });
  assert.equal(s.sites.list().length, 62);
});
test('another address forgets what was learned, and terms have to be confirmed for each company', () => {
  const s = shelf();
  const a = s.sites.add({ url: 'https://some.example/', name: 'A' }).site;
  s.sites.keepData(a.id, { threads: {}, answer: '.x' });
  s.sites.save(a.id, { url: 'https://some.example/start' });
  assert.equal(s.sites.data(a.id).answer, '.x');
  s.sites.save(a.id, { url: 'https://other.example/' });
  assert.equal(s.sites.data(a.id).answer, undefined);
  assert.throws(() => s.sites.add({ url: 'https://chatgpt.com/', name: 'B' }), /terms/);
  assert.throws(() => s.sites.save(a.id, { url: 'https://claude.ai/' }), /terms/);
  assert.equal(s.sites.add({ url: 'https://chatgpt.com/', name: 'B', accepted: true }).site.accepted, 'chatgpt.com');
  assert.throws(() => s.sites.add({ url: 'nothing', name: 'C' }), /full website address/);
});
test('clearing a session forgets its chats, signing out does not', () => {
  const s = shelf();
  const { id } = s.sites.add({ url: 'https://a.example/', name: 'A' }).site;
  s.sites.keepData(id, { threads: { c: { site: '', url: '', seq: 1, tail: '' } }, answer: '.x' });
  s.sites.note(id, { auth: 'unknown' });
  assert.ok(s.sites.data(id).threads.c);
  s.sites.note(id, { fresh: true });
  assert.deepEqual(s.sites.data(id), { threads: {}, answer: '.x' });
});
