// What only the app's main process can do for the core: drive the browser panel and reach the
// clipboard. The core asks for single steps by message, after the guard has allowed them.
import type { Sheet } from '../shared/sheet.ts';

export interface Host {
  browser(op: string, params: object, signal?: AbortSignal): Promise<unknown>;
  readClipboard(): Promise<string>;
  writeClipboard(text: string): Promise<void>;
  combine?(pictures: Uint8Array[], sheet: Sheet): Promise<Uint8Array>; // draws several pictures into one
  print?(html: string, options: { landscape?: boolean }, signal?: AbortSignal): Promise<Uint8Array>; // a page of Cinderpanda's own as a PDF
  remote?(op: string, params: object, signal?: AbortSignal): Promise<unknown>; // the cursor and the bar on the screen while a model controls the PC
  website?(op: string, params: object, signal?: AbortSignal): Promise<unknown>; // one step in the window of the user's own AI website
  key(id: string): Promise<string>; // one API key, right before it is used
}

interface Port { on(e: 'message', fn: (m: { data: any }) => void): void; postMessage(m: unknown): void }

export function connectHost(port: Port): Host {
  let next = 0;
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  port.on('message', ({ data }) => {
    if (!data.hostReply) return;
    const w = waiting.get(data.hostReply);
    waiting.delete(data.hostReply);
    if (data.error !== undefined) w?.reject(new Error(data.error)); else w?.resolve(data.result);
  });
  const ask = (kind: string, op: string, params: object, signal?: AbortSignal) => new Promise<unknown>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'));
    const id = ++next;
    const stop = () => { waiting.delete(id); port.postMessage({ hostCancel: id }); reject(new Error('Cancelled')); };
    const done = <T>(fn: (v: T) => void) => (v: T) => { signal?.removeEventListener('abort', stop); fn(v); };
    waiting.set(id, { resolve: done(resolve), reject: done(reject) });
    signal?.addEventListener('abort', stop, { once: true });
    port.postMessage({ host: { id, kind, op, params } });
  });
  return {
    browser: (op, params, signal) => ask('browser', op, params, signal),
    readClipboard: () => ask('clipboard', 'read', {}) as Promise<string>,
    combine: (pictures, sheet) => ask('picture', 'combine', { pictures, sheet }) as Promise<Uint8Array>,
    print: (html, options, signal) => ask('print', 'pdf', { html, options }, signal) as Promise<Uint8Array>,
    remote: (op, params, signal) => ask('remote', op, params, signal),
    website: (op, params, signal) => ask('website', op, params, signal),
    key: (id) => ask('key', 'open', { id }) as Promise<string>,
    writeClipboard: (text) => ask('clipboard', 'write', { text }) as Promise<void>,
  };
}
