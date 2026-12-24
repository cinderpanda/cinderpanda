// What the user sees while Pawsteps shows them a step: a frame around the button, the AI's cursor on
// it, and a card with the step in words. The user clicks themselves; nothing here touches a program.
import { globalShortcut, screen, type BrowserWindow, type Display } from 'electron';
import { ARROW, CSP, overlay, page, STOP_KEY } from './remote.ts';

export interface GuideWords { guideBy: string; guideNext: string; guideStop: string; guideWait: string }
interface Around { words: GuideWords; stop(taskId: string): void }
interface Box { x: number; y: number; w: number; h: number }

const LINK = 'cinderpanda-guide://';
const CARD = { width: 560, height: 120 };

const POINTER = `<!doctype html><meta charset="utf-8">${CSP}<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; font: 600 13px/1.3 "Segoe UI", sans-serif; }
#all { position: fixed; inset: 0; opacity: 0; transition: opacity .18s; } #all.on { opacity: 1; }
#frame { position: absolute; box-sizing: border-box; border: 3px solid #e8601c; border-radius: 9px; box-shadow: 0 0 0 2px #fff, 0 0 22px 6px rgb(232 96 28 / .55); transition: left .35s, top .35s, width .35s, height .35s; animation: beat 1.5s ease-in-out infinite; }
#ai { position: absolute; transition: left .35s, top .35s; filter: drop-shadow(0 2px 4px rgb(0 0 0 / .5)); }
#ai svg { display: block; width: 34px; height: 34px; }
@keyframes beat { 50% { box-shadow: 0 0 0 2px #fff, 0 0 30px 12px rgb(232 96 28 / .8); } }
@media (prefers-reduced-motion: reduce) { #all, #frame, #ai { transition: none; animation: none; } }
</style><div id="all"><div id="frame"></div><div id="ai">${ARROW}</div></div>`;

const CARDPAGE = `<!doctype html><meta charset="utf-8">${CSP}<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; font: 14px/1.4 "Segoe UI", sans-serif; user-select: none; }
#card { box-sizing: border-box; min-height: 74px; display: flex; align-items: center; gap: 14px; padding: 12px 12px 12px 18px; border: 2px solid #e8601c; border-radius: 16px; background: #1d1a18; color: #fff; }
p { flex: 1; min-width: 0; margin: 0; } b, small { display: block; } b { font-size: 16px; font-weight: 600; overflow-wrap: anywhere; } small { margin-bottom: 2px; color: #ffb48a; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
a { flex: none; padding: 9px 16px; border-radius: 10px; font-weight: 700; text-decoration: none; } #next { background: #ff7a33; color: #1d1a18; } #next:hover { background: #ff9559; } #stop { margin-left: -6px; border: 1px solid #6b5f58; color: #fff; } #stop:hover { background: #3a332f; }
.wait b { color: #d8cec8; font-weight: 400; } .wait #next { visibility: hidden; }
</style><div id="card"><p><small id="who"></small><b id="step"></b></p><a id="next" href="${LINK}next" draggable="false"></a><a id="stop" href="${LINK}stop" draggable="false"></a></div>`;

export class GuideView {
  private around: Around;
  private pointer?: BrowserWindow;
  private card?: BrowserWindow;
  private display?: Display;
  private taskId = '';
  private next = false; // the user pressed Next
  private high = false; // the card moved to the top, out of the way
  private size = CARD.height;
  constructor(around: Around) { this.around = around; }

  get showing() { return !!this.card; }

  async run(op: string, p: any): Promise<unknown> {
    if (op === 'guide-end') return this.end();
    if (op === 'guide') return this.step(String(p.taskId), String(p.model), String(p.text));
    if (!this.pointer || !this.card) throw new Error('The guide was stopped.');
    if (op === 'guide-point') { const { next } = this; this.next = false; await this.point(p.box); return { next }; }
    if (op === 'guide-wait') { await this.point(undefined); return this.words(this.around.words.guideWait, true); }
    throw new Error('Not allowed');
  }

  private async step(taskId: string, model: string, text: string) {
    if (!this.card || this.taskId !== taskId) await this.open(taskId, model);
    this.next = false;
    await this.words(text, false);
  }

  private async open(taskId: string, model: string) {
    this.end();
    this.taskId = taskId;
    this.high = false;
    const stop = () => { const id = this.taskId; this.end(); this.around.stop(id); };
    if (!globalShortcut.register(STOP_KEY, stop)) console.warn('Another program uses Ctrl+Alt+Esc. Only the Stop button works.');
    this.display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    try {
      const pointer = this.pointer = overlay(this.display.bounds, 'Cinderpanda Pawsteps');
      pointer.setIgnoreMouseEvents(true);
      const card = this.card = overlay(this.place(), 'Cinderpanda Pawsteps');
      for (const w of [card, pointer]) w.on('closed', () => { if (this.taskId === taskId && (this.card === w || this.pointer === w)) stop(); });
      card.webContents.on('will-navigate', (e) => { e.preventDefault(); if (e.url.startsWith(`${LINK}stop`)) stop(); else if (e.url.startsWith(`${LINK}next`)) this.next = true; });
      await Promise.all([pointer.loadURL(page(POINTER)), card.loadURL(page(CARDPAGE))]);
      const { guideBy, guideNext, guideStop } = this.around.words;
      const put = (id: string, text: string) => `document.getElementById('${id}').textContent = ${JSON.stringify(text)};`;
      await say(card, put('who', guideBy.replace('{0}', () => model)) + put('next', guideNext) + put('stop', guideStop));
      if (this.taskId !== taskId) throw new Error('The guide was stopped.');
      pointer.showInactive();
      card.showInactive();
      card.moveTop();
    } catch (e) { if (this.taskId === taskId) this.end(); throw e; }
  }

  private async words(text: string, waiting: boolean) {
    const { card } = this;
    if (!card || card.isDestroyed()) return;
    const high = await card.webContents.executeJavaScript(`{ const c = document.getElementById('card'); c.className = ${JSON.stringify(waiting ? 'wait' : '')}; document.getElementById('step').textContent = ${JSON.stringify(text)}; Math.ceil(c.getBoundingClientRect().height); }`);
    this.size = Math.min(300, Math.max(74, Number(high) || CARD.height));
    if (this.card === card) card.setBounds(this.place());
  }

  private place(): Electron.Rectangle {
    const a = this.display!.workArea;
    return { width: CARD.width, height: this.size, x: Math.round(a.x + (a.width - CARD.width) / 2), y: this.high ? a.y + 14 : a.y + a.height - this.size - 14 };
  }

  // The box is in real pixels, as Windows counts them. Without one there is nothing to point at right now.
  private async point(box: Box | undefined) {
    const { pointer, card } = this;
    if (!pointer || !card || pointer.isDestroyed()) return;
    if (!box) return say(pointer, 'document.getElementById(\'all\').className = \'\'');
    const [a, b] = [screen.screenToDipPoint({ x: box.x, y: box.y }), screen.screenToDipPoint({ x: box.x + box.w, y: box.y + box.h })];
    const middle = { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
    const display = screen.getDisplayNearestPoint(middle);
    if (display.id !== this.display!.id) { this.display = display; pointer.setBounds(display.bounds); card.setBounds(this.place()); }
    const c = this.place();
    if (middle.x > c.x - 30 && middle.x < c.x + c.width + 30 && b.y > c.y - 20 && a.y < c.y + c.height + 20) { this.high = !this.high; card.setBounds(this.place()); } // it must not cover the button
    const { x, y, width, height } = display.bounds;
    await say(pointer, `{ const at = (id, r) => { for (const k in r) document.getElementById(id).style[k] = r[k] + 'px'; };
      at('frame', { left: ${a.x - x - 5}, top: ${a.y - y - 5}, width: ${b.x - a.x + 10}, height: ${b.y - a.y + 10} });
      at('ai', { left: ${Math.min(width - 30, b.x - x - Math.min(10, (b.x - a.x) / 4))}, top: ${Math.min(height - 30, b.y - y - Math.min(6, (b.y - a.y) / 4))} }); // at the corner, so the name of the button can still be read
      document.getElementById('all').className = 'on'; } undefined`);
  }

  end() {
    if (this.taskId) globalShortcut.unregister(STOP_KEY);
    this.taskId = '';
    const { pointer, card } = this;
    this.pointer = this.card = undefined;
    for (const w of [pointer, card]) if (w && !w.isDestroyed()) w.destroy();
  }
}

async function say(w: BrowserWindow, code: string): Promise<void> { if (!w.isDestroyed()) await w.webContents.executeJavaScript(code); }
