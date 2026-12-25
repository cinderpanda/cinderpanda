// What the user sees while a model controls the PC: its own cursor with its name, a ring where it
// clicks, and a bar with a Stop button. Ctrl+Alt+Esc stops it too, whatever is in front.
//
// It only draws. The cursor lets every click through and can't be typed into. If the bar or the
// cursor can't be shown, the PC is not controlled: nothing may happen that the user can't see.
import { BrowserWindow, globalShortcut, screen, session, type Display } from 'electron';

export interface RemoteWords { remoteBar: string; remoteStep: string; remoteStop: string }
interface Around { words: RemoteWords; stop(taskId: string): void }

export const STOP_KEY = 'Control+Alt+Escape';
const STOP_LINK = 'cinderpanda-remote://stop';
const BAR = { width: 460, height: 64 };
const LOCKED = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false, backgroundThrottling: false } as const;
export const CSP = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">";

const TIP = 'M2.7 2.2C2.6 7.6 2.6 13 2.8 18.4L6.9 14.9C7.9 17.1 8.9 19.3 9.9 21.4L13.2 19.9C12.3 17.8 11.3 15.7 10.4 13.5L16 13.1C11.7 9.4 7.3 5.7 2.7 2.2Z';
// The frame begins at the tip, so the tip is exactly where the click goes. The light edge reaches over it.
export const ARROW = `<svg viewBox="1.9 1.4 24 24" overflow="visible" stroke-linecap="round" stroke-linejoin="round"><path d="${TIP}" fill="none" stroke="#fff8e7" stroke-width="3.4"/><path d="${TIP}" fill="#e8601c" stroke="#3e2723" stroke-width="1.7"/></svg>`;
const CURSOR = `<!doctype html><meta charset="utf-8">${CSP}<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; font: 600 13px/1.3 "Segoe UI", sans-serif; cursor: none; }
#edge { position: fixed; inset: 0; border: 3px solid #e8601c; opacity: .75; }
#ai { position: fixed; left: 0; top: 0; opacity: 0; filter: drop-shadow(0 2px 4px rgb(0 0 0 / .5)); }
#ai svg { display: block; width: 34px; height: 34px; }
#name { position: absolute; left: 24px; top: 28px; max-width: 260px; padding: 4px 10px; border-radius: 4px 12px 12px 12px; background: #b8430c; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#ai.left #name { left: auto; right: 14px; border-radius: 12px 4px 12px 12px; } #ai.up #name { top: auto; bottom: 34px; }
.ring { box-sizing: border-box; position: fixed; width: 41px; height: 41px; margin: -20.5px 0 0 -20.5px; border: 3px solid #e8601c; border-radius: 50%; box-shadow: 0 0 0 1.5px #3e2723, inset 0 0 0 1.5px #3e2723; }
</style><div id="edge"></div><div id="ai">${ARROW}<div id="name"></div></div>`;

const BARPAGE = `<!doctype html><meta charset="utf-8">${CSP}<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; font: 14px/1.35 "Segoe UI", sans-serif; user-select: none; }
#bar { box-sizing: border-box; height: 100%; display: flex; align-items: center; gap: 12px; padding: 0 10px 0 16px; border: 2px solid #e8601c; border-radius: 14px; background: #1d1a18; color: #fff; }
i { flex: none; width: 10px; height: 10px; border-radius: 50%; background: #ff7a33; }
p { flex: 1; min-width: 0; margin: 0; } b, small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } small { color: #d8cec8; font-size: 12px; }
a { flex: none; padding: 8px 18px; border-radius: 9px; background: #ff7a33; color: #1d1a18; font-weight: 700; text-decoration: none; } a:hover { background: #ff9559; }
</style><div id="bar"><i></i><p><b id="who"></b><small id="step"></small></p><a id="stop" href="${STOP_LINK}" draggable="false"></a></div>`;

export class RemoteView {
  private around: Around;
  private cursor?: BrowserWindow;
  private bar?: BrowserWindow;
  private display?: Display;
  private at = { x: 0, y: 0 };
  private low = false; // the bar moved to the bottom, out of the way
  private taskId = '';
  constructor(around: Around) { this.around = around; }

  get showing() { return !!this.bar; }

  async run(op: string, p: any): Promise<unknown> {
    if (op === 'end') return this.end();
    if (op === 'start') return this.start(String(p.taskId), String(p.model));
    if (!this.cursor || !this.bar) throw new Error('Remote Control was stopped.');
    if (op === 'step') return this.say(this.bar, `document.getElementById('step').textContent = ${JSON.stringify(`${fill(this.around.words.remoteStep, p.at, p.of)}  ·  Ctrl+Alt+Esc`)}`);
    if (op === 'move') return this.move(p.x, p.y);
    if (op === 'click') return this.click();
    throw new Error('Not allowed');
  }

  private async start(taskId: string, model: string) {
    this.end();
    this.taskId = taskId;
    this.low = false;
    const stop = () => { const id = this.taskId; this.end(); this.around.stop(id); };
    if (!globalShortcut.register(STOP_KEY, stop)) console.warn('Another program uses Ctrl+Alt+Esc. Only the Stop button works.');
    this.display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    this.at = screen.getCursorScreenPoint();
    try {
      this.cursor = overlay(this.display.bounds, 'Cinderpanda Remote Control');
      this.cursor.setIgnoreMouseEvents(true);
      this.bar = overlay(this.barAt(), 'Cinderpanda Remote Control');
      for (const w of [this.bar, this.cursor]) w.on('closed', () => { if (this.taskId === taskId && (this.bar === w || this.cursor === w)) stop(); });
      this.bar.webContents.on('will-navigate', (e) => { e.preventDefault(); if (e.url.startsWith(STOP_LINK)) stop(); });
      const { cursor, bar } = this;
      await Promise.all([cursor.loadURL(page(CURSOR)), bar.loadURL(page(BARPAGE))]);
      const { remoteBar, remoteStop } = this.around.words;
      await this.say(cursor, `document.getElementById('name').textContent = ${JSON.stringify(model)}`);
      await this.say(bar, `document.getElementById('who').textContent = document.getElementById('who').title = ${JSON.stringify(fill(remoteBar, model))}; document.getElementById('stop').textContent = ${JSON.stringify(remoteStop)}`);
      if (this.taskId !== taskId) throw new Error('Remote Control was stopped.');
      cursor.showInactive();
      bar.showInactive();
      bar.moveTop();
      await this.glide(this.at, this.at, 0);
    } catch (e) { this.end(); throw e; }
  }

  private barAt(): Electron.Rectangle {
    const a = this.display!.workArea;
    return { ...BAR, x: Math.round(a.x + (a.width - BAR.width) / 2), y: this.low ? a.y + a.height - BAR.height - 12 : a.y + 12 };
  }

  // x and y are real pixels, as Windows counts them.
  private async move(x: number, y: number) {
    const to = screen.screenToDipPoint({ x, y });
    const display = screen.getDisplayNearestPoint(to);
    if (display.id !== this.display!.id) { this.display = display; this.cursor!.setBounds(display.bounds); this.at = { x: display.bounds.x + display.bounds.width / 2, y: display.bounds.y + display.bounds.height / 2 }; this.bar!.setBounds(this.barAt()); }
    const b = this.bar!.getBounds();
    if (to.x > b.x - 20 && to.x < b.x + b.width + 20 && to.y > b.y - 20 && to.y < b.y + b.height + 20) { this.low = !this.low; this.bar!.setBounds(this.barAt()); } // it must not cover what is clicked
    const from = this.at;
    this.at = to;
    await this.glide(from, to, Math.min(750, 260 + Math.hypot(to.x - from.x, to.y - from.y) * 0.6));
  }

  private glide(from: { x: number; y: number }, to: { x: number; y: number }, ms: number) {
    const { x, y, width, height } = this.display!.bounds;
    const place = (p: { x: number; y: number }) => JSON.stringify(`translate(${p.x - x}px, ${p.y - y}px)`);
    return this.say(this.cursor!, `(async () => {
      const ai = document.getElementById('ai');
      ai.className = ${JSON.stringify(`${to.x - x > width - 290 ? 'left' : ''} ${to.y - y > height - 80 ? 'up' : ''}`)};
      ai.style.opacity = 1;
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!calm && ${ms > 0}) await Promise.race([ai.animate([{ transform: ${place(from)} }, { transform: ${place(to)} }], { duration: ${Math.round(ms)}, easing: 'cubic-bezier(.3,.05,.2,1)' }).finished.catch(() => {}), new Promise((r) => setTimeout(r, ${Math.round(ms) + 300}))]);
      ai.style.transform = ${place(to)};
    })()`);
  }

  private click() {
    const { x, y } = this.display!.bounds;
    return this.say(this.cursor!, `{ const r = document.createElement('div'); r.className = 'ring'; r.style.left = ${JSON.stringify(`${this.at.x - x}px`)}; r.style.top = ${JSON.stringify(`${this.at.y - y}px`)};
      document.body.append(r); r.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.3)', opacity: 0 }], { duration: 480, easing: 'ease-out' }); setTimeout(() => r.remove(), 480); } undefined`);
  }

  private async say(w: BrowserWindow, code: string): Promise<void> { if (!w.isDestroyed()) await w.webContents.executeJavaScript(code); }

  end() {
    this.taskId = '';
    globalShortcut.unregister(STOP_KEY);
    const { cursor, bar } = this;
    this.cursor = this.bar = undefined;
    for (const w of [cursor, bar]) if (w && !w.isDestroyed()) w.destroy();
  }
}

// A see-through window over everything else, which never takes the keyboard and can't reach anything.
export function overlay(bounds: Electron.Rectangle, title: string): BrowserWindow {
  const s = session.fromPartition('cinderpanda-remote'); // in memory only
  s.setPermissionRequestHandler((_w, _p, done) => done(false));
  const w = new BrowserWindow({
    ...bounds, show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, hasShadow: false,
    title, webPreferences: { ...LOCKED, session: s },
  });
  w.setBounds(bounds);
  w.setAlwaysOnTop(true, 'screen-saver');
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return w;
}

export const page = (html: string) => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
const fill = (t: string, ...v: unknown[]) => v.reduce<string>((s, x, i) => s.replace(`{${i}}`, () => String(x)), t);
