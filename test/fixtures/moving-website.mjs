// A second made-up AI website for tests, with what makes websites hard to use from outside:
// - a new chat gets an address as soon as something is written, another one when it is sent, and a last one after the answer
// - each time its message box is made anew, and messages out of sight are taken off the page
// - the button that stops an answer has no label and is only there while one is written
// - the reasoning level is in a dropdown that opens when the mouse button goes down, and one entry opens a second list
// - the thinking effort is in a menu inside a menu that opens only when the mouse is over it, once with a script, once with a style
// - one setting is on another page
// - it forbids HTML made from text and styles written into the page
// Served by startWebsite() of ai-website.mjs.
export const OLD = '68f1c2aa-1111-4222-8333-abcdefabcdef';
export const MOVING = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'; style-src 'nonce-a1'"><title>Chat</title><style nonce="a1">
body{margin:0;display:flex;flex-direction:column;height:100vh;font:15px sans-serif}#list{flex:1;overflow:auto;padding:20px}.q{background:#dde;padding:10px;margin:0 0 900px}.a{margin:10px 0 900px}
#foot{padding:12px;border-top:1px solid #ccc}textarea{width:90%}#menus{position:fixed;left:40px;top:60px;background:#fff;border:1px solid #888}#menus div{padding:6px}
#model{position:fixed;left:240px;top:60px;width:170px;background:#fff;border:1px solid #888}#model>div,#sub>div,.css div div{padding:7px;cursor:default}#sub{position:fixed;left:410px;top:90px;background:#fff;border:1px solid #888}.css>div{display:none;position:absolute;left:170px;top:60px;background:#fff}.css:hover>div{display:block}
</style></head><body><nav><button id="new">New chat</button> <a href="/tools">Tools</a> <button id="models">Model 5</button></nav><div id="list"></div><div id="foot"></div><div id="menus"></div>
<script>
const $ = (s) => document.querySelector(s);
const make = (tag, to, text, more = {}) => { const e = document.createElement(tag); if (text) e.textContent = text; for (const k in more) e.setAttribute(k, more[k]); to.append(e); return e; };
const chats = JSON.parse(localStorage.chats || 'null') || { '${OLD}': [{ me: 'An old question' }, { ai: 'An old answer' }] };
const keep = () => { localStorage.chats = JSON.stringify(chats); };
const fresh = () => crypto.randomUUID();
let id = (/^\\/c(?:hat)?\\/(.+)$/.exec(location.pathname) || [])[1], running = 0, level = localStorage.level || 'Auto', box, up = false;
if (id && !chats[id]) id = undefined;
if (location.pathname === '/tools') {
  $('#list').textContent = ''; $('#foot').remove();
  const b = make('button', $('#list'), 'Use the canvas'); b.onclick = () => { localStorage.canvas = 'yes'; location.href = '/'; };
} else { foot(''); draw(); }
$('#new').onclick = () => { stop(); if (location.pathname === '/tools') return void (location.href = '/'); id = undefined; history.pushState({}, '', '/'); foot(''); draw(); };
// Only the last message is there until someone scrolls up.
function draw() { const l = $('#list'); l.textContent = ''; const all = chats[id] || []; for (const m of up ? all : all.slice(-1)) m.me ? make('div', l, m.me, { class: 'q' }) : make('div', l, m.ai, { class: 'a' }); l.scrollTop = up ? 0 : l.scrollHeight; }
$('#list').addEventListener('scroll', () => { if (!up && !running && $('#list').scrollTop < 40 && chats[id] && chats[id].length > 1) { up = true; draw(); } });
function foot(text) {
  const f = $('#foot'); f.textContent = '';
  box = make('textarea', f, '', { placeholder: 'Ask something', rows: 2 }); box.value = text;
  const row = make('div', f);
  const lvl = make('button', row, level, { 'aria-haspopup': 'menu', 'aria-expanded': 'false', class: 'x1' });
  lvl.onpointerdown = () => { if (lvl.getAttribute('aria-expanded') === 'true') return shut(); lvl.setAttribute('aria-expanded', 'true'); list(['Auto', 'Low', 'High', 'More']); };
  if (running) { const s = make('button', row, '', { class: 'x9 r2' }); make('i', s, '\\u25a0'); s.firstChild.setAttribute('aria-hidden', 'true'); s.onclick = () => { fetch('/sent', { method: 'POST', body: JSON.stringify({ text: 'STOPPED' }) }); chats[id].push({ ai: $('.a:last-child')?.textContent || '-' }); keep(); stop(); foot(''); }; }
  else { const s = make('button', row, '', { 'aria-label': 'Send message' }); s.disabled = !text.trim(); s.onclick = send; box.oninput = () => { s.disabled = !box.value.trim(); if (!id && !/^\\/chat\\//.test(location.pathname)) setTimeout(() => { history.replaceState({}, '', '/chat/' + fresh()); foot(''); }, 20); }; }
}
function shut() { $('#menus').textContent = ''; $('.x1')?.setAttribute('aria-expanded', 'false'); }
function list(names) { const l = $('#menus'); l.textContent = ''; for (const n of names) { const e = make('div', l, n, { role: 'menuitemradio', 'aria-checked': String(n === level), tabindex: '-1' }); if (n === 'More') e.setAttribute('aria-haspopup', 'menu'); e.onclick = () => { if (n === 'More') return list(['Ultra', 'Extreme']); level = localStorage.level = n; $('.x1').textContent = n; shut(); }; } }
addEventListener('keydown', (e) => { if (e.key === 'Escape') shut(); });
// Nothing here says that it opens something, and the entry also says what is set now.
$('#models').onclick = () => {
  if ($('#model')) return $('#model').remove(), $('#sub')?.remove();
  const l = make('div', document.body, '', { id: 'model' }), end = (k, v) => () => { localStorage[k] = v; l.remove(); $('#sub')?.remove(); };
  make('div', l, 'More models');
  const e = make('div', l, '', { class: 'effort' }); make('span', e, 'Thinking effort'); make('span', e, localStorage.effort || 'High');
  let soon;
  e.onpointermove = () => { soon ??= setTimeout(() => { if ($('#sub') || !e.isConnected) return; const s = make('div', document.body, '', { id: 'sub' }); for (const n of ['Standard', 'High', 'Max']) make('div', s, n).onclick = end('effort', n); }, 150); };
  const c = make('div', l, 'Style', { class: 'css' }), s = make('div', c); for (const n of ['Plain', 'Fancy']) make('div', s, n).onclick = end('style', n);
};
function stop() { clearInterval(running); running = 0; }
function send() {
  const text = box.value.trim();
  if (!text) return;
  if (/too much/.test(text)) { make('div', document.body, 'You reached your limit for today.', { role: 'alert' }); return; }
  if (!id) { id = fresh(); chats[id] = []; }
  chats[id].push({ me: text }); keep(); up = false;
  fetch('/sent', { method: 'POST', body: JSON.stringify({ text, level, chat: id, canvas: localStorage.canvas || 'no' }) });
  history.pushState({}, '', '/c/' + id);
  draw();
  const n = chats[id].filter((m) => m.me).length, at = id;
  const full = /^Count/.test(text) || /^a long one/.test(text) ? Array.from({ length: 300 }, (_, i) => i + 1).join(' ') : 'Answer ' + n + ' to: ' + text.split('\\n')[0];
  let k = 0, a;
  running = 1; foot('');
  setTimeout(() => {
    a = make('div', $('#list'), '', { class: 'a' });
    running = setInterval(() => {
      k += 6; a.textContent = full.slice(0, k);
      if (k > 12) $('.q')?.remove(); // out of sight
      if (k < full.length) return;
      stop(); chats[at].push({ ai: full }); keep(); foot('');
      // The last address, a moment after the answer is there.
      setTimeout(() => { if (id !== at || running) return; const next = fresh(); chats[next] = chats[at]; if (n === 1) { delete chats[at]; id = next; keep(); history.replaceState({}, '', '/chat/' + next); } }, 2500);
    }, 60);
  }, 400);
}
</script></body></html>`;
