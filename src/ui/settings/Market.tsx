// The marketplace: a list of skills with icon, name and price. A click opens one on a page that fills the
// settings window. The unverified ones from GitHub have a list of their own (Community.tsx). Everything a skill's author wrote is shown as plain
// text, so nothing in it can act or load anything.
import { BadgeCheck, Check, Download, ExternalLink, FileText, FolderGit2, Puzzle, RotateCcw, Search, ShieldAlert, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { VERIFIED_PAGE } from '../../shared/official.ts';
import { OPS, standing, type Permissions, type Standing } from '../../shared/permissions.ts';
import type { MarketInfo, SkillListing } from '../../shared/types.ts';
import { api, onEvent } from '../bridge.ts';
import { language, m, t } from '../i18n/index.ts';
import { AddDialog, Compare, InstallDialog, Unverified } from './Community.tsx';
import { UseSkill } from './UseSkill.tsx';

const NOW: Record<Standing, string> = { alone: m('Runs by itself'), checked: m('Runs after a check'), asks: m('Asks first'), never: m('Never') };
const kb = (n: number) => `${Math.max(1, Math.round(n / 1000)).toLocaleString(language())} KB`;
const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(language(), { dateStyle: 'medium' });

const nameOf = (s: SkillListing) => s.title ?? s.name;
// Next to the author, only for reviewed skills.
const Mark = ({ size }: { size: number }) => <span className="mark" role="img" aria-label={t('Verified')} title={t('Verified')}><BadgeCheck size={size} aria-hidden /></span>;

const Icon = ({ skill: s, size }: { skill: SkillListing; size: number }) => s.icon ? <img className="skill-icon" src={s.icon} width={size} height={size} alt="" /> : <span className="skill-icon none" style={{ width: size, height: size }}><Puzzle size={size / 2} aria-hidden /></span>;

const idOf = (s: SkillListing) => s.source?.id ?? s.name;

interface Props { permissions: Permissions; onGuide(): void; onBack(back: (() => () => void) | undefined): void; onError(e: unknown): void } // onBack: how to leave the page of a skill, while one is open

export function Market({ permissions, onGuide, onBack, onError }: Props) {
  const [data, setData] = useState<MarketInfo>();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState('');
  const [viewing, setViewing] = useState(false); // the picked one fills the page
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false); // the unverified ones
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => { api('market').then(setData).catch((e) => { setData({ listings: [], left: 0, waiting: 0, unverified: [], updated: '' }); onError(e); }); }, [onError]);
  useEffect(() => { load(); return onEvent((e) => { if (e.type === 'market') load(); }); }, [load]);
  useEffect(() => { onBack(viewing ? () => () => setViewing(false) : undefined); return () => onBack(undefined); }, [viewing, onBack]);
  // Back in the list, the keyboard goes on where it was.
  const was = useRef(false);
  useEffect(() => { if (was.current && !viewing) list.current?.querySelector<HTMLElement>('[aria-current]')?.focus(); was.current = viewing; }, [viewing]);
  if (!data) return <p className="loading">{t('Opening the marketplace')}</p>;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = open ? data.unverified : data.listings;
  const shown = all.filter((s) => words.every((w) => `${s.name} ${nameOf(s)} ${s.category ? t(s.category) : ''} ${s.description} ${s.developer} ${s.source?.url ?? ''}`.toLowerCase().includes(w)));
  const skill = shown.find((s) => idOf(s) === picked) ?? shown[0];
  const seen = all.find((s) => idOf(s) === picked);
  if (viewing && seen) return <div className="market market-page"><Details key={picked} skill={seen} permissions={permissions} onChange={setData} onLoad={load} onError={onError} /></div>;
  return (
    <div className="models market">
      <div className="models-top">
        <label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search skills')} /></label>
        <div className="chips" role="radiogroup" aria-label={t('Which skills')}>
          <button role="radio" aria-checked={!open} onClick={() => setOpen(false)}><BadgeCheck size={15} />{t('Verified')}</button>
          <button role="radio" aria-checked={open} onClick={() => setOpen(true)}><TriangleAlert size={15} />{t('Not verified')}</button>
        </div>
      </div>
      <div className="models-list" ref={list}>
          {shown.length > 0 && <h4>{open ? t('From the community, not verified') : t('Verified skills')}</h4>}
          {shown.map((s) => (
            <button key={idOf(s)} className={`shop-row${s === skill ? ' on' : ''}${s.source ? ' unverified' : ''}`} aria-current={s === skill || undefined} onClick={() => { setPicked(idOf(s)); setViewing(true); }}>
              <Icon skill={s} size={48} />
              <span className="shop-name"><b>{nameOf(s)}</b>{s.source ? <TriangleAlert size={16} aria-label={t('Not verified')} /> : <Mark size={16} />}</span>
              {!s.source && <span className="shop-price">{t('Free')}</span>}
              <small>{s.source ? s.source.url.replace(/^https:\/\/github\.com\//, '').replace(/\/tree\/[0-9a-f]{40}/, '') : <>{s.developer}. {t(s.description)}</>}</small>
              <span className="shop-side">{s.state === 'new' ? null : s.state === 'update' ? <em>{t('Update')}</em> : s.state === 'changed' ? <><TriangleAlert size={14} aria-hidden />{t('Changed')}</> : <><Check size={14} aria-hidden />{t('Installed')}</>}</span>
            </button>
          ))}
          {!open && !all.length && !data.waiting && <div className="market-empty"><p><b>{t('No skills here yet')}</b></p><p>{t('A skill appears here after a person has read and tested it. Until then you can make your own.')}</p><button onClick={onGuide}>{t('Create a skill')}</button></div>}
          {open && !all.length && <div className="market-empty"><p><b>{t('No unverified skills loaded')}</b></p><p>{t('With a link to a GitHub repository you can load a skill that nobody has checked for Cinderpanda. Do that only if you trust its author.')}</p></div>}
          {all.length > 0 && !shown.length && <p className="none">{t('No skill matches that.')}</p>}
          {!open && data.left > 0 && <p className="none" role="note">{t('Not shown: {0}. The files are not the ones that were reviewed.', data.left)}</p>}
          {!open && data.waiting > 0 && <p className="none" role="note">{t('Not loaded yet: {0}. That happens by itself as soon as GitHub can be reached.', data.waiting)}</p>}
          {open && <Compare folded={all.length > 0} />}
      </div>
      <footer className="runtimes">
        <p>{open ? t('Unverified skills stay in this list until you close Cinderpanda. Installed ones stay until you remove them.') : <>{data.checkedAt ? t('The official list on GitHub updates by itself. Last checked: {0}', new Date(data.checkedAt).toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'short' })) : t('This list came with Cinderpanda. A newer one is loaded as soon as GitHub can be reached.')} <a href={VERIFIED_PAGE} target="_blank" rel="noreferrer">{t('See the list')}</a></>}</p>
        <button className="link market-add" onClick={() => setAdding(true)}><FolderGit2 size={14} />{t('Add from GitHub')}</button>
      </footer>
      {adding && <AddDialog onClose={() => setAdding(false)} onAdded={(m, id) => { setData(m); setPicked(id); setViewing(true); setQuery(''); setOpen(true); setAdding(false); }} />}
    </div>
  );
}

interface DetailsProps { skill: SkillListing; permissions: Permissions; onChange(m: MarketInfo): void; onLoad(): void; onError(e: unknown): void }

function Details({ skill: s, permissions, onChange, onLoad, onError }: DetailsProps) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const run = (work: Promise<MarketInfo>) => { setBusy(true); setSure(false); work.then(onChange).catch(onError).finally(() => setBusy(false)); };
  const from = s.source;
  const install = () => { if (from) setAsking(true); else run(api('installSkill', { name: s.name })); };
  const remove = () => run(from ? api('removeUnverified', { id: from.id }) : api('removeSkill', { name: s.name }));
  const facts = [[m('Version'), s.version], [m('Developer'), s.developer], [m('Category'), s.category && t(s.category)], [m('Price'), t('Free ($0.00)')], [m('Licence'), s.license], [m('Download'), from ? t('{0}, from GitHub', kb(s.size)) : t('{0}, already on this PC', kb(s.size))], [m('Space on this PC'), kb(s.disk)]].filter(([, v]) => v);
  return (
    <article className="model-details">
      {from && <Unverified />}
      <div className="skill-head">
        <Icon skill={s} size={84} />
        <div>
          <h3>{nameOf(s)}</h3>
          {s.developer && <p className="model-by">{from ? t('by {0}, by their own account', s.developer) : <span className="by"><a href={`https://github.com/${s.github}`} target="_blank" rel="noreferrer">{t('by {0}', s.developer)}</a><Mark size={17} /></span>}</p>}
          {!from && <p className="market-tags"><span className="price">{t('Free')}</span>{s.category && <span>{t(s.category)}</span>}<span>{t('Version {0}', s.version)}</span></p>}
        </div>
        <div className="model-actions">
          {s.state !== 'installed' && from?.loaded !== false && <button className={from ? 'danger' : 'primary'} disabled={busy} onClick={install}>{s.state === 'changed' ? <RotateCcw size={15} /> : <Download size={15} />}{s.state === 'new' ? (from ? t('Install at your own risk') : t('Install')) : s.state === 'update' ? t('Update') : from ? t('Get this version again') : t('Get the reviewed version')}</button>}
          {s.state === 'new' && from && <button className="quiet" disabled={busy} onClick={remove}>{t('Take off the list')}</button>}
          {s.state !== 'new' && (sure
            ? <><button className="danger" disabled={busy} onClick={remove}>{t('Remove it')}</button><button className="quiet" onClick={() => setSure(false)}>{t('Keep it')}</button></>
            : <button className="quiet" disabled={busy} onClick={() => setSure(true)}><Trash2 size={15} />{t('Remove')}</button>)}
          {s.video && <a href={s.video} target="_blank" rel="noreferrer">{t('Watch the video')} <ExternalLink size={13} /></a>}
        </div>
      </div>
      <div className="skill-intro">
        {s.preview && <img className="market-picture" src={s.preview} alt={t('Preview of {0}', nameOf(s))} />}
        <div>
          {from ? <p className="market-source"><a href={from.url} target="_blank" rel="noreferrer">{from.url} <ExternalLink size={13} /></a><small>{t('Exactly this version: {0}', from.commit.slice(0, 10))}</small></p>
            : <p className="verified"><BadgeCheck size={16} aria-hidden /><a href={VERIFIED_PAGE} target="_blank" rel="noreferrer">{t('Verified by Cinderpanda: version {0}, on {1}', s.version, day(s.reviewedAt!))}</a></p>}
          <p>{from ? s.description : t(s.description)}</p>
          {s.state === 'update' && <p className="fit-line">{from ? t('You have version {0}. This is version {1}. After the update the skill is off until you switch it on again.', s.installedVersion ?? '', s.version) : t('You have version {0}. Version {1} was reviewed too. After the update the skill is off until you switch it on again.', s.installedVersion ?? '', s.version)}</p>}
          {s.state === 'changed' && <p className="fit-line no">{from ? t('The file on this PC was changed after you installed it.') : t('The file on this PC was changed. It is no longer the version that was reviewed.')}</p>}
        </div>
      </div>
      {s.state === 'new' ? <p className="hint">{t('Installing only copies the files. The skill stays off until you switch it on.')}</p>
        : <UseSkill skill={s} note={t('Off: no model gets to read it')} onDone={onLoad} onError={onError} />}

      {asking && <InstallDialog skill={s} onClose={() => setAsking(false)} onAccept={() => { setAsking(false); run(api('installUnverified', { id: from!.id, accepted: true })); }} />}

      {from ? (
        <section className="safety">
          <h4><ShieldAlert size={17} aria-hidden />{t('Security')}</h4>
          <ul>
            <li className="warn"><TriangleAlert size={14} aria-hidden />{t('Cinderpanda only looked whether the files are complete and well formed. That says nothing about whether the skill is safe.')}</li>
            <li className="warn"><TriangleAlert size={14} aria-hidden />{t('Read all of "What it says" below before you install it. It can contain orders for the AI that you would not want.')}</li>
            {from.others > 0 && <li className="note"><FileText size={14} aria-hidden />{t('Files in the repository that Cinderpanda did not load: {0}', from.others)}</li>}
          </ul>
        </section>
      ) : <section className="safety here">
        <h4><ShieldCheck size={17} aria-hidden />{t('Security')}</h4>
        <ul>
          <li className="good"><Check size={14} aria-hidden />{t('These are exactly the files that were reviewed. Cinderpanda compares them each time.')}</li>
          <li className="good"><Check size={14} aria-hidden />{t('There is no program in it, only text for the AI and pictures.')}</li>
          {s.notes && <li className="note"><FileText size={14} aria-hidden /><span>{t('From the review:')} {s.notes}</span></li>}
          <li className="warn"><TriangleAlert size={14} aria-hidden />{t('Verified means that a person read and tested this version. It is no guarantee that the skill is safe or free of mistakes.')}</li>
        </ul>
      </section>}

      <h4>{t('Permissions it uses')}</h4>
      {s.ops.length ? (
        <>
          <p className="hint">{t('A skill can\'t change your permissions. It uses these tools under the rules you set now:')}</p>
          <ul className="market-ops">{s.ops.map((op) => <li key={op}><span>{t(OPS[op].label)}</span><small>{t(NOW[standing(permissions, op)])}</small></li>)}</ul>
        </>
      ) : <p className="hint">{t('It brings no tools of its own. In a chat that already uses tools, its text can still influence how the AI uses them. Your permissions stay as they are.')}</p>}

      <dl>{facts.map(([k, v]) => <div key={k}><dt>{t(k!)}</dt><dd>{v}</dd></div>)}</dl>
      {s.page && <p className="market-source"><a href={s.page} target="_blank" rel="noreferrer">{t('Its repository on GitHub')}</a></p>}
      {s.triggers.length > 0 && <details><summary>{t('Reacts to')} ({s.triggers.length})</summary><p className="market-text">{s.triggers.join(', ')}</p></details>}
      <details open={!!from}><summary>{t('What it says')}</summary><pre className="market-text">{s.text}</pre></details>
      <details><summary>{t('About this skill')}</summary><pre className="market-text">{s.readme.replace(/^!\[.*\]\(.*\)\r?\n+/gm, '')}</pre></details>
    </article>
  );
}
