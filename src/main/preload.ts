import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { BrowserState } from '../shared/browser.ts';
import type { CoreEvent, ImageRef } from '../shared/types.ts';
import type { SiteLive } from '../shared/website.ts';

// The only things the interface can reach outside its own page.
const bridge = {
  call: (method: string, params?: unknown) => ipcRenderer.invoke('cinderpanda:call', method, params),
  saveKey: (p: object) => ipcRenderer.invoke('cinderpanda:save-key', p),
  removeKey: (id: string) => ipcRenderer.invoke('cinderpanda:remove-key', id),
  copyRelay: (taskId: string, open: boolean, fresh: boolean) => ipcRenderer.invoke('cinderpanda:copy-relay', taskId, open, fresh),
  copyText: (text: string, html?: string) => ipcRenderer.invoke('cinderpanda:copy-text', text, html),
  copyImage: (image: ImageRef) => ipcRenderer.invoke('cinderpanda:copy-image', image),
  notify: (title: string, body: string) => ipcRenderer.invoke('cinderpanda:notify', title, body),
  setWords: (words: object) => ipcRenderer.invoke('cinderpanda:words', words),
  placeOf: (file: File) => webUtils.getPathForFile(file), // where a file the user attaches comes from
  pickFolder: () => ipcRenderer.invoke('cinderpanda:pick-folder'),
  browser: (action: string, value?: unknown) => ipcRenderer.invoke('cinderpanda:browser', action, value),
  website: (action: string, id?: string, value?: unknown) => ipcRenderer.invoke('cinderpanda:website', action, id, value),
  setExperimental: (on: boolean, anyway: boolean) => ipcRenderer.invoke('cinderpanda:experimental', on, anyway),
  exportChat: (conversationId: string) => ipcRenderer.invoke('cinderpanda:export', conversationId),
  saveAs: (name: string, text: string) => ipcRenderer.invoke('cinderpanda:save-as', name, text),
  importFont: () => ipcRenderer.invoke('cinderpanda:import-font'),
  onEvent(fn: (e: CoreEvent | { type: 'relay-copied'; code: string } | { type: 'core-restarted' } | { type: 'browser'; state: BrowserState; reveal: boolean } | { type: 'website'; state: SiteLive }) => void) {
    const listener = (_: unknown, e: CoreEvent) => fn(e);
    ipcRenderer.on('cinderpanda:event', listener);
    return () => { ipcRenderer.off('cinderpanda:event', listener); };
  },
};
export type Bridge = typeof bridge;
contextBridge.exposeInMainWorld('cinderpanda', bridge);
