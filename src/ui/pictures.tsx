// Pictures in the window: reading what the user attaches, and showing what Cinderpanda keeps.
import { Copy, FileSpreadsheet, FileText, Presentation, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DocRef, ImageRef, TextPart } from '../shared/types.ts';
import { api, copyImage, placeOf } from './bridge.ts';
import { language, t, tc } from './i18n/index.ts';

const MAX_SIDE = 2048;
const MAX_TEXT = 400_000;
export const LONG_PASTE = 4000;

export type Attachment = { key: string; image: ImageRef } | { key: string; file: TextPart } | { key: string; doc: DocRef };
export const nameOf = (a: Attachment) => ('image' in a ? a.image : 'doc' in a ? a.doc : a.file).name;

// The older formats are in here too: the core says what to do with those.
const DOCUMENT = /\.(pdf|docx|docm|xlsx|xlsm|pptx|pptm|csv|tsv|doc|rtf|odt|xls|ods|ppt|odp)$/i;
const MAX_DOCUMENT = 50_000_000;

// Says what kind of document it is and how long.
export function DocChip({ doc }: { doc: DocRef }) {
  const Icon = doc.kind === 'sheet' || doc.kind === 'csv' ? FileSpreadsheet : doc.kind === 'slides' ? Presentation : FileText;
  const kind = { pdf: doc.scan ? t('Scanned PDF') : 'PDF', word: 'Word', sheet: 'Excel', slides: 'PowerPoint', csv: 'CSV' }[doc.kind];
  const n = (doc.count ?? 0).toLocaleString(language());
  const size = doc.size < 1e6 ? `${Math.max(1, Math.round(doc.size / 1000))} KB` : `${(doc.size / 1e6).toLocaleString(language(), { maximumFractionDigits: 1 })} MB`;
  const long = !doc.count ? size : doc.kind === 'pdf' ? t('Pages: {0}', n) : doc.kind === 'sheet' ? t('Sheets: {0}', n) : t('Slides: {0}', n);
  return <span className="file-chip"><Icon size={15} /><span>{doc.name}<small>{kind} · {long}</small></span></span>;
}

// Every picture is redrawn before it is kept. That turns WebP, GIF, BMP and AVIF into a format every
// model takes, and drops hidden data such as the place where a photo was taken.
async function redraw(blob: Blob): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  const draw = canvas.getContext('2d')!;
  draw.imageSmoothingQuality = 'high';
  draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let out = await canvas.convertToBlob({ type: 'image/png' });
  if (out.size > 4_000_000) {
    draw.globalCompositeOperation = 'destination-over'; // JPEG has no see-through parts
    draw.fillStyle = '#fff';
    draw.fillRect(0, 0, canvas.width, canvas.height);
    out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  }
  return new Uint8Array(await out.arrayBuffer());
}

// Turns a file into an attachment, or says exactly why it can't be one.
export async function attach(file: File): Promise<Attachment> {
  const key = crypto.randomUUID();
  if (DOCUMENT.test(file.name)) {
    if (file.size > MAX_DOCUMENT) throw new Error(t('{0} is too large to attach. Tell Cinderpanda where it is and ask to read it instead.', file.name));
    return { key, doc: await api('addDocument', { name: file.name, data: new Uint8Array(await file.arrayBuffer()), origin: placeOf(file) || undefined }) };
  }
  if (/^(image\/(?!svg)|$)/.test(file.type) && !/\.(txt|md|json|log|lua|luau)$/i.test(file.name)) {
    try { return { key, image: await api('addImage', { name: file.name, data: await redraw(file) }) }; } catch (e) {
      if (file.type) throw new Error(e instanceof DOMException ? t('{0} could not be opened as a picture. PNG, JPEG, WebP, GIF, BMP and AVIF work.', file.name) : String((e as Error).message));
    }
  }
  if (file.size > MAX_TEXT) throw new Error(t('{0} is too large to attach. Tell Cinderpanda where it is and ask to read it instead.', file.name));
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = '\0'; }
  if (text.includes('\0')) throw new Error(t('{0} can\'t be attached. Cinderpanda takes pictures, PDF, Word, Excel, PowerPoint and text files.', file.name));
  return { key, file: { name: file.name, text } };
}

const loaded = new Map<string, Promise<string>>();
const load = (image: ImageRef) => {
  let url = loaded.get(image.id);
  if (!url) {
    url = api('imageData', { image }).then((data) => new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: image.mime }));
    }));
    url.catch(() => loaded.delete(image.id));
    loaded.set(image.id, url);
  }
  return url;
};
function usePicture(image: ImageRef, live: boolean) {
  const [src, setSrc] = useState<string | null>('');
  useEffect(() => { let gone = false; load(image).then((s) => { if (!gone) setSrc(s); }, () => { if (!gone) setSrc(null); }); return () => { gone = true; if (image.temp) loaded.delete(image.id); }; }, [image.id, live]);
  return src;
}

// Screenshots are temporary: once the task is over they are deleted, unless the user keeps them.
export function Picture({ image, live = false }: { image: ImageRef; live?: boolean }) {
  const src = usePicture(image, live);
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState(false);
  if (src === null) return <span className="picture gone">{image.temp ? t('Deleted after use: {0}', tc(image.name)) : t('{0} is gone', image.name)}</span>;
  return (
    <>
      <button type="button" className="picture" onClick={() => setOpen(true)} aria-label={t('Show {0}', tc(image.name))} title={tc(image.name)}>{src && <img src={src} alt={image.name} />}</button>
      {live && image.temp && src && <button type="button" className="link" disabled={kept} onClick={() => { api('keepImage', { image }).then(() => setKept(true), () => {}); }}>{kept ? t('Will be kept') : t('Keep this picture')}</button>}
      {open && src && <Viewer image={image} src={src} onClose={() => setOpen(false)} />}
    </>
  );
}

function Viewer({ image, src, onClose }: { image: ImageRef; src: string; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState('');
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="viewer" onCancel={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} aria-label={image.name}>
      <header><b>{tc(image.name)}</b><span>{image.width} × {image.height}</span>
        <button onClick={() => { copyImage(image).then(() => setNote(t('Copied')), () => setNote(t('Could not copy'))); }}><Copy size={15} />{note || t('Copy picture')}</button>
        <button className="icon" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      </header>
      <img src={src} alt={image.name} />
    </dialog>
  );
}
