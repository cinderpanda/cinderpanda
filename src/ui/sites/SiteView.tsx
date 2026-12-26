// The page of one AI website inside Cinderpanda. The main process draws it on top of the empty area
// here, so this only says where that area is.
import { ArrowLeft, ArrowRight, Home, Maximize2, Minimize2, PanelRightClose, Play, RotateCw, Settings2, Square } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Task } from '../../shared/types.ts';
import { needsUser, type Auth, type Done, type SiteInfo, type SiteLive } from '../../shared/website.ts';
import { website } from '../bridge.ts';
import { PanelEdge } from '../BrowserPanel.tsx';
import { PanelSwitch, type View } from '../CodePanel.tsx';
import { m, t, tc } from '../i18n/index.ts';
import { SiteLogo } from '../Logo.tsx';
import { useSites } from './store.ts';

export const AUTH: Record<Auth, string> = { unknown: m('Not known yet'), in: m('Signed in'), ready: m('Ready to use'), guest: m('Ready to use, not signed in'), out: m('Sign-in needed'), person: m('Needs you') };
export const authTone = (a: Auth) => (needsUser(a) ? 'warn' : a === 'unknown' ? '' : 'good');
export const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ''; } };

export function SiteView({ info, live, aside, hold, onError, children }: { info: SiteInfo; live?: SiteLive; aside?: boolean; hold?: ReactNode; onError(e: unknown): void; children?: ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const [covered, setCovered] = useState(false);
  const { id } = info.site;
  const run = (p: Promise<unknown>) => { p.catch(onError); };
  useEffect(() => {
    // In a narrow window the sidebar lies over the page as well. Its dark sheet is only visible then.
    const look = () => setCovered(!!document.querySelector('dialog[open], .tour, .menu') || !!document.querySelector('.scrim')?.checkVisibility());
    const o = new MutationObserver(look);
    o.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    addEventListener('resize', look);
    look();
    return () => { o.disconnect(); removeEventListener('resize', look); };
  }, []);
  const shown = !!live?.open && !covered && !aside;
  useEffect(() => {
    if (!shown) return;
    let last = '';
    const tell = () => {
      const { x, y, width, height } = area.current!.getBoundingClientRect();
      const now = [x, y, width, height].join();
      if (now !== last && width > 1) { last = now; run(website('layout', id, { x, y, width, height })); }
    };
    const o = new ResizeObserver(tell);
    o.observe(area.current!);
    o.observe(document.body);
    const slide = setInterval(tell, 250);
    tell();
    return () => { o.disconnect(); clearInterval(slide); void website('layout', id).catch(() => {}); };
  }, [shown, id]);
  return (
    <>
      <div className="browser-bar">
        <button type="button" className="icon" disabled={!live?.back} onClick={() => run(website('go', id, 'back'))} aria-label={t('Back')} title={t('Back')}><ArrowLeft size={16} /></button>
        <button type="button" className="icon" disabled={!live?.forward} onClick={() => run(website('go', id, 'forward'))} aria-label={t('Forward')} title={t('Forward')}><ArrowRight size={16} /></button>
        <button type="button" className="icon" disabled={!live?.open} onClick={() => run(website('go', id, 'reload'))} aria-label={t('Reload')} title={t('Reload')}><RotateCw size={15} className={live?.loading ? 'spin' : ''} /></button>
        <button type="button" className="icon" disabled={!live?.open} onClick={() => run(website('go', id, 'home'))} aria-label={t('To its start page')} title={t('To its start page')}><Home size={15} /></button>
        <span className="site-address" title={live?.url || info.site.url}>{live?.url || info.site.url || t('No address yet')}</span>
        {children}
      </div>
      <div className="browser-area" ref={area} data-site={id}>
        {!live?.open && (
          <div className="site-closed">
            <SiteLogo site={info.site} size={44} />
            <p>{live?.detail ? tc(live.detail) : info.site.url ? t('Its page is closed. The sign-in is kept on this PC.') : t('Enter its address first.')}</p>
            {info.site.url && <button className="primary" onClick={() => run(website('start', id))}><Play size={15} />{t('Open the website')}</button>}
          </div>
        )}
        {live?.open && (covered || aside) && <p>{t('The page is hidden while a window is open over it.')}</p>}
        {hold}
      </div>
    </>
  );
}

interface PanelProps { site: string; task?: Task; wide: boolean; onView(v: View): void; onWide(v: boolean): void; onHide(): void; onStop(): void; onResize(percent: number, done: boolean): void; onError(e: unknown): void; onSetUp(id: string): void }

// The same page beside the chat that uses it.
export function SitePanel({ site, task, wide, onView, onWide, onHide, onStop, onResize, onError, onSetUp }: PanelProps) {
  const { list, live } = useSites();
  const [dragging, setDragging] = useState(false);
  const info = list.find((x) => x.site.id === site);
  const now = live[site];
  // What is pressed on the page itself shows up in the message box as well.
  const looking = !!now?.open && task?.model !== site;
  useEffect(() => {
    if (!looking) return;
    const look = () => { website('check', site).catch(() => {}); };
    look();
    const timer = setInterval(look, 1500);
    return () => clearInterval(timer);
  }, [looking, site]);
  if (!info) return null;
  const auth = now?.open ? now.auth : info.saved.auth;
  const works = !!task && task.model === site;
  const manual = info.site.custom.filter((a) => a.kind === 'button' && a.when === 'manual' && a.steps.length);
  return (
    <section className="browser site-panel" aria-label={t('The website {0}', info.site.name)}>
      <PanelEdge onResize={onResize} onDragging={setDragging} />
      <div className="browser-tabs">
        <PanelSwitch view="site" onView={onView} />
        <span className="site-title"><SiteLogo site={info.site} size={17} /><b>{info.site.name}</b></span>
        <span className="push" />
        <button className="icon" onClick={() => onSetUp(site)} aria-label={t('Edit configuration')} title={t('Edit configuration')}><Settings2 size={16} /></button>
        <button className="icon" onClick={() => onWide(!wide)} aria-label={wide ? t('Make the browser smaller') : t('Make the browser larger')} title={wide ? t('Smaller') : t('Larger')}>{wide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
        <button className="icon" onClick={onHide} aria-label={t('Hide the website')} title={t('Hide. Pages stay open')}><PanelRightClose size={17} /></button>
      </div>
      <SiteView info={info} live={now} aside={dragging} onError={onError} />
      <footer className="browser-foot" aria-live="polite">
        <span className={`tone ${authTone(auth)}`}>{t(AUTH[auth])}</span>
        {now?.open && !works && manual.map((a) => <button key={a.id} onClick={() => { website<Done>('perform', site, { id: a.id }).then(({ problem }) => { if (problem) onError(new Error(problem)); }, onError); }}>{a.name}</button>)}
        {works && <button onClick={onStop}><Square size={12} fill="currentColor" />{t('Stop')}</button>}
      </footer>
    </section>
  );
}
