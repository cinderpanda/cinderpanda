import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { BrowserState } from '../shared/browser.ts';
import type { CoreEvent, ImageRef } from '../shared/types.ts';

// The only things the interface can reach outside its own page.
const bridge = {
  call: (method: string, params?: unknown) => ipcRenderer.invoke('ember:call', method, params),
  saveKey: (p: object) => ipcRenderer.invoke('ember:save-key', p),
  removeKey: (id: string) => ipcRenderer.invoke('ember:remove-key', id),
  copyRelay: (taskId: string, open: boolean, fresh: boolean) => ipcRenderer.invoke('ember:copy-relay', taskId, open, fresh),
  copyText: (text: string, html?: string) => ipcRenderer.invoke('ember:copy-text', text, html),
  copyImage: (image: ImageRef) => ipcRenderer.invoke('ember:copy-image', image),
  notify: (title: string, body: string) => ipcRenderer.invoke('ember:notify', title, body),
  setWords: (words: object) => ipcRenderer.invoke('ember:words', words),
  placeOf: (file: File) => webUtils.getPathForFile(file), // where a file the user attaches comes from
  pickFolder: () => ipcRenderer.invoke('ember:pick-folder'),
  browser: (action: string, value?: unknown) => ipcRenderer.invoke('ember:browser', action, value),
  exportChat: (conversationId: string) => ipcRenderer.invoke('ember:export', conversationId),
  saveAs: (name: string, text: string) => ipcRenderer.invoke('ember:save-as', name, text),
  importFont: () => ipcRenderer.invoke('ember:import-font'),
  onEvent(fn: (e: CoreEvent | { type: 'relay-copied'; code: string } | { type: 'core-restarted' } | { type: 'browser'; state: BrowserState; reveal: boolean }) => void) {
    const listener = (_: unknown, e: CoreEvent) => fn(e);
    ipcRenderer.on('ember:event', listener);
    return () => { ipcRenderer.off('ember:event', listener); };
  },
};
export type Bridge = typeof bridge;
contextBridge.exposeInMainWorld('ember', bridge);
