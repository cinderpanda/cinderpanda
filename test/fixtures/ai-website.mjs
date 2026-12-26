// A made-up AI website for tests. Its message box, buttons and file field are the HTML the user gave.
// Everything else, such as how answers look, is invented here and says nothing about the real website.
// What it answers depends on a word in the message. It keeps its chats in the browser, like a server would.
import { createServer } from 'node:http';

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Some chat</title><style>
body{margin:0;display:flex;height:100vh;font:15px sans-serif}.side{width:220px;background:#eee;padding:10px;overflow:auto}.side div{padding:6px;cursor:pointer}
.main{flex:1;display:flex;flex-direction:column;min-width:0}.list{flex:1;overflow:auto;padding:20px}.q9{background:#dde;padding:10px;margin:10px 0 10px 30%;white-space:pre-wrap}.b7{margin:10px 0}
.foot{padding:12px;border-top:1px solid #ccc}textarea{width:95%}.round,.flip-button{display:inline-block;padding:6px 12px;border:1px solid #888;border-radius:20px;cursor:pointer}.round--resting{opacity:.4}[aria-pressed=true]{background:#bcf}
</style></head><body>
<div class="side"><div tabindex="0" class="x5new side"><span>New chat</span></div><div class="titles"></div></div>
<div class="main"><div class="list"></div><div class="foot">
<div class="files"></div>
<textarea class="x1box area" placeholder="Message" rows="2" autocomplete="off" name="search"></textarea>
<div><span class="tg"><div role="button" aria-pressed="false" class="flip-button"><span>Deep think</span></div> <div role="button" aria-pressed="false" class="flip-button"><span>Search</span></div></span>
<input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt" style="display:none">
<div role="button" aria-disabled="true" class="round round--resting x9send"><svg width="12" height="12"><path d="M1 1"/></svg></div></div>
</div></div>
<script>
const $ = (s) => document.querySelector(s);
const box = $('textarea'), send = $('.x9send'), list = $('.list'), field = $('input[type=file]');
const LATE = false, toggles = $('.tg'), [deep, look] = toggles.children, place = toggles.parentElement;
const chats = JSON.parse(localStorage.chats || '{}');
const keep = () => { localStorage.chats = JSON.stringify(chats); };
let id = (/^\\/c\\/(.+)$/.exec(location.pathname) || [])[1], files = [], running = null;
const el = (cls, parent, text) => { const d = document.createElement('div'); d.className = cls; if (text !== undefined) d.textContent = text; parent.append(d); return d; };
const inline = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\`([^\`]+)\`/g, '<code>$1</code>').replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
function html(md) {
  let out = '', code = null, items = [];
  const flush = () => { if (items.length) out += '<ul>' + items.map((i) => '<li><p>' + inline(i) + '</p></li>').join('') + '</ul>'; items = []; };
  for (const l of md.split('\\n')) {
    const f = /^\`\`\`(\\w*)/.exec(l);
    if (f) { if (code) { out += '<div class="md-code"><div class="bar"><span>' + code.lang + '</span><div role="button">Copy</div></div><pre><span>' + code.lines.map((x) => inline(x)).join('\\n') + '</span></pre></div>'; code = null; } else { flush(); code = { lang: f[1], lines: [] }; } continue; }
    if (code) { code.lines.push(l); continue; }
    if (l.startsWith('- ')) { items.push(l.slice(2)); continue; }
    flush();
    if (l.startsWith('## ')) out += '<h2>' + inline(l.slice(3)) + '</h2>'; else if (l.trim()) out += '<p>' + inline(l) + '</p>';
  }
  if (code) out += '<pre>' + code.lines.map(inline).join('\\n') + '</pre>';
  flush();
  return out;
}
const question = (text, names) => { const q = el('q9 zz', list); if (names && names.length) el('names', q.parentElement.insertBefore(document.createElement('div'), q), names.join(' ')); el('inner', q, text); };
const answer = (md) => { const a = el('b7 _4f9bf79', list); const m = el('md-body', a); m.innerHTML = html(md); const bar = el('acts', a); bar.innerHTML = '<div role="button" tabindex="0"><svg width="9" height="9"></svg></div>'; return m; };
// Sources the way some websites write them: a dash nobody sees and the number, each on a line of its own.
const cite = (n, to) => '<a ' + (to ? 'href="' + to + '"' : '') + ' style="display:inline-block"><div style="font-size:0"><span style="display:block;font-size:1px">-</span></div><div>' + n + '</div></a>';
const CITED = '<ul><li>Budget <strong>13 yen</strong>.' + cite(1, 'https://news.example/a_(b)') + cite(85, 'https://news.example/c') + '</li><li>No address.' + cite(2) + ' And [3]() or [Title]().</li><li><a href="https://news.example/d"><h3>A [big]<br>story</h3></a></li></ul>';
// Shows how it thought, in one of several ways websites do that. None of the names say what it is.
function thinker(m, kind) {
  if (kind === 'searches') return searcher(m);
  const make = (tag, cls) => { const d = document.createElement(tag); d.className = cls; return d; };
  const box = make(kind === 'details' ? 'details' : 'div', 'k1'), body = make('div', 'k3');
  const head = make(kind === 'details' ? 'summary' : kind === 'still' ? 'button' : 'div', 'k2');
  if (kind === 'flat') m.before(head, body); else { m.before(box); box.append(head, body); }
  if (head.tagName === 'DIV') head.tabIndex = 0;
  head.innerHTML = '<span>' + (kind === 'still' ? 'Thought process' : 'Thinking\u2026') + '</span>';
  let open = true;
  const show = (v) => { open = v; if (kind === 'details') box.open = v; else if (kind === 'squeezed') body.style.cssText = v ? '' : 'height:0;overflow:hidden'; else if (v) head.after(body); else body.remove(); };
  show(kind !== 'hushed');
  if (kind !== 'details') head.onclick = () => show(!open);
  return { set: (md) => { body.innerHTML = html(md); }, done: () => { if (kind === 'still') return; head.innerHTML = '<span>Thought for 2 seconds</span>'; if (kind !== 'flat') show(false); } };
}
// Thinks between searches, all of it open, in Polish. The line over it doesn't show that it can be pressed, because
// everything around it takes the focus. Only the paragraphs have a name that says what they are.
function searcher(m) {
  const all = document.createElement('div'); all.tabIndex = 0; m.before(all); all.append(m);
  const put = (cls, inner) => { const d = document.createElement('div'); d.className = cls; d.innerHTML = inner; m.before(d); return d; };
  const icon = '<a href="https://news.example/"><img alt="" src="/icon.png" style="display:inline-block;width:16px;height:16px"></a>';
  const head = put('s1', '<span>Myślenie…</span>');
  put('s-think-text', '<p>I search first.</p>'); put('s2', '<span>Znaleziono 26 stron internetowych.</span>'); put('s3', icon + icon);
  put('s-think-text', '<p>Now I open some.</p>'); put('s2', '<span>Przeglądanie 3 stron</span>'); put('s3', '<a href="https://news.example/a">Daily Briefing</a>'); put('s3', '<a href="https://news.example/b">World News</a>');
  put('s-think-text', '<p>One more.</p>'); put('s2', 'Przeglądaj 1 stronę'); put('s3', icon + '<a href="https://news.example/c">Trends</a>');
  return { set() {}, done() { head.innerHTML = '<span>Myślał przez 7 sekund</span>'; } };
}
const THOUGHT = 'First I read the question again.\\n\\nThinking about it, there are **two** ways:\\n\\n- the slow one\\n- the fast one\\n\\nSo the fast one it is.';
function late() { if (LATE && !id) toggles.remove(); else place.prepend(toggles); }
function draw() { late(); list.innerHTML = ''; for (const m of chats[id] || []) m.role === 'me' ? question(m.text, m.files) : answer(m.text); titles(); }
function titles() { $('.titles').innerHTML = ''; for (const k in chats) { const d = el('t', $('.titles'), chats[k][0].text.slice(0, 400)); d.onclick = () => { stop(); id = k; history.pushState({}, '', '/c/' + k); draw(); }; } }
function button() { const off = !running && !box.value.trim(); send.classList.toggle('round--resting', off); send.setAttribute('aria-disabled', off); send.innerHTML = running ? '<svg width="12" height="12"><rect width="8" height="8"/></svg>' : '<svg width="12" height="12"><path d="M1 1"/></svg>'; }
function stop() { clearInterval(running); running = null; button(); }
const COUNT = () => (chats[id] || []).filter((m) => m.role === 'me').length;
function reply(text) {
  const mine = (chats[id] || []).filter((m) => m.role === 'me').map((m) => m.text);
  const first = /Continue with the next step/.test(text) ? mine.findLast((x) => !/Continue with the next step/.test(x)) : text;
  const n = mine.length - 1 - mine.lastIndexOf(first);
  const said = first.split('(Note from the app')[0];
  const code = /Reply code: (\\w+)/.exec(text);
  if (code && /## Result of/.test(text)) return 'The tool said something with ' + text.split('## Result of')[1].length + ' characters.\\n\\n[cinderpanda:' + code[1] + ':done]';
  if (code) return 'I look at that.\\n\\n\`\`\`\\n@tool list_directory\\n@arg path\\n' + (/FOLDER=(.+)/.exec(text) || [])[1] + '\\n@end\\n\`\`\`\\n\\n[cinderpanda:' + code[1] + ':continue]';
  if (/markdown/.test(said)) return '## Title\\n\\nSome **bold** words and \`code\`.\\n\\n- one\\n- two\\n\\n\`\`\`python\\nif a < b:\\n    print("hi")\\n\`\`\`\\n\\nThe end.\\n\\n\`<AGENT_COMPLETE>\`';
  if (/steps/.test(said)) return n < 2 ? 'Part ' + (n + 1) + ' is done.\\n\\n\`<AGENT_CONTINUE>\`' : 'Part 3, and that was all.\\n\\n\`<AGENT_COMPLETE>\`';
  if (/forever/.test(said)) return 'Round number ' + n + '.\\n\\n\`<AGENT_CONTINUE>\`';
  if (/repeat/.test(said)) return 'The same again.\\n\\n\`<AGENT_CONTINUE>\`';
  if (/decide/.test(said)) return 'Red or blue?\\n\\n\`<AGENT_WAITING>\`';
  if (/broken/.test(said)) return 'I could not reach the file.\\n\\n\`<AGENT_ERROR>\`';
  if (/quote/.test(said)) return 'Some use \`<AGENT_CONTINUE>\` in a sentence. That means nothing.';
  if (/slow/.test(said)) return Array.from({ length: 60 }, (_, i) => 'word' + i).join(' ') + ' finished';
  if (/how many/.test(said)) return 'You sent ' + COUNT() + ' messages here. The first was: ' + mine[0].split('\\n')[0];
  return 'You said: ' + said.trim().split('\\n').at(-1);
}
function submit() {
  if (running) return stop();
  const text = box.value.trim();
  if (!text) return;
  const names = files.map((f) => f.name + ':' + f.size);
  fetch('/sent', { method: 'POST', body: JSON.stringify({ text, files: names, chat: id || 'new', deepThink: toggles.isConnected ? deep.getAttribute('aria-pressed') : 'none', search: toggles.isConnected ? look.getAttribute('aria-pressed') : 'none' }) });
  if (!id) { id = Math.random().toString(36).slice(2); chats[id] = []; }
  chats[id].push({ role: 'me', text, files: names });
  keep(); box.value = ''; files = []; $('.files').innerHTML = '';
  question(text, names); titles();
  history.pushState({}, '', '/c/' + id);
  const thinks = toggles.isConnected && deep.getAttribute('aria-pressed') === 'true';
  late();
  running = -1; button();
  if (/silent/.test(text)) return;
  if (/alarm/.test(text)) { stop(); const a = el('toast', document.body, 'Too many requests. Try again later.'); a.setAttribute('role', 'alert'); setTimeout(() => a.remove(), 15000); return; }
  const full = reply(text), at = id;
  setTimeout(() => {
    if (running !== -1) return;
    const m = answer('');
    const mind = thinks && thinker(m, (/details|flat|squeezed|still|hushed|searches/.exec(text) || ['folds'])[0]);
    let n = 0, k = 0;
    const by = /slow/.test(text) ? 4 : 25;
    running = setInterval(() => {
      if (mind && k < THOUGHT.length) { k += 6; mind.set(THOUGHT.slice(0, k)); if (k >= THOUGHT.length) mind.done(); return; }
      n += by; m.innerHTML = html(full.slice(0, n)) + (/sources/.test(text) ? CITED : '');
      if (n < full.length) return;
      chats[at].push({ role: 'ai', text: full }); keep(); stop();
    }, 60);
  }, 250);
}
box.addEventListener('input', button);
send.addEventListener('click', submit);
document.querySelectorAll('.flip-button').forEach((b) => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
field.addEventListener('change', () => { files = [...field.files]; $('.files').innerHTML = files.map((f) => '<div>' + f.name + '</div>').join(''); });
$('.x5new').addEventListener('click', () => { fetch('/new', { method: 'POST' }); stop(); id = undefined; history.pushState({}, '', '/'); draw(); });
draw(); button();
</script></body></html>`;

// With `login`, the website shows its chat only after a sign-in. The sign-in is a cookie without an end date, which
// browsers forget when they are closed. A second step asks for a code when the name is "careful".
const form = (inside) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in</title></head><body><h1>Sign in</h1><form method="post" action="/login">${inside}<button>Log in</button></form></body></html>`;
const LOGIN = form('<input name="user" autocomplete="username"><input name="word" type="password">');
const CODE = form('<input name="user" value="careful" hidden><input name="code" autocomplete="one-time-code">');

export async function startWebsite(page = PAGE, { login = false, late = false } = {}) {
  const sent = [];
  const site = { sent, news: 0, page: late ? page.replace('LATE = false', 'LATE = true') : page, url: '', known: new Map(), logins: [], expire: (user) => { for (const [k, v] of site.known) if (!user || v === user) site.known.delete(k); } };
  const who = (req) => site.known.get(/(?:^|; )who=(\w+)/.exec(req.headers.cookie ?? '')?.[1]);
  const server = createServer((req, res) => {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; }).on('end', () => {
        if (req.url === '/login') {
          const p = new URLSearchParams(body);
          if (p.get('user') === 'careful' && !p.get('code')) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(CODE); }
          const key = Math.random().toString(36).slice(2);
          site.known.set(key, p.get('user')); site.logins.push(p.get('user'));
          res.writeHead(303, { location: '/', 'set-cookie': `who=${key}; Path=/; HttpOnly` });
          return res.end();
        }
        if (login && !who(req)) { res.statusCode = 401; return res.end(); }
        if (req.url === '/sent') sent.push({ ...JSON.parse(body), ...(login ? { who: who(req) } : {}) }); else site.news++; res.end(); });
      return;
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (login && !who(req)) { if (req.url !== '/login') { res.writeHead(302, { location: '/login' }); return res.end(); } return res.end(LOGIN); }
    res.end(site.page);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site.url = `http://127.0.0.1:${server.address().port}/`;
  site.stop = () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  return site;
}

// Its parts, the way someone would enter them. The send button has no label, so it has to be chosen.
const part = (css, text) => ({ list: [{ css, by: 'given', ...(text ? { text } : {}) }], tag: '', role: '', name: '' });
export const PARTS = { input: part('textarea.x1box'), send: part('div.round.x9send'), newChat: part('.x5new.side', 'New chat'), think: part('.flip-button', 'Deep think'), search: part('.flip-button', 'Search'), file: part('input[type="file"][multiple]') };
