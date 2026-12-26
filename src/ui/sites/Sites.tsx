// The page "Websites": all AI websites at a glance, and the workspace of one of them.
import { ArrowLeft, Copy, MessageSquarePlus, PanelLeft, Pencil, Plus, RefreshCw, Search, Settings2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fixFor, readSiteFile, WEBSITE, NEEDED, type SiteConfig, type SiteInfo, type SiteLive } from '../../shared/website.ts';
import type { Settings, Target } from '../../shared/types.ts';
import { api, website } from '../bridge.ts';
import { m, t, tc } from '../i18n/index.ts';
import { SiteLogo } from '../Logo.tsx';
import { LogoPick, type LogoChoice } from './LogoEditor.tsx';
import { AUTH, authTone, hostOf } from './SiteView.tsx';
import { useSites } from './store.ts';
import { needsNote, TermsNote } from './TermsNote.tsx';
import { Ask, FileButton, logoIn, NameField, OneChat, saveLogo, Workspace } from './Workspace.tsx';

// Whether it is ready to be used, from what was seen on its page.
function setupOf({ site, saved }: SiteInfo, live?: SiteLive): [string, string] {
  if (!site.url) return [m('Needs its address'), 'warn'];
  const checks = live?.page?.checks ?? saved.checks;
  const of = NEEDED.map((k) => checks?.[k]);
  if (of.some((c) => c && ['invalid', 'missing', 'unset'].includes(c.status))) return [m('Needs configuration'), 'warn'];
  if (of.every((c) => c?.usable)) return [m('Set up'), 'good'];
  return NEEDED.every((k) => site.actions[k]) ? [m('Set up, not checked yet'), ''] : [m('Not checked yet'), ''];
}

// add: when the button to add one was pressed somewhere else
interface Props { at?: string; add?: number; settings?: Settings; onSave(p: Partial<Settings>): void; sidebar: boolean; current: Target; tasks: string[]; onSidebar(): void; onGo(id?: string): void; onUse(t: Target): void; onPermissions(): void; onGuard(ask?: (go: () => void) => void): void }

export function SitesPage({ at, add, settings, onSave, sidebar, current, tasks, onSidebar, onGo, onUse, onPermissions, onGuard }: Props) {
  const { list, live } = useSites();
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState('');
  useEffect(() => { if (add) setAdding(true); }, [add]);
  const [query, setQuery] = useState('');
  const [removing, setRemoving] = useState<SiteInfo>();
  const guard = useRef<(go: () => void) => void>(undefined);
  const setGuard = useCallback((g?: (go: () => void) => void) => { guard.current = g; onGuard(g); }, [onGuard]);
  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  useEffect(() => setError(''), [at]);
  const info = list.find((x) => x.site.id === at);
  const run = (p: Promise<unknown>) => { setError(''); p.catch(fail); };
  const use = (id: string) => onUse({ provider: WEBSITE, model: id });
  const back = () => (guard.current ? guard.current(() => onGo()) : onGo());
  const copyName = (name: string) => { const stem = name.replace(/ \(\d+\)$/, ''); for (let n = 2; ; n++) { const next = `${stem} (${n})`; if (!list.some((x) => x.site.name === next)) return next; } };
  const words = query.trim().toLowerCase();
  const shown = list.filter(({ site }) => `${site.name} ${site.url}`.toLowerCase().includes(words));
  return (
    <section className="sites" aria-label={t('Websites')}>
      <header className="top">
        {!sidebar && <button className="icon" onClick={onSidebar} aria-label={t('Show sidebar')}><PanelLeft size={18} /></button>}
        {info && <button className="quiet" onClick={back}><ArrowLeft size={17} />{t('All websites')}</button>}
        <h1>{info ? info.site.name : t('Websites')}</h1>
        {!info && <button className="primary" onClick={() => setAdding(true)}><Plus size={16} />{t('Add website')}</button>}
      </header>
      {error && <div className="error-bar" role="alert"><span>{tc(error)}{fixFor(error) && <small className="fix">{t('What you can do: {0}', t(fixFor(error)))}</small>}</span><button className="link" onClick={() => setError('')}>{t('Dismiss')}</button></div>}
      {info ? <Workspace key={info.site.id} info={info} live={live[info.site.id]} settings={settings} onSaveSettings={onSave} busy={tasks.includes(info.site.id) || !!live[info.site.id]?.working} inUse={current.provider === WEBSITE && current.model === info.site.id} onUse={() => use(info.site.id)} onPermissions={onPermissions} onError={fail} onGuard={setGuard} /> : (
        <div className="sites-body">
          <p className="hint">{t('AI websites you can chat with from Cinderpanda. Each one is a model of its own and has its own sign-in, also when you add the same address twice. What you write to it goes to that website.')}</p>
          {list.length > 3 && <label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search websites')} /></label>}
          <ul className="site-cards">
            {shown.map((x) => {
              const { site, saved } = x;
              const now = live[site.id];
              const auth = now?.open ? now.auth : saved.auth;
              const [setup, tone] = setupOf(x, now);
              const using = current.provider === WEBSITE && current.model === site.id;
              return (
                <li key={site.id} className="site-card">
                  {renaming === site.id ? <div className="site-renaming"><SiteLogo site={site} size={40} /><NameField site={site} onDone={() => setRenaming('')} onError={fail} /></div> : <button className="site-open" onClick={() => onGo(site.id)}><SiteLogo site={site} size={40} /><span><b>{site.name}</b><small>{hostOf(site.url) || t('No address yet')}</small></span></button>}
                  <dl>
                    <div><dt>{t('Sign-in')}</dt><dd className={`tone ${authTone(auth)}`}>{t(AUTH[auth])}</dd></div>
                    <div><dt>{t('Session')}</dt><dd className={`tone ${now?.open ? 'good' : ''}`}>{now?.loading ? t('Opening') : now?.open ? t('Open now') : t('Closed')}</dd></div>
                    <div><dt>{t('Configuration')}</dt><dd className={`tone ${tone}`}>{t(setup)}</dd></div>
                  </dl>
                  <div className="row">
                    <button onClick={() => use(site.id)} disabled={!site.url}><MessageSquarePlus size={15} />{using ? t('Back to the chat') : t('Use in chat')}</button>
                    <span className="push" />
                    <button className="icon" onClick={() => setRenaming(site.id)} aria-label={t('Rename {0}', site.name)} title={t('Rename')}><Pencil size={15} /></button>
                    <button className="icon" onClick={() => onGo(site.id)} aria-label={t('Edit configuration of {0}', site.name)} title={t('Edit configuration')}><Settings2 size={16} /></button>
                    <button className="icon" disabled={!site.url} onClick={() => run(website('restart', site.id))} aria-label={t('Reopen the session of {0}', site.name)} title={t('Reopen session')}><RefreshCw size={15} /></button>
                    <button className="icon" onClick={() => run(api('duplicateSite', { id: site.id, name: copyName(site.name) }))} aria-label={t('Duplicate {0}', site.name)} title={t('Duplicate. The copy has a session of its own')}><Copy size={15} /></button>
                    <button className="icon" onClick={() => setRemoving(x)} aria-label={t('Delete {0}', site.name)} title={t('Delete')}><Trash2 size={15} /></button>
                  </div>
                </li>
              );
            })}
          </ul>
          {!list.length && <div className="sites-none"><p>{t('There is no website here yet. Add one, give it any name you like, and chat with it from here.')}</p><button className="primary" onClick={() => setAdding(true)}><Plus size={16} />{t('Add website')}</button></div>}
          {list.length > 0 && !shown.length && <p className="none">{t('No website matches that.')}</p>}
        </div>
      )}
      {adding && <AddDialog onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); onGo(id); website('start', id).catch(fail); }} />}
      {removing && <Ask title={t('Delete {0}?', removing.site.name)} text={t('Its settings, its logo and its sign-in are deleted from this PC. Your chats in Cinderpanda stay, and so does your account on the website.')} keep={t('Keep it')} onClose={() => setRemoving(undefined)}>
        <button className="danger" onClick={() => { const { id } = removing.site; setRemoving(undefined); run(website('remove', id)); }}>{t('Delete website')}</button></Ask>}
    </section>
  );
}

// Address, name, logo. Everything else is set up on the page itself afterwards.
function AddDialog({ onClose, onAdded }: { onClose(): void; onAdded(id: string): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [logo, setLogo] = useState<LogoChoice>({ kind: 'letters' });
  const [accepted, setAccepted] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState<{ file: string; config: SiteConfig }>();
  useEffect(() => { ref.current?.showModal(); }, []);
  const needs = needsNote(url);
  const load = async (file: File) => {
    setProblem('');
    try {
      const got = readSiteFile(await file.text());
      setUrl(got.url); setName(got.name); setLogo(logoIn(got)); setAccepted(false); setFrom({ file: file.name, config: got.config });
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
  };
  const add = async () => {
    setBusy(true); setProblem('');
    try {
      const { site } = await api('addSite', { url, name, accepted, ...(from ? { config: from.config } : {}) });
      // It is there from here on, so a problem with its logo must not add it a second time.
      await saveLogo(site.id, logo).catch(() => {});
      onAdded(site.id);
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <dialog ref={ref} className="confirm add-site" onCancel={onClose} aria-labelledby="add-site-title">
      <h2 id="add-site-title">{t('Add website')}</h2>
      <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <div className="row add-file"><FileButton onFile={(f) => { void load(f); }} /><span className="hint" role="status">{from ? t('{0} was loaded. Its parts and actions are set up when you add it.', from.file) : t('If you have a configuration as a .json file')}</span></div>
        <label className="field stack"><span>{t('1. Website address')}<small>{t('The normal address, as in a browser')}</small></span><input value={url} onChange={(e) => { setUrl(e.target.value); setAccepted(false); setProblem(''); }} placeholder="https://" spellCheck={false} inputMode="url" autoFocus /></label>
        <OneChat url={url} onUse={setUrl} />
        {needs && <TermsNote checked={accepted} onChange={setAccepted} />}
        <label className="field stack"><span>{t('2. Name')}<small>{t('Any name you like. You find it under this name in the model menu, and can change it at any time')}</small></span><input value={name} maxLength={60} placeholder={hostOf(url)} onChange={(e) => setName(e.target.value)} /></label>
        <div className="field stack"><span>{t('3. Logo')}</span><LogoPick name={name || hostOf(url)} value={logo} onChange={setLogo} /></div>
        {problem && <p className="problem" role="alert">{tc(problem)}</p>}
        <div className="row end"><button type="button" onClick={onClose}>{t('Cancel')}</button><button className="primary" disabled={busy || !url.trim() || (needs && !accepted)}>{t('Add and open')}</button></div>
      </form>
    </dialog>
  );
}
