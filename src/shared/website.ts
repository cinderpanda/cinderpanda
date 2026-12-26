// AI websites the user added. Each one is a model of its own, used through its page, with a browser
// session that shares nothing with the others. Shared by all three processes.
//
// Who runs a website and which model answers there is not known, so nothing here says it.

export const WEBSITE = 'website'; // the provider's id. The model's id is the id of the website


// ---- finding a part of a page ----
// How a part was described, the most reliable first. given: a selector typed by hand
export const BY = ['testid', 'id', 'name', 'label', 'placeholder', 'type', 'text', 'given', 'class', 'position'] as const;
export type By = (typeof BY)[number];
// `a >>> b` goes from an element into its shadow tree. text: what the element has to say
export interface Locator { css: string; text?: string; by: By }
// Several descriptions of one part. The first that fits exactly one element counts. tag, role and name
// say what it was, so a weak description never leads to something else after the page has changed.
export interface Picked { list: Locator[]; tag: string; role: string; name: string; opens?: boolean } // opens: it opens a list, so what it says changes with the choice

export const ACTIONS = ['input', 'send', 'newChat', 'think', 'search', 'stop', 'file'] as const;
export type ActionId = (typeof ACTIONS)[number];
export const NEEDED: readonly ActionId[] = ['input', 'send']; // everything else is optional, and can be switched off
// The website's own switches that the user can also set from the chat. keep: they stay as they are on the page.
export const SWITCHES = ['think', 'search'] as const;
export type SwitchId = (typeof SWITCHES)[number];
export const TOGGLE_WISH = ['keep', 'on', 'off'] as const;
export type ToggleWish = (typeof TOGGLE_WISH)[number];

export const RUNS = ['click', 'on', 'off', 'text', 'choose', 'hover'] as const; // hover: only point at it, for menus that open that way
export const WHENS = ['manual', 'newChat', 'message'] as const;
export type Run = (typeof RUNS)[number];
// What the user showed. others: every choice of the list the last click was in, that one too.
export interface Shown { steps: ActionStep[]; others: { name: string; target: Picked }[] }
export interface ActionStep { target?: Picked; run: Run; text: string }
export interface MenuChoice { id: string; name: string; steps: ActionStep[] }
// button: does its steps one after the other. menu: has several choices, each with steps of its own, such as opening
// a list on the page and clicking an entry in it. choice: the one that was taken last
export interface CustomAction { id: string; name: string; kind: 'button' | 'menu'; steps: ActionStep[]; choices: MenuChoice[]; choice: string; when: (typeof WHENS)[number]; off?: boolean } // off: kept, but neither shown in the chat nor done
export const MOST_STEPS = 12;
export const MOST_CHOICES = 40;
export const stepsOf = (a: CustomAction, choice = a.choice): ActionStep[] => (a.kind === 'menu' ? a.choices.find((c) => c.id === choice)?.steps ?? [] : a.steps);
// What must never happen by itself, in the languages Cinderpanda speaks.
const RISKY = /(?<!\p{L})(delete|remove|erase|clear all|pay|buy|purchase|order now|subscribe|upgrade|checkout|log ?out|sign ?out|publish|share|usuń|skasuj|zapłać|kup|wyloguj|opublikuj|udostępnij|löschen|entfernen|bezahlen|kaufen|abmelden|supprimer|effacer|payer|acheter|déconnexion|déconnecter|eliminar|borrar|pagar|comprar|cerrar sesión|excluir|apagar|sair|elimina|cancella|paga|acquista|esci|verwijderen|betalen|kopen|uitloggen|afmelden)(?!\p{L})|削除|支払|購入|ログアウト|删除|支付|购买|退出登录|삭제|결제|구매|로그아웃/iu;
export const isRisky = (a: { name: string } & Partial<CustomAction>, choice = a.choice) => {
  const taken = a.kind === 'menu' ? a.choices?.find((c) => c.id === choice) : undefined;
  return RISKY.test([a.name, taken?.name, ...(a.kind === 'menu' ? taken?.steps ?? [] : a.steps ?? []).map((s) => `${s.target?.name ?? ''} ${s.target?.list.find((l) => l.text)?.text ?? ''}`)].join(' '));
};

// How answers are read. Empty: Cinderpanda works it out from the page.
export const READING = ['answer', 'thinking', 'busy', 'failure', 'skip'] as const;
export type Reading = Record<(typeof READING)[number], string>;

export type SiteLogo = { kind: 'letters' } | { kind: 'brand'; brand: string } | { kind: 'own'; at: number }; // brand: a placeholder. own: the picture is stored apart, at says when
export interface Site {
  id: string;
  name: string;
  url: string;
  logo: SiteLogo;
  actions: Partial<Record<ActionId, Picked>>;
  off: ActionId[]; // what the user switched off. What was chosen for it stays
  think: ToggleWish;
  search: ToggleWish;
  custom: CustomAction[];
  reading: Reading;
  maxSteps: number; // messages Cinderpanda may send by itself for one of the user's
  requestTimeout: number; // seconds until the page has to be open and the message sent
  responseTimeout: number; // seconds without anything new
  explain: boolean; // tell the website's AI about the markers at the start of a chat
  tools: boolean; // the website's AI may ask for Cinderpanda's tools
  accepted?: string; // the host whose terms the user was told about
}
export const SITE_RANGE = { maxSteps: [0, 50], requestTimeout: [10, 300], responseTimeout: [10, 1800] } as const;
export const NEW_SITE: Omit<Site, 'id' | 'name' | 'url'> = { logo: { kind: 'letters' }, actions: {}, off: [], think: 'keep', search: 'keep', custom: [], reading: { answer: '', thinking: '', busy: '', failure: '', skip: '' }, maxSteps: 10, requestTimeout: 60, responseTimeout: 180, explain: true, tools: false };

// ---- addresses ----
export const BAD_ADDRESS = 'Enter a full website address that begins with https:// or http://.';
// The address stays as it was typed. Nothing is added to it.
export function websiteUrl(text: string): string {
  const url = String(text).trim();
  if (!url) return '';
  let u: URL;
  try { u = new URL(url); } catch { throw new Error(BAD_ADDRESS); }
  if (!/^https?:\/\//i.test(url) || !/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) throw new Error(BAD_ADDRESS);
  return url;
}
// Someone may give the address of one single chat, such as /c/1a2b3c4d. A new chat must not land in that one, so this
// is where the website itself begins. Any other address comes back as it is.
const idLike = (x: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(x) || (/^[\w.~:%-]{12,}$/.test(x) && /\d/.test(x) && /[a-z]/i.test(x)) || /^\d{8,}$/.test(x) || /^[0-9a-f]{12,}$/i.test(x);
export function startOf(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  const parts = u.pathname.split('/').filter(Boolean);
  const inside = parts.findIndex(idLike);
  const inQuery = [...u.searchParams.values()].some(idLike);
  const inHash = u.hash.split(/[/=]/).some(idLike);
  if (inside < 0 && !inQuery && !inHash) return url;
  const kept = inside < 0 ? parts : parts.slice(0, inside);
  if (inside >= 0) while (kept.length && /^([a-z]|chats?|conversations?|threads?|messages?)$/i.test(kept.at(-1)!)) kept.pop();
  return `${u.origin}/${kept.join('/')}`;
}
// The host, with or without www. Many websites add or drop that by themselves.
export const siteOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; } };
// Many websites move between example.com, www and chat.example.com by themselves. Those are the same
// website. Another part of the same company, such as login.example.com, is not.
const sameHost = (a: string, b: string) => { const [x, y] = [a, b].sort((p, q) => p.length - q.length) as [string, string]; return x === y || (/[a-z]/i.test(x) && x.split(':')[0]!.includes('.') && y.endsWith(`.${x}`)); };
// Whether an address is still on the user's website, and not less safe than what they entered.
export const onSite = (url: string, home: string) => !!siteOf(url) && sameHost(siteOf(url), siteOf(home)) && /^https?:/i.test(url) && !(/^https:/i.test(home) && /^http:/i.test(url));
export const samePage = (a: string, b: string) => { try { const [x, y] = [new URL(a), new URL(b)]; return siteOf(a) === siteOf(b) && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '') && x.search === y.search && x.hash === y.hash; } catch { return false; } };


const line = (v: unknown, most: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
export function cleanPicked(p: unknown): Picked | undefined {
  const { list, tag, role, name, opens } = (p ?? {}) as Partial<Picked>;
  const good = (Array.isArray(list) ? list : []).filter((l) => l && typeof l.css === 'string' && l.css.trim() && BY.includes(l.by)).slice(0, 10).map((l) => ({ css: l.css.trim().slice(0, 1000), by: l.by, ...(l.text ? { text: line(l.text, 200) } : {}) }));
  return good.length ? { list: good, tag: line(tag, 40), role: line(role, 40), name: line(name, 200), ...(opens ? { opens: true } : {}) } : undefined;
}
const cleanSteps = (l: unknown): ActionStep[] => (Array.isArray(l) ? l : []).slice(0, MOST_STEPS).map((s) => ({ target: cleanPicked(s?.target), run: RUNS.includes(s?.run) ? s.run : 'click', text: String(s?.text ?? '').slice(0, 2000) }));
export function cleanCustom(list: unknown): CustomAction[] {
  return (Array.isArray(list) ? list : []).filter((a) => a && typeof a === 'object').slice(0, 40).map((a): CustomAction => {
    // An action used to be one step, written into the action itself.
    const steps = Array.isArray(a.steps) ? a.steps : a.target || a.run ? [{ target: a.target, run: a.run, text: a.text }] : [];
    const choices = (Array.isArray(a.choices) ? a.choices : []).slice(0, MOST_CHOICES).map((c: any): MenuChoice => ({ id: line(c?.id, 60), name: line(c?.name, 60), steps: cleanSteps(c?.steps) })).filter((c: MenuChoice, i: number, l: MenuChoice[]) => c.id && c.name && l.findIndex((x) => x.id === c.id) === i);
    const c: CustomAction = { id: line(a.id, 60), name: line(a.name, 60), kind: a.kind === 'menu' ? 'menu' : 'button', steps: cleanSteps(steps), choices, choice: choices.some((x: MenuChoice) => x.id === a.choice) ? a.choice : '', when: WHENS.includes(a.when) ? a.when : 'manual', ...(a.off === true ? { off: true } : {}) };
    return isRisky(c) ? { ...c, when: 'manual' } : c;
  }).filter((a, i, l) => a.id && a.name && l.findIndex((x) => x.id === a.id) === i);
}
// Takes over what makes sense and keeps the rest as it was.
export function cleanSite(now: Site, next: Partial<Site>): Site {
  const w = { ...now, ...next };
  const number = (k: keyof typeof SITE_RANGE) => { const n = Math.round(Number(w[k])); const [min, max] = SITE_RANGE[k]; return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : now[k]; };
  const wish = (k: SwitchId) => (TOGGLE_WISH.includes(w[k]) ? w[k] : now[k]);
  const { logo } = w;
  const custom = cleanCustom(w.custom);
  return {
    id: now.id, name: line(w.name, 60) || now.name, url: websiteUrl(w.url),
    logo: logo?.kind === 'own' ? { kind: 'own', at: Number(logo.at) || 0 } : logo?.kind === 'brand' && /^[a-z]{2,20}$/.test(logo.brand) ? { kind: 'brand', brand: logo.brand } : { kind: 'letters' },
    actions: Object.fromEntries(ACTIONS.flatMap((k) => { const p = cleanPicked(w.actions?.[k]); return p ? [[k, p]] : []; })), off: ACTIONS.filter((k) => !NEEDED.includes(k) && Array.isArray(w.off) && w.off.includes(k)), think: wish('think'), search: wish('search'), custom,
    reading: Object.fromEntries(READING.map((k) => [k, String(w.reading?.[k] ?? now.reading[k]).trim().slice(0, 500)])) as Reading,
    maxSteps: number('maxSteps'), requestTimeout: number('requestTimeout'), responseTimeout: number('responseTimeout'), explain: !!w.explain, tools: !!w.tools, ...(w.accepted ? { accepted: line(w.accepted, 200) } : {}),
  };
}

// ---- a configuration as a file ----
// Everything that says how a website is used. No sign-in, no chats and no agreement to terms. Whether its AI may use
// Cinderpanda's tools is left out too, so a file from someone else can never allow that.
const CARRIED = ['actions', 'off', 'think', 'search', 'custom', 'reading', 'maxSteps', 'requestTimeout', 'responseTimeout', 'explain'] as const;
export type SiteConfig = Pick<Site, (typeof CARRIED)[number]>;
export interface SiteFile { name: string; url: string; logo: { kind: 'letters' } | { kind: 'brand'; brand: string } | { kind: 'own'; url: string }; config: SiteConfig } // own: the picture itself, as a data address
const FILE_VERSION = 1;
export const NO_SITE_FILE = 'This file is not a website configuration from Cinderpanda.';
export const NEWER_SITE_FILE = 'This file was made by a newer version of Cinderpanda. Update Cinderpanda first.';
export const configOf = (site: Partial<Site>) => Object.fromEntries(CARRIED.flatMap((k) => (site[k] === undefined ? [] : [[k, site[k]]]))) as unknown as SiteConfig;
export const siteFile = (site: Site, picture?: string): string => `${JSON.stringify({ cinderpanda: 'website', version: FILE_VERSION, name: site.name, url: site.url, logo: site.logo.kind !== 'own' ? site.logo : picture ? { kind: 'own', url: picture } : { kind: 'letters' }, config: configOf(site) }, null, 2)}\n`;
export function readSiteFile(text: string): SiteFile {
  let f: any;
  try { f = JSON.parse(text); } catch { throw new Error(NO_SITE_FILE); }
  if (f?.cinderpanda !== 'website' || !f.config || typeof f.config !== 'object') throw new Error(NO_SITE_FILE);
  if (Number(f.version) > FILE_VERSION) throw new Error(NEWER_SITE_FILE);
  const logo = f.logo?.kind === 'own' && typeof f.logo.url === 'string' && f.logo.url.length < 900_000 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(f.logo.url) ? { kind: 'own' as const, url: f.logo.url }
    : f.logo?.kind === 'brand' && typeof f.logo.brand === 'string' && /^[a-z]{2,20}$/.test(f.logo.brand) ? { kind: 'brand' as const, brand: f.logo.brand } : { kind: 'letters' as const };
  return { name: line(f.name, 60), url: websiteUrl(f.url ?? ''), logo, config: configOf(cleanSite({ ...NEW_SITE, id: 'file', name: 'file', url: '' }, configOf(f.config))) };
}

// ---- what the page looks like right now ----
// valid: can be used. invalid: something else was found, or several. missing: nothing was found.
// unset: the user has to choose it. unavailable: it works, just not at this moment.
export type CheckStatus = 'valid' | 'invalid' | 'missing' | 'unset' | 'unavailable';
export interface Check {
  status: CheckStatus;
  why: string;
  by: 'chosen' | 'found' | ''; // found: Cinderpanda recognized it by its label or role
  how?: By;
  label?: string; // what it says on the page
  on?: boolean | null; // for a switch. null: the page doesn't say
  usable: boolean; // it is there and of the right kind
}
export type Checks = Record<string, Check>; // by action, and `custom:<id>`
// in: signed in. ready: the page can be used and asks for nothing. guest: the same, but it offers a
// sign-in. out: it asks for one. person: it wants a code or a check that only a person can do.
export type Auth = 'unknown' | 'in' | 'ready' | 'guest' | 'out' | 'person';
export const needsUser = (a: Auth) => a === 'out' || a === 'person';
export interface PageStatus {
  url: string;
  checks: Checks;
  file: { accept: string; multiple: boolean } | null;
  busy: boolean | null; // null: the page gives no sign
  auth: Auth;
  flipped?: Partial<Record<SwitchId, boolean>>; // switches the user pressed on the page itself since the last look
  stop?: Picked; // the button that was only there while an answer was written, seen by itself
}
export interface Look {
  url: string;
  token: string; // of the message this answer belongs to. Empty: the page was loaded anew and no longer knows what was sent
  text: string; // the answer so far, as Markdown, without the thinking
  thinking: string; // what the page shows of it, as Markdown
  folded: boolean; // the page has thinking that is folded up, or can't be told apart from the answer yet
  echo: boolean; // the user's message was found on the page, or the answer that was read there is still on it
  busy: boolean | null; sawBusy: boolean;
  quiet: number; // milliseconds since the answer or the thinking last changed
  failure: string; alert: string;
  answerSelector: string; // a selector that fits the answer, to show in the settings
  auth: Auth;
}
export interface SiteLive { id: string; open: boolean; loading: boolean; url: string; title: string; back: boolean; forward: boolean; auth: Auth; detail?: string; page?: PageStatus; picking?: string; recording?: { name: string; count: number }; working: boolean } // picking: what is being chosen on the page. recording: the user shows the steps of an action. working: a task uses it
export interface SiteSaved { auth: Auth; at?: number; opened?: number; checks?: Checks } // from the last time it was open
export interface SiteInfo { site: Site; saved: SiteSaved; found?: string } // found: the selector that fitted the last answer
export interface Choice { picked: Picked; kind: string }
export interface Tried { ok: boolean; text: string }
export interface Done { problem?: string; later?: boolean } // later: it is done before the next message
export interface StopFound extends Tried { picked?: Picked }

// ---- what the user can do about a problem ----
// Every problem says what went wrong. This adds what usually helps. The first that fits counts.
const FIXES: [RegExp, string][] = [
  [/did not let Cinderpanda's script run|script failed on this page|website did not react\.$/i, 'Reload the website with the round arrow above it and try again. If it stays like this, the website blocks it, and the words after the colon say why.'],
  [/asks you to sign in|wants a sign-in/i, 'Sign in on the page of the website, then try again.'],
  [/The page says: /, 'Read what the page says, and close or answer it there. Then try again.'],
  [/could not be opened/i, 'Check your internet connection and the address under Websites. If it opens in your normal browser, raise "Time to open and send".'],
  [/takes only \d+ characters/, 'Send a shorter message, or attach the text as a file.'],
  [/Step \d+ of \d+/, 'Open the website\'s configuration, press "Record" at this action and click through it once more. If a list takes long to open there, try again first.'],
  [/message box/i, 'Look at the page: a notice or a sign-in may be in front of the chat. If it looks normal, open the configuration, press "Choose" at "Message box" and click it.'],
  [/send button/i, 'Write a letter into the message box on the page, so that the button shows. Then open the configuration, press "Choose" at "Send" and click it.'],
  [/did not take the attached files|only one file|doesn't take this picture/i, 'Attach fewer or smaller files, or choose the file button again in the configuration.'],
  [/answer was not found|no answer was found|no answer after it/i, 'Look at the page. If the answer is there, press "Try again". If that happens each time, open the configuration, then "How answers are read", and enter a selector for the answer.'],
  [/shows another chat|page anew|could not be found there again/i, 'Leave the page alone while it answers, and press "Try again". Cinderpanda goes back to the right chat by itself.'],
  [/still writing|writing right now/i, 'Wait until the website is done, or stop it there yourself.'],
  [/Nothing new came from the website/, 'Press "Continue" to read the rest. For slow answers, raise "Time to wait for an answer" in the configuration.'],
  [/on or off|did not react to the click/i, 'Try the button on the page yourself. If it works there, make an action of your own for it with "Record".'],
  [/Several parts|not found on the page|no longer on this page|Something else is in its place|not on the page right now|has not been chosen/i, 'Open the configuration and choose this part again on the page.'],
];
export const fixFor = (problem: string | undefined): string => (problem ? FIXES.find(([re]) => re.test(problem))?.[1] ?? '' : '');
export const ALL_FIXES = FIXES.map(([, text]) => text).filter(Boolean);

// Kept in the core for each website: which chat belongs to which chat there.
export interface WebsiteThread {
  site: string; url: string;
  seq: number; // up to where the website knows this chat
  tail: string; // the last message sent, to recognize the chat by
  tools?: string[]; skills?: string[]; // what its AI was told about already
  // A message whose answer is not in yet. sure: it was seen to be sent. before: what was already answered to the same request. code: see relay.ts
  pending?: { seq: number; text: string; token: string; sure: boolean; before: string; code?: string };
}
// accept: what the page's file field takes. null: it has none. answer: a selector that fitted the last answer
export interface WebsiteData { threads: Record<string, WebsiteThread>; accept?: string | null; answer?: string; ends?: 'sign' | 'silence' }

export const WINDOW_CLOSED = 'The website was closed.';
export const RELOADED = 'The website loaded its page anew.';
export const SESSION_ENDED = 'The website\'s session was closed under Websites.';
export const SIGN_IN = 'The website asks you to sign in.';
export const NO_ADDRESS = 'Enter the address of this website under Websites first.';

// What the page itself shows while a part is being chosen. The window sends it in the user's language.
export const PICK_WORDS = ['Button', 'Link', 'Text field', 'List to choose from', 'Checkbox', 'Switch', 'File field', 'Something else', 'Click to choose it', 'Esc: cancel', 'Alt and click: use the page itself', 'Arrow up: the part around it',
  'This part comes from another website inside the page, so it can\'t be chosen.', 'This is not a text field, so nothing can be written there.', 'This is a text field, but a button is needed.', 'This is not a list to choose from.', 'This is neither a file field nor a button.', 'It doesn\'t say whether it is on or off, so it can\'t be switched reliably.'] as const;

// Whether an `accept` attribute lets a kind of file through. Without the attribute everything goes.
export function accepts(accept: string, name: string, mime: string): boolean {
  const list = accept.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  return !list.length || list.some((x) => (x.startsWith('.') ? name.toLowerCase().endsWith(x) : x.endsWith('/*') ? mime.startsWith(x.slice(0, -1)) : x === '*' || x === mime));
}

// ---- markers ----
export type Marker = 'continue' | 'complete' | 'waiting' | 'error';
// The one that stops the most counts when there are several.
const STRICT: Marker[] = ['error', 'waiting', 'complete', 'continue'];
const ONE = '[`*_]*\\\\?(?:<|&lt;)\\s*AGENT_(CONTINUE|COMPLETE|WAITING|ERROR)\\s*/?\\\\?(?:>|&gt;)[`*_]*';
const ALONE = new RegExp(`^\\s*${ONE}\\s*$`, 'i');
const LAST = new RegExp(`\\s*${ONE}\\s*$`, 'i');

// A marker counts when it stands on a line of its own or at the very end. One that is only talked
// about, inside a sentence or a block of code, does not.
export function readMarkers(text: string): { text: string; marker?: Marker } {
  const found: string[] = [];
  let fence = '';
  const lines = text.split('\n').filter((line) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (f) { if (!fence) fence = f; else if (f[0] === fence[0] && f.length >= fence.length) fence = ''; return true; }
    const m = fence ? undefined : ALONE.exec(line)?.[1];
    if (m) found.push(m.toLowerCase());
    return !m;
  });
  let rest = lines.join('\n').trimEnd();
  for (let m = fence ? null : LAST.exec(rest); m; m = LAST.exec(rest)) { found.push(m[1]!.toLowerCase()); rest = rest.slice(0, m.index).trimEnd(); }
  return { text: rest.trim(), marker: STRICT.find((x) => found.includes(x)) };
}
// While an answer is still being written, half a marker at its end must not flash up.
export const withoutHalfMarker = (text: string) => readMarkers(text).text.replace(/\n?[`*]*<\s*A?G?E?N?T?_?[A-Z]*$/, '');

export const EXPLAIN = `(Note from the app this message comes from. For longer tasks you can work in several messages. End each reply with exactly one of these markers on its own last line, written as inline code:
\`<AGENT_CONTINUE>\` if you want to go on with the next step by yourself
\`<AGENT_COMPLETE>\` if the task is finished
\`<AGENT_WAITING>\` if you need an answer or approval from me
\`<AGENT_ERROR>\` if you can't go on because of an error
The app removes the marker. Don't mention this note.)`;
export const GO_ON = 'Continue with the next step. End with one of the markers again.';
