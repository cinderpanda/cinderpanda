// PDF files beside the chat. The pages come as pictures from the thread that also reads PDF files, so
// the file itself never gets into this window.
import { FileText, Maximize2, Minimize2, PanelRightClose, Square, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OpenDocument, PagePicture, Task } from '../shared/types.ts';
import { api } from './bridge.ts';
import { PanelEdge } from './BrowserPanel.tsx';
import { PanelSwitch, type View } from './CodePanel.tsx';
import { t, tc } from './i18n/index.ts';

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];
const AT_ONCE = 3;
type Picture = Omit<PagePicture, 'data'> & { url: string; sharp: number };

function toUrl(data: Uint8Array): string {
  let s = '';
  for (let i = 0; i < data.length; i += 32768) s += String.fromCharCode(...data.subarray(i, i + 32768));
  return `data:image/webp;base64,${btoa(s)}`;
}

interface Props {
  documents: OpenDocument[]; selected?: string; go?: { id: string; page?: number }; task?: Task; wide: boolean;
  onSelect(id: string): void; onClose(id: string): void; onView(v: View): void; onWide(v: boolean): void; onHide(): void; onStop(): void; onResize(percent: number, done: boolean): void; onError(e: unknown): void;
}

export function DocPanel({ documents, selected, go, task, wide, onSelect, onClose, onView, onWide, onHide, onStop, onResize }: Props) {
  const doc = documents.find((d) => d.id === selected) ?? documents.at(-1);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const step = task?.steps.findLast((s) => s.status === 'running' || s.status === 'waiting');
  const nearest = ZOOMS.indexOf(zoom);
  return (
    <section className="browser doc-panel" aria-label={t('Documents')}>
      <PanelEdge onResize={onResize} />
      <div className="browser-tabs" role="tablist" aria-label={t('Open documents')}>
        <PanelSwitch view="doc" onView={onView} />
        {documents.map((d) => (
          <div key={d.id} className={`browser-tab${d.id === doc?.id ? ' on' : ''}`}>
            <button role="tab" aria-selected={d.id === doc?.id} onClick={() => onSelect(d.id)} title={d.name}><span>{d.name}</span></button>
            <button className="icon" onClick={() => onClose(d.id)} aria-label={t('Close {0}', d.name)}><X size={13} /></button>
          </div>
        ))}
        <span className="push" />
        <button className="icon" onClick={() => onWide(!wide)} aria-label={wide ? t('Smaller') : t('Larger')} title={wide ? t('Smaller') : t('Larger')}>{wide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
        <button className="icon" onClick={onHide} aria-label={t('Hide')} title={t('Hide')}><PanelRightClose size={17} /></button>
      </div>
      {doc && (
        <div className="browser-bar doc-bar">
          <span>{t('Page {0} of {1}', page, doc.pages)}</span>
          <span className="push" />
          <button className="icon" disabled={nearest <= 0} onClick={() => setZoom(ZOOMS[nearest - 1]!)} aria-label={t('Zoom out')} title={t('Zoom out')}><ZoomOut size={16} /></button>
          <button className="icon doc-zoom" onClick={() => setZoom(1)} title={t('Fit the width')} aria-label={t('Fit the width')}>{Math.round(zoom * 100)}%</button>
          <button className="icon" disabled={nearest === ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[nearest + 1]!)} aria-label={t('Zoom in')} title={t('Zoom in')}><ZoomIn size={16} /></button>
        </div>
      )}
      {doc ? <Pages key={doc.id} doc={doc} zoom={zoom} go={go?.id === doc.id ? go : undefined} onPage={setPage} /> : <div className="browser-area"><p>{t('Ask Cinderpanda to open a PDF, and it appears here.')}</p></div>}
      <footer className="browser-foot" aria-live="polite">
        {step ? <><span className={step.status === 'running' ? 'shimmer' : ''}>{step.status === 'waiting' ? t('Waiting for you in the chat: {0}', tc(step.title)) : tc(step.title)}</span><button onClick={onStop}><Square size={12} fill="currentColor" />{t('Stop')}</button></>
          : <span><FileText size={14} />{t('For reading only. Cinderpanda shows pictures of the pages.')}</span>}
      </footer>
    </section>
  );
}

// Only pages near the visible ones are drawn, and those far away are forgotten again.
function Pages({ doc, zoom, go, onPage }: { doc: OpenDocument; zoom: number; go?: { page?: number }; onPage(n: number): void }) {
  const area = useRef<HTMLDivElement>(null);
  const [pictures, setPictures] = useState<Record<number, Picture>>({});
  const [width, setWidth] = useState(0);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0); // scrolled, or a drawing finished
  const busy = useRef(false);
  const live = useRef(true);
  const version = useRef(doc.version);
  const ratio = Object.values(pictures)[0];
  const tall = ratio ? ratio.height / ratio.width : 1.414;
  const shown = width * zoom;
  const sharp = Math.round((shown * Math.min(2, devicePixelRatio)) / 200) * 200 || 200;

  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(Math.max(120, Math.floor(e!.contentRect.width) - 32)));
    o.observe(area.current!);
    return () => o.disconnect();
  }, []);
  const visible = useCallback((): number[] => {
    const box = area.current!.getBoundingClientRect();
    return [...area.current!.querySelectorAll<HTMLElement>('[data-page]')].filter((x) => { const r = x.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; }).map((x) => Number(x.dataset.page));
  }, []);

  useEffect(() => {
    if (!width || busy.current) return;
    const now = visible();
    if (now[0]) onPage(now.find((n) => { const r = area.current!.querySelector(`[data-page="${n}"]`)!.getBoundingClientRect(); const b = area.current!.getBoundingClientRect(); return r.bottom > b.top + b.height / 3; }) ?? now[0]);
    if (version.current !== doc.version) { version.current = doc.version; setError(''); setPictures((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, sharp: 0 }]))); return; }
    const near = [...now, ...now.slice(-1).flatMap((n) => [n + 1, n + 2]), ...now.slice(0, 1).map((n) => n - 1)].filter((n) => n >= 1 && n <= doc.pages);
    const missing = near.filter((n) => pictures[n]?.sharp !== sharp).slice(0, AT_ONCE);
    if (!missing.length || error) return;
    const asked = doc.version;
    busy.current = true;
    api('documentPages', { id: doc.id, pages: missing, width: sharp }).then((list) => {
      if (!live.current) return;
      setPictures((old) => {
        const next = { ...old };
        for (const { data, ...p } of list) next[p.page] = { ...p, url: toUrl(data), sharp: asked === version.current ? sharp : 0 };
        const keep = new Set(near);
        for (const k of Object.keys(next).map(Number)) if (!keep.has(k) && Math.abs(k - near[0]!) > 12) delete next[k];
        return next;
      });
    }).catch((e) => { if (live.current) setError(e instanceof Error ? e.message : String(e)); }).finally(() => { busy.current = false; if (live.current) setTick((n) => n + 1); });
  }, [width, sharp, tick, pictures, doc.version, doc.pages, error]);

  // The place being read: a page, and how far down it. It stays when the panel gets wider, when
  // zooming, and when the pages turn out to have another shape than expected.
  const place = useRef({ page: 1, part: 0 });
  const moved = useRef(0); // where Cinderpanda itself scrolled to, which is not the user's doing
  const restore = () => {
    const box = area.current!;
    const el = box.querySelector<HTMLElement>(`[data-page="${Math.min(place.current.page, doc.pages)}"]`);
    if (!el || !width) return;
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top + place.current.part * el.offsetHeight - (place.current.part ? 0 : 12);
    moved.current = box.scrollTop;
  };
  const scrolled = () => {
    const box = area.current!;
    if (Math.abs(box.scrollTop - moved.current) > 1) {
      const top = box.getBoundingClientRect().top;
      const el = [...box.querySelectorAll<HTMLElement>('[data-page]')].find((x) => x.getBoundingClientRect().bottom > top);
      if (el) place.current = { page: Number(el.dataset.page), part: Math.max(0, (top - el.getBoundingClientRect().top) / el.offsetHeight) };
      moved.current = box.scrollTop;
    }
    setTick((n) => n + 1);
  };
  useLayoutEffect(() => { if (go?.page) place.current = { page: go.page, part: 0 }; }, [go]);
  const heights = Object.values(pictures).map((p) => `${p.page}:${(p.height / p.width).toFixed(3)}`).join();
  useLayoutEffect(restore, [go, shown, heights]);

  return (
    <div className="browser-area doc-pages" ref={area} tabIndex={0} role="region" aria-label={doc.name} onScroll={scrolled}>
      {error ? <p>{tc(error)}</p> : Array.from({ length: doc.pages }, (_, i) => i + 1).map((n) => {
        const p = pictures[n];
        return <div key={n} data-page={n} className="doc-page" style={{ width: shown, height: shown * (p ? p.height / p.width : tall) }}>{p && <img src={p.url} alt={t('Page {0}', n)} draggable={false} />}</div>;
      })}
    </div>
  );
}
