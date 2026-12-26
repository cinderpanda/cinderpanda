// Runs inside a website the user added, in a world of its own: it sees the page's elements, but shares no
// variables with the page. It finds the parts of the page, writes a message, sends it and reads the
// answer that belongs to it. It does nothing by itself, only what sites.ts asks for.
//
// `driver` is handed to the page as text, so it can't use anything from outside itself.
import type { ActionId, ActionStep, Auth, By, Check, Checks, CustomAction, Locator, Look, PageStatus, Picked, Reading, StopFound, SwitchId, Tried } from '../shared/website.ts';

// answer: a selector that fitted before
export interface PageConfig { actions: Partial<Record<ActionId, Picked>>; off: ActionId[]; custom: CustomAction[]; reading: Reading; answer: string }
export type PageOp = 'status' | 'fill' | 'attach' | 'submit' | 'halt' | 'look' | 'rejoin' | 'unfold' | 'act' | 'test' | 'newChat' | 'has' | 'step' | 'choices' | 'catchStop';
// What website-picker.ts uses of it.
export interface Parts { visible(el: Element): boolean; label(el: Element): string; words(s?: string | null): string; describe(el: Element): Picked; unfit(el: Element, what: string): string; pressed(el: Element): boolean | null; isText(el: Element): boolean; isChat(el: Element): boolean }

export function driver() {
  const g = globalThis as any;
  if (g.__cinderpandaSite) return;

  interface Sent { token: string; text: string; before: Map<number, number>; old: WeakSet<Element>; alerts: WeakSet<Element>; at: number; rejoined?: boolean }
  let config: PageConfig;
  let sent: Sent | undefined;
  let idle: string | undefined; // what the send button looks like while nothing is written and nothing runs
  let sawBusy = false;
  let echo: Element | undefined;
  let last = '';
  let changedAt = Date.now();
  let dirty = true;
  let halted = false;
  let movedAt = Date.now(); // when anything on the page changed last
  let echoed = false; // the message was found on the page at least once
  let area: Element[] = []; // where the answer was read last
  let from = ''; // the address where it was read last, and how the answer began there
  let opening = '';
  let looks = new Set<string>(); // how the buttons at the message box looked before it was sent, because some pages make them all anew
  let there = new WeakSet<Element>(); // everything on the page when the message was sent
  // Buttons near the message box that came while an answer was written. Those that go again afterwards stop it.
  let came = new Map<HTMLElement, { picked: Picked; at: number }>();
  let stopFound: Picked | undefined;

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const until = async <T>(fn: () => T, ms: number, every = 100): Promise<T | undefined> => { for (const end = Date.now() + ms; ;) { const r = fn(); if (r) return r; if (Date.now() > end) return undefined; await wait(every); } };
  // `a >>> b` goes on inside the shadow tree of what `a` found.
  const all = (selector: string): HTMLElement[] => {
    if (!selector) return [];
    try {
      return selector.split(' >>> ').reduce<{ in: ParentNode[]; hits: HTMLElement[] }>(({ in: roots, hits }, part, i) => {
        const next = (i ? hits.flatMap((h) => h.shadowRoot ?? []) : roots).flatMap((r) => [...r.querySelectorAll<HTMLElement>(part)]);
        return { in: roots, hits: next };
      }, { in: [document], hits: [] }).hits;
    } catch { throw new Error(`This selector is not valid: ${selector}`); }
  };
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (el as any).checkVisibility({ visibilityProperty: true }) as boolean; };
  const words = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const label = (el: Element) => words(el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent);
  const off = (el: Element) => (el as any).disabled === true || el.getAttribute('aria-disabled') === 'true' || [...el.classList].some((c) => c.endsWith('--disabled'));
  const BUTTONS = 'button, [role="button"]';

  // ---- what an element is ----
  const TEXT_TYPES = /^(text|search|email|url|tel|password|number|)$/;
  const typeOf = (el: Element) => (el.getAttribute('type') ?? '').toLowerCase();
  const isText = (el: Element) => el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && TEXT_TYPES.test(typeOf(el))) || (el as HTMLElement).isContentEditable;
  const isFile = (el: Element) => el.tagName === 'INPUT' && typeOf(el) === 'file';
  const isButton = (el: Element) => !isText(el) && el.tagName !== 'SELECT' && !isFile(el);
  const roleOf = (el: Element) => el.getAttribute('role') ?? '';
  const pressed = (el: Element): boolean | null => {
    if (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type)) return el.checked;
    const has = '[aria-pressed], [aria-checked], input[type=checkbox]';
    const at = el.matches(has) ? el : el.querySelector(has);
    if (at instanceof HTMLInputElement) return at.checked;
    const v = at?.getAttribute('aria-pressed') ?? at?.getAttribute('aria-checked') ?? el.getAttribute('data-state');
    return /^(true|on|checked)$/.test(v ?? '') ? true : /^(false|off|unchecked)$/.test(v ?? '') ? false : null;
  };
  // Why an element can't do a job. Empty: it can. what: an action, or what one of the user's own does
  const unfit = (el: Element, what: string): string => {
    if (what === 'input' || what === 'text') return isText(el) ? '' : 'This is not a text field, so nothing can be written there.';
    if (what === 'choose') return el.tagName === 'SELECT' ? '' : 'This is not a list to choose from.';
    if (what === 'file') return isFile(el) || isButton(el) ? '' : 'This is neither a file field nor a button.';
    if (what === 'on' || what === 'off') return !isButton(el) ? 'This is a text field, but a button is needed.' : pressed(el) === null ? 'It doesn\'t say whether it is on or off, so it can\'t be switched reliably.' : '';
    return isButton(el) || what === 'search' || what === 'think' ? '' : 'This is a text field, but a button is needed.';
  };

  // ---- describing an element ----
  // Names made by programs change with every version of a website. What it is and what it says stays.
  const steady = (id: string) => /^[a-z][\w:-]*$/i.test(id) && id.length < 60 && !/\d{3,}|[:_-][a-z]?\d+|^r\d|^:|[0-9a-f]{8,}/i.test(id) && !(/\d/.test(id) && /[A-Z]/.test(id));
  const hitsIn = (root: ParentNode, css: string) => { try { return [...root.querySelectorAll(css)]; } catch { return []; } };
  const quote = (v: string) => `"${v.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`;
  const candidates = (el: Element, lead: string): Locator[] => {
    const tag = el.tagName.toLowerCase();
    const out: Locator[] = [];
    const attribute = (name: string, by: By, own = true) => { const v = el.getAttribute(name); if (v && v.length < 120 && (by !== 'testid' || !/\d{4,}|[0-9a-f]{10,}/i.test(v))) out.push({ css: `${own ? tag : ''}[${name}=${quote(v)}]`, by }); };
    for (const a of ['data-testid', 'data-test-id', 'data-test', 'data-qa', 'data-cy']) attribute(a, 'testid', false);
    if (el.id && steady(el.id)) out.push({ css: `#${CSS.escape(el.id)}`, by: 'id' });
    attribute('name', 'name');
    attribute('aria-label', 'label');
    attribute('title', 'label');
    attribute('placeholder', 'placeholder');
    attribute('data-placeholder', 'placeholder');
    if (roleOf(el) && isText(el)) out.push({ css: `${tag}[role=${quote(roleOf(el))}]`, by: 'type' });
    if (typeOf(el) && /^(submit|file|search)$/.test(typeOf(el))) out.push({ css: `${tag}[type=${quote(el.getAttribute('type')!)}]`, by: 'type' });
    const said = words(el.textContent);
    if (isButton(el) && said && said.length < 60) out.push({ css: roleOf(el) ? `${tag}[role=${quote(roleOf(el))}]` : tag, text: said, by: 'text' });
    // What stays the same when it also says which choice is set.
    if (lead.length > 2 && lead.length < 60 && lead !== said) out.push({ css: roleOf(el) ? `${tag}[role=${quote(roleOf(el))}]` : tag, text: lead, by: 'text' });
    const names = [...el.classList].filter((c) => !/^(hover|focus|active|disabled|selected)|:|--disabled$/.test(c));
    const readable = names.filter((c) => /^[a-z]+(-{1,2}[a-z]+)+$/.test(c));
    for (const some of [readable, names]) if (some.length) out.push({ css: `${tag}${some.map((c) => `.${CSS.escape(c)}`).join('')}`, by: 'class' });
    // The way down from the nearest part with a steady name.
    const path: string[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (n !== el && n.id && steady(n.id)) { path.unshift(`#${CSS.escape(n.id)}`); break; }
      if (n === document.body) { path.unshift('body'); break; }
      const alike: Element[] = [...(n.parentNode as ParentNode | null)?.children ?? []].filter((x) => x.tagName === n!.tagName);
      path.unshift(`${n.tagName.toLowerCase()}${alike.length > 1 ? `:nth-of-type(${alike.indexOf(n) + 1})` : ''}`);
    }
    out.push({ css: path.join(' > '), by: 'position' });
    return out;
  };
  const opens = (el: Element) => el.matches('[aria-haspopup]:not([aria-haspopup="false"]), [aria-expanded], [role="combobox"], summary, select');
  // The pieces of text in it, apart from each other: "Thinking effort", "High".
  const pieces = (el: Element): string[] => { const out: string[] = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n && out.length < 30; n = w.nextNode()) { const t = words((n as Text).data); if (t) out.push(t); } return out; };
  // It begins with this text, and what comes after it is something else, such as the choice that is set now.
  const begins = (el: Element, text: string) => { const t = text.toLowerCase(); const x = pieces(el).join(' ').toLowerCase(); return x.startsWith(t) && !/^\p{L}/u.test(x.slice(t.length)); };
  const fits = (el: Element, text: string) => { const t = text.toLowerCase(); return label(el).toLowerCase() === t || words(el.textContent).toLowerCase() === t; };
  const describe = (el: Element): Picked => {
    const root = el.getRootNode() as Document | ShadowRoot;
    let before = '';
    if (root instanceof ShadowRoot) { const host = describe(root.host); before = `${(host.list.find((l) => !l.text) ?? host.list[0]!).css} >>> `; }
    const lead = isButton(el) ? pieces(el)[0] ?? '' : '';
    const list = candidates(el, lead).filter((l) => { const hits = hitsIn(root, l.css).filter((h) => (isFile(el) || visible(h)) && (!l.text || (l.text === lead ? begins(h, l.text) : fits(h, l.text)))); return hits.length === 1 && hits[0] === el; });
    return { list: list.map((l) => ({ ...l, css: before + l.css })).slice(0, 8), tag: el.tagName.toLowerCase(), role: roleOf(el), name: isText(el) || opens(el) ? '' : label(el).slice(0, 200), ...(opens(el) ? { opens: true } : {}) };
  };

  // ---- finding it again ----
  interface Hit { el?: HTMLElement; by?: By; hidden?: HTMLElement; several?: boolean; other?: boolean }
  const resolve = (p: Picked, choose?: (list: HTMLElement[]) => HTMLElement | undefined): Hit => {
    const hit: Hit = {};
    for (const l of p.list) {
      let list = all(l.css);
      if (l.text) { const t = l.text.toLowerCase(); const exact = list.filter((el) => fits(el, l.text!)); list = exact.length ? exact : list.filter((el) => begins(el, t)); }
      // Its place or generated names alone may lead to something else once the page has changed.
      if (p.tag && (l.by === 'class' || l.by === 'position')) {
        const same = list.filter((el) => el.tagName.toLowerCase() === p.tag && roleOf(el) === p.role && (p.name ? label(el) === p.name : p.opens ? opens(el) : isText(el) || !label(el)));
        if (list.length && !same.length) hit.other = true;
        list = same;
      }
      const seen = list.filter((el) => visible(el));
      const one = seen.length > 1 ? choose?.(seen) : seen[0];
      if (one) return { el: one, by: l.by };
      if (seen.length > 1) hit.several = true; else if (list.length === 1) hit.hidden ??= list[0];
    }
    return hit;
  };

  // ---- the parts of the page ----
  // First what the user chose. Something else only counts if its label or role says what it is, and if
  // there is exactly one.
  const only = <T>(list: T[]) => (list.length === 1 ? list[0] : undefined);
  interface Part { el?: HTMLElement; chosen: boolean; hit?: Hit }
  const part = (id: ActionId, other: () => HTMLElement | undefined, choose?: (list: HTMLElement[]) => HTMLElement | undefined): Part => {
    // Switched off: it is as if it weren't there. The button that stops still says that something is being written.
    if (config.off.includes(id)) return { el: id === 'stop' ? other() : undefined, chosen: false };
    const p = config.actions[id]; if (p) { const hit = resolve(p, choose); return { el: hit.el, chosen: true, hit }; } return { el: other(), chosen: false };
  };
  // Of several that fit, the one closest to the message box. If two are just as close, none.
  const closest = (list: HTMLElement[], to?: Element) => {
    if (!to) return only(list);
    for (let up = to.parentElement; up; up = up.parentElement) { const here = list.filter((el) => up.contains(el)); if (here.length) return only(here); }
    return undefined;
  };
  const SEND = /^(send|submit|wyślij|senden|absenden|envoyer|enviar|invia|verzenden|versturen|送信|发送|보내기|전송)( (message|prompt|wiadomość|nachricht|message|mensaje|mensagem|messaggio|bericht))?$/i;
  const NEW = /^(new chat|new conversation|nowy czat|nowa rozmowa|neuer chat|nouveau chat|nouvelle conversation|nuevo chat|nueva conversación|novo chat|nova conversa|nuova chat|nieuwe chat|新しいチャット|新規チャット|新聊天|新对话|새 채팅|새 대화)$/i;
  const STOP = /^(stop|zatrzymaj|przerwij|stopp|stoppen|anhalten|arrêter|interrompre|detener|parar|interromper|interrompi|ferma)( (the )?[\p{L}]+){0,2}$|^(停止|中止|暂停)(生成|回答|する|响应)?$|^(생성 )?(중지|정지)(하기)?$/iu;
  const THINK = /^((deep|extended|long(er)?|advanced) ?)?(think|thinking|thought|reason|reasoning)( (mode|longer|harder|deeply|deeper))?$|^(myślenie|głębokie myślenie|(tryb )?rozumowani[ea]|nachdenken|(tieferes |erweitertes )?denken|réflexion( approfondie)?|raisonnement|pensar|pensamiento( profundo| extendido)?|razonamiento|raciocínio|pensamento( profundo)?|ragionamento|pensiero( profondo)?|(diep |uitgebreid )?(na)?denken|redeneren|深度思考|深い思考|じっくり思考|思考|推論|추론|깊은 생각|깊이 생각하기)$/i;
  const SEARCH = /^((web|internet|online|smart) ?)?search( (the )?(web|internet))?$|^(wyszukiwanie|szukaj|wyszukaj)( w (sieci|internecie))?$|^((web|internet)?suche|im (web|internet) suchen)$|^recherche(r)?( (sur le )?web)?$|^(buscar|búsqueda|busca|pesquisar?)( (en la|na|en) (web|internet))?$|^(cerca|ricerca)( (sul|nel)? ?web)?$|^(op het web )?zoeken$|^(联网搜索|联网|搜索|智能搜索|ウェブ検索|検索|웹 검색|검색)$/i;
  const writable = (el: Element) => visible(el) && !(el as any).disabled && !(el as any).readOnly;
  const boxPart = () => part('input', () => {
    const list = all('textarea, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"][contenteditable]').filter((el) => writable(el) && !el.parentElement?.closest('[contenteditable="true"]'));
    return only(list) ?? only(list.filter((el) => /^(message|ask|type|write)\b/i.test(el.getAttribute('placeholder') ?? el.getAttribute('aria-label') ?? '') || (el.tagName === 'TEXTAREA' && el.getAttribute('name') === 'search')));
  }, (l) => (config.actions.input?.list[0]?.by === 'given' ? l.at(-1) : undefined));
  const box = () => boxPart().el;
  const sendPart = (input = box()) => part('send', () => {
    if (!input) return undefined;
    const form = input.closest('form');
    return closest(all(BUTTONS).filter((el) => visible(el) && SEND.test(label(el))), input) ?? (form ? only([...form.querySelectorAll<HTMLElement>('button[type="submit"], input[type="submit"]')].filter(visible)) : undefined);
  }, (l) => closest(l, input));
  const sender = (input = box()) => sendPart(input).el;
  const newPart = () => part('newChat', () => only(all(`${BUTTONS}, a, [tabindex="0"]`).filter((el) => visible(el) && NEW.test(label(el)))));
  const stopPart = () => part('stop', () => { const l = all(BUTTONS).filter((el) => visible(el) && !el.closest('[role="dialog"], dialog') && (STOP.test(label(el)) || /(^|[-_])stop([-_]|$)/i.test(el.getAttribute('data-testid') ?? ''))); return only(l) ?? closest(l, box()); });
  // Recognized only where the page also says whether it is on, so a search field or a heading is never taken for it.
  const nameOf = (el: Element) => label(el) || words((el as HTMLInputElement).labels?.[0]?.textContent);
  const toggle = (id: SwitchId, says: RegExp) => part(id, () => closest(all(`${BUTTONS}, [role="switch"], [role="checkbox"], [role="menuitemcheckbox"], input[type="checkbox"]`).filter((el) => visible(el) && says.test(nameOf(el)) && pressed(el) !== null), box()));
  const switches: Record<SwitchId, () => Part> = { think: () => toggle('think', THINK), search: () => toggle('search', SEARCH) };
  // When the user presses one of them on the page itself, that is what they want from now on.
  let flipped: Partial<Record<SwitchId, boolean>> = {};
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || !config) return;
    for (const id of ['think', 'search'] as const) {
      const { el } = switches[id]();
      if (el && e.composedPath().includes(el)) setTimeout(() => { const now = switches[id]().el; const on = now && pressed(now); if (typeof on === 'boolean') flipped[id] = on; }, 300);
    }
  }, true);
  // The file field is often hidden behind a button, so the field itself is looked for from there.
  const field = (): { el?: HTMLInputElement; chosen: boolean; hit?: Hit; button?: HTMLElement } => {
    const p = part('file', () => only(all('input[type="file"]')));
    const at = p.el ?? p.hit?.hidden;
    if (!at) return { chosen: p.chosen, hit: p.hit };
    if (isFile(at)) return { el: at as HTMLInputElement, chosen: p.chosen, hit: p.hit };
    for (let up: Element | null = at; up; up = up.parentElement) { const [first] = up.querySelectorAll<HTMLInputElement>('input[type="file"]'); if (first) return { el: first, chosen: p.chosen, hit: p.hit, button: at }; }
    return { chosen: p.chosen, hit: p.hit, button: at };
  };

  // ---- whether each part can be used ----
  const covered = (el: Element) => {
    const r = el.getBoundingClientRect();
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false; // out of sight, so nothing can be said
    const root = el.getRootNode() as Document | ShadowRoot;
    const top = root.elementFromPoint(x, y);
    if (!top || top.hasAttribute('data-cinderpanda')) return false;
    let near: Element = el;
    for (let i = 0; i < 3 && near.parentElement && near.parentElement !== document.body; i++) near = near.parentElement;
    return !near.contains(top) && !top.contains(el);
  };
  const loadedAt = Date.now();
  const HOW: Record<By, string> = { testid: 'Recognized by a name the website gave it.', id: 'Recognized by a name the website gave it.', name: 'Recognized by a name the website gave it.', label: 'Recognized by its label.', placeholder: 'Recognized by the hint inside it.', type: 'Recognized by its kind.', text: 'Recognized by what it says.', given: 'Recognized by the selector that was entered.',
    class: 'Recognized only by its style names. They may change when the website changes.', position: 'Recognized only by its place on the page. That may change when the website changes.' };
  const check = (what: string, p: { el?: HTMLElement; chosen: boolean; hit?: Hit }, auth: Auth, set: boolean): Check => {
    const el = p.el;
    const by = p.chosen ? 'chosen' as const : el ? 'found' as const : '' as const;
    const base = { by, how: p.hit?.by, usable: false, ...(el ? { label: label(el).slice(0, 80) || undefined } : {}) };
    const no = (status: Check['status'], why: string): Check => ({ ...base, status, why });
    if (!el) {
      if (!set) return no('unset', what === 'input' || what === 'send' ? 'Choose it on the page.' : 'Optional.');
      if (auth === 'out' || auth === 'person') return no('unavailable', 'The website asks you to sign in first.');
      if (Date.now() - loadedAt < 4000) return no('unavailable', 'The page is still loading.');
      if (p.hit?.several) return no('invalid', 'Several parts of the page fit, so it isn\'t clear which one is meant.');
      if (p.hit?.hidden) return no('unavailable', 'It is on the page, but can\'t be seen right now.');
      if (what === 'stop') return no('unavailable', 'It is only there while an answer is being written.');
      if (what === 'send') { const input = box(); if (input && empty(input)) return no('unavailable', 'It is not there while the message box is empty.'); }
      if (p.hit?.other) return no('invalid', 'Something else is in its place now.');
      if (what === 'think' || what === 'search') return no('unavailable', 'It is not on the page right now. Some websites show it only after the first message.');
      return no('missing', 'It is no longer on this page.');
    }
    const wrong = unfit(el, what);
    if (wrong) return { ...no('invalid', wrong), on: pressed(el) };
    const good = { ...base, usable: true, on: pressed(el) };
    if (covered(el)) return { ...good, status: 'unavailable', why: 'Something else on the page covers it.' };
    if (off(el)) return what === 'send' ? { ...good, status: 'valid', why: 'Switched off until something is written.' } : { ...good, status: 'unavailable', why: 'It is switched off right now.' };
    return { ...good, status: 'valid', why: p.chosen ? HOW[p.hit?.by ?? 'given'] : 'Found by itself, by its label or kind.' };
  };
  const checks = (auth: Auth): Checks => {
    const out: Checks = {};
    const input = boxPart();
    out.input = check('input', input, auth, input.chosen);
    const s = sendPart(input.el); out.send = check('send', s, auth, s.chosen);
    const n = newPart(); out.newChat = check('newChat', n, auth, n.chosen);
    for (const id of ['think', 'search'] as const) { const q = switches[id](); out[id] = check(id, q, auth, q.chosen); }
    const x = stopPart(); out.stop = check('stop', x, auth, x.chosen);
    const f = field();
    out.file = check('file', { ...f, el: f.el ?? f.button }, auth, f.chosen);
    if (f.el) Object.assign(out.file, { status: 'valid', usable: true, why: f.chosen ? HOW[f.hit?.by ?? 'given'] : 'Found by itself, by its label or kind.' });
    else if (f.button) Object.assign(out.file, { status: 'invalid', usable: false, why: 'No file field belongs to this button, so files can\'t be handed over.' });
    // Only the first step can be looked at. The others are often there only after it.
    for (const a of config.custom) { const s = (a.kind === 'menu' ? a.choices.find((c) => c.id === a.choice) ?? a.choices[0] : a)?.steps[0]; const hit = s?.target ? resolve(s.target) : undefined; out[`custom:${a.id}`] = check(s?.run ?? 'click', { el: hit?.el, chosen: !!s?.target, hit }, auth, !!s?.target); }
    return out;
  };

  // ---- whether the website wants a sign-in ----
  const LOGIN = /^(log ?in|sign ?in|log ?on|sign ?in \/ sign ?up|log ?in \/ sign ?up|zaloguj( się)?|anmelden|einloggen|se connecter|connexion|iniciar sesión|acceder|entrar|fazer login|iniciar sessão|accedi|inloggen|aanmelden|ログイン|サインイン|登录|登入|로그인)$/i;
  const LOGOUT = /^(log ?out|sign ?out|wyloguj( się)?|abmelden|ausloggen|se déconnecter|déconnexion|cerrar sesión|sair|terminar sessão|esci|disconnetti|uitloggen|afmelden|ログアウト|サインアウト|退出登录|登出|로그아웃)$/i;
  const ACCOUNT = /\b(account|profile|avatar|konto|profil|compte|cuenta|perfil|conta|profilo)\b|アカウント|账户|계정/i;
  const authNow = (): Auth => {
    if (all('input[type="password"]').some(visible)) return 'out';
    if (all('input[autocomplete="one-time-code"]').some(visible)) return 'person';
    const input = box();
    // A check for robots: with a message box only when it is a large window in front of the page.
    const robot = all('iframe').some((f) => { const r = f.getBoundingClientRect(); return /captcha|turnstile|challenges\.cloudflare|arkoselabs|funcaptcha/i.test(`${(f as HTMLIFrameElement).src} ${(f as HTMLIFrameElement).title}`) && r.width >= 250 && r.height >= (input ? 200 : 50) && visible(f) && r.top < innerHeight && r.bottom > 0; });
    if (robot) return 'person';
    const buttons = all(`${BUTTONS}, a, input[type="submit"]`).filter(visible);
    const login = buttons.some((el) => LOGIN.test(label(el) || (el as HTMLInputElement).value || ''));
    if (!input) return login || /(^|\/)(log-?in|sign-?in|sign_in|auth|sso|session\/new)(\/|$)/i.test(location.pathname) ? 'out' : 'unknown';
    if (login) return 'guest';
    return buttons.some((el) => LOGOUT.test(label(el)) || ACCOUNT.test(`${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('data-testid') ?? ''}`)) ? 'in' : 'ready';
  };

  const valueOf = (el: Element) => ('value' in el ? String((el as HTMLTextAreaElement).value) : (el as HTMLElement).innerText);
  const empty = (el: Element) => !valueOf(el).trim();
  // Fields made of page elements add lines of their own, so there only the words are compared.
  const holds = (el: Element, text: string) => { const flat = (x: string) => ('value' in el ? x.replace(/\r\n?/g, '\n').trimEnd() : x.replace(/[\s\u200b\ufeff]+/g, ' ').trim()); return flat(valueOf(el)) === flat(text); };
  const write = async (el: HTMLElement, text: string): Promise<boolean> => {
    el.focus();
    if ('value' in el) {
      // The browser's own setter, so the page's framework notices that something changed.
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, text);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(80);
      if (holds(el, text)) return true;
    }
    el.focus();
    document.execCommand('selectAll');
    document.execCommand(text ? 'insertText' : 'delete', false, text);
    await wait(80);
    if (holds(el, text) || 'value' in el) return holds(el, text);
    // Some editors only take longer text the way it comes in when it is pasted.
    document.execCommand('selectAll');
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    await wait(150);
    return holds(el, text);
  };
  const face = (el: Element | undefined) => (el ? JSON.stringify([off(el), el.getAttribute('aria-label'), el.innerHTML.slice(0, 3000)]) : 'gone');

  // Whether an answer is being written. A selector from the settings decides, if there is one. Otherwise
  // a button that is called Stop, or a send button that looks different from how it looked at rest.
  let stopSeen = false; // the chosen button to stop was there before
  const busy = (): boolean | null => {
    if (config.reading.busy) return all(config.reading.busy).some(visible);
    const input = box();
    const send = sender(input);
    const stop = stopPart();
    // Many websites use one button for both, so then only how it looks says something.
    if (stop.el && stop.el !== send) { stopSeen = true; return true; }
    if (stop.chosen && stopSeen && !stop.el) return false;
    return idle === undefined || !input || !empty(input) ? null : face(send) !== idle;
  };
  const rest = () => {
    if (idle !== undefined && !sent && busy() && Date.now() - movedAt > 10_000) idle = undefined; // first seen while something was being written 
    const input = box();
    if (idle === undefined && !sent && input && empty(input)) { const s = sender(input); if (s) idle = face(s); }
  };

  // ---- what is in the way ----
  // The page's own words, for when something doesn't work: a notice, a window in front, or what covers a part.
  const says = (el?: Element): string => {
    const own = (x: Element) => words((x as HTMLElement).innerText).slice(0, 200);
    const front = all('[role="dialog"], [role="alertdialog"], dialog[open], [role="alert"], [aria-live="assertive"]').filter((x) => visible(x) && own(x) && !(sent && sent.alerts.has(x))).map(own)[0];
    if (front) return front;
    if (!el || !covered(el)) return '';
    const r = el.getBoundingClientRect();
    const over = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return over ? own(over) : '';
  };
  const no = (problem: string, el?: Element, more: object = {}) => ({ problem, say: says(el), ...more });

  // ---- pressing like a person ----
  // Some lists open when the button goes down, others when the mouse comes over them, so the page gets all of it.
  const press = (el: HTMLElement) => {
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0 };
    const pointer = (type: string, buttons: number) => el.dispatchEvent(new PointerEvent(type, { ...init, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    const mouse = (type: string, buttons: number) => el.dispatchEvent(new MouseEvent(type, { ...init, buttons, detail: 1 }));
    pointer('pointerover', 0); pointer('pointerenter', 0); mouse('mouseover', 0); mouse('mouseenter', 0); pointer('pointermove', 0); mouse('mousemove', 0);
    pointer('pointerdown', 1); mouse('mousedown', 1);
    el.focus({ preventScroll: true });
    pointer('pointerup', 0); mouse('mouseup', 0);
    if (el.isConnected) el.click();
  };

  // ---- the button that stops an answer ----
  const nearBox = (): HTMLElement[] => {
    const input = box();
    let up: Element | null = input ?? null;
    for (let i = 0; i < 6 && up?.parentElement && up.parentElement !== document.body; i++) { if (up.parentElement.querySelectorAll(BUTTONS).length > 25) break; up = up.parentElement; }
    return up ? [...up.querySelectorAll<HTMLElement>(BUTTONS)].filter((el) => visible(el) && !input!.contains(el)) : [];
  };
  const watchStop = () => { if (!sent || sent.rejoined || config.actions.stop || config.off.includes('stop') || stopFound) return; for (const el of nearBox()) if (!there.has(el) && !looks.has(face(el)) && !came.has(el) && el !== sender()) came.set(el, { picked: describe(el), at: Date.now() }); };
  // Without what would also fit something now, while nothing is written.
  const onlyThen = (p: Picked): Picked | undefined => { const list = p.list.filter((l) => !resolve({ ...p, list: [l] }).el); return list.length ? { ...p, list } : undefined; };
  const settleStop = () => {
    if (!came.size || !last || Date.now() - changedAt < 2000) return;
    const gone = [...came].filter(([el, c]) => !(el.isConnected && visible(el)) && c.at - (sent?.at ?? 0) < 60_000);
    came = new Map();
    stopFound = only(gone.flatMap(([, c]) => onlyThen(c.picked) ?? []));
  };

  // ---- the message on the page ----
  const plain = (s: string | null) => (s ?? '').replace(/[^\p{L}\p{N}]+/gu, '') || (s ?? '').replace(/\s+/g, '');
  const depth = (el: Element | null) => { let n = 0; for (; el; el = el.parentElement) n++; return n; };
  // Every element that says exactly this, outside of navigation and the message box, with how deep it
  // and the message box still belong together. A chat title in a side bar shares less with the box
  // than a message does.
  const saying = (text: string): { el: Element; near: number }[] => {
    const key = plain(text);
    const input = box();
    const out: { el: Element; near: number }[] = [];
    const visit = (el: Element) => {
      if (/^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT|TEMPLATE)$/.test(el.tagName) || el.matches('nav, aside, [role="navigation"], a[href]')) return;
      const mine = plain(el.textContent);
      if (!mine.includes(key)) return;
      const n = out.length;
      for (const c of el.children) visit(c);
      if (out.length > n || mine !== key || input?.contains(el) || !visible(el)) return;
      let up: Element | null = el;
      while (up && input && !up.contains(input)) up = up.parentElement;
      out.push({ el, near: depth(up) });
    };
    if (key) visit(document.body);
    return out;
  };
  const bare = (el: Element): string => { if (!el.querySelector(BUTTONS)) return plain(el.textContent); const c = el.cloneNode(true) as Element; for (const b of c.querySelectorAll(BUTTONS)) b.remove(); return plain(c.textContent); };
  const cutShort = (text: string): Element | undefined => {
    const key = plain(text);
    if (key.length < 80) return undefined;
    const input = box();
    let found: Element | undefined;
    const visit = (el: Element) => {
      if (/^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT|TEMPLATE)$/.test(el.tagName) || el.matches('nav, aside, [role="navigation"], a[href]') || el === input) return;
      if (!plain(el.textContent).includes(key.slice(0, 60))) return;
      const mine = bare(el);
      if (mine.length >= 60 && key.startsWith(mine) && visible(el)) { found = el; return; }
      for (const c of el.children) visit(c);
    };
    visit(document.body);
    return found;
  };
  const nearest = (list: { el: Element; near: number }[]) => { const near = Math.max(0, ...list.map((x) => x.near)); return { near, list: list.filter((x) => x.near === near).map((x) => x.el) }; };
  const findEcho = (): Element | undefined => {
    if (!sent) return undefined;
    const { near, list } = nearest(saying(sent.text));
    // The first one more than before it was sent. Once it was seen, others may have been taken off the page.
    const exact = sent.rejoined ? list.at(-1) : list[sent.before.get(near) ?? 0] ?? (echoed ? list.at(-1) : undefined);
    if (exact) return exact;
    const cut = list.length ? undefined : cutShort(sent.text);
    return cut && (sent.rejoined || !there.has(cut)) ? cut : undefined;
  };

  // What comes after the message, on the closest level where something does. A part that holds the
  // message box is never an answer, and neither are lone buttons or a time.
  const after = (from: Element): Element[] => {
    const input = box();
    for (let n = from; n.parentElement && n !== document.body; n = n.parentElement) {
      if (input && n.contains(input)) return [];
      const next: Element[] = [];
      for (let s = n.nextElementSibling; s; s = s.nextElementSibling) {
        if (input && s.contains(input)) break;
        const text = markdown(s);
        if (text ? !/^\d{1,2}:\d{2}(\s?[ap]m)?$/i.test(text) : headsIn(s).length) next.push(s);
      }
      if (next.length) return next;
      if (input && n.parentElement.contains(input)) return [];
    }
    return [];
  };
  // The message itself was not found. Then it is what is new on the page, above the message box, and not that message.
  const newest = (): Element[] => {
    const input = box();
    if (!sent || !input) return [];
    const start = plain(sent.text).slice(0, 60);
    const out: Element[] = [];
    const visit = (el: Element) => {
      if (/^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT|TEMPLATE|BUTTON|SVG)$/i.test(el.tagName) || el.matches('nav, aside, header, footer, [role="navigation"], [role="dialog"], [role="alert"], [role="status"], [role="button"]') || !visible(el)) return;
      if (input.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) return;
      if (there.has(el) || el.contains(input) || plain(el.textContent).includes(start)) {
        const says = plain(el.textContent);
        const n = out.length;
        if (!says.startsWith(start) || el.children.length) for (const c of el.children) visit(c);
        // An answer that repeats the question. It is told apart from the message itself by looking like the answers before, or by saying much more.
        if (out.length === n && !there.has(el) && !el.contains(input) && !says.startsWith(start) && ((config.answer && hitsIn(document, config.answer).includes(el)) || says.length > start.length + 40) && markdown(el)) out.push(el);
        return;
      }
      if (markdown(el)) out.push(el);
    };
    visit(document.body);
    return out.slice(-1);
  };
  const answers = (): Element[] => {
    if (!sent) return [];
    if (!echo?.isConnected || !last) echo = findEcho();
    if (echo) echoed = true;
    // Many websites take what is out of sight off the page, also the message while its answer is being written.
    if (!echo && !config.reading.answer) { const kept = area.filter((el) => el.isConnected); if (kept.length) { const l = [...kept]; for (let s = l.at(-1)!.nextElementSibling; s && !(box() && s.contains(box()!)); s = s.nextElementSibling) if (markdown(s)) l.push(s); return l; } }
    const chosen = config.reading.answer || (!echo && Date.now() - sent.at > 5000 ? config.answer : '');
    if (!chosen) return echo ? after(echo) : Date.now() - sent.at > 1500 ? newest() : [];
    const list = all(chosen).filter((el) => (echo ? !!(echo.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) : !sent!.old.has(el)));
    return list.filter((el) => !list.some((o) => o !== el && o.contains(el)));
  };

  // ---- its thinking ----
  // Many websites show how their AI thought, above the answer and often folded up under a line such as
  // "Thought for 5 seconds". It is read apart from the answer. What belongs to it is never guessed from
  // its place alone: it was there while the line said that the AI is still thinking, its name says so,
  // or it is what comes and goes when the line is pressed.
  const LIVE = /^(still )?(thinking|reasoning|myślę|myśli|myślenie(?=\s*(?:…|\.{3}))|rozumuję|denk[et] nach|überlegt|überlege|réfléchit|réflexion en cours|pensando|razonando|raciocinando|sto pensando|ragionando|denkt na|aan het (na)?denken)(?=$|[\s.…:(,·]).{0,60}$|^(正在|深度)*思考中.{0,30}$|^考え中.{0,30}$|^(생각|추론)(하는)? ?중.{0,30}$/iu;
  const PAST = /^((show|hide|view|see) )?(thought|thoughts|reasoned|(finished |done )?thinking|reasoning|(thought|thinking|reasoning) process|chain of thought|(pokaż |ukryj )?(tok (myślenia|rozumowania)|myślenie|rozumowanie)|przemyślano|myślał[ao]?|nachgedacht|gedankengang|denkprozess|überlegungen|(a )?réfléchi|réflexion|raisonnement|pensó|pensamiento|razonó|razonamiento|proceso de pensamiento|pensou|pensamento|raciocínio|processo de pensamento|ha (pensato|ragionato)|ragionamento|processo di pensiero|nagedacht|denkproces|redenering)(?=$|[\s.…:(,·]).{0,60}$|^(已|已经)?(深度)?思考(过程|過程|プロセス|時間|时间|完成|了|の過程)?([\s(（:：]?.{0,20})$|^推論(の過程)?.{0,20}$|^(생각|추론)( ?(과정|함|완료))?.{0,20}$/iu;
  // "Thought for 7 seconds" on a line of its own says enough, also where the page doesn't show that it can be pressed.
  const TIMED = /\d+\s*(s|sec|secs|seconds?|m|min|mins|minutes?|sek\p{L}*|minut\p{L}*|secondes?|segundos?|second[oi]|seconden|minuten|秒\p{L}*|分\p{L}*|초\p{L}*|분\p{L}*)(?![\p{L}\d])/iu;
  // What many websites write between two pieces of thinking: "Found 26 web pages", "Browsing 3 pages".
  const PAGES = /(web ?|internet)?(pages?|sites?|results?|sources?|articles?)(?!\p{L})|(stron|witryn|wynik|źród|artykuł)\p{L}*|(web)?(seite|ergebnis|quelle|treffer)\p{L}*|(résultat|página|sitio|resultado|fuente|fonte|pagin|risultat|sito|siti|webpagina|resulta|bronnen|bron)\p{L}*|网页|页面|網頁|頁面|结果|結果|来源|來源|资料|网站|ページ|サイト|ソース|페이지|사이트|결과|출처/iu;
  const LOOKED = /^(found|search(ed|ing)|brows(e|ed|ing)|read(ing)?|view(ed|ing)|visit(ed|ing)|open(ed|ing)|review(ed|ing)|check(ed|ing)|znaleziono|przeszuk\p{L}+|wyszuk\p{L}+|przegląda\p{L}+|przejrzan\p{L}+|przeczytan\p{L}+|czytanie|odwiedz\p{L}+|otwart\p{L}+|otwieranie|durchsuch\p{L}+|gefunden|gelesen|trouvé\p{L}*|recherche|consult\p{L}+|navigation|lecture|(se )?(encontr|busc|naveg|consult|visit|leíd|leyendo)\p{L}*|(foram )?(encontrad|pesquis|naveg|lendo|lid[ao]s)\p{L}*|trovat\p{L}+|cercat\p{L}+|lett[ie]|navigazione|gevonden|gezocht|找到|搜索|浏览|瀏覽|阅读|閱讀|已阅读|已搜索|已浏览|查看)|(found|read|searched|browsed|viewed|visited|gefunden|gelesen|durchsucht|besucht|trouvé\p{L}*|consulté\p{L}*|encontrad\p{L}+|consultad\p{L}+|trovat\p{L}+|gevonden|gelezen|bekeken|znaleziono|見つかりました|を?(検索|閲覧|参照)\p{L}*|찾음|찾았\p{L}*|검색\p{L}*|읽\p{L}*)$/iu;
  const WEB = /^(search(ed|ing) (the )?(web|internet)|przeszuk\p{L}+ (internet\p{L}*|sieci?)|(web|internet) durchsucht|recherche sur le web|buscando en la web|pesquisando na web|ricerca sul web|正在搜索(网页)?|ウェブを検索\p{L}*|웹 검색\p{L}*)(?!\p{L}).{0,60}$/iu;
  const isLog = (el: Element) => { const t = el.childElementCount > 40 ? '' : words(el.textContent).replace(/[.…:]+$/, ''); return !!t && t.length < 80 && t.split(' ').length < 9 && ((/\d/.test(t) && PAGES.test(t) && LOOKED.test(t)) || WEB.test(t)); };
  // Nothing but links and small icons, such as the pages it opened. A real picture belongs to the answer.
  const isLinks = (el: Element) => { if (!el.matches('a[href], img') && !el.querySelector('a[href], img')) return false; if ([el, ...el.querySelectorAll('img')].some((x) => x.matches('img') && Math.max(x.getBoundingClientRect().width, x.getBoundingClientRect().height) > 48)) return false; if (el.matches('a[href], img')) return true; const c = el.cloneNode(true) as Element; for (const x of c.querySelectorAll('a[href], img, svg, button')) x.remove(); return !/\p{L}{2}/u.test(words(c.textContent)); };
  const NAMED = /(^|[-_\s])(think|thinking|thoughts?|reasoning|cot)(?![-_]?(mode|enabled|disabled|on|off|model|toggle|switch|btn|button|level|icon|active|finished|done|complete)([-_\s]|$))([-_\s]|$)/i;
  const PRESS = 'button, [role="button"], summary, [aria-expanded], [tabindex="0"]';
  const named = (el: Element) => NAMED.test(`${el.getAttribute('class') ?? ''} ${el.id} ${el.getAttribute('data-testid') ?? ''}`);
  const saysSo = (el: Element) => { const t = el.childElementCount > 40 ? '' : words(el.textContent); return !!t && t.length < 80 && (LIVE.test(t) || PAST.test(t)); };
  // Folded up without being taken out of the page: no height, and what is inside is cut off.
  const squeezed = (el: Element) => el.clientHeight === 0 && el.scrollHeight > 4 && /hidden|clip/.test(getComputedStyle(el).overflowY);
  const pressOf = (el: Element): HTMLElement | undefined => { const at = el.matches(PRESS) ? el : el.querySelector(PRESS) ?? el.closest(PRESS) ?? (getComputedStyle(el).cursor === 'pointer' ? el : undefined); if (at && !at.closest('a[href]') && words(at.textContent).length < 100) return at as HTMLElement; return saysSo(el) && TIMED.test(words(el.textContent)) && !el.closest('a[href], li, td, h1, h2, h3, h4, h5, h6, strong, em') ? el as HTMLElement : undefined; };
  // The lines over a piece of thinking. Only something that can be pressed or is named so, never a sentence in an answer.
  const headsIn = (root: Element): Element[] => {
    const out: Element[] = [];
    let left = 1500;
    const visit = (el: Element) => {
      if (--left < 0 || /^(PRE|TABLE|UL|OL|BLOCKQUOTE|SVG|SCRIPT|STYLE|TEXTAREA)$/i.test(el.tagName)) return;
      const before = out.length;
      for (const c of el.children) visit(c);
      // The smallest one, because with a short answer after it the whole message reads like such a line.
      if (out.length > before || !saysSo(el)) return;
      const press = pressOf(el);
      if (press || named(el) || (el.parentElement && named(el.parentElement))) out.push(press?.contains(el) ? press : el);
    };
    visit(root);
    return out;
  };
  // whole: what is left out of the answer. guess: it looks like thinking while the page is still writing, but isn't sure yet
  // logs: the part of the body that only says what it searched and opened
  interface Thought { head?: Element; press?: HTMLElement; body: Element[]; whole: Element[]; logs?: Element[]; guess?: boolean }
  const ownOf = (t: Thought) => t.body.filter((b) => !t.logs?.includes(b));
  let known = new WeakSet<Element>(); // surely thinking
  let early = new Map<Element, { of: number; at: number }>(); // was there while line number `of` still said that it is thinking, and since when
  let kept: string[] = []; // what was read of each piece, also when the page folds it up later
  let guessed: string[] = []; // the same, while it was only a guess
  let opened = new Set<number>();
  let thinking = '';
  let folded = false;
  let was = false;
  const thoughtsIn = (area: Element[], going: boolean): Thought[] => {
    const out: Thought[] = [];
    const taken = (el: Element) => out.some((t) => t.whole.some((w) => w.contains(el)));
    const next = (n: Element) => { if (area.includes(n)) return area.slice(area.indexOf(n) + 1); const l: Element[] = []; for (let s = n.nextElementSibling; s; s = s.nextElementSibling) if (words(s.textContent) && !s.matches(BUTTONS)) l.push(s); return l; };
    const follows = (n: Element) => { for (let up: Element | null = n; up; up = up.parentElement) { if (next(up).length) return true; if (area.includes(up)) return false; } return false; };
    for (const el of all(config.reading.thinking)) known.add(el);
    for (const head of area.flatMap(headsIn)) {
      if (taken(head)) continue;
      const press = pressOf(head);
      const box = press?.closest('summary')?.parentElement;
      if (box?.tagName === 'DETAILS') { out.push({ head, press, body: [...box.children].filter((c) => c.tagName !== 'SUMMARY'), whole: [box] }); continue; }
      const id = press?.getAttribute('aria-controls');
      const region = id && (head.getRootNode() as Document).getElementById?.(id);
      if (region && !region.contains(head)) known.add(region);
      // Something around it that is named so, as long as there is or will be more of the answer than that.
      let around: Element | undefined;
      for (let up: Element | null = head; up && !around; up = area.includes(up) ? null : up.parentElement) if (up !== head && named(up) && words(up.textContent).length > words(head.textContent).length && (going || follows(up))) around = up;
      if (around) { out.push({ head, press, body: [around], whole: [around], guess: !follows(around) }); continue; }
      let n: Element = head;
      while (!next(n).length && !area.includes(n) && n.parentElement) n = n.parentElement;
      const rest = next(n);
      const live = LIVE.test(words(head.textContent));
      const shut = press?.getAttribute('aria-expanded') === 'false';
      const of = out.length;
      if (live && going && !shut) { for (const s of rest) if (!early.has(s)) early.set(s, { of, at: Date.now() }); } else if (!live) for (const s of rest) { const e = early.get(s); if (e?.of !== of) continue; if (Date.now() - e.at > 900) known.add(s); early.delete(s); }
      const sure = rest.filter((s) => known.has(s) || named(s));
      const body = sure.length || !going || shut ? sure : live ? rest : rest.slice(0, 1);
      out.push({ head, press, body, whole: [n, ...body], guess: !sure.length });
    }
    // Without a line over it, or chosen in the settings.
    for (const el of area.flatMap((a) => [a, ...a.querySelectorAll('[class*="think" i], [class*="thought" i], [class*="reason" i], [data-testid*="think" i], [data-testid*="reason" i]')])) if (named(el) && !taken(el) && words(el.textContent) && (going || follows(el))) out.push({ body: [el], whole: [el], guess: !follows(el) });
    for (const el of all(config.reading.thinking)) if (!taken(el) && area.some((a) => a.contains(el))) out.push({ body: [el], whole: [el] });
    addLogs(area, out, going);
    return out;
  };
  // Finds what it searched and opened, and puts it to the piece of thinking it stands behind.
  const addLogs = (area: Element[], out: Thought[], going: boolean) => {
    const found: { el: Element; to?: Thought }[] = [];
    let to: Thought | undefined;
    let start = true; // nothing of the answer yet since the beginning or the last piece of thinking
    let log = false; // right behind such a line
    let answer = false;
    const visit = (el: Element) => {
      if (!visible(el) || squeezed(el) || el.matches(`${BUTTONS}, script, style, svg`)) return;
      const mine = out.find((t) => t.whole.includes(el));
      if (mine) { to = mine; start = true; log = false; return; }
      const inner = out.some((t) => t.whole.some((w) => el.contains(w)));
      if (!inner && !words(el.textContent) && !el.matches('img') && !el.querySelector('img')) return;
      if (!inner && ((isLog(el) && (start || !el.matches('p, li, h1, h2, h3, h4, h5, h6'))) || (log && isLinks(el)))) { found.push({ el, to }); log = true; return; }
      const loose = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && words((n as Text).data));
      if (el.childElementCount && (inner || (!loose && /^(DIV|SECTION|ARTICLE|SPAN|MAIN)$/.test(el.tagName)))) { for (const c of el.children) visit(c); return; }
      answer = true;
      start = log = false;
    };
    for (const el of area) visit(el);
    // If nothing else is left in the end, that was the answer.
    if (!answer && !going) return;
    for (const { el, to: behind } of found) {
      let t = behind ?? out.find((x) => x.whole.some((w) => el.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (!t) out.push(t = { body: [], whole: [] });
      (t.logs ??= []).push(el);
      t.whole = [...t.whole, el];
      t.body = [...t.body, el].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    }
  };
  const NOTHING = new Set<Element>();
  const readThought = (t: Thought) => { const hide = new Set([t.head, t.press].filter((x) => !!x)); return t.body.map((b) => (squeezed(b) || !visible(b) ? '' : markdown(b, hide))).filter(Boolean).join('\n\n'); };
  const where = (list: Element[]) => (echo ? after(echo) : list);

  // ---- the answer as Markdown ----
  const markdown = (root: Element, hide: Set<Element> = NOTHING): string => {
    const code: string[] = [];
    const skip = config.reading.skip;
    const left = (el: Element) => /^(SCRIPT|STYLE|BUTTON|TEXTAREA|INPUT|SELECT|NOSCRIPT|TEMPLATE|SVG)$/i.test(el.tagName) || el.matches('[role="button"], [aria-hidden="true"]') || hide.has(el) || (!!skip && el.matches(skip)) || !(el as any).checkVisibility() || squeezed(el);
    const languageOf = (el: Element) => { for (const x of [el, el.parentElement, ...el.querySelectorAll('[class*="language-"]')]) { const l = /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(x?.getAttribute('class') ?? '')?.[1]; if (l) return l; } return ''; };
    const block = (pre: Element, language: string) => {
      const raw = pre.textContent ?? '';
      const text = (raw.includes('\n') ? raw : (pre as HTMLElement).innerText).replace(/\n+$/, '');
      const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
      code.push(`${fence}${languageOf(pre) || language}\n${text}\n${fence}`);
      return `\n\n\u0001${code.length - 1}\u0001\n\n`;
    };
    const inside = (el: Element) => [...el.childNodes].map(walk).join('');
    const tidy = (s: string) => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const wrap = (el: Element, mark: string) => { const s = inside(el); const t = s.trim(); return t && !t.includes('\n\n') ? s.replace(t, () => `${mark}${t}${mark}`) : s; };
    const list = (el: Element) => {
      let n = Number(el.getAttribute('start') ?? 1);
      return `\n\n${[...el.children].filter((x) => !left(x)).map((li) => { const mark = el.tagName === 'OL' ? `${n++}. ` : '- '; return mark + tidy(inside(li)).replace(/\n\n(?=\s*(?:-|\d+\.) )/g, '\n').replace(/\n(?!\n)/g, `\n${' '.repeat(mark.length)}`); }).join('\n')}\n\n`;
    };
    const table = (el: Element) => {
      const rows = [...el.querySelectorAll('tr')].map((r) => [...r.children].map((c) => tidy(inside(c)).replace(/\n+/g, ' ').replace(/\|/g, '\\|')));
      if (!rows.length) return '';
      const line = (r: string[]) => `| ${r.join(' | ')} |`;
      return `\n\n${[line(rows[0]!), line(rows[0]!.map(() => '---')), ...rows.slice(1).map(line)].join('\n')}\n\n`;
    };
    // A link without an address, written out by the AI: "[1]()" becomes "[1]", and of "[Title]()" the title stays.
    const nowhere = (s: string) => s.replace(/(^|[^\w\])])\[([^[\]\n]*)\]\(\s*\)/g, (_, before: string, t: string) => before + (/^\d+$/.test(t) ? `[${t}]` : t));
    const address = (to: string) => to.replace(/\(/g, '%28').replace(/\)/g, '%29');
    // What a link says has to stay on one line, or it is no link any more. A source is just its number.
    const link = (s: string, to: string) => {
      if (s.includes('\u0001') || /^\|.*\|$/m.test(s)) return s;
      const said = s.replace(/\s+/g, ' ').trim().replace(/^#{1,6} /, '');
      const source = /^[\s\-\u2010-\u2015[(【]*(\d{1,3})[\s\])】]*$/.exec(said)?.[1];
      if (!/^https?:/.test(to)) return source ? ` [${source}]` : s;
      if (source) return ` [${source}](${address(to)})`;
      return said ? `[${/\]\(|`/.test(said) ? said : said.replace(/[[\]]/g, '\\$&')}](${address(to)})` : '';
    };
    const walk = (n: Node): string => {
      if (n.nodeType === Node.TEXT_NODE) {
        const s = (n as Text).data;
        if (/^(pre|break-spaces)/.test(n.parentElement ? getComputedStyle(n.parentElement).whiteSpace : '')) return nowhere(s);
        return nowhere(s.replace(/\s+/g, ' '));
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return '';
      const el = n as HTMLElement;
      if (left(el)) return '';
      const tag = el.tagName.toUpperCase();
      if (tag === 'PRE') return block(el, '');
      if (tag === 'BR') return '\n';
      if (tag === 'HR') return '\n\n---\n\n';
      if (tag === 'MATH') { const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim(); const m = el.getAttribute('display') === 'block' ? '$$' : '$'; return tex ? `${m}${tex}${m}` : el.textContent ?? ''; }
      if (/^H[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${tidy(inside(el)).replace(/\n+/g, ' ')}\n\n`;
      if (tag === 'STRONG' || tag === 'B') return wrap(el, '**');
      if (tag === 'EM' || tag === 'I') return wrap(el, '*');
      if (tag === 'DEL' || tag === 'S') return wrap(el, '~~');
      if (tag === 'CODE') { const t = el.textContent ?? ''; const m = t.includes('`') ? '``' : '`'; return t ? `${m}${t}${m}` : ''; }
      if (tag === 'A') return link(inside(el), (el as unknown as HTMLAnchorElement).href);
      if (tag === 'IMG') {
        const to = (el as unknown as HTMLImageElement).src;
        // A small icon, such as that of a website next to its link. Of a smiley drawn as a picture, the smiley stays.
        const { width, height } = el.getBoundingClientRect();
        if (width > 0 && width <= 32 && height <= 32) { const alt = el.getAttribute('alt') ?? ''; return /\p{Extended_Pictographic}/u.test(alt) ? alt : ''; }
        return /^https?:/.test(to) ? `![${el.getAttribute('alt') ?? ''}](${address(to)})` : '';
      }
      if (tag === 'UL' || tag === 'OL') return list(el);
      if (tag === 'BLOCKQUOTE') return `\n\n${tidy(inside(el)).split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}\n\n`;
      if (tag === 'TABLE') return table(el);
      // A block of code with a bar over it: the bar names the language and holds the copy button.
      if (el.querySelectorAll('pre').length === 1) {
        const [holder, ...more] = [...el.children].filter((c) => c.matches('pre') || c.querySelector('pre'));
        const bars = [...el.children].filter((c) => c !== holder && (c.matches(BUTTONS) || c.querySelector(BUTTONS)) && tidy(inside(c)).length < 30);
        if (holder?.matches('pre') && !more.length && bars.length) return [...el.childNodes].map((c) => (c === holder ? block(holder, bars.map((b) => tidy(inside(b))).find((x) => /^[\w+#.-]{1,20}$/.test(x)) ?? '') : bars.includes(c as Element) ? '' : walk(c))).join('');
      }
      const s = inside(el);
      return /^(inline|contents)/.test(getComputedStyle(el).display) ? s : `\n\n${s}\n\n`;
    };
    return tidy(walk(root)).replace(/^([ >]*)(.*?)\u0001(\d+)\u0001/gm, (_, indent: string, before: string, i: string) => `${indent}${before}${code[Number(i)]!.replace(/\n/g, `\n${indent}${/^(-|\d+\.) $/.test(before) ? ' '.repeat(before.length) : ''}`)}`);
  };

  // A selector for the settings, from what says what an element is rather than from generated names.
  const selectorOf = (list: Element[]): string => {
    let el = list.length === 1 ? list[0]! : undefined;
    if (!el || !echo) return '';
    for (let next; (next = [...el!.children].find((c) => plain(c.textContent) === plain(el!.textContent)));) { if (/^(P|SPAN|PRE|UL|OL|TABLE|H\d|STRONG|EM|CODE)$/.test(next.tagName)) break; el = next; }
    const tries: string[] = [];
    for (const a of ['data-testid', 'data-role', 'data-message-author-role', 'role', 'aria-label']) { const v = el.getAttribute(a); if (v && v.length < 60) tries.push(`[${a}="${CSS.escape(v)}"]`); }
    const names = [...el.classList];
    const readable = names.filter((c) => /^[a-z]+(-{1,2}[a-z]+)+$/.test(c));
    for (const some of [readable.slice(0, 1), readable, names]) if (some.length) tries.push(some.map((c) => `.${CSS.escape(c)}`).join(''));
    return tries.find((s) => { const hits = all(s); return hits.includes(el as HTMLElement) && !hits.some((h) => h.contains(echo!)) && !el!.querySelector(s); }) ?? '';
  };

  // ---- watching ----
  let busyLook = 0;
  let areaLook = 0;
  new MutationObserver(() => {
    dirty = true;
    movedAt = Date.now();
    if (sent && !sawBusy && Date.now() - busyLook > 40) { busyLook = Date.now(); try { sawBusy = busy() === true; } catch { /* look() says what is wrong */ } }
    // A message can be taken off the page a moment after its answer began, so where the answer stands is noted at once.
    if (sent && !area.length && Date.now() - areaLook > 100) { areaLook = Date.now(); try { const l = answers(); if (echo && l.length) area = l; } catch { /* the same */ } }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'disabled', 'aria-disabled', 'aria-label', 'aria-pressed', 'hidden'] });
  const begin = (s: Sent) => { sent = s; echo = undefined; last = ''; sawBusy = false; dirty = true; changedAt = Date.now(); known = new WeakSet(); early = new Map(); kept = []; guessed = []; opened = new Set(); thinking = ''; folded = false; was = false; echoed = false; area = []; from = opening = ''; came = new Map(); stopFound = undefined; };
  const alertsNow = () => all('[role="alert"]').filter((el) => visible(el) && words(el.textContent));

  // Shows for a moment which part is meant. The page can't notice it, and it takes no clicks.
  const flash = (el: Element) => {
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    const d = document.createElement('div');
    d.setAttribute('data-cinderpanda', '');
    d.style.cssText = `all:initial;position:fixed;z-index:2147483647;pointer-events:none;left:${r.x - 4}px;top:${r.y - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;box-sizing:border-box;border:3px solid #e8601c;border-radius:8px;box-shadow:0 0 0 2px #fff`;
    document.documentElement.append(d);
    setTimeout(() => d.remove(), 1500);
  };

  // Looks for something in the chat. Websites with long chats only have the part on the page that is in sight, so
  // it goes upwards a little, and back to the end.
  const seek = async (look: () => Element | undefined): Promise<Element | undefined> => {
    const at = await until(look, 5000, 250);
    if (at) return at;
    const input = box();
    const [list] = all('*').filter((el) => el.scrollHeight > el.clientHeight + 80 && el.clientHeight > 150 && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY) && !el.closest('nav, aside, [role="navigation"]') && el !== input && !input?.contains(el)).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
    const roll = list ?? document.scrollingElement;
    if (!roll) return undefined;
    let found: Element | undefined;
    for (let i = 0; i < 30 && !found; i++) { const was = roll.scrollTop; roll.scrollBy(0, -0.8 * roll.clientHeight); await wait(120); found = look(); if (roll.scrollTop === was) break; }
    if (!found) roll.scrollTo(0, roll.scrollHeight);
    return found;
  };

  // ---- what sites.ts can ask for ----
  const ops: Record<PageOp, (p: any) => unknown> = {
    status(): PageStatus {
      rest();
      settleStop();
      const stop = stopFound;
      stopFound = undefined;
      const { el: f } = field();
      const auth = authNow();
      // Without a send button the page may be writing, or the button can't be found. A page that writes also changes.
      const still = !sender() && Date.now() - movedAt > 3000;
      const pressedByUser = flipped;
      flipped = {};
      return { url: location.href, checks: checks(auth), file: f ? { accept: f.accept, multiple: f.multiple } : null, busy: still ? null : busy(), auth, ...(Object.keys(pressedByUser).length ? { flipped: pressedByUser } : {}), ...(stop ? { stop } : {}) };
    },
    async fill({ text }: { text: string }) {
      const el = box();
      if (!el) return no('input');
      rest();
      if (await write(el, text)) return {};
      const most = (el as HTMLTextAreaElement).maxLength;
      return no('fill', el, { why: !writable(el) ? 'The message box is locked at the moment.' : most > 0 && text.length > most ? `The message box takes only ${most} characters, and this message has ${text.length}.` : '' });
    },
    async attach({ files: list }: { files: { name: string; mime: string; data: string }[] }) {
      const { el } = field();
      const input = box();
      if (!el || !input) return { problem: 'file' };
      const data = new DataTransfer();
      for (const f of list) data.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.mime }));
      // Something has to appear around the message box, or the page did not take the files.
      let area: Element = input;
      for (let i = 0; i < 8 && area.parentElement && area.parentElement !== document.body && !(area.contains(el) && area.contains(sender(input) ?? el)); i++) area = area.parentElement;
      let shown = false;
      const seen = new MutationObserver((l) => { shown ||= l.some((m) => [...m.addedNodes].some((n) => n.nodeType === Node.ELEMENT_NODE)); });
      seen.observe(area, { subtree: true, childList: true });
      el.files = data.files;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => shown, 8000);
      seen.disconnect();
      return shown ? {} : { problem: 'refused' };
    },
    async submit({ text, token, patience }: { text: string; token: string; patience: number }) {
      if (sent?.token === token) return { again: true }; // never twice
      let input = box();
      if (!input) return no('input');
      if (!await until(() => sender(box()), 3000)) return no('send', input); // some show it only once something is written
      halted = false;
      const button = await until(() => { const now = box(); const s = sender(now); return halted ? 'halt' as const : now && !holds(now, text) ? 'moved' as const : s && !off(s) ? s : undefined; }, patience);
      if (button === 'halt') return { problem: 'halted' };
      if (button === 'moved') return { problem: 'moved' };
      if (!button) return no('off', sender());
      // Writing can move a new chat to an address of its own, and the page then makes its message box anew.
      input = box();
      if (!input || !holds(input, text)) return no(input ? 'moved' : 'input');
      const before = new Map<number, number>();
      for (const { near } of saying(text)) before.set(near, (before.get(near) ?? 0) + 1);
      begin({ token, text, before, old: new WeakSet(all(config.reading.answer || config.answer)), alerts: new WeakSet(alertsNow()), at: Date.now() });
      there = new WeakSet(document.querySelectorAll('*'));
      looks = new Set(nearBox().map(face));
      button.click();
      const gone = await until(() => { watchStop(); const now = box(); return !now || empty(now) || findEcho(); }, 10_000);
      if (gone) return {};
      const why = no('kept', sender());
      sent = undefined;
      return why; // the text is still in the box, so it was not sent
    },
    // The user stopped: a message that is not sent yet stays unsent, and an answer that is being written is stopped.
    halt() {
      halted = true;
      if (!sent || config.off.includes('stop')) return {};
      const { el } = stopPart();
      const input = box();
      const send = sender(input);
      const only = [...came.keys()].filter((x) => x.isConnected && visible(x));
      if (el && el !== send) el.click();
      else if (only.length === 1) only[0]!.click();
      // One button for both: it stops only while it looks different from how it looks at rest.
      else if (send && input && empty(input) && idle !== undefined && face(send) !== idle && !off(send)) send.click();
      return {};
    },
    // Finds a message again that was sent before the page was loaded anew.
    async rejoin({ text, token }: { text: string; token: string }) {
      const found = await seek(() => nearest(saying(text)).list.at(-1) ?? cutShort(text));
      if (!found) return { found: false };
      begin({ token, text, before: new Map(), old: new WeakSet(), alerts: new WeakSet(alertsNow()), at: Date.now(), rejoined: true });
      there = new WeakSet();
      return { found: true };
    },
    // quick: only what is there right now
    async has({ text, quick }: { text: string; quick?: boolean }) { const look = () => saying(text)[0]?.el ?? cutShort(text); return { found: !!(quick ? look() : await seek(look)) }; },
    look(): Look {
      if (!sent) return { url: location.href, token: '', text: '', thinking: '', folded: false, echo: false, busy: null, sawBusy: false, quiet: 0, failure: '', alert: '', answerSelector: '', auth: authNow() };
      const now = busy();
      sawBusy ||= now === true;
      watchStop();
      settleStop();
      let list: Element[] = [];
      const going = now === true || (now === null && Date.now() - movedAt < 4000);
      if (dirty || !last || going !== was) {
        dirty = false;
        was = going;
        list = answers();
        const thoughts = thoughtsIn(where(list), going);
        const hide = new Set(thoughts.flatMap((t) => t.whole));
        thoughts.forEach((t, i) => { const text = readThought(t); if (text && t.guess) guessed[i] = text; else if (text && ((!opened.has(i) && (!t.logs || ownOf(t).some((b) => visible(b) && !squeezed(b)))) || text.length > (kept[i]?.length ?? 0))) kept[i] = text; });
        folded = thoughts.some((t, i) => !!t.press && !opened.has(i) && !ownOf(t).some((b) => visible(b) && !squeezed(b)));
        const text = list.map((el) => markdown(el, hide)).filter(Boolean).join('\n\n');
        // A guess that is part of the answer in the end was none.
        const said = plain(text);
        const thought = Array.from({ length: Math.max(kept.length, guessed.length) }, (_, i) => kept[i] || (guessed[i] && (going || !said.includes(plain(guessed[i]!))) ? guessed[i] : '')).filter(Boolean)
          // Several pieces can turn out to be one, and then they are already in it.
          .filter((x, i, l) => !l.some((o, j) => j !== i && o.length > x.length && o.includes(x))).join('\n\n');
        if (list.length) area = list;
        // Taken off the page for a moment, not gone.
        if ((text || !last) && (text !== last || thought !== thinking)) { last = text; thinking = thought; changedAt = Date.now(); }
      }
      // The same answer still stands there, so it is the same chat, also without the message and at another address.
      const stands = area.some((el) => el.isConnected);
      if (location.href === from || (stands && !!opening && plain(last).startsWith(opening))) { from = location.href; if (stands) opening = plain(last).slice(0, 40); }
      else if (!from || echo) { from = location.href; opening = plain(last).slice(0, 40); }
      const here = !!echo || (stands && !!opening && from === location.href);
      const alert = alertsNow().filter((el) => !sent!.alerts.has(el)).map((el) => words(el.textContent)).join(' ').slice(0, 300);
      const failure = all(config.reading.failure).filter(visible).map((el) => words(el.textContent) || label(el)).join(' ').slice(0, 300);
      return { url: location.href, token: sent.token, text: last, thinking, folded, echo: here, busy: now, sawBusy, quiet: Date.now() - changedAt, failure, alert, answerSelector: last && now !== true ? selectorOf(list.length ? list : answers()) : '', auth: authNow() };
    },
    // Opens thinking that is folded up, reads all of it and folds it up again. Pressing the line also shows
    // what belongs to it, so it can be told apart from the answer.
    async unfold() {
      if (!sent) return {};
      const area = () => where(answers());
      const shown = () => new Set(area().flatMap((a) => [a, ...a.querySelectorAll('*')]).slice(0, 5000).filter((el) => visible(el) && !squeezed(el)));
      // What is there now and was not before, apart from the line itself.
      const more = (now: Set<Element>, than: Set<Element>, line?: Element) => { const l = [...now].filter((el) => !than.has(el) && words(el.textContent) && !(line && (line.contains(el) || el.contains(line)))); return l.filter((el) => !l.some((o) => o !== el && o.contains(el))); };
      const settled = async (before: Set<Element>) => {
        await until(() => { const now = shown(); return now.size !== before.size || [...now].some((el) => !before.has(el)); }, 1500, 60);
        for (let text = '', i = 0; i < 12; i++) { const now = area().map((a) => a.textContent).join(''); if (now === text) break; text = now; await wait(220); }
        return shown();
      };
      const count = thoughtsIn(area(), false).length;
      for (let i = 0; i < count; i++) {
        const at = () => thoughtsIn(area(), false)[i];
        const t = at();
        if (!t?.press || opened.has(i) || ownOf(t).some((b) => visible(b) && !squeezed(b))) continue;
        opened.add(i);
        const before = shown();
        t.press.click();
        const then = await settled(before);
        const line = () => at()?.press ?? t.press;
        let came = more(then, before, line());
        const keep = () => { for (const el of came) known.add(el); const text = came.map((el) => markdown(el)).filter(Boolean).join('\n\n'); if (text.length > (kept[i]?.length ?? 0)) kept[i] = text; };
        if (came.length) { keep(); line()!.click(); await settled(then); } else if (more(before, then, t.press).length) { line()!.click(); came = more(await settled(then), then, line()); keep(); }
      }
      dirty = true;
      return {};
    },
    // One step of an own action. look: only waits until its part is there. next: what the step after it needs. If that
    // is there already, a list that stands open is not closed again.
    async step({ step, next, look, patience }: { step: ActionStep; next?: ActionStep; look?: boolean; patience?: number }) {
      if (!step.target) return { problem: 'It has not been chosen on the page yet.' };
      const el = await until(() => { const x = resolve(step.target!).el; return x && !off(x) ? x : undefined; }, look ? patience ?? 3000 : 500);
      if (look) {
        if (el) return {};
        const { several, hidden, other, el: grey } = resolve(step.target);
        return no(grey ? 'It is switched off right now.' : several ? 'Several parts of the page fit, so it isn\'t clear which one is meant.' : hidden ? 'It is on the page, but can\'t be seen right now.' : other ? 'Something else is in its place now.' : 'It was not found on the page.');
      }
      if (step.run !== 'click' && step.run !== 'hover') return ops.act({ id: '', step });
      if (!el) return { problem: 'It was not found on the page.' };
      if (step.run === 'hover') {
        el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect();
        const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + Math.min(r.height / 2, 20) };
        for (const type of ['over', 'enter', 'move']) { const more = { ...init, bubbles: type !== 'enter' }; el.dispatchEvent(new PointerEvent(`pointer${type}`, { ...more, pointerId: 1, pointerType: 'mouse', isPrimary: true })); el.dispatchEvent(new MouseEvent(`mouse${type}`, more)); }
        return { open: true, at: { x: init.clientX, y: init.clientY } }; // sites.ts also moves the mouse there, because some menus only follow a real one
      }
      const open = opens(el);
      if (open && el.getAttribute('aria-expanded') === 'true' && next?.target && resolve(next.target).el) return { open };
      press(el);
      await wait(150);
      return { open };
    },
    // Opens a list on the page, reads what can be chosen in it, and closes it again.
    async choices({ target }: { target: Picked }): Promise<{ problem?: string; choices?: { name: string; steps: ActionStep[] }[] }> {
      const el = await until(() => resolve(target).el, 3000);
      if (!el) return no('It was not found on the page.');
      if (el instanceof HTMLSelectElement) return { choices: [...el.options].filter((o) => !o.disabled && words(o.text)).map((o) => ({ name: words(o.text).slice(0, 60), steps: [{ target, run: 'choose' as const, text: words(o.text) }] })) };
      const ENTRY = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="radio"], [role="tab"]';
      const LOOSE = 'button, [role="button"], a, li, label, [tabindex]';
      const seen = (css: string) => all(css).filter(visible);
      const before = new Set<Element>([...seen(ENTRY), ...seen(LOOSE)]);
      const entries = () => { const fresh = (css: string) => seen(css).filter((x) => !before.has(x) && x !== el && words((x as HTMLElement).innerText)); const l = fresh(ENTRY); const loose = l.length ? l : fresh(LOOSE); return loose.filter((x) => !loose.some((o) => o !== x && x.contains(o))); };
      press(el);
      await until(() => entries().length, 3000);
      await wait(350); // it may still be sliding in
      const found = entries().slice(0, 40).map((x) => ({ name: words((x as HTMLElement).innerText.trim().split('\n')[0]).slice(0, 60), steps: [{ target, run: 'click' as const, text: '' }, { target: describe(x), run: 'click' as const, text: '' }] })).filter((x, i, l) => x.name && x.steps[1]!.target.list.length && l.findIndex((o) => o.name === x.name) === i);
      const key = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true } as KeyboardEventInit;
      if (found.length) {
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', key));
        if (!await until(() => !entries().length, 700)) { const now = resolve(target).el; if (now) press(now); }
      }
      return found.length ? { choices: found } : no('Nothing opened that could be chosen from.', el);
    },
    // Sends a short message only to see the button that stops an answer, and presses it.
    async catchStop({ text }: { text: string }): Promise<StopFound> {
      const bad = (t: string): StopFound => { const s = says(); return { ok: false, text: s ? `${t} The page says: "${s}"` : t }; };
      const input = box();
      if (!input) return bad('Choose the message box first.');
      if (!empty(input)) return bad('There is already something in the message box. Empty it first.');
      rest();
      if (!await write(input, text)) return bad('Nothing could be written there.');
      // Writing can move a new chat to an address of its own, with a new and empty message box.
      let send: HTMLElement | undefined;
      for (let tries = 0; tries < 3 && !send; tries++) {
        const now = box();
        if (now && !holds(now, text)) await write(now, text);
        await wait(300);
        send = await until(() => { const b = box(); const s = sender(b); return b && holds(b, text) && s && !off(s) ? s : undefined; }, 2000);
      }
      if (!send) { const now = box(); if (now) await write(now, ''); return bad('The send button of the website was not found, so nothing was sent.'); }
      const calm = new WeakSet<Element>(nearBox());
      const before = new Set(nearBox().map(face));
      const full = face(send);
      send.click();
      let since = 0;
      let was: HTMLElement | undefined;
      const stop = await until(() => {
        const named = all(BUTTONS).filter((el) => visible(el) && STOP.test(label(el)) && !calm.has(el));
        const now = box();
        const s = sender(now);
        const changed = s && now && empty(now) && !off(s) && face(s) !== full && face(s) !== idle ? s : undefined;
        const el = only(named) ?? only(nearBox().filter((x) => !calm.has(x) && !before.has(face(x)) && x !== s)) ?? changed ?? (calm.has(send) && send.isConnected && STOP.test(label(send)) ? send : undefined);
        if (el !== was) { was = el; since = Date.now(); }
        return el && Date.now() - since > 250 ? el : undefined;
      }, 20_000, 50);
      if (!stop) return bad('The message was sent, but no button to stop the answer was seen.');
      const picked = describe(stop);
      const both = stop === sender();
      const look = face(stop);
      flash(stop);
      stop.click();
      const stopped = await until(() => !stop.isConnected || !visible(stop) || face(stop) !== look, 8000);
      if (!stopped) return bad('A button was found and pressed, but the website did not react to the click.');
      await wait(400);
      if (both) return { ok: true, text: 'The website uses its send button for stopping too. Cinderpanda does that by itself, so there is nothing to choose.' };
      const good = onlyThen(picked);
      return good ? { ok: true, text: 'It was found, pressed, and the answer stopped. Save the configuration to keep it.', picked: good } : { ok: true, text: 'The answer was stopped. This button can\'t be told apart from others, but Cinderpanda finds it by itself while an answer is written.' };
    },
    // One of the website's switches, or a step other than a click. A problem comes back as a sentence.
    async act({ id, on, step }: { id: string; on?: boolean; step?: ActionStep }) {
      const a = step;
      const at = (): Hit => { if (a) return a.target ? resolve(a.target) : {}; const p = switches[id as SwitchId](); return { ...p.hit, el: p.el }; };
      if (a && !a.target) return { problem: 'It has not been chosen on the page yet.' };
      await until(() => at().el, 1000);
      const { el, several } = at();
      if (!el) return { problem: several ? 'Several parts of the page fit, so it isn\'t clear which one is meant.' : a ? 'It was not found on the page.' : 'It is not on the page right now. Some websites show it only after the first message.' };
      const run = a?.run ?? (on ? 'on' : 'off');
      const wrong = unfit(el, run);
      if (wrong) return { problem: wrong };
      if (off(el)) return { problem: 'It is switched off right now.' };
      if (run === 'click') { el.click(); await wait(300); return {}; }
      if (run === 'text') return await write(el, a!.text) ? {} : { problem: 'The text could not be written there.' };
      if (run === 'choose') {
        const list = el as unknown as HTMLSelectElement;
        const wish = words(a!.text).toLowerCase();
        const option = [...list.options].find((o) => words(o.text).toLowerCase() === wish || o.value.toLowerCase() === wish);
        if (!option) return { problem: 'This choice is not in the list.' };
        list.value = option.value;
        for (const e of ['input', 'change']) list.dispatchEvent(new Event(e, { bubbles: true }));
        return {};
      }
      if (pressed(el) === (run === 'on')) return {};
      el.click();
      return await until(() => { const now = at().el; return now && pressed(now) === (run === 'on'); }, 3000) ? {} : { problem: 'The website did not react to the click.' };
    },
    // Tries one part out without sending anything.
    async test({ id }: { id: string }): Promise<Tried> {
      const now = checks(authNow())[id];
      const bad = (text: string): Tried => ({ ok: false, text });
      if (!now) return bad('It has not been chosen on the page yet.');
      const at = id === 'input' ? box() : id === 'send' ? sender() : id === 'newChat' ? newPart().el : id === 'stop' ? stopPart().el : id === 'search' || id === 'think' ? switches[id]().el : id === 'file' ? field().button ?? field().el : undefined;
      const el = at;
      if (el) flash(el);
      if (!now.usable && !(id === 'send' && now.status === 'unavailable')) return bad(now.why);
      if (id === 'input' || id === 'send') {
        const input = box();
        if (!input) return bad('Choose the message box first.');
        if (!empty(input)) return bad('There is already something in the message box. Empty it first.');
        const wrote = await write(input, 'Test');
        const ready = id === 'send' && wrote ? await until(() => { const s = sender(input); return s && !off(s) ? s : undefined; }, 3000) : undefined;
        if (ready) flash(ready);
        await write(input, '');
        if (!wrote) return bad('Nothing could be written there.');
        if (id === 'input') return { ok: true, text: 'A word was written and taken out again.' };
        return ready ? { ok: true, text: 'It can be pressed once something is written. Nothing was sent.' } : bad('It stayed switched off, although something was written.');
      }
      if (id === 'newChat') { el!.click(); await wait(800); const input = box(); return input && empty(input) ? { ok: true, text: 'Done. The page should show an empty chat now.' } : bad('It was pressed, but there is no empty message box now.'); }
      if (id === 'search' || id === 'think') {
        const was = pressed(el!);
        if (was === null) { if (isText(el!)) return { ok: true, text: 'This is a text field, so it can\'t be switched on and off for you.' }; el!.click(); return bad('It was pressed, but it doesn\'t say whether it is on or off. So it can\'t be switched for you.'); }
        const flip = async (on: boolean) => !((await ops.act({ id, on })) as { problem?: string }).problem;
        return await flip(!was) && await flip(was) ? { ok: true, text: 'It was switched over and back again.' } : bad('The website did not react to the click.');
      }
      if (id === 'file') { const { el: f } = field(); return f ? { ok: true, text: f.accept ? `It takes these files: ${f.accept}` : 'It takes files of every kind.' } : bad(now.why); }
      return { ok: true, text: 'It was found. It is pressed when you stop an answer.' };
    },
    async newChat() {
      const { el } = newPart();
      if (!el) return { problem: 'missing' };
      el.click();
      await wait(300);
      return {};
    },
  };
  g.__cinderpandaParts = { visible, label, words, describe, unfit, pressed, isText, isChat: (el) => !!config && (el === box() || el === sender()) } satisfies Parts;
  g.__cinderpandaSite = async (op: PageOp, params: unknown, next: PageConfig) => {
    config = next;
    try { return { ok: await ops[op](params) }; } catch (e) { return { error: (e as any)?.constructor === Error ? (e as Error).message : `Cinderpanda's script failed on this page: ${String((e as any)?.message ?? e)}` }; }
  };
}
