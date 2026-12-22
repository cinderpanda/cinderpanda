// Turns a page made by Cinderpanda into a PDF file.
//
// The text in it can come from any document, so the page gets nothing: no scripts, no network, no
// files, no window. It is served from memory under an address of its own, and every other request of
// it is refused.
import { BrowserWindow, session } from 'electron';

const SCHEME = 'cinderpanda-print';
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
const LIMIT = 90_000;
let turn: Promise<unknown> = Promise.resolve();

// One after the other, because each page needs a good part of the memory.
export function print(html: string, options: { landscape?: boolean }, signal?: AbortSignal): Promise<Uint8Array> {
  const mine = turn.then(() => make(html, options, signal));
  turn = mine.catch(() => {});
  return mine;
}

async function make(html: string, { landscape = false }: { landscape?: boolean }, signal?: AbortSignal): Promise<Uint8Array> {
  if (signal?.aborted) throw new Error('Cancelled');
  const s = session.fromPartition('cinderpanda-print'); // without "persist:" it exists in memory only
  if (!s.protocol.isProtocolHandled(SCHEME)) {
    s.setPermissionRequestHandler((_w, _p, done) => done(false));
    s.setPermissionCheckHandler(() => false);
    s.on('will-download', (e) => e.preventDefault());
    s.webRequest.onBeforeRequest((d, done) => done({ cancel: !d.url.startsWith(`${SCHEME}:`) && !d.url.startsWith('data:image/') }));
  } else s.protocol.unhandle(SCHEME);
  s.protocol.handle(SCHEME, (r) => (new URL(r.url).pathname.endsWith('page') ? new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP } }) : new Response('', { status: 404 })));
  const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webSecurity: true, images: true, spellcheck: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  let stop = () => {};
  const ended = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new Error('Making the PDF took too long, so Cinderpanda stopped. The document may be too large.')), LIMIT);
    const cancel = () => reject(new Error('Cancelled'));
    signal?.addEventListener('abort', cancel, { once: true });
    win.webContents.once('render-process-gone', () => reject(new Error('The PDF could not be made.')));
    stop = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
  });
  ended.catch(() => {});
  try {
    await Promise.race([win.loadURL(`${SCHEME}://cinderpanda/page`), ended]);
    const data = await Promise.race([win.webContents.printToPDF({ landscape, pageSize: 'A4', printBackground: true, margins: { top: 0.8, bottom: 0.8, left: 0.8, right: 0.8 }, generateTaggedPDF: true, generateDocumentOutline: true }), ended]);
    return new Uint8Array(data);
  } finally { stop(); win.destroy(); }
}
