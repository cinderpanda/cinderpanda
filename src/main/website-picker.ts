// Lets the user choose a part of a website by pointing at it. Runs beside website-page.ts, in the same
// world apart from the page, and is handed to the page as text too.
//
// A clear sheet lies over the whole page while choosing, so nothing on the page is ever clicked by
// accident. Only with Alt held down is a click passed on, for example to open a menu first.
import type { ActionStep, Choice, Shown } from '../shared/website.ts';
import type { Parts } from './website-page.ts';

export function picker() {
  const g = globalThis as any;
  if (g.__cinderpandaPick) return;
  const { visible, label, describe, unfit, pressed, isText, isChat } = g.__cinderpandaParts as Parts;
  let end: ((c: Choice | null) => void) | undefined;
  let key: ((k: string) => void) | undefined;

  const CONTROL = 'button, a[href], input, textarea, select, summary, [contenteditable="true"], [contenteditable="plaintext-only"], [role="button"], [role="link"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [tabindex]:not([tabindex="-1"])';
  const kindOf = (el: Element): string => {
    const role = el.getAttribute('role') ?? '';
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (el.tagName === 'SELECT') return 'List to choose from';
    if (el.tagName === 'INPUT' && type === 'file') return 'File field';
    if ((el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(type)) || /checkbox|radio/i.test(role)) return 'Checkbox';
    if (role === 'switch' || el.hasAttribute('aria-pressed')) return 'Switch';
    if (el.tagName === 'TEXTAREA' || (el as HTMLElement).isContentEditable || (el.tagName === 'INPUT' && !/^(button|submit|reset|image)$/.test(type)) || /textbox|searchbox/.test(role)) return 'Text field';
    if (el.tagName === 'A' || role === 'link') return 'Link';
    if (el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.tagName === 'SUMMARY' || role || el.matches('[tabindex]') || getComputedStyle(el).cursor === 'pointer') return 'Button';
    return 'Something else';
  };
  // The part that really does something, not the picture or the words inside it.
  const whole = (el: Element): Element => {
    const editable = el.closest('[contenteditable="true"], [contenteditable="plaintext-only"]');
    if (editable) { let top = editable; for (let up = top.parentElement?.closest('[contenteditable="true"]'); up; up = up.parentElement?.closest('[contenteditable="true"]')) top = up; return top; }
    const control = el.closest(CONTROL);
    if (control) return control;
    const of = el.closest('label') as HTMLLabelElement | null;
    if (of?.control && visible(of.control)) return of.control;
    let best = el;
    for (let n: Element | null = el; n && n !== document.body && getComputedStyle(n).cursor === 'pointer'; n = n.parentElement) best = n;
    return best;
  };

  g.__cinderpandaPick = (what: string, words: Record<string, string>): Promise<Choice | null> => {
    end?.(null);
    const say = (s: string) => words[s] ?? s;
    const host = document.createElement('div');
    host.setAttribute('data-cinderpanda', '');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;cursor:crosshair';
    const inside = host.attachShadow({ mode: 'closed' });
    // Built piece by piece, because some websites forbid HTML from a text and styles written into the page.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      .frame{position:fixed;border:2px solid #e8601c;border-radius:6px;background:rgb(232 96 28/.14);box-shadow:0 0 0 1px #fff;box-sizing:border-box;pointer-events:none;transition:all .06s}
      .frame.bad{border-color:#b3261e;background:rgb(179 38 30/.12)}
      .tip{position:fixed;max-width:min(360px,90vw);padding:8px 11px;border-radius:8px;background:#1a1412;color:#fff;font:13px/1.45 "Segoe UI",sans-serif;pointer-events:none;box-shadow:0 4px 18px rgb(0 0 0/.35)}
      .tip b{font-weight:600;display:block;overflow-wrap:anywhere}.tip span{display:block;color:#d9ccc6}.tip .no{color:#ffb4a9}
      [hidden]{display:none}`);
    inside.adoptedStyleSheets = [sheet];
    const make = (tag: string, cls: string, to: Node) => { const e = document.createElement(tag); e.className = cls; to.appendChild(e); return e; };
    const [frame, tip] = [make('div', 'frame', inside), make('div', 'tip', inside)];
    frame.hidden = tip.hidden = true;
    const [name, no, how] = [make('b', '', tip), make('span', 'no', tip), make('span', 'how', tip)];
    let now: Element | undefined;
    let mouse = { x: -1, y: -1 };

    const below = (x: number, y: number): Element | undefined => {
      host.style.pointerEvents = 'none';
      let el = document.elementFromPoint(x, y);
      for (let next = el?.shadowRoot?.elementFromPoint(x, y); next && next !== el; next = el!.shadowRoot?.elementFromPoint(x, y)) el = next;
      host.style.pointerEvents = 'auto';
      return el ?? undefined;
    };
    const problem = (el: Element) => (el.tagName === 'IFRAME' ? 'This part comes from another website inside the page, so it can\'t be chosen.' : unfit(el, what));
    const show = () => {
      if (!now?.isConnected) { frame.hidden = tip.hidden = true; return; }
      const r = now.getBoundingClientRect();
      const wrong = problem(now);
      frame.hidden = tip.hidden = false;
      frame.className = `frame${wrong ? ' bad' : ''}`;
      Object.assign(frame.style, { left: `${r.x - 3}px`, top: `${r.y - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
      const said = (label(now) || now.getAttribute('placeholder') || '').slice(0, 80);
      name.textContent = `${say(kindOf(now))}${said ? ` "${said}"` : ''}`;
      no.textContent = wrong ? say(wrong) : '';
      how.textContent = [...(wrong ? [] : [say('Click to choose it')]), say('Esc: cancel'), say('Alt and click: use the page itself'), say('Arrow up: the part around it')].join(' · ');
      const h = tip.offsetHeight;
      const w = tip.offsetWidth;
      const top = r.bottom + 10 + h < innerHeight ? r.bottom + 10 : r.top - h - 10 > 0 ? r.top - h - 10 : Math.max(8, innerHeight - h - 8);
      Object.assign(tip.style, { left: `${Math.max(8, Math.min(innerWidth - w - 8, r.x))}px`, top: `${top}px` });
    };
    const point = (e: MouseEvent) => { mouse = { x: e.clientX, y: e.clientY }; const el = below(e.clientX, e.clientY); now = el && whole(el); show(); };

    return new Promise<Choice | null>((resolve) => {
      const kinds = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend', 'dragstart', 'pointerover', 'pointerout', 'mouseover', 'mouseout', 'pointerenter', 'mouseenter'] as const;
      const onMouse = (e: Event) => {
        if (!e.isTrusted) return; // the clicks passed on below
        e.stopImmediatePropagation();
        e.preventDefault();
        const at = e as MouseEvent;
        if (e.type === 'mousemove') return point(at);
        if (e.type !== 'click') return;
        point(at);
        if (!now) return;
        if (at.altKey) {
          const init = { bubbles: true, cancelable: true, composed: true, clientX: at.clientX, clientY: at.clientY, view: window };
          for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) now.dispatchEvent(type.startsWith('p') ? new PointerEvent(type, init) : new MouseEvent(type, init));
          (now as HTMLElement).click();
          setTimeout(() => { const el = below(mouse.x, mouse.y); now = el && whole(el); show(); }, 250);
          return;
        }
        if (!problem(now)) finish({ picked: describe(now), kind: kindOf(now) });
      };
      // Scrolling still works. It goes to what lies under the mouse.
      const onWheel = (e: WheelEvent) => {
        e.stopImmediatePropagation();
        e.preventDefault();
        for (let el = below(e.clientX, e.clientY); el; el = el.parentElement ?? undefined) {
          const { overflowY } = getComputedStyle(el);
          if (el === document.documentElement || (/auto|scroll|overlay/.test(overflowY) && el.scrollHeight > el.clientHeight)) { (el === document.documentElement ? window : el).scrollBy(e.deltaX, e.deltaY); break; }
        }
        setTimeout(() => point(e), 60);
      };
      const finish = (c: Choice | null) => {
        for (const k of kinds) removeEventListener(k, onMouse, true);
        removeEventListener('wheel', onWheel, true);
        clearInterval(follow);
        host.remove();
        end = key = undefined;
        resolve(c);
      };
      for (const k of kinds) addEventListener(k, onMouse, { capture: true, passive: false });
      addEventListener('wheel', onWheel, { capture: true, passive: false });
      const follow = setInterval(() => { if (!host.isConnected) document.documentElement.append(host); show(); }, 300); // the page may move or replace things
      end = finish;
      key = (k) => {
        if (k === 'Escape') finish(null);
        if (k === 'ArrowUp' && now?.parentElement && now.parentElement !== document.body) { now = now.parentElement; show(); }
        if (k === 'ArrowDown' && mouse.x >= 0) { const el = below(mouse.x, mouse.y); if (el && now?.contains(el)) { for (let n: Element = el; n !== now; n = n.parentElement!) if (n.parentElement === now) { now = n; break; } show(); } }
        if (k === 'Enter' && now && !problem(now)) finish({ picked: describe(now), kind: kindOf(now) });
      };
      document.documentElement.append(host);
    });
  };
  // ---- showing the steps of an action ----
  // The page works as always, and each thing the user does on it is noted down. Handed over one by one, because a step
  // can lead to another page. Passwords, codes and what is written into the message box are never noted down.
  interface Got { step: ActionStep; others?: Shown['others'] }
  let steps: (Got | null)[] = [];
  let waiting: ((s: Got | null) => void) | undefined;
  let endRecord: (() => void) | undefined;
  const give = (s: Got | null) => { if (waiting) { const w = waiting; waiting = undefined; w(s); } else steps.push(s); };
  const ENTRY = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="radio"], [role="tab"]';
  // Every choice of the list it is in, from what looks like it. What opens another list is no choice.
  const alike = (el: Element): Shown['others'] => {
    const list = el.matches(ENTRY) ? el.closest('[role="menu"], [role="listbox"], [role="radiogroup"], [role="tablist"]') : null;
    const role = el.getAttribute('role');
    const all = list ? [...list.querySelectorAll(ENTRY)].filter((x) => x.getAttribute('role') === role && x.closest('[role="menu"], [role="listbox"], [role="radiogroup"], [role="tablist"]') === list) : [...(el.parentElement?.children ?? [])].filter((x) => x.tagName === el.tagName);
    const said = (x: Element) => ((x as HTMLElement).innerText ?? '').trim().split('\n')[0]!.replace(/\s+/g, ' ').trim().slice(0, 60);
    return all.filter((x) => visible(x) && said(x) && (x === el || !x.matches('[aria-haspopup]:not([aria-haspopup="false"])'))).slice(0, 40).map((x) => ({ name: said(x), target: describe(x) })).filter((x, i, l) => x.target.list.length && l.findIndex((o) => o.name === x.name) === i);
  };
  // What the mouse was over since the last step, what could be seen just before it came there, and what right then. If
  // something is clicked that could not be seen before, pointing at it is what opened it, and that is a step too.
  interface Sight { els: WeakSet<Element>; spots: Set<string>; list: Element[] }
  interface Over { el: Element; step: ActionStep; before: Sight; then: Sight }
  let over: Over[] = [];
  let stepped = { el: undefined as Element | undefined, at: 0 };
  let latest: Sight | undefined;
  let looking: ReturnType<typeof setTimeout> | undefined;
  const spot = (el: Element) => { const r = el.getBoundingClientRect(); return [el.tagName, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(); };
  const sight = (): Sight => {
    const list: Element[] = [];
    const spots = new Set<string>();
    for (const x of document.body.querySelectorAll('*:not(svg *)')) {
      if (list.length > 6000) break;
      const r = x.getBoundingClientRect();
      if (!r.width || !r.height || !(x as any).checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      list.push(x);
      spots.add(spot(x));
    }
    return { els: new WeakSet(list), spots, list };
  };
  const had = (s: Sight, el: Element) => s.els.has(el) || s.spots.has(spot(el)) || s.list.length > 6000;
  const keepLooking = () => { const at = performance.now(); latest = sight(); looking = setTimeout(keepLooking, Math.max(150, 6 * (performance.now() - at))); };
  const onOver = (e: Event) => {
    const from = e.composedPath()[0];
    if (!e.isTrusted || !(from instanceof Element)) return;
    const el = whole(from);
    if (el === document.body || el === document.documentElement || el === over.at(-1)?.el || isChat(el)) return;
    const then = sight();
    const last = over.at(-1);
    if (last && then.list.every((x) => had(last.before, x))) over.pop(); // nothing came up while the mouse was there
    const before = latest ?? then;
    latest = then;
    if (el === stepped.el || (Date.now() - stepped.at < 400 && !el.matches('[aria-haspopup]'))) return; // what the last click opened may still be on its way
    const target = describe(el);
    if (target.list.length) over = [...over, { el, step: { target, run: 'hover' as const, text: '' }, before, then }].slice(-30);
  };
  const wayTo = (el: Element, until = over.length): ActionStep[] => {
    for (let i = until - 1; i >= 0; i--) {
      const o = over[i]!;
      if (o.el === el || had(o.before, el)) continue;
      // It came up as the mouse arrived here. If this place is new as well, both came from where the mouse was before.
      if (had(o.then, el) && !had(o.before, o.el)) continue;
      return [...wayTo(o.el, i), o.step];
    }
    return [];
  };
  g.__cinderpandaRecord = (): Promise<Got | null> => {
    if (!endRecord) {
      let typing: Element | undefined;
      let down: { el: Element; way: ActionStep[]; step: ActionStep; others: Shown['others'] } | undefined;
      const secret = (el: Element) => /^(password)$/i.test(el.getAttribute('type') ?? '') || /one-time-code|password|cc-/i.test(el.getAttribute('autocomplete') ?? '');
      const written = () => { const el = typing; typing = undefined; if (!el || !el.isConnected) return; const text = 'value' in el ? String((el as HTMLInputElement).value) : (el as HTMLElement).innerText; const target = describe(el); if (text.trim() && target.list.length) give({ step: { target, run: 'text', text } }); };
      const under = (e: Event) => { const el = e.composedPath()[0]; return el instanceof Element ? whole(el) : undefined; };
      const onDown = (e: PointerEvent) => {
        if (!e.isTrusted || e.button !== 0) return;
        const el = under(e);
        down = undefined;
        if (el !== typing) written();
        if (!el || isChat(el) || isText(el) || el.tagName === 'SELECT' || el.tagName === 'OPTION') return;
        const way = wayTo(el);
        if (kindOf(el) === 'Something else' && !way.length) return;
        const now = pressed(el);
        const flips = now !== null && !/^(menuitem|option|radio|tab)/.test(el.getAttribute('role') ?? '') && !(el instanceof HTMLInputElement && el.type === 'radio');
        const target = describe(el);
        if (target.list.length) down = { el, way, step: { target, run: flips ? now ? 'off' : 'on' : 'click', text: '' }, others: way.length || el.matches(ENTRY) || over.length ? alike(el) : [] };
      };
      // What opens when the button goes down may cover the place where it comes up, so that place doesn't matter.
      const onUp = (e: PointerEvent) => { if (e.isTrusted && down) { for (const step of down.way) give({ step }); give({ step: down.step, others: down.others }); stepped = { el: down.el, at: Date.now() }; over = []; down = undefined; } };
      const onInput = (e: Event) => { const el = e.composedPath()[0]; if (!(el instanceof Element)) return; const field = whole(el); if (e.isTrusted && isText(field) && !isChat(field) && !secret(field)) typing = field; };
      const onChange = (e: Event) => { const el = e.composedPath()[0]; if (!e.isTrusted || !(el instanceof HTMLSelectElement)) return; const target = describe(el); if (target.list.length) give({ step: { target, run: 'choose', text: (el.selectedOptions[0]?.text ?? '').replace(/\s+/g, ' ').trim() } }); };
      const onKey = (e: KeyboardEvent) => { if (e.isTrusted && e.key === 'Enter') written(); };
      over = [];
      keepLooking();
      addEventListener('pointerover', onOver, true); addEventListener('pointerdown', onDown, true); addEventListener('pointerup', onUp, true); addEventListener('input', onInput, true); addEventListener('change', onChange, true); addEventListener('keydown', onKey, true);
      endRecord = () => {
        written();
        clearTimeout(looking);
        latest = undefined;
        removeEventListener('pointerover', onOver, true); removeEventListener('pointerdown', onDown, true); removeEventListener('pointerup', onUp, true); removeEventListener('input', onInput, true); removeEventListener('change', onChange, true); removeEventListener('keydown', onKey, true);
        endRecord = undefined;
        give(null);
      };
    }
    if (steps.length) return Promise.resolve(steps.shift()!);
    return new Promise((r) => { waiting = r; });
  };
  g.__cinderpandaRecordEnd = () => { endRecord?.(); };
  g.__cinderpandaKey = (k: string) => { key?.(k); };
  g.__cinderpandaUnpick = () => { end?.(null); };
}
