// Looks at a page before and after a step: what on it is private, and what could be in the way.
// Everything here runs in Cinderpanda's own separate world inside the page and changes nothing there.
import { nativeImage } from 'electron';
import { PRIVATE_FIELD } from '../shared/browser.ts';

export interface Box { x: number; y: number; w: number; h: number }
export interface Survey { boxes: Box[]; covers: string[]; secret: boolean; frames: number }

// Finds what must not be in a picture, as boxes on the page: filled-in private fields, frames for
// payments and sign-ins, and text that is a key, an e-mail address, a card, account or phone number.
export const SURVEY = `(() => {
  const field = new RegExp(${JSON.stringify(PRIVATE_FIELD.source)}, 'i');
  const boxes = [], covers = new Set();
  let secret = false, frames = 0;
  const add = (r, what) => { if (r.width > 1 && r.height > 1) { boxes.push({ x: r.x + scrollX - 2, y: r.y + scrollY - 2, w: r.width + 4, h: r.height + 4 }); covers.add(what); } };
  const roots = [document];
  for (const root of roots) {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        const hint = [el.autocomplete, el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.labels?.[0]?.innerText].join(' ');
        if (el.type === 'password' || field.test(hint)) { if (el.value) { secret = true; add(el.getBoundingClientRect(), 'a password, code or payment field'); } }
        else if (el.value && (el.type === 'email' || el.type === 'tel' || /@\\S+\\.\\S/.test(el.value) || /^(name|given-name|family-name|street|address|postal|bday|tel|email)/.test(el.autocomplete))) add(el.getBoundingClientRect(), 'your details in a form');
      }
      if (tag === 'IFRAME') { frames++; if (/stripe|paypal|adyen|braintree|checkout|payment|klarna|przelewy24|payu|accounts\\.google|login|signin/i.test(el.src)) add(el.getBoundingClientRect(), 'a payment or sign-in frame'); }
    }
  }
  const luhn = (s) => { const d = s.replace(/\\D/g, ''); let n = 0; for (let i = 0; i < d.length; i++) { let x = +d[d.length - 1 - i]; if (i % 2) { x *= 2; if (x > 9) x -= 9; } n += x; } return d.length >= 13 && d.length <= 19 && n % 10 === 0; };
  const PATTERNS = [
    ['a key or token', /\\b(sk-[\\w-]{16,}|gh[pousr]_\\w{20,}|github_pat_\\w{20,}|AKIA[0-9A-Z]{16}|AIza[\\w-]{30,}|AQ\\.[\\w-]{20,}|xox[abprs]-[\\w-]{10,}|gsk_\\w{20,}|tgp_v1_[\\w-]{20,}|xai-\\w{20,}|nvapi-[\\w-]{20,}|hf_\\w{20,}|eyJ[\\w-]{10,}\\.[\\w-]{10,}\\.[\\w-]+|[A-Za-z0-9+/_-]{40,}={0,2})/g],
    ['an e-mail address', /[\\w.+-]+@[\\w-]+\\.[\\w.-]+/g],
    ['a card number', /\\b(?:\\d[ -]?){12,18}\\d\\b/g, luhn],
    ['an account number', /\\b[A-Z]{2}\\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,4})?\\b/g],
    ['a phone or identity number', /(?<![\\d.,/-])\\+?(?:\\d[ ()-]?){9,14}\\d(?![\\d.,/-])/g],
  ];
  let left = 60000;
  for (const root of roots) {
    const walk = document.createTreeWalker(root === document ? document.body ?? document.documentElement : root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode() && left > 0) {
      const n = walk.currentNode;
      if (n.data.trim().length < 6 || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement?.tagName ?? '')) continue;
      left--;
      for (const [what, re, ok] of PATTERNS) for (const m of n.data.matchAll(re)) {
        if (ok && !ok(m[0])) continue;
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        for (const b of r.getClientRects()) add(b, what);
      }
    }
  }
  return { boxes: boxes.slice(0, 3000), covers: [...covers], secret, frames };
})()`;

// Paints over the boxes in the finished picture, so the page has no say in it and can't undo it.
export function cover(png: Buffer, boxes: Box[], clip: Box): Buffer {
  if (!boxes.length) return png;
  const image = nativeImage.createFromBuffer(png);
  const { width, height } = image.getSize();
  const pixels = image.toBitmap();
  const [sx, sy] = [width / clip.w, height / clip.h];
  for (const b of boxes) {
    const x1 = Math.max(0, Math.floor((b.x - clip.x) * sx)); const x2 = Math.min(width, Math.ceil((b.x + b.w - clip.x) * sx));
    const y1 = Math.max(0, Math.floor((b.y - clip.y) * sy)); const y2 = Math.min(height, Math.ceil((b.y + b.h - clip.y) * sy));
    if (x2 <= x1) continue;
    for (let y = y1; y < y2; y++) pixels.fill(Buffer.from([0x60, 0x60, 0x60, 0xff]), (y * width + x1) * 4, (y * width + x2) * 4);
  }
  return nativeImage.createFromBitmap(pixels, { width, height }).toPNG();
}

// What a person would notice when a page doesn't react: something in front, an error, a spinner.
// Words come from the page and are cut short. They are passed on as information only.
export const DIAGNOSE = (at?: { x: number; y: number }) => `(() => {
  const seen = (el) => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 4;
  const words = (el) => (el.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 160);
  const out = [];
  const name = (el) => words(el).slice(0, 80) || el.getAttribute('aria-label') || el.tagName.toLowerCase();
  const layers = [...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]')].filter(seen);
  for (let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2); el && el !== document.body && el !== document.documentElement; el = el.parentElement) { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); if (s.position === 'fixed' && r.width * r.height > innerWidth * innerHeight * 0.25 && !layers.some((l) => l.contains(el) || el.contains(l))) { layers.push(el); break; } }
  for (const l of layers.slice(0, 3)) { const buttons = [...l.querySelectorAll('button, [role=button], a')].filter(seen).map((b) => name(b).slice(0, 30)).slice(0, 5); out.push('Something lies over the page: "' + words(l) + '"' + (buttons.length ? '. Its buttons: ' + buttons.join(' | ') : '')); }
  const cookies = [...document.querySelectorAll('[id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i]')].filter((e) => seen(e) && e.offsetHeight > 40)[0];
  if (cookies && !layers.some((l) => l.contains(cookies) || cookies.contains(l))) out.push('A cookie notice is shown: "' + words(cookies).slice(0, 100) + '"');
  const alerts = [...document.querySelectorAll('[role=alert], [aria-live=assertive], [aria-invalid=true], .error, .alert-danger')].filter((e) => seen(e) && (words(e) || e.validationMessage)).slice(0, 4);
  for (const a of alerts) out.push('The page shows: "' + (words(a) || a.validationMessage) + '"');
  for (const f of [...document.querySelectorAll('input:invalid, select:invalid, textarea:invalid')].filter(seen).slice(0, 4)) out.push('A field is not filled in as the page wants: ' + (f.labels?.[0]?.innerText || f.name || f.placeholder || f.type).trim().slice(0, 60) + ' (' + f.validationMessage + ')');
  if (document.querySelector('[aria-busy=true], [role=progressbar]')) out.push('Something on the page is still loading.');
  if (document.readyState !== 'complete') out.push('The page itself is still loading.');
  if (!words(document.body ?? document.documentElement)) out.push('The page is empty.');
  ${at ? `const top = document.elementFromPoint(${at.x}, ${at.y}); if (top) out.push('At that spot the page has: ' + name(top).slice(0, 80));` : ''}
  return out;
})()`;
// Changes whenever something visible does.
export const SIGNATURE = `(() => { const t = document.body?.innerText ?? ''; let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; const f = [...document.querySelectorAll('input, select, textarea, [aria-expanded], [aria-checked], [aria-selected], details')].map((e) => (e.checked ?? '') + (e.value?.length ?? '') + e.getAttribute('aria-expanded') + e.getAttribute('aria-checked') + e.getAttribute('aria-selected') + (e.open ?? '')).join(); return location.href + '|' + h + '|' + f + '|' + Math.round(scrollY) + '|' + document.querySelectorAll('*').length + '|' + document.activeElement?.tagName; })()`;
