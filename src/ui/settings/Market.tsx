// The marketplace: reviewed skills to look at, install and remove. Everything a skill's author wrote
// is shown as plain text, so nothing in it can act or load anything.
import { BadgeCheck, Check, Download, ExternalLink, FileText, RotateCcw, Search, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { OPS, standing, type Permissions, type Standing } from '../../shared/permissions.ts';
import type { MarketInfo, SkillListing } from '../../shared/types.ts';
import { api } from '../bridge.ts';
import { language, m, t } from '../i18n/index.ts';
import { Switch } from './Switch.tsx';

const NOW: Record<Standing, string> = { alone: m('Runs by itself'), checked: m('Runs after a check'), asks: m('Asks first'), never: m('Never') };
const kb = (n: number) => `${Math.max(1, Math.round(n / 1000)).toLocaleString(language())} KB`;
const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(language(), { dateStyle: 'medium' });

interface Props { permissions: Permissions; onGuide(): void; onError(e: unknown): void }

export function Market({ permissions, onGuide, onError }: Props) {
  const [data, setData] = useState<MarketInfo>();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState('');
  const load = useCallback(() => { api('market').then(setData).catch((e) => { setData({ listings: [], left: 0 }); onError(e); }); }, [onError]);
  useEffect(load, [load]);
  if (!data) return <p className="loading">{t('Opening the marketplace')}</p>;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = data.listings.filter((s) => words.every((w) => `${s.name} ${s.description} ${s.developer}`.toLowerCase().includes(w)));
  const skill = shown.find((s) => s.name === picked) ?? shown[0];
  return (
    <div className="models market">
      <div className="models-top"><label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search skills')} /></label></div>
      <div className={`models-split${skill ? '' : ' alone'}`}>
        <div className="models-list">
          {shown.length > 0 && <h4>{t('Verified skills')}</h4>}
          {shown.map((s) => (
            <button key={s.name} className={`model-row${s === skill ? ' on' : ''}`} aria-current={s === skill || undefined} onClick={() => setPicked(s.name)}>
              <span className="model-name"><BadgeCheck size={16} aria-label={t('Verified')} />{s.name}</span>
              <small>{s.developer}</small>
              <span className="model-side">{s.state === 'new' ? '' : s.state === 'update' ? t('Update') : s.state === 'changed' ? <TriangleAlert size={14} aria-label={t('Changed')} /> : <Check size={14} aria-label={t('Installed')} />}</span>
            </button>
          ))}
          {!data.listings.length && <div className="market-empty"><p><b>{t('No skills here yet')}</b></p><p>{t('A skill appears here after a person has read and tested it. Until then you can make your own.')}</p><button onClick={onGuide}>{t('Create a skill')}</button></div>}
          {data.listings.length > 0 && !shown.length && <p className="none">{t('No skill matches that.')}</p>}
          {data.left > 0 && <p className="none" role="note">{t('Not shown: {0}. The files are not the ones that were reviewed.', data.left)}</p>}
        </div>
        {skill && <Details key={skill.name} skill={skill} permissions={permissions} onChange={setData} onLoad={load} onError={onError} />}
      </div>
      <footer className="runtimes"><p>{t('These skills come with Ember. Looking at them and installing them needs no internet.')}</p></footer>
    </div>
  );
}

interface DetailsProps { skill: SkillListing; permissions: Permissions; onChange(m: MarketInfo): void; onLoad(): void; onError(e: unknown): void }

function Details({ skill: s, permissions, onChange, onLoad, onError }: DetailsProps) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const act = (method: 'installSkill' | 'removeSkill') => { setBusy(true); setSure(false); api(method, { name: s.name }).then(onChange).catch(onError).finally(() => setBusy(false)); };
  const facts = [[m('Version'), s.version], [m('Developer'), s.developer], [m('Licence'), s.license], [m('Download'), t('{0}, already part of Ember', kb(s.size))], [m('Space on this PC'), kb(s.disk)]];
  return (
    <article className="model-details">
      {s.preview && <img className="market-picture" src={s.preview} alt={t('Preview of {0}', s.name)} />}
      <h3>{s.name}</h3>
      <p className="model-by">{t('by {0}', s.developer)}</p>
      <p className="verified"><BadgeCheck size={16} aria-hidden />{t('Verified by Ember: version {0}, on {1}', s.version, day(s.reviewedAt))}</p>
      <p>{s.description}</p>
      {s.state === 'update' && <p className="fit-line">{t('You have version {0}. Version {1} was reviewed too. After the update the skill is off until you switch it on again.', s.installedVersion ?? '', s.version)}</p>}
      {s.state === 'changed' && <p className="fit-line no">{t('The file on this PC was changed. It is no longer the version that was reviewed.')}</p>}
      <div className="model-actions">
        {s.state !== 'installed' && <button className="primary" disabled={busy} onClick={() => act('installSkill')}>{s.state === 'changed' ? <RotateCcw size={15} /> : <Download size={15} />}{s.state === 'new' ? t('Install') : s.state === 'update' ? t('Update') : t('Get the reviewed version')}</button>}
        {s.state !== 'new' && (sure
          ? <><button className="danger" disabled={busy} onClick={() => act('removeSkill')}>{t('Remove it')}</button><button className="quiet" onClick={() => setSure(false)}>{t('Keep it')}</button></>
          : <button className="quiet" disabled={busy} onClick={() => setSure(true)}><Trash2 size={15} />{t('Remove')}</button>)}
        {s.video && <a href={s.video} target="_blank" rel="noreferrer">{t('Watch the video')} <ExternalLink size={13} /></a>}
      </div>
      {s.state === 'new' ? <p className="hint">{t('Installing only copies the files. The skill stays off until you switch it on.')}</p>
        : <Switch label={t('Use this skill')} note={t('Off: no model gets to read it')} checked={s.on} onChange={(on) => { api('useOwnSkill', { name: s.name, on }).then(onLoad).catch(onError); }} />}

      <section className="safety here">
        <h4><ShieldCheck size={17} aria-hidden />{t('Security')}</h4>
        <ul>
          <li className="good"><Check size={14} aria-hidden />{t('These are exactly the files that were reviewed. Ember compares them each time.')}</li>
          <li className="good"><Check size={14} aria-hidden />{t('There is no program in it, only text for the AI and at most one picture.')}</li>
          {s.notes && <li className="note"><FileText size={14} aria-hidden /><span>{t('From the review:')} {s.notes}</span></li>}
          <li className="warn"><TriangleAlert size={14} aria-hidden />{t('Verified means that a person read and tested this version. It is no guarantee that the skill is safe or free of mistakes.')}</li>
        </ul>
      </section>

      <h4>{t('Permissions it uses')}</h4>
      {s.ops.length ? (
        <>
          <p className="hint">{t('A skill can\'t change your permissions. It uses these tools under the rules you set now:')}</p>
          <ul className="market-ops">{s.ops.map((op) => <li key={op}><span>{t(OPS[op].label)}</span><small>{t(NOW[standing(permissions, op)])}</small></li>)}</ul>
        </>
      ) : <p className="hint">{t('It brings no tools of its own. In a chat that already uses tools, its text can still influence how the AI uses them. Your permissions stay as they are.')}</p>}

      <dl>{facts.map(([k, v]) => <div key={k}><dt>{t(k!)}</dt><dd>{v}</dd></div>)}</dl>
      <details><summary>{t('What it says')}</summary><pre className="market-text">{s.text}</pre></details>
      <details><summary>{t('About this skill')}</summary><pre className="market-text">{s.readme}</pre></details>
    </article>
  );
}
