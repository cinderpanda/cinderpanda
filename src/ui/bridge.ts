import type { Bridge } from '../main/preload.ts';
import type { BrowserState } from '../shared/browser.ts';
import type { CloudConnection, NewConnection } from '../shared/cloud.ts';
import type { Api, ApiMethod, CustomFont, ImageRef } from '../shared/types.ts';

const ember = (window as unknown as { ember: Bridge }).ember;

async function unwrap<T>(p: Promise<{ ok: T } | { error: string }>): Promise<T> {
  const r = await p;
  if ('error' in r) throw new Error(r.error);
  return r.ok;
}

export const api = <M extends ApiMethod>(method: M, ...params: Parameters<Api[M]>) => unwrap<ReturnType<Api[M]>>(ember.call(method, params[0]));
// Keys only go this way. There is no call that brings one back.
export const saveKey = (p: NewConnection & { id?: string; key: string }) => unwrap<CloudConnection>(ember.saveKey(p));
export const removeKey = (id: string) => unwrap<void>(ember.removeKey(id));
export const copyRelay = (taskId: string, open: boolean, fresh = false) => unwrap<void>(ember.copyRelay(taskId, open, fresh));
export const copyText = (text: string, html?: string) => unwrap<void>(ember.copyText(text, html));
export const copyImage = (image: ImageRef) => unwrap<void>(ember.copyImage(image));
// Shown by Windows, and only while Ember's window is in the background.
export const notify = (title: string, body: string) => { ember.notify(title, body).catch(() => {}); };
export const setWords = (words: object) => { ember.setWords(words).catch(() => {}); };
export const placeOf = (file: File): string => ember.placeOf(file);
export const pickFolder = () => unwrap<string | null>(ember.pickFolder());
export const browser = <T = void>(action: 'state' | 'layout' | 'visit' | 'go' | 'new' | 'select' | 'close' | 'forget', value?: unknown) => unwrap<T>(ember.browser(action, value));
export const browserState = () => browser<BrowserState>('state');
export const exportChat = (id: string) => unwrap<boolean>(ember.exportChat(id));
// Asks with the dialog of Windows where the file should go.
export const saveAs = (name: string, text: string) => unwrap<boolean>(ember.saveAs(name, text));
export const importFont = () => unwrap<CustomFont | null>(ember.importFont());
export const onEvent = ember.onEvent;
