// What sets unverified skills apart: the banner, the warnings that need a tick, and the comparison.
// The core refuses to load or install one without that tick, whatever this page does.
import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MarketInfo, SkillListing } from '../../shared/types.ts';
import { api } from '../bridge.ts';
import { m, t, tc } from '../i18n/index.ts';

export function Unverified() {
  return (
    <section className="unverified-banner" role="note">
      <h4><TriangleAlert size={20} aria-hidden /><span>{t('UNVERIFIED')}</span> <span>{t('USE AT YOUR OWN RISK')}</span></h4>
      <ul>
        <li>{t('Cinderpanda has not verified this skill.')}</li>
        <li>{t('Its content did not go through the approval process.')}</li>
        <li>{t('Nobody has confirmed that it works or that it is safe.')}</li>
        <li>{t('It may put your system, your files or your data at risk.')}</li>
      </ul>
    </section>
  );
}

function Risk({ title, tick, action, ready = true, busy, children, onClose, onAccept }: { title: string; tick: string; action: string; ready?: boolean; busy?: boolean; children: ReactNode; onClose(): void; onAccept(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [sure, setSure] = useState(false);
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector<HTMLElement>('input:not([type=checkbox]), .end button')?.focus(); }, []); // never the button that goes on
  return (
    <dialog ref={ref} className="confirm risky critical" onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }} aria-labelledby="critical-title" aria-describedby="critical-text">
      <h2 id="critical-title"><TriangleAlert size={22} />{title}</h2>
      <form onSubmit={(e) => { e.preventDefault(); if (sure && ready && !busy) onAccept(); }}>
        {children}
        <label className="sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />{tick}</label>
        <div className="row end"><button type="button" onClick={onClose}>{t('Cancel')}</button><button className="danger" disabled={!sure || !ready || busy}>{busy ? t('Checking') : action}</button></div>
      </form>
    </dialog>
  );
}

export function AddDialog({ onClose, onAdded }: { onClose(): void; onAdded(m: MarketInfo, id: string): void }) {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<{ busy?: boolean; problems?: string[] }>({});
  const check = () => {
    setState({ busy: true });
    api('checkRepo', { url: url.trim(), accepted: true }).then((r) => { if (r.id) onAdded(r.market, r.id); else setState({ problems: r.problems }); }, (e) => setState({ problems: [e instanceof Error ? e.message : String(e)] }));
  };
  return (
    <Risk title={t('Warning: nobody has checked this skill')} tick={t('I understand that this skill is not verified and can do harm')} action={t('Load and check')} ready={!!url.trim()} busy={state.busy} onClose={onClose} onAccept={check}>
      <div id="critical-text" className="critical-text">
        <p><b>{t('A skill from GitHub may contain malicious code, hidden orders for the AI or security holes. Cinderpanda has not reviewed it.')}</b></p>
        <p>{t('Cinderpanda loads only its text files and one picture from github.com and looks whether they are complete. That is no check of its safety. Nothing is installed or run.')}</p>
      </div>
      <label className="market-link"><span>{t('Link to the repository on GitHub')}</span><input value={url} onChange={(e) => { setUrl(e.target.value); setState({}); }} placeholder="https://github.com/name/repository" spellCheck={false} autoComplete="off" /></label>
      {state.problems && <div className="market-problems" role="alert"><p>{t('This skill can\'t be listed:')}</p><ul>{state.problems.map((p) => <li key={p}>{tc(p)}</li>)}</ul></div>}
    </Risk>
  );
}

export function InstallDialog({ skill: s, onClose, onAccept }: { skill: SkillListing; onClose(): void; onAccept(): void }) {
  return (
    <Risk title={t('Install an unverified skill?')} tick={t('I have read what it says and accept the risk')} action={t('Install anyway')} onClose={onClose} onAccept={onAccept}>
      <div id="critical-text" className="critical-text">
        <p><b>{s.name} {s.version}</b><br />{s.source!.url}</p>
        <p>{t('Once you switch it on, its text steers the AI. It can try to misuse every tool and permission the AI has in a chat, for example to read, change or send your files.')}</p>
        <p>{t('Installing only copies the files. The skill stays off until you switch it on.')}</p>
      </div>
    </Risk>
  );
}

const ROWS: [string, string, string][] = [
  [m('Verified by Cinderpanda'), m('Yes'), m('No')],
  [m('Read and tested by a person'), m('Yes, every version'), m('No')],
  [m('How it gets here'), m('Through Cinderpanda\'s approval process'), m('Straight from a GitHub link')],
  [m('Listing'), m('Permanent'), m('Until you close Cinderpanda')],
  [m('What the page shows'), m('Date and result of the review'), m('A critical warning')],
  [m('Installing'), m('At once'), m('Only after you accept the risk')],
];
export function Compare({ folded }: { folded: boolean }) {
  const table = (
    <table className="market-compare">
      <thead><tr><td /><th scope="col">{t('Verified')}</th><th scope="col">{t('Not verified')}</th></tr></thead>
      <tbody>{ROWS.map(([name, yes, no]) => <tr key={name}><th scope="row">{t(name)}</th><td>{t(yes)}</td><td>{t(no)}</td></tr>)}</tbody>
    </table>
  );
  return folded ? <details className="market-more"><summary>{t('What is the difference?')}</summary>{table}</details> : <div className="market-more"><h4>{t('What is the difference?')}</h4>{table}</div>;
}
