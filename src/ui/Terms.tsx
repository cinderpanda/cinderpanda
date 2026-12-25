// The first thing a new user sees: the panda says hello, then reads the terms with them. The same window
// asks again when the terms change, and the settings show the same text.
import { ArrowLeft, ArrowRight, Check, ExternalLink, HardDrive, Scale, TriangleAlert, UserCheck } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { TERMS_SITE, type Terms, type TermsState } from '../shared/terms.ts';
import { api } from './bridge.ts';
import { PandaOnSwing } from './Companion.tsx';
import type { Pose } from './companion-state.ts';
import { language, LANGUAGES, setLanguage, t, tc, useLanguage } from './i18n/index.ts';
import type { Mood } from './Panda.tsx';

const day = (at: number | string) => new Date(typeof at === 'string' ? `${at}T12:00:00` : at).toLocaleDateString(language(), { dateStyle: 'long' });
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// What the maker still has to fill in stands in square brackets.
const marked = (text: string) => text.split(/(\[[^\]]+\])/).map((x, i) => (i % 2 ? <mark key={i}>{x}</mark> : <Fragment key={i}>{x}</Fragment>));

export function TermsText({ terms }: { terms: Terms }) {
  return <div className="terms">{terms.sections.map((s, i) => <section key={i}><h3 tabIndex={-1}>{i + 1}. {tc(s.title)}</h3>{s.text.map((x, j) => <p key={j}>{marked(tc(x))}</p>)}</section>)}</div>;
}

function FullTerms() {
  const [before, after] = t('You can read the complete Terms & Conditions, including licensing information and additional legal details, on our dedicated Terms page: {0}', '\n').split('\n');
  return (
    <p className="terms-link">{before}<a href={TERMS_SITE} target="_blank" rel="noreferrer" title={t('Opens in your web browser')}>{TERMS_SITE.replace('https://', '')}<ExternalLink size={14} aria-hidden="true" /><span className="unseen"> ({t('Opens in your web browser')})</span></a>{after}</p>
  );
}

// For the settings.
export function TermsPart() {
  const [state, setState] = useState<TermsState>();
  useEffect(() => { api('terms').then(setState).catch(() => {}); }, []);
  if (!state) return null;
  return (
    <>
      <h3>{t('Terms & Conditions')}</h3>
      <p className="hint">{t('Last updated: {0}.', day(state.terms.updated))} {state.accepted && t('You accepted them on {0}.', day(state.accepted.at))}</p>
      <FullTerms />
      <details className="terms-again"><summary>{t('Read the terms')}</summary><TermsText terms={state.terms} /></details>
    </>
  );
}

// Where the panda looks while it says hello: up in thought, around, and at the user.
const LOOKS: [side: string, mood: Mood, ms: number][] = [['up', 'thinking', 2600], ['left', 'waiting', 1900], ['right', 'searching', 2300], ['you', 'idle', 2800]];
function useLook(active: boolean) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!active || still()) return;
    const next = setTimeout(() => setAt((n) => (n + 1) % LOOKS.length), LOOKS[at]![2]);
    return () => clearTimeout(next);
  }, [active, at]);
  return LOOKS[at]!;
}

type Stage = 'hello' | 'terms' | 'declined' | 'accepted';
const POSES: Record<Stage, Pose> = { hello: 'thinking', terms: 'reading', declined: 'waiting', accepted: 'completed' };

export function AskTerms({ state, onDone }: { state: TermsState; onDone(s: TermsState): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage>(state.accepted ? 'terms' : 'hello');
  const [read, setRead] = useState(false);
  const [here, setHere] = useState(0);
  const [error, setError] = useState('');
  useLanguage();
  const [side, mood] = useLook(stage === 'hello');
  const show = () => { if (!ref.current?.open) ref.current?.showModal(); };
  useEffect(show, []);
  useEffect(() => { setHere(0); if (stage !== 'accepted') ref.current?.querySelector<HTMLElement>('h1')?.focus(); }, [stage]);
  const fail = (e: unknown) => { setStage('terms'); setError(e instanceof Error ? e.message : String(e)); };
  const choose = (id: string) => { const now = LANGUAGES.find(([x]) => x === id)![0]; setLanguage(now).then(() => api('saveSettings', { language: now })).catch(fail); };
  const accept = async () => {
    const done = await api('acceptTerms', { updated: state.terms.updated });
    setStage('accepted');
    if (!state.accepted && !still()) await new Promise((r) => setTimeout(r, 900)); // a short cheer before the app opens
    onDone(done);
  };
  const titles = () => [...body.current!.querySelectorAll<HTMLElement>('.terms h3')];
  const go = (i: number) => { const h = titles()[i]!; h.scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' }); h.focus({ preventScroll: true }); };
  const scrolled = () => {
    const el = body.current!;
    const top = el.getBoundingClientRect().top + 60;
    const end = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    setHere(end ? state.terms.sections.length - 1 : Math.max(0, titles().filter((h) => h.getBoundingClientRect().top <= top).length - 1));
  };
  const reading = stage === 'terms' || stage === 'accepted';
  return (
    <dialog ref={ref} className={`terms-dialog launch ${reading ? 'at-terms' : 'at-hello'}`} {...{ closedby: 'none' }} onCancel={(e) => e.preventDefault()} onClose={show} aria-labelledby="launch-title">
      <aside className="launch-side">
        <div className="launch-panda" data-look={stage === 'hello' ? side : undefined}><PandaOnSwing pose={POSES[stage]} {...(stage === 'hello' && { mood })} /></div>
        {reading && (
          <nav aria-label={t('Sections of the terms')}>
            {state.terms.sections.map((s, i) => <button key={i} className="quiet" aria-current={i === here ? 'location' : undefined} onClick={() => go(i)}><span>{i + 1}.</span>{tc(s.title)}</button>)}
          </nav>
        )}
      </aside>
      {stage === 'hello' && (
        <main className="launch-main">
          <div>
            <h1 id="launch-title" tabIndex={-1}>{t('Hi, I\'m Cinderpanda')}</h1>
            <p className="launch-lead">{t('I can answer questions, work on this PC, browse the web and build in Roblox Studio. Let\'s set me up together. It takes about two minutes, and you can change everything later.')}</p>
            <h2>{t('Which language do you prefer?')}</h2>
            <div className="languages" role="radiogroup" aria-label={t('Language')}>
              {LANGUAGES.map(([id, name]) => <button key={id} role="radio" lang={id} aria-checked={language() === id} onClick={() => choose(id)}>{name}</button>)}
            </div>
            {error && <p className="problem" role="alert">{tc(error)}</p>}
            <button className="primary launch-go" onClick={() => setStage('terms')}>{t('Continue')}<ArrowRight size={17} /></button>
          </div>
        </main>
      )}
      {reading && (
        <main className="terms-main">
          <div className="terms-body" ref={body} onScroll={scrolled} tabIndex={0} role="region" aria-labelledby="launch-title">
            <header>
              <div><h1 id="launch-title" tabIndex={-1}>{state.accepted ? t('The terms have changed') : t('Terms & Conditions')}</h1>
                <p className="hint">{t('Last updated: {0}.', day(state.terms.updated))}</p></div>
              <select value={language()} onChange={(e) => choose(e.target.value)} aria-label={t('Language')}>{LANGUAGES.map(([id, name]) => <option key={id} value={id} lang={id}>{name}</option>)}</select>
            </header>
            <p className="terms-intro">{state.accepted ? t('Please read and accept the new terms to go on.') : t('These are the rules for using Cinderpanda. Please read them, then accept or decline.')}</p>
            <section className="terms-points" aria-labelledby="terms-points">
              <h2 id="terms-points">{t('The main points')}</h2>
              <ul>
                <li><Scale size={18} />{t('Cinderpanda is free. You may use it for anything that is legal.')}</li>
                <li><UserCheck size={18} />{t('You are responsible for what you ask for and what you approve.')}</li>
                <li><HardDrive size={18} />{t('Your chats stay on this PC, unless you choose a cloud model or a website.')}</li>
                <li><TriangleAlert size={18} />{t('AI makes mistakes, and there is no guarantee. Keep your own backups.')}</li>
              </ul>
              <p className="hint">{t('This is only a summary. The full text counts.')}</p>
            </section>
            <FullTerms />
            <TermsText terms={state.terms} />
          </div>
          <footer>
            {error && <p className="terms-error" role="alert">{tc(error)}</p>}
            <label className="check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /><span>{t('I have read the terms and agree to them')}</span></label>
            <div className="row">
              <button onClick={() => setStage('declined')}>{t('Decline')}</button>
              <button className="primary" disabled={!read || stage === 'accepted'} title={read ? undefined : t('Tick the box to accept')} onClick={() => { accept().catch(fail); }}><Check size={17} />{t('Accept Terms')}</button>
            </div>
          </footer>
        </main>
      )}
      {stage === 'declined' && (
        <main className="launch-main">
          <div>
            <h1 id="launch-title" tabIndex={-1}>{t('You did not accept the terms')}</h1>
            <p className="launch-lead">{t('Cinderpanda only works after you accept them. Nothing on this PC was changed. You can go back and read them again, or close the app.')}</p>
            <div className="row">
              <button className="primary" onClick={() => setStage('terms')}><ArrowLeft size={17} />{t('Back to the terms')}</button>
              <button onClick={() => window.close()}>{t('Close Cinderpanda')}</button>
            </div>
          </div>
        </main>
      )}
    </dialog>
  );
}
