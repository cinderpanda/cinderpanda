// Starts the Windows part of Remote Control (script.ts) when it is needed, hands it one order after
// the other, and ends it when nothing comes for a while.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { ToolError } from '../tools/types.ts';
import { POWERSHELL } from '../windows.ts';
import { HANDS } from './script.ts';

export interface Hands { ask<T = unknown>(op: string, params?: object, signal?: AbortSignal): Promise<T>; end(): void }

const IDLE = 120_000;
const SLOW = 25_000; // reading a very large window can take a while

export class WindowsHands implements Hands {
  private child?: ChildProcess;
  private ready?: Promise<void>;
  private waiting?: { resolve(v: any): void; reject(e: Error): void };
  private turn: Promise<unknown> = Promise.resolve();
  private idle?: NodeJS.Timeout;

  ask<T>(op: string, params: object = {}, signal?: AbortSignal): Promise<T> {
    const mine = this.turn.then(() => this.one<T>(op, params, signal));
    this.turn = mine.catch(() => {});
    return mine;
  }

  // Ending the program is what stops it at once, also in the middle of typing.
  end(): void {
    clearTimeout(this.idle);
    this.child?.kill();
    this.child = undefined;
    this.ready = undefined;
    this.waiting?.reject(new ToolError('Remote Control was stopped.'));
    this.waiting = undefined;
  }

  private async one<T>(op: string, params: object, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    clearTimeout(this.idle);
    const stop = () => this.end();
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, this.ready ? SLOW : SLOW * 2);
    try {
      await (this.ready ??= this.start());
      signal?.throwIfAborted();
      const answer = await new Promise<{ result?: T; error?: string }>((resolve, reject) => {
        this.waiting = { resolve, reject };
        this.child?.stdin!.write(`${JSON.stringify({ op, ...params })}\n`);
      });
      if (answer.error !== undefined) throw new ToolError(answer.error);
      return answer.result as T;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      this.idle = setTimeout(() => this.end(), IDLE);
      this.idle.unref();
    }
  }

  private async start(): Promise<void> {
    const file = join(tmpdir(), `cinderpanda-${randomUUID()}.ps1`);
    await writeFile(file, `\ufeff${HANDS}`, 'utf8');
    const child = spawn(POWERSHELL, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    let problem = '';
    child.stderr!.setEncoding('utf8').on('data', (t: string) => { problem = (problem + t).slice(0, 600); });
    child.stdin!.on('error', () => {});
    const gone = () => {
      if (this.child !== child) return;
      this.waiting?.reject(new ToolError(`Remote Control could not start or stopped by itself. ${problem}`.trim()));
      this.waiting = undefined; this.child = undefined; this.ready = undefined;
    };
    child.on('error', gone).on('close', gone);
    createInterface({ input: child.stdout! }).on('line', (line) => {
      if (this.child !== child) return;
      const w = this.waiting;
      this.waiting = undefined;
      try { w?.resolve(JSON.parse(line)); } catch { w?.reject(new ToolError('Remote Control gave an answer Cinderpanda can\'t read.')); }
    });
    try { await new Promise((resolve, reject) => { this.waiting = { resolve, reject }; }); } finally { void rm(file, { force: true, maxRetries: 3 }).catch(() => {}); }
  }
}
