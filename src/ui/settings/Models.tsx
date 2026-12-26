import { m, t, tc } from '../i18n/index.ts';
import { Brain, Check, Download, ExternalLink, Eye, KeyRound, Lock, Search, Trash2, Wrench, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Category, Download as Progress, ModelCard, ModelFound, ModelLibrary, PromptMode, Settings, Target } from '../../shared/types.ts';
import { cloudForSite } from '../../shared/cloud.ts';
import { WEBSITE } from '../../shared/website.ts';
import { api, onEvent } from '../bridge.ts';
import { Locked } from '../Locked.tsx';
import { brandOf, Logo } from '../Logo.tsx';
import { priceText, same } from '../ModelMenu.tsx';
import { SafetyBox } from '../Safety.tsx';
import { Segments } from './Looks.tsx';

const FILTERS: [Category | 'all', string][] = [
  ['all', m('All')], ['local', m('Local')], ['cloud', m('Cloud')], ['coding', m('Coding')], ['reasoning', m('Reasoning')], ['general', m('General')], ['fast', m('Fast')], ['lightweight', m('Lightweight')], ['experimental', m('Experimental')],
];
const FIT = { good: m('Runs well'), tight: m('Tight fit'), slow: m('Slow here'), no: m('Too big') };
export const gb = (n?: number) => (n ? `${n < 10 ? n.toFixed(1) : Math.round(n)} GB` : '');
export const marketed = (n: number) => `${Math.round((n * 1e9) / 2 ** 30)} GB`; // how cards and memory are sold
const logoOf = (c: ModelCard) => (c.provider === WEBSITE ? `site:${c.model}` : c.provider === 'relay' ? { chatgpt: 'openai' }[c.model] ?? c.model : brandOf(c.model));
const idOf = (c: ModelCard) => `${c.provider}/${c.model}`;

const PROMPTS: Record<PromptMode, [string, string]> = {
  full: [m('Persona + Skills'), m('Cinderpanda\'s persona, your instructions, what Cinderpanda remembers and your skills. Best for most models.')],
  skills: [m('Skills Only'), m('Only the skills that are switched on. Cinderpanda\'s persona, your instructions and what Cinderpanda remembers are not sent.')],
  none: [m('No Prompt'), m('No instructions at all. Without skills the model can\'t use the browser or Roblox Studio. Useful for local models.')],
};

interface Props { settings: Settings; onSave(p: Partial<Settings>): void; current: Target; running: boolean; onUse(t: Target): void; onSwitch(t: Target): void; onKeys(site?: string): void; onWebsite(id: string): void; onError(e: unknown): void }

export function Models({ settings, onSave, current, running, onUse, onSwitch, onKeys, onWebsite, onError }: Props) {
  const [lib, setLib] = useState<ModelLibrary>();
  const [downloads, setDownloads] = useState<Record<string, Progress>>({});
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Category | 'all'>('all');
  const [big, setBig] = useState(false);
  const [picked, setPicked] = useState(`${current.provider}/${current.model}`);
  const load = useCallback(() => {
    api('library').then((l) => { setLib(l); setDownloads((d) => ({ ...d, ...Object.fromEntries(l.downloads.map((x) => [x.model, x])) })); }).catch(onError);
  }, [onError]);
  useEffect(() => {
    load();
    addEventListener('focus', load); // someone may have just started Ollama
    const off = onEvent((e) => {
      if (e.type === 'models') load();
      if (e.type === 'download') {
        setDownloads((d) => { const next = { ...d }; if (e.done && !e.download.error) delete next[e.download.model]; else next[e.download.model] = e.download; return next; });
      }
    });
    return () => { off(); removeEventListener('focus', load); };
  }, [load]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (lib?.cards ?? []).filter((c) => (filter === 'all' || c.categories.includes(filter)) && (big || c.ready || c.lock || c.fit?.level !== 'no')
      && words.every((w) => `${c.label} ${c.model} ${c.maker} ${c.runtime} ${c.categories.join(' ')}`.toLowerCase().includes(w)));
  }, [lib, query, filter, big]);
  if (!lib) return <p className="loading">{t('Looking for models')}</p>;

  const groups = ([
    [m('Ready on this PC'), shown.filter((c) => c.ready && c.categories.includes('local'))],
    [m('With your API keys'), shown.filter((c) => c.categories.includes('cloud') && c.provider !== 'relay' && c.provider !== WEBSITE)],
    [m('Your websites'), shown.filter((c) => c.provider === WEBSITE)],
    [m('Through websites'), shown.filter((c) => c.provider === 'relay')],
    [m('Download to this PC'), shown.filter((c) => !c.ready && !c.lock && c.provider !== WEBSITE)],
  ] as const).filter(([, l]) => l.length);
  const card = shown.find((c) => idOf(c) === picked) ?? groups[0]?.[1][0];
  const hidden = lib.cards.filter((c) => !c.ready && c.fit?.level === 'no').length;
  const { gpu, vramGb, ramGb } = lib.hardware;

  return (
    <div className="models">
      <div className="models-top">
        <label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search models')} /></label>
        <div className="chips" role="radiogroup" aria-label={t('Category')}>{FILTERS.map(([id, name]) => <button key={id} role="radio" aria-checked={filter === id} onClick={() => setFilter(id)}>{t(name)}</button>)}</div>
      </div>
      <div className="models-split">
        <div className="models-list">
          {groups.map(([name, list]) => (
            <section key={name}>
              <h4>{t(name)}</h4>
              {list.map((c) => {
                const d = downloads[c.model];
                return (
                  <button key={idOf(c)} className={`model-row${c === card ? ' on' : ''}`} aria-current={c === card || undefined} onClick={() => setPicked(idOf(c))}>
                    <span className="model-name"><Logo brand={logoOf(c)} size={16} />{c.label}{same(c, current) && <Check size={14} aria-label={t('In use')} />}</span>
                    <small>{c.maker || c.runtime}</small>
                    <span className="model-side">{c.lock ? <Lock size={14} aria-label={t('locked')} /> : d && !d.error ? `${Math.floor(d.percent ?? 0)}%` : c.fit && !c.ready ? <em className={`fit ${c.fit.level}`}>{t(FIT[c.fit.level])}</em> : c.price || c.free ? priceText(c) : gb(c.sizeGb)}</span>
                  </button>
                );
              })}
            </section>
          ))}
          {!groups.length && <p className="none">{t('No model matches that.')}</p>}
          {hidden > 0 && <label className="tick"><input type="checkbox" checked={big} onChange={(e) => setBig(e.target.checked)} />{t('Show {0} models too big for this PC', hidden)}</label>}
          <AddByName onAdd={(model) => { api('download', { model }).catch(onError); }} downloads={downloads} known={lib.cards} />
        </div>
        {card && <Details key={idOf(card)} card={card} progress={downloads[card.model]} inUse={same(card, current)} running={running} onUse={() => onUse({ provider: card.provider, model: card.model })} onSwitch={() => onSwitch({ provider: card.provider, model: card.model })} onKeys={onKeys} onWebsite={onWebsite} onError={onError}
          clear={() => setDownloads(({ [card.model]: _, ...rest }) => rest)} />}
      </div>
      <div>
        <div className="field prompt-mode"><span>{t('System prompt')}<small aria-live="polite">{t(PROMPTS[settings.systemPrompt][1])} {settings.systemPrompt === 'none' && current.provider === 'relay' && `${t('Websites still get the rules for tools and replies.')} `}{t('Counts from the next message. Your permissions always apply.')}</small></span>
          <Segments label={t('System prompt')} value={settings.systemPrompt} options={(Object.keys(PROMPTS) as PromptMode[]).map((id) => [id, t(PROMPTS[id][0])] as const)} onChange={(systemPrompt) => onSave({ systemPrompt })} /></div>
        <footer className="runtimes">
          <p>{gpu ? t('{0} with {1}', gpu, marketed(vramGb)) : t('No separate graphics card found')}, {t('{0} of memory', marketed(ramGb))}</p>
          <ul>{lib.runtimes.filter((r) => r.kind === 'local').map((r) => (
            <li key={r.id}><i className={r.ready ? 'on' : ''} /><b>{r.label}</b><span>{tc(r.detail)}{!r.ready && r.help && `. ${tc(r.help.text)}`}</span>{!r.ready && r.help?.url && <a href={r.help.url} target="_blank" rel="noreferrer" aria-label={t('{0} website', r.label)}><ExternalLink size={13} /></a>}</li>
          ))}</ul>
        </footer>
      </div>
    </div>
  );
}

interface DetailsProps { card: ModelCard; progress?: Progress; inUse: boolean; running: boolean; onUse(): void; onSwitch(): void; onKeys(site?: string): void; onWebsite(id: string): void; onError(e: unknown): void; clear(): void }

function Details({ card: c, progress, inUse, running, onUse, onSwitch, onKeys, onWebsite, onError, clear }: DetailsProps) {
  const [sure, setSure] = useState(false);
  const facts = [[m('Parameters'), c.params], [m('Compression'), c.quant], [m('Download'), gb(c.sizeGb)], [m('Memory in use'), c.fit && t('about {0}', gb(c.fit.needsGb))], [m('Takes in at once'), c.context && t('{0}K tokens', Math.round(c.context / 1000))], [m('Runs with'), c.runtime], [m('Price per million tokens'), priceText(c)]].filter(([, v]) => v);
  const start = () => { clear(); api('download', { model: c.model }).catch(onError); };
  const busy = progress && !progress.error;
  return (
    <article className="model-details">
      <h3 className="with-logo"><Logo brand={logoOf(c)} size={24} />{c.label}</h3>
      <p className="model-by">{[c.maker, c.provider === 'relay' || c.provider === WEBSITE ? t('through its website') : c.model].filter(Boolean).join(', ')}</p>
      <ul className="caps">
        <li className={c.caps.tools ? '' : 'no'}><Wrench size={14} />{c.caps.tools ? t('Uses tools') : t('No tools')}</li>
        {c.caps.thinking && <li><Brain size={14} />{t('Can think first')}</li>}
        {c.caps.vision && <li title={t('Pictures you attach and browser screenshots go to this model')}><Eye size={14} />{t('Sees pictures')}</li>}
      </ul>
      {c.lock && <Locked target={{ provider: c.provider, model: c.model }} lock={c.lock} onKeys={() => onKeys()} />}
      {c.fit && <p className={`fit-line ${c.fit.level}`}>{tc(c.fit.text)}.</p>}
      <SafetyBox safety={c.safety} />
      <h4>{t('Good at')}</h4><p>{tc(c.strengths)}</p>
      <h4>{t('Keep in mind')}</h4><p>{tc(c.limits)}</p>
      {c.provider === 'ollama' && <p className="tested">{c.tested ? tc(c.tested) : t('Not tested with Cinderpanda yet.')}</p>}
      {facts.length > 1 && <dl>{facts.map(([k, v]) => <div key={k as string}><dt>{t(k as string)}</dt><dd>{v}</dd></div>)}</dl>}
      <div className="model-actions">
        {c.provider === 'relay' && cloudForSite(c.model) && <button className="primary" onClick={() => onKeys(c.model)}><KeyRound size={15} />{t('Set up with an API key')}</button>}
        {c.ready && <button className={c.provider === 'relay' ? '' : 'primary'} disabled={inUse} onClick={onUse}>{inUse ? t('In use') : c.provider === 'relay' ? t('Use by hand: paste and copy') : running ? t('Use for the next message') : t('Use this model')}</button>}
        {c.ready && running && !inUse && <button onClick={onSwitch} title={t('The new model takes over where the current one is')}>{t('Switch the running task')}</button>}
        {c.downloadable && !busy && <button className={c.fit?.level === 'no' ? '' : 'primary'} onClick={start}><Download size={15} />{t('Download {0}', gb(c.sizeGb))}</button>}
        {c.provider === WEBSITE && <button className={c.ready ? '' : 'primary'} onClick={() => onWebsite(c.model)}>{t('Open its settings')}</button>}
        {!c.ready && !c.lock && !c.downloadable && c.provider !== WEBSITE && <p>{t('Install Ollama first. It\'s the program that runs this model.')}</p>}
        {busy && <><Bar progress={progress} /><button className="icon" onClick={() => { api('cancelDownload', { model: c.model }).catch(onError); }} aria-label={t('Stop the download')} title={t('Stop. You can continue later')}><X size={16} /></button></>}
        {c.ready && c.provider === 'ollama' && (sure
          ? <><button className="danger" onClick={() => { api('deleteModel', { model: c.model }).catch(onError); }}>{t('Delete {0}', gb(c.sizeGb))}</button><button className="quiet" onClick={() => setSure(false)}>{t('Keep it')}</button></>
          : <button className="quiet" disabled={inUse} onClick={() => setSure(true)}><Trash2 size={15} />{t('Delete from this PC')}</button>)}
      </div>
      {progress?.error && <p className="problem" role="alert">{tc(progress.error)}</p>}
    </article>
  );
}

export function Bar({ progress: p }: { progress: Progress }) {
  return <div className="bar" role="progressbar" aria-valuenow={Math.round(p.percent ?? 0)} aria-valuemin={0} aria-valuemax={100} aria-label={t('Download')}><span><i style={{ width: `${p.percent ?? 2}%` }} /></span><small>{tc(p.status)}{p.percent !== undefined && ` ${Math.floor(p.percent)}%`}</small></div>;
}

// Anything else in Ollama's library. Its size and where it comes from are shown before anything is downloaded.
function AddByName({ onAdd, downloads, known }: { onAdd(m: string): void; downloads: Record<string, Progress>; known: ModelCard[] }) {
  const [name, setName] = useState('');
  const [found, setFound] = useState<ModelFound>();
  const [state, setState] = useState<{ busy?: boolean; problem?: string }>({});
  const others = Object.values(downloads).filter((d) => !known.some((c) => c.model === d.model));
  const look = () => {
    if (!name.trim() || state.busy) return;
    setFound(undefined); setState({ busy: true });
    api('lookUpModel', { model: name.trim() }).then((f) => { setFound(f); setState({}); }, (e) => setState({ problem: String((e as Error).message) }));
  };
  return (
    <form className="add-model" onSubmit={(e) => { e.preventDefault(); look(); }}>
      <label htmlFor="add-model">{t('Another model from {0}', '').trim()} <a href="https://ollama.com/search" target="_blank" rel="noreferrer">ollama.com</a></label>
      <div className="row"><input id="add-model" value={name} onChange={(e) => { setName(e.target.value); setFound(undefined); setState({}); }} placeholder="name:size" spellCheck={false} /><button disabled={!name.trim() || state.busy}>{state.busy ? t('Checking') : t('Check it')}</button></div>
      {state.problem && <p className="problem" role="alert">{tc(state.problem)}</p>}
      {found && (
        <div className="notice"><p><b>{found.model}</b></p><SafetyBox safety={found.safety} />
          <div className="row"><button type="button" className="primary" onClick={() => { onAdd(found.model); setName(''); setFound(undefined); }}><Download size={15} />{t('Download {0}', gb(found.sizeGb))}</button><button type="button" className="quiet" onClick={() => setFound(undefined)}>{t('Not now')}</button></div></div>
      )}
      {others.map((d) => <div key={d.model} className="other-download"><b>{d.model}</b>{d.error ? <p className="problem">{tc(d.error)}</p> : <Bar progress={d} />}</div>)}
    </form>
  );
}
