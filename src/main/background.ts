// Lets Cinderpanda go on working while its window is closed, with an icon in the tray.
import { Menu, powerSaveBlocker, Tray, type BrowserWindow } from 'electron';
import type { Settings, Working } from '../shared/types.ts';

export interface TrayWords { trayOpen: string; trayBusy: string; trayIdle: string; trayStop: string; trayQuit: string; trayQuitBusy: string; trayHidden: string; trayHiddenBody: string }
interface Around { icon: string; words: TrayWords; window(): BrowserWindow | undefined; quitting(): boolean; stop(): void; quit(): void; notify(title: string, body: string): void }

export class Background {
  tray?: Tray;
  private around: Around;
  private closing: Settings['closing'] = 'busy';
  private awake = false;
  private working: Working = { tasks: [], jobs: [] };
  private blocker?: number;
  private told = false; // where the window went, once each time the app runs
  constructor(around: Around) { this.around = around; }

  get busy() { return this.working.tasks.length + this.working.jobs.length > 0; }
  settings({ closing, awake }: Settings) { this.closing = closing; this.awake = awake; this.update(); }
  now(working: Working) { this.working = working; this.update(); }

  attach(win: BrowserWindow) {
    win.on('close', (e) => {
      if (this.around.quitting() || this.closing === 'never' || (this.closing === 'busy' && !this.busy)) return;
      e.preventDefault();
      win.hide();
      if (!this.told) this.around.notify(this.around.words.trayHidden, this.around.words.trayHiddenBody);
      this.told = true;
    });
    win.on('hide', () => this.update());
    win.on('show', () => this.update());
  }
  open() { const win = this.around.window(); if (win?.isMinimized()) win.restore(); win?.show(); win?.focus(); }

  // The icon is there whenever it is the only way back to the window, so it can never run unseen.
  update() {
    const { words, window, icon, stop, quit } = this.around;
    const keep = this.awake && this.busy;
    if (keep && this.blocker === undefined) this.blocker = powerSaveBlocker.start('prevent-app-suspension'); // the screen may still turn off
    if (!keep && this.blocker !== undefined) { powerSaveBlocker.stop(this.blocker); this.blocker = undefined; }
    const win = window();
    const hidden = !!win && !win.isDestroyed() && !win.isVisible() && !win.isMinimized();
    if (!hidden && this.closing !== 'always') { this.tray?.destroy(); this.tray = undefined; return; }
    if (!this.tray) { this.tray = new Tray(icon); this.tray.on('click', () => this.open()); }
    const state = this.busy ? words.trayBusy : words.trayIdle;
    this.tray.setToolTip(`Cinderpanda: ${state}`);
    this.tray.setContextMenu(Menu.buildFromTemplate([
      { label: words.trayOpen, click: () => this.open() },
      { label: state, enabled: false },
      { type: 'separator' },
      { label: words.trayStop, enabled: this.busy, click: stop },
      { label: this.busy ? words.trayQuitBusy : words.trayQuit, click: quit },
    ]));
  }
}
