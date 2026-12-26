import type { Bridge } from '../main/preload.ts';
import type { BrowserState } from '../shared/browser.ts';
import type { CloudConnection, NewConnection } from '../shared/cloud.ts';
import type { SiteLive } from '../shared/website.ts';
import type { Api, ApiMethod, CustomFont, ImageRef } from '../shared/types.ts';

const cinderpanda = (window as unknown as { cinderpanda: Bridge }).cinderpanda;

async function unwrap<T>(p: Promise<{ ok: T } | { error: string }>): Promise<T> {
  const r = await p;
  if ('error' in r) throw new Error(r.error);
  return r.ok;
}

export const api = <M extends ApiMethod>(method: M, ...params: Parameters<Api[M]>) => unwrap<ReturnType<Api[M]>>(cinderpanda.call(method, params[0]));
// Keys only go this way. There is no call that brings one back.
export const saveKey = (p: NewConnection & { id?: string; key: string }) => unwrap<CloudConnection>(cinderpanda.saveKey(p));
export const removeKey = (id: string) => unwrap<void>(cinderpanda.removeKey(id));
export const copyRelay = (taskId: string, open: boolean, fresh = false) => unwrap<void>(cinderpanda.copyRelay(taskId, open, fresh));
export const copyText = (text: string, html?: string) => unwrap<void>(cinderpanda.copyText(text, html));
export const copyImage = (image: ImageRef) => unwrap<void>(cinderpanda.copyImage(image));
// Shown by Windows, and only while Cinderpanda's window is in the background.
export const notify = (title: string, body: string) => { cinderpanda.notify(title, body).catch(() => {}); };
export const setWords = (words: object) => { cinderpanda.setWords(words).catch(() => {}); };
export const placeOf = (file: File): string => cinderpanda.placeOf(file);
export const pickFolder = () => unwrap<string | null>(cinderpanda.pickFolder());
export const browser = <T = void>(action: 'state' | 'layout' | 'visit' | 'go' | 'new' | 'select' | 'close' | 'forget', value?: unknown) => unwrap<T>(cinderpanda.browser(action, value));
export const browserState = () => browser<BrowserState>('state');
// The page and the browser session of one AI website.
export const website = <T = void>(action: 'start' | 'restart' | 'go' | 'close' | 'check' | 'test' | 'flip' | 'perform' | 'record' | 'recorded' | 'choices' | 'catchStop' | 'pick' | 'unpick' | 'signOut' | 'clear' | 'remove' | 'layout', id?: string, value?: unknown) => unwrap<T>(cinderpanda.website(action, id, value));
export const websiteStates = () => unwrap<SiteLive[]>(cinderpanda.website('states'));
// Restarts the app, unless something is running.
export const setExperimental = (on: boolean, anyway: boolean) => unwrap<{ busy: boolean }>(cinderpanda.setExperimental(on, anyway));
export const exportChat = (id: string) => unwrap<boolean>(cinderpanda.exportChat(id));
// Asks with the dialog of Windows where the file should go.
export const saveAs = (name: string, text: string) => unwrap<boolean>(cinderpanda.saveAs(name, text));
export const importFont = () => unwrap<CustomFont | null>(cinderpanda.importFont());
export const onEvent = cinderpanda.onEvent;
