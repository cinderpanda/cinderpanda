// Started by browser-safety.mjs: Cinderpanda's real browser class in a bare window, with small servers on
// this PC that play a device in the home network.
import { app, BrowserWindow, nativeImage } from 'electron';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CinderpandaBrowser } from '../../src/main/browser.ts';

const dir = process.env.CINDERPANDA_TEST_DIR!;
app.setPath('userData', join(dir, 'profile'));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP sneaky.example.com 127.0.0.1');
const results: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, more: unknown = '') => { results.push([name, ok, String(more).slice(0, 300)]); };

void app.whenReady().then(async () => {
  const hits: string[] = [];
  const device = createServer((q, r) => { hits.push(`${q.method} ${q.url}`); r.writeHead(200, { 'content-type': 'text/html', 'access-control-allow-origin': '*' }); r.end('<title>Router</title><p>ROUTER PAGE</p>'); });
  const site = createServer((q, r) => {
    if (q.url === '/go') { r.writeHead(302, { location: `http://localhost:${port(device)}/redirected` }); return r.end(); }
    r.writeHead(200, { 'content-type': 'text/html' });
    r.end(`<title>Site</title><a id="a" href="http://localhost:${port(device)}/link">Router link</a> <a id="b" href="/plain">Plain link</a>
      <script>if (location.pathname === '/swap') setTimeout(() => { document.getElementById('b').href = 'http://localhost:${port(device)}/swapped'; }, 1500);</script>`);
  });
  const port = (s: typeof device) => (s.address() as AddressInfo).port;
  for (const s of [device, site]) await new Promise<void>((ok) => { s.listen(0, '127.0.0.1', ok); });
  const win = new BrowserWindow({ width: 1200, height: 900, show: true });
  await win.loadURL('about:blank');
  const b = new CinderpandaBrowser({ window: () => win, changed() {}, mayCopy: () => false });
  b.layout({ x: 0, y: 0, width: 1000, height: 800 });
  const run = (op: string, p: object = {}) => b.run(op, p, AbortSignal.timeout(40_000)) as Promise<any>;
  const fails = (p: Promise<unknown>) => p.then((x) => `NO ERROR ${JSON.stringify(x)}`, (e) => String(e.message));
  const ref = async (words: string): Promise<number> => { const text = (await run('read')).lines.join('\n'); for (const n of [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]))) if ((await run('facts', { ref: n })).name === words) return n; throw new Error(`no ${words}`); };
  try {
    const home = `http://127.0.0.1:${port(site)}`;
    let said = await fails(run('open', { url: `http://sneaky.example.com:${port(device)}/name` }));
    check('a public name that leads home is stopped', /leads into your own network/.test(said) && !hits.length, said);

    await run('open', { url: `${home}/` });
    check('an approved address at home opens', /Site/.test((await run('state')).title));
    said = await fails(run('open', { url: `${home}/go` }));
    check('a redirect to another device is stopped', /leads into your own network/.test(said) && !hits.length, `${said} ${hits}`);

    await run('open', { url: `${home}/swap` });
    const plain = await ref('Plain link');
    const { href } = await run('facts', { ref: plain });
    await new Promise((r) => setTimeout(r, 2000));
    said = await fails(run('click', { ref: plain, url: `${home}/`, link: href }));
    check('a link that changed after the approval is not followed', /leads somewhere else now/.test(said) && !hits.length, said);

    await run('open', { url: `${home}/` });
    const link = await ref('Router link');
    await run('click', { ref: link, url: `${home}/`, link: `http://localhost:${port(device)}/link` });
    check('an approved link to a device opens', hits[0] === 'GET /link', hits);
    said = await fails(run('read', { url: home }));
    check('reading stops when the page is on another site than approved', /moved to another site/.test(said), said);

    const before = hits.length;
    const online = await run('open', { url: 'https://example.com/' }).then(() => true, () => false);
    if (online) {
      const fresh = createServer((q, r) => { hits.push(`fresh ${q.url}`); r.setHeader('access-control-allow-origin', '*'); r.end('x'); });
      await new Promise<void>((ok) => { fresh.listen(0, '127.0.0.1', ok); });
      const got = await run('script', { url: 'https://example.com/', code: `const u = 'http://127.0.0.1:${port(fresh)}/'; const a = await fetch(u).then(() => 'REACHED', () => 'stopped'); const i = await new Promise((r) => { const x = new Image(); x.onload = () => r('REACHED'); x.onerror = () => r('stopped'); x.src = u; }); setTimeout(() => { location.href = u; }, 50); return a;` });
      await new Promise((r) => setTimeout(r, 1500));
      check('a public site reaches nothing at home: no request, picture or page change', got === 'stopped' && hits.length === before, `${got} ${hits.slice(before)}`);
      const back = await run('history', { go: 'back' });
      check('and it says why', /leads into your own network/.test(back.notices.join()), JSON.stringify(back));
      fresh.close();
    } else results.push(['SKIPPED, no internet: a public site reaches nothing at home', true, '']);

    // Pictures: private things are painted over, the rest is not.
    const page = join(dir, 'private.html');
    writeFileSync(page, `<!doctype html><title>P</title><style>body{margin:0;background:#fff;font:20px Arial} div,input{position:absolute;left:20px}</style>
      <div id="free" style="top:20px;width:200px;height:30px;background:rgb(0,0,255)"></div>
      <div id="key" style="top:80px;color:#f00">sk-abcdefghijklmnopqrstuvwxyz123456</div><div id="mail" style="top:130px;color:#f00">someone@example.com</div>
      <input id="pass" type="password" value="hunter2hunter2" style="top:180px;background:#f00"><input id="code" name="one-time-code" value="123456" style="top:230px;background:#f00"><div id="card" style="top:280px;color:#f00">4111 1111 1111 1111</div>`);
    await run('open', { url: pathToFileURL(page).href });
    const spots = JSON.parse(await run('script', { url: pathToFileURL(page).href, code: `return JSON.stringify(Object.fromEntries(['free','key','mail','pass','code','card'].map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return [i, [r.x, r.y, r.width, r.height]]; })))` }));
    const width = Number(await run('script', { url: pathToFileURL(page).href, code: 'return innerWidth' }));
    const shot = await run('screenshot', { url: pathToFileURL(page).href });
    writeFileSync(join(dir, 'covered.png'), shot.data);
    const image = nativeImage.createFromBuffer(Buffer.from(shot.data)); const size = image.getSize(); const px = image.toBitmap(); const k = size.width / width;
    const colors = (id: string) => { const [x, y, w, h] = spots[id].map((v: number) => v * k); const set = new Set<string>(); for (let i = Math.ceil(x) + 1; i < x + w - 1; i += 2) for (let j = Math.ceil(y) + 1; j < y + h - 1; j += 2) { const o = (j * size.width + i) * 4; set.add(`${px[o + 2]},${px[o + 1]},${px[o]}`); } return [...set]; };
    for (const id of ['key', 'mail', 'pass', 'code', 'card']) check(`picture: ${id} is covered`, colors(id).join() === '96,96,96', colors(id).slice(0, 5));
    check('picture: the rest is not covered', colors('free').includes('0,0,255'), colors('free').slice(0, 5));
    check('picture: what was covered is said', shot.covers.length >= 4, shot.covers);
    check('a filled-in secret is noticed before the picture', (await run('survey')).secret === true);
  } catch (e) { check('the test ran to its end', false, (e as Error).stack); }
  writeFileSync(join(dir, 'results.json'), JSON.stringify(results));
  app.exit(0);
});
