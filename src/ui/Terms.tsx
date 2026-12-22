// The terms: the screen that asks for them, and the same text in the settings.
import { useEffect, useRef, useState } from 'react';
import type { Terms, TermsState } from '../shared/terms.ts';
import { api } from './bridge.ts';
import { language, LANGUAGES, setLanguage, t, tc, useLanguage } from './i18n/index.ts';

const day = (at: number | string) => new Date(typeof at === 'string' ? `${at}T12:00:00` : at).toLocaleDateString(language(), { dateStyle: 'long' });

export function TermsText({ terms }: { terms: Terms }) {
  return <div className="terms">{terms.sections.map((s, i) => <section key={i}><h3>{tc(s.title)}</h3>{s.text.map((x, j) => <p key={j}>{tc(x)}</p>)}</section>)}</div>;
}

// For the settings.
export function TermsPart() {
  const [state, setState] = useState<TermsState>();
  useEffect(() => { api('terms').then(setState).catch(() => {}); }, []);
  if (!state) return null;
  return (
    <>
      <h3>{t('Terms')}</h3>
      <p className="hint">{t('Last updated: {0}.', day(state.terms.updated))} {state.accepted && t('You accepted them on {0}.', day(state.accepted.at))}</p>
      <details className="terms-again"><summary>{t('Read the terms')}</summary><TermsText terms={state.terms} /></details>
    </>
  );
}

export function AskTerms({ state, onDone }: { state: TermsState; onDone(s: TermsState): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [read, setRead] = useState(false);
  const [error, setError] = useState('');
  useLanguage();
  const show = () => { if (!ref.current?.open) ref.current?.showModal(); };
  useEffect(() => { show(); ref.current?.querySelector<HTMLElement>('h2')?.focus(); }, []);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const choose = (id: string) => { const now = LANGUAGES.find(([x]) => x === id)![0]; setLanguage(now).then(() => api('saveSettings', { language: now })).catch(fail); };
  const { updated } = state.terms;
  return (
    <dialog ref={ref} className="terms-dialog" {...{ closedby: 'none' }} onCancel={(e) => e.preventDefault()} onClose={show} aria-labelledby="terms-title">
      <header>
        <div><h2 id="terms-title" tabIndex={-1}>{state.accepted ? t('The terms have changed') : t('Before you start')}</h2>
          <p className="hint">{t('Last updated: {0}.', day(updated))} {state.accepted ? t('Please read and accept the new terms to go on.') : t('Please read and accept the terms for using Cinderpanda.')}</p></div>
        <select value={language()} onChange={(e) => choose(e.target.value)} aria-label={t('Language')}>{LANGUAGES.map(([id, name]) => <option key={id} value={id} lang={id}>{name}</option>)}</select>
      </header>
      <div className="terms-body" tabIndex={0} role="region" aria-label={t('Terms')}><TermsText terms={state.terms} /></div>
      <footer>
        {error && <p className="terms-error" role="alert">{tc(error)}</p>}
        <label className="check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /><span>{t('I have read the terms and agree to them')}</span></label>
        <div className="row"><button onClick={() => window.close()}>{t('Close Cinderpanda')}</button>
          <button className="primary" disabled={!read} onClick={() => { api('acceptTerms', { updated }).then(onDone).catch(fail); }}>{t('Accept Terms')}</button></div>
      </footer>
    </dialog>
  );
}
