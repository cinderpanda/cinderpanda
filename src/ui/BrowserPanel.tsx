// The panel beside the chat that shows Cinderpanda's browser. The page itself is drawn by the main
// process on top of the empty area here; this only tells it where that area is.
import { t, tc } from './i18n/index.ts';
import { ArrowLeft, ArrowRight, Maximize2, Minimize2, PanelRightClose, Plus, RotateCw, ShieldCheck, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { BrowserState } from '../shared/browser.ts';
import type { Task } from '../shared/types.ts';
import { browser } from './bridge.ts';
import { PanelSwitch, type View } from './CodePanel.tsx';

// The edge between the chat and the panel, to make it wider or narrower.
export function PanelEdge({ onResize, onDragging }: { onResize(percent: number, done: boolean): void; onDragging?(v: boolean): void }) {
  const [dragging, setDragging] = useState(false);
  const drag = (v: boolean) => { setDragging(v); onDragging?.(v); };
  const percent = (x: number) => Math.round((100 * (innerWidth - x)) / innerWidth);
  return (
    <div className="browser-edge" role="separator" aria-orientation="vertical" aria-label={t('Width of the browser')} tabIndex={0}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag(true); }}
      onPointerMove={(e) => { if (dragging) onResize(percent(e.clientX), false); }}
      onPointerUp={(e) => { if (dragging) onResize(percent(e.clientX), true); drag(false); }} onPointerCancel={() => drag(false)}
      onKeyDown={(e) => { const by = { ArrowLeft: 4, ArrowRight: -4 }[e.key]; if (by) { e.preventDefault(); onResize(percent(e.currentTarget.getBoundingClientRect().x) + by, true); } }} />
  );
}

interface Props { state: BrowserState; task?: Task; wide: boolean; onView(v: View): void; onWide(v: boolean): void; onHide(): void; onStop(): void; onResize(percent: number, done: boolean): void; onError(e: unknown): void }

export function BrowserPanel({ state, task, wide, onView, onWide, onHide, onStop, onResize, onError }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const [address, setAddress] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const [covered, setCovered] = useState(false);
  const run = (p: Promise<unknown>) => { p.catch(onError); };

  // The page is drawn above everything, so it steps aside while a dialog is open or the edge is dragged.
  useEffect(() => {
    const look = () => setCovered(!!document.querySelector('dialog[open], .tour, .menu'));
    const o = new MutationObserver(look);
    o.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    look();
    return () => o.disconnect();
  }, []);
  const shown = state.open && !covered && !dragging;
  useEffect(() => {
    if (!shown) { run(browser('layout')); return; }
    let last = '';
    const tell = () => {
      const { x, y, width, height } = area.current!.getBoundingClientRect();
      const now = [x, y, width, height].join();
      if (now !== last && width > 1) { last = now; run(browser('layout', { x, y, width, height })); }
    };
    const o = new ResizeObserver(tell);
    o.observe(area.current!);
    o.observe(document.body);
    const slide = setInterval(tell, 250); // catches the sidebar sliding, which moves without resizing
    tell();
    return () => { o.disconnect(); clearInterval(slide); };
  }, [shown]);
  useEffect(() => () => { void browser('layout').catch(() => {}); }, []);

  const step = task?.steps.findLast((s) => (s.status === 'running' || s.status === 'waiting') && s.kind === 'browser');
  return (
    <section className="browser" aria-label={t('Cinderpanda\'s browser')}>
      <PanelEdge onResize={onResize} onDragging={setDragging} />
      <div className="browser-tabs" role="tablist" aria-label={t('Tabs')}>
        <PanelSwitch view="web" onView={onView} />
        {state.tabs.map((tab) => (
          <div key={tab.id} className={`browser-tab${tab.active ? ' on' : ''}`}>
            <button role="tab" aria-selected={tab.active} onClick={() => run(browser('select', tab.id))} title={tab.url}><span>{tab.url === 'about:blank' ? t('New tab') : tab.title}</span></button>
            <button className="icon" onClick={() => { run(browser('close', tab.id)); if (state.tabs.length === 1) onHide(); }} aria-label={t('Close {0}', tab.title)}><X size={13} /></button>
          </div>
        ))}
        <button className="icon" onClick={() => run(browser('new'))} aria-label={t('New tab')} title={t('New tab')}><Plus size={16} /></button>
        <span className="push" />
        <button className="icon" onClick={() => onWide(!wide)} aria-label={wide ? t('Make the browser smaller') : t('Make the browser larger')} title={wide ? t('Smaller') : t('Larger')}>{wide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
        <button className="icon" onClick={onHide} aria-label={t('Hide the browser')} title={t('Hide. Pages stay open')}><PanelRightClose size={17} /></button>
      </div>
      <form className="browser-bar" onSubmit={(e) => { e.preventDefault(); if (address?.trim()) run(browser('visit', address)); setAddress(undefined); (document.activeElement as HTMLElement | null)?.blur(); }}>
        <button type="button" className="icon" disabled={!state.back} onClick={() => run(browser('go', 'back'))} aria-label={t('Back')}><ArrowLeft size={16} /></button>
        <button type="button" className="icon" disabled={!state.forward} onClick={() => run(browser('go', 'forward'))} aria-label={t('Forward')}><ArrowRight size={16} /></button>
        <button type="button" className="icon" disabled={!state.open} onClick={() => run(browser('go', 'reload'))} aria-label={t('Reload')}><RotateCw size={15} className={state.loading ? 'spin' : ''} /></button>
        <input value={address ?? (state.url === 'about:blank' ? '' : state.url)} onChange={(e) => setAddress(e.target.value)} onFocus={(e) => e.target.select()} onBlur={() => setAddress(undefined)}
          aria-label={t('Address or search')} placeholder={t('Address or search')} spellCheck={false} />
      </form>
      <div className="browser-area" ref={area}>
        {!state.open && <p>{t('Type an address above, or ask Cinderpanda to open a page.')}</p>}
      </div>
      <footer className="browser-foot" aria-live="polite">
        {step ? <><span className={step.status === 'running' ? 'shimmer' : ''}>{step.status === 'waiting' ? t('Waiting for you in the chat: {0}', tc(step.title)) : step.title}</span><button onClick={onStop}><Square size={12} fill="currentColor" />{t('Stop')}</button></>
          : <span><ShieldCheck size={14} />{t('Separate from your own browser. You can click and type here too.')}</span>}
      </footer>
    </section>
  );
}
