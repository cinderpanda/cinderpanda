// The marketplace: skills, which are only text, and extensions, which are programs, in lists of their own
// with icon, name and price. A click opens one on a page that fills the
// settings window. The unverified ones from GitHub have a list of their own (Community.tsx). Everything a skill's author wrote is shown as plain
// text, so nothing in it can act or load anything.
import { BadgeCheck, BookOpenText, Check, Download, ExternalLink, FileText, FolderGit2, Globe, Puzzle, RotateCcw, Search, ShieldAlert, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EXTENSION_PAGE, VERIFIED_PAGE } from '../../shared/official.ts';
import { OPS, standing, type Permissions, type Standing } from '../../shared/permissions.ts';
import type { MarketInfo, Settings, SkillListing } from '../../shared/types.ts';
import { api, onEvent } from '../bridge.ts';
import { language, m, t } from '../i18n/index.ts';
import { AddDialog, Compare, InstallDialog, Unverified } from './Community.tsx';
import { UseExtension, UseSkill } from './UseSkill.tsx';
import { VoiceIcon, VoicePage } from './VoicePage.tsx';
import { VOICE } from '../../shared/voice.ts';

const NOW: Record<Standing, string> = { alone: m('Runs by itself'), checked: m('Runs after a check'), asks: m('Asks first'), never: m('Never') };
const kb = (n: number) => `${Math.max(1, Math.round(n / 1000)).toLocaleString(language())} KB`;
const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(language(), { dateStyle: 'medium' });

const nameOf = (s: SkillListing) => s.title ?? s.name;
// Next to the author, only for reviewed skills.
const Mark = ({ size }: { size: number }) => <span className="mark" role="img" aria-label={t('Verified')} title={t('Verified')}><BadgeCheck size={size} aria-hidden /></span>;

const Icon = ({ skill: s, size }: { skill: SkillListing; size: number }) => s.icon ? <img className="skill-icon" src={s.icon} width={size} height={size} alt="" /> : <span className="skill-icon none" style={{ width: size, height: size }}><Puzzle size={size / 2} aria-hidden /></span>;

const idOf = (s: SkillListing) => s.source?.id ?? s.name;

interface Props { settings: Settings; onSave(p: Partial<Settings>): void; first?: string; permissions: Permissions; onGuide(): void; onBack(back: (() => () => void) | undefined): void; onError(e: unknown): void } // onBack: how to leave the page of a skill, while one is open

export function Market({ settings, onSave, first, permissions, onGuide, onBack, onError }: Props) {
  const [data, setData] = useState<MarketInfo>();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(first ?? '');
  const [viewing, setViewing] = useState(!!first); // the picked one fills the page
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false); // the unverified ones
  const [programs, setPrograms] = useState(first === VOICE); // extensions instead of skills
  const show = (extensions: boolean) => { setPrograms(extensions); setOpen(false); setQuery(''); };
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => { api('market').then(setData).catch((e) => { setData({ listings: [], left: 0, waiting: 0, extensions: { listings: [], left: 0, waiting: 0 }, unverified: [], voice: { program: false, installed: [], disk: 0 }, updated: '' }); onError(e); }); }, [onError]);
  useEffect(() => { load(); return onEvent((e) => { if (e.type === 'market') load(); }); }, [load]);
  useEffect(() => { onBack(viewing ? () => () => setViewing(false) : undefined); return () => onBack(undefined); }, [viewing, onBack]);
  // Back in the list, the keyboard goes on where it was.
  const was = useRef(false);
  useEffect(() => { if (was.current && !viewing) list.current?.querySelector<HTMLElement>('[aria-current]')?.focus(); was.current = viewing; }, [viewing]);
  if (!data) return <p className="loading">{t('Opening the marketplace')}</p>;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const { listings, left, waiting } = programs ? data.extensions : data;
  const all = open ? data.unverified : listings;
  const shown = all.filter((s) => words.every((w) => `${s.name} ${nameOf(s)} ${s.category ? t(s.category) : ''} ${s.description} ${s.developer} ${s.source?.url ?? ''}`.toLowerCase().includes(w)));
  const skill = shown.find((s) => idOf(s) === picked) ?? shown[0];
  const seen = all.find((s) => idOf(s) === picked);
  if (viewing && programs && picked === VOICE) return <div className="market market-page"><VoicePage data={data} settings={settings} onChange={setData} onSave={onSave} onError={onError} /></div>;
  const talks = programs && words.every((w) => `${t('Voice input')} ${t('Talk instead of typing')} cinderpanda team`.toLowerCase().includes(w));
  if (viewing && seen) return <div className="market market-page"><Details key={picked} skill={seen} permissions={permissions} onChange={setData} onLoad={load} onError={onError} /></div>;
  return (
    <div className="models market">
      <div className="models-top">
        <div className="segments market-kinds" role="radiogroup" aria-label={t('What to show')}>
          <button role="radio" aria-checked={!programs} onClick={() => show(false)}><BookOpenText size={15} />{t('Skills')}</button>
          <button role="radio" aria-checked={programs} onClick={() => show(true)}><Puzzle size={15} />{t('Extensions')}</button>
        </div>
        <label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={programs ? t('Search extensions') : t('Search skills')} /></label>
        {!programs && <div className="chips" role="radiogroup" aria-label={t('Which skills')}>
          <button role="radio" aria-checked={!open} onClick={() => setOpen(false)}><BadgeCheck size={15} />{t('Verified')}</button>
          <button role="radio" aria-checked={open} onClick={() => setOpen(true)}><TriangleAlert size={15} />{t('Not verified')}</button>
        </div>}
      </div>
      <div className="models-list" ref={list}>
          {programs && <p className="hint">{t('A skill is text that teaches the AI. An extension is a small program that adds something new.')}</p>}
          {talks && <><h4>{t('Made by Cinderpanda')}</h4>
            <button className={`shop-row${picked === VOICE ? ' on' : ''}`} aria-current={picked === VOICE || undefined} onClick={() => { setPicked(VOICE); setViewing(true); }}>
              <VoiceIcon size={48} />
              <span className="shop-name"><b>{t('Voice input')}</b><span className="mark" role="img" aria-label={t('Official')} title={t('Official')}><BadgeCheck size={16} aria-hidden /></span></span>
              <span className="shop-price">{t('Free')}</span>
              <small>Cinderpanda Team. {t('Talk instead of typing')}</small>
              <span className="shop-side">{data.voice.installed.length > 0 && data.voice.program ? <><Check size={14} aria-hidden />{t('Installed')}</> : null}</span>
            </button></>}
          {shown.length > 0 && <h4>{open ? t('From the community, not verified') : programs ? t('Verified extensions') : t('Verified skills')}</h4>}
          {shown.map((s) => (
            <button key={idOf(s)} className={`shop-row${s === skill ? ' on' : ''}${s.source ? ' unverified' : ''}`} aria-current={s === skill || undefined} onClick={() => { setPicked(idOf(s)); setViewing(true); }}>
              <Icon skill={s} size={48} />
              <span className="shop-name"><b>{nameOf(s)}</b>{s.source ? <TriangleAlert size={16} aria-label={t('Not verified')} /> : <Mark size={16} />}</span>
              {!s.source && <span className="shop-price">{t('Free')}</span>}
              <small>{s.source ? s.source.url.replace(/^https:\/\/github\.com\//, '').replace(/\/tree\/[0-9a-f]{40}/, '') : <>{s.developer}. {t(s.description)}</>}</small>
              <span className="shop-side">{s.state === 'new' ? null : s.withdrawn ? <><TriangleAlert size={14} aria-hidden />{t('Taken off the list')}</> : s.state === 'update' ? <em>{t('Update')}</em> : s.state === 'changed' ? <><TriangleAlert size={14} aria-hidden />{t('Changed')}</> : <><Check size={14} aria-hidden />{t('Installed')}</>}</span>
            </button>
          ))}
          {programs && !all.length && !waiting && <div className="market-empty"><p><b>{t('No extensions by others yet')}</b></p><p>{t('An extension appears here after a person has read all of its code and tested it.')}</p><p><a href={EXTENSION_PAGE} target="_blank" rel="noreferrer">{t('How to make an extension')} <ExternalLink size={13} /></a></p></div>}
          {!programs && !open && !all.length && !waiting && <div className="market-empty"><p><b>{t('No skills here yet')}</b></p><p>{t('A skill appears here once it is on Cinderpanda\'s official list. Until then you can make your own.')}</p><button onClick={onGuide}>{t('Create a skill')}</button></div>}
          {open && !all.length && <div className="market-empty"><p><b>{t('No unverified skills loaded')}</b></p><p>{t('With a link to a GitHub repository you can load a skill that nobody has checked for Cinderpanda. Do that only if you trust its author.')}</p></div>}
          {all.length > 0 && !shown.length && <p className="none">{programs ? t('No extension matches that.') : t('No skill matches that.')}</p>}
          {!open && left > 0 && <p className="none" role="note">{t('Not shown: {0}. The files are not the ones that were reviewed.', left)}</p>}
          {!open && waiting > 0 && <p className="none" role="note">{t('Not loaded yet: {0}. That happens by itself as soon as GitHub can be reached.', waiting)}</p>}
          {open && <Compare folded={all.length > 0} />}
      </div>
      <footer className="runtimes">
        <p>{open ? t('Unverified skills stay in this list until you close Cinderpanda. Installed ones stay until you remove them.') : <>{data.checkedAt ? t('The official list on GitHub updates by itself. Last checked: {0}', new Date(data.checkedAt).toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'short' })) : t('This list came with Cinderpanda. A newer one is loaded as soon as GitHub can be reached.')} <a href={VERIFIED_PAGE} target="_blank" rel="noreferrer">{t('See the list')}</a></>}</p>
        {!programs && <button className="link market-add" onClick={() => setAdding(true)}><FolderGit2 size={14} />{t('Add from GitHub')}</button>}
      </footer>
      {adding && <AddDialog onClose={() => setAdding(false)} onAdded={(m, id) => { setData(m); setPicked(id); setViewing(true); setQuery(''); setPrograms(false); setOpen(true); setAdding(false); }} />}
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
  const program = s.kind === 'extension';
  const kind = program ? 'extension' as const : undefined;
  const online = !from && !!s.page; // its files are downloaded when it is installed
  const [done, setDone] = useState<number>(); // how much of the download is here
  useEffect(() => from ? undefined : onEvent((e) => { if (e.type === 'install' && e.name === s.name && e.kind === kind) { setDone(e.done); if (e.done === undefined) onLoad(); } }), [from, s.name, kind, onLoad]);
  const [ready, setReady] = useState(false); // downloaded and installed just now, which can be too quick to see
  const percent = done !== undefined && s.size ? Math.min(100, Math.floor(done / s.size * 100)) : undefined;
  const waits = busy || done !== undefined;
  const [picture, setPicture] = useState(!!s.previewLater); // the preview is on its way
  useEffect(() => { if (s.previewLater) void api('loadPreview', { name: s.name, kind }).then(onChange, () => {}).finally(() => setPicture(false)); }, []); // once per page, which works without it too
  const install = () => { if (from) setAsking(true); else { setReady(false); run(api(program ? 'installExtension' : 'installSkill', { name: s.name }).then((x) => { setReady(online); return x; })); } };
  const remove = () => { setReady(false); run(from ? api('removeUnverified', { id: from.id }) : api(program ? 'removeExtension' : 'removeSkill', { name: s.name })); };
  const facts = [[m('Version'), s.version], [m('Developer'), s.developer], [m('Category'), s.category && t(s.category)], [m('Price'), t('Free ($0.00)')], [m('Licence'), s.license], [m('Download'), !s.size ? undefined : from || online ? t('{0}, from GitHub', kb(s.size)) : t('{0}, already on this PC', kb(s.size))], [m('Space on this PC'), s.disk ? kb(s.disk) : undefined]].filter(([, v]) => v);
  return (
    <article className="model-details">
      {from && <Unverified />}
      <div className="skill-head">
        <Icon skill={s} size={84} />
        <div>
          <h3>{nameOf(s)}</h3>
          {s.developer && !s.withdrawn && <p className="model-by">{from ? t('by {0}, by their own account', s.developer) : <span className="by"><a href={`https://github.com/${s.github}`} target="_blank" rel="noreferrer">{t('by {0}', s.developer)}</a><Mark size={17} /></span>}</p>}
          {!from && !s.withdrawn && <p className="market-tags"><span className="price">{t('Free')}</span>{s.category && <span>{t(s.category)}</span>}<span>{t('Version {0}', s.version)}</span></p>}
        </div>
        <div className="model-actions">
          {s.state !== 'installed' && !s.withdrawn && from?.loaded !== false && <button className={from ? 'danger' : 'primary'} disabled={waits} onClick={install}>{s.state === 'changed' ? <RotateCcw size={15} /> : <Download size={15} />}{s.state === 'new' ? (from ? t('Install at your own risk') : t('Install')) : s.state === 'update' ? t('Update') : from ? t('Get this version again') : t('Get the reviewed version')}</button>}
          {s.state === 'new' && from && <button className="quiet" disabled={busy} onClick={remove}>{t('Take off the list')}</button>}
          {s.state !== 'new' && (sure
            ? <><button className="danger" disabled={waits} onClick={remove}>{t('Remove it')}</button><button className="quiet" onClick={() => setSure(false)}>{t('Keep it')}</button></>
            : <button className="quiet" disabled={waits} onClick={() => setSure(true)}><Trash2 size={15} />{t('Remove')}</button>)}
          {s.video && <a href={s.video} target="_blank" rel="noreferrer">{t('Watch the video')} <ExternalLink size={13} /></a>}
        </div>
      </div>
      {done !== undefined && <div className="bar market-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={t('Downloading from GitHub')}><span><i style={{ width: `${percent ?? 5}%` }} /></span><small>{t('Downloading from GitHub')}: {percent === undefined ? kb(done) : `${t('{0} of {1}', kb(done), kb(s.size))}, ${percent}%`}</small></div>}
      {ready && done === undefined && s.state === 'installed' && <div className="bar market-bar" role="status"><span><i style={{ width: '100%' }} /></span><small>{t('Downloaded from GitHub and checked: {0}', kb(s.size))}</small></div>}
      <div className="skill-intro">
        {!s.preview && picture && <div className="market-picture loading" aria-hidden />}
        {s.preview && <img className="market-picture" src={s.preview} alt={t('Preview of {0}', nameOf(s))} />}
        <div>
          {from ? <p className="market-source"><a href={from.url} target="_blank" rel="noreferrer">{from.url} <ExternalLink size={13} /></a><small>{t('Exactly this version: {0}', from.commit.slice(0, 10))}</small></p>
            : s.withdrawn ? <p className="fit-line no">{t('This extension was taken off the official list. It does not run any more, and you can remove it.')}</p>
            : <p className="verified"><BadgeCheck size={16} aria-hidden /><a href={VERIFIED_PAGE} target="_blank" rel="noreferrer">{t('Verified by Cinderpanda: version {0}, on {1}', s.version, day(s.reviewedAt!))}</a></p>}
          <p>{from ? s.description : t(s.description)}</p>
          {s.state === 'update' && <p className="fit-line">{from ? t('You have version {0}. This is version {1}. After the update the skill is off until you switch it on again.', s.installedVersion ?? '', s.version) : program ? t('You have version {0}. Version {1} was reviewed too. After the update the extension is off until you switch it on again.', s.installedVersion ?? '', s.version) : t('You have version {0}. Version {1} was reviewed too. After the update the skill is off until you switch it on again.', s.installedVersion ?? '', s.version)}</p>}
          {s.state === 'changed' && <p className="fit-line no">{from ? t('The file on this PC was changed after you installed it.') : t('The file on this PC was changed. It is no longer the version that was reviewed.')}</p>}
        </div>
      </div>
      {s.withdrawn ? null : program ? (s.state === 'new' ? <p className="hint">{online ? t('Installing downloads the files from GitHub. The extension does not run until you switch it on.') : t('Installing only copies the files. The extension does not run until you switch it on.')}</p> : s.state !== 'changed' && <UseExtension extension={s} onDone={onChange} onError={onError} />)
        : s.state === 'new' ? <p className="hint">{online ? t('Installing downloads the files from GitHub. The skill stays off until you switch it on.') : t('Installing only copies the files. The skill stays off until you switch it on.')}</p>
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
      ) : !s.withdrawn && <section className="safety here">
        <h4><ShieldCheck size={17} aria-hidden />{t('Security')}</h4>
        <ul>
          <li className="good"><Check size={14} aria-hidden />{t('These are exactly the files on Cinderpanda\'s official list. They are compared each time.')}</li>
          {program ? <>
            <li className="good"><Check size={14} aria-hidden />{t('It runs apart from Cinderpanda. It can\'t open your files or start other programs.')}</li>
            {s.sites?.length ? <li className="note"><Globe size={14} aria-hidden />{t('It can reach these sites: {0}', s.sites.join(', '))}</li> : <li className="good"><Check size={14} aria-hidden />{t('It can\'t use the internet.')}</li>}
            {s.storage && <li className="note"><FileText size={14} aria-hidden />{t('It can save files in a folder of its own.')}</li>}
            <li className="warn"><TriangleAlert size={14} aria-hidden />{t('It is a program. These limits stop mistakes, but they are no guarantee against a harmful one.')}</li>
          </> : <li className="good"><Check size={14} aria-hidden />{t('There is no program in it, only text for the AI and pictures.')}</li>}
          {s.notes && <li className="note"><FileText size={14} aria-hidden /><span>{t('From the review:')} {s.notes}</span></li>}
          <li className="warn"><TriangleAlert size={14} aria-hidden />{program ? t('Verified means that a person read and tested this version. It is no guarantee that the extension is safe or free of mistakes.') : t('Verified means that this version is on Cinderpanda\'s official list. It is no guarantee that the skill is safe or free of mistakes.')}</li>
        </ul>
      </section>}

      <h4>{program ? t('What it adds') : t('Permissions it uses')}</h4>
      {program ? <>
        <p className="hint">{t('An extension can\'t change your permissions. The AI can use these tools under the rules you set now:')}</p>
        <ul className="market-ops market-tools">{s.tools?.map((x) => {
          const now = standing(permissions, x.changes ? 'extension.act' : 'extension.look');
          return <li key={x.name}><span>{x.title}<small>{x.description}</small></span><small>{now === 'checked' && s.sites?.length ? t('Asks first in each chat') : t(NOW[now])}</small></li>;
        })}</ul>
      </> : s.ops.length ? (
        <>
          <p className="hint">{t('These tools are part of Cinderpanda. The skill is text that teaches the AI how to use them.')} {t('A skill can\'t change your permissions. It uses these tools under the rules you set now:')}</p>
          <ul className="market-ops">{s.ops.map((op) => <li key={op}><span>{t(OPS[op].label)}</span><small>{t(NOW[standing(permissions, op)])}</small></li>)}</ul>
        </>
      ) : <p className="hint">{t('It brings no tools of its own. In a chat that already uses tools, its text can still influence how the AI uses them. Your permissions stay as they are.')}</p>}

      <dl>{facts.map(([k, v]) => <div key={k}><dt>{t(k!)}</dt><dd>{v}</dd></div>)}</dl>
      {s.page && <p className="market-source"><a href={s.page} target="_blank" rel="noreferrer">{program ? t('Read its code on GitHub') : t('Its repository on GitHub')}</a></p>}
      {s.triggers.length > 0 && <details><summary>{t('Reacts to')} ({s.triggers.length})</summary><p className="market-text">{s.triggers.join(', ')}</p></details>}
      <details open={!!from}><summary>{program ? t('What it tells the AI') : t('What it says')}</summary><pre className="market-text">{s.text}</pre></details>
      <details><summary>{program ? t('About this extension') : t('About this skill')}</summary><pre className="market-text">{s.readme.replace(/^!\[.*\]\(.*\)\r?\n+/gm, '')}</pre></details>
    </article>
  );
}
