import { Brain, Check, Download, ExternalLink, Eye, Search, Trash2, Wrench, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Category, Download as Progress, ModelCard, ModelLibrary, Target } from '../../shared/types.ts';
import { api, onEvent } from '../bridge.ts';
import { same } from '../ModelMenu.tsx';

const FILTERS: [Category | 'all', string][] = [
  ['all', 'All'], ['local', 'Local'], ['cloud', 'Cloud'], ['coding', 'Coding'], ['reasoning', 'Reasoning'], ['general', 'General'], ['fast', 'Fast'], ['lightweight', 'Lightweight'], ['experimental', 'Experimental'],
];
const FIT = { good: 'Runs well', tight: 'Tight fit', slow: 'Slow here', no: 'Too big' };
const gb = (n?: number) => (n ? `${n < 10 ? n.toFixed(1) : Math.round(n)} GB` : '');
const marketed = (n: number) => `${Math.round((n * 1e9) / 2 ** 30)} GB`; // how cards and memory are sold
const idOf = (c: ModelCard) => `${c.provider}/${c.model}`;

interface Props { current: Target; running: boolean; onUse(t: Target): void; onSwitch(t: Target): void; onError(e: unknown): void }

export function Models({ current, running, onUse, onSwitch, onError }: Props) {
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
    return (lib?.cards ?? []).filter((c) => (filter === 'all' || c.categories.includes(filter)) && (big || c.ready || c.fit?.level !== 'no')
      && words.every((w) => `${c.label} ${c.model} ${c.maker} ${c.runtime} ${c.categories.join(' ')}`.toLowerCase().includes(w)));
  }, [lib, query, filter, big]);
  if (!lib) return <p className="loading">Looking for models</p>;

  const groups = ([
    ['Ready on this PC', shown.filter((c) => c.ready && c.categories.includes('local'))],
    ['Through websites', shown.filter((c) => c.categories.includes('cloud'))],
    ['Download to this PC', shown.filter((c) => !c.ready)],
  ] as const).filter(([, l]) => l.length);
  const card = shown.find((c) => idOf(c) === picked) ?? groups[0]?.[1][0];
  const hidden = lib.cards.filter((c) => !c.ready && c.fit?.level === 'no').length;
  const { gpu, vramGb, ramGb } = lib.hardware;

  return (
    <div className="models">
      <div className="models-top">
        <label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search models" /></label>
        <div className="chips" role="radiogroup" aria-label="Category">{FILTERS.map(([id, name]) => <button key={id} role="radio" aria-checked={filter === id} onClick={() => setFilter(id)}>{name}</button>)}</div>
      </div>
      <div className="models-split">
        <div className="models-list">
          {groups.map(([name, list]) => (
            <section key={name}>
              <h4>{name}</h4>
              {list.map((c) => {
                const d = downloads[c.model];
                return (
                  <button key={idOf(c)} className={`model-row${c === card ? ' on' : ''}`} aria-current={c === card || undefined} onClick={() => setPicked(idOf(c))}>
                    <span className="model-name">{c.label}{same(c, current) && <Check size={14} aria-label="In use" />}</span>
                    <small>{c.maker || c.runtime}</small>
                    <span className="model-side">{d && !d.error ? `${Math.floor(d.percent ?? 0)}%` : c.fit && !c.ready ? <em className={`fit ${c.fit.level}`}>{FIT[c.fit.level]}</em> : gb(c.sizeGb)}</span>
                  </button>
                );
              })}
            </section>
          ))}
          {!groups.length && <p className="none">No model matches that.</p>}
          {hidden > 0 && <label className="tick"><input type="checkbox" checked={big} onChange={(e) => setBig(e.target.checked)} />Show {hidden} models too big for this PC</label>}
          <AddByName onAdd={(model) => { api('download', { model }).catch(onError); }} downloads={downloads} known={lib.cards} />
        </div>
        {card && <Details key={idOf(card)} card={card} progress={downloads[card.model]} inUse={same(card, current)} running={running} onUse={() => onUse({ provider: card.provider, model: card.model })} onSwitch={() => onSwitch({ provider: card.provider, model: card.model })} onError={onError}
          clear={() => setDownloads(({ [card.model]: _, ...rest }) => rest)} />}
      </div>
      <footer className="runtimes">
        <p>{gpu ? `${gpu} with ${marketed(vramGb)}` : 'No separate graphics card found'}, {marketed(ramGb)} of memory</p>
        <ul>{lib.runtimes.filter((r) => r.kind === 'local').map((r) => (
          <li key={r.id}><i className={r.ready ? 'on' : ''} /><b>{r.label}</b><span>{r.detail}{!r.ready && r.help && `. ${r.help.text}`}</span>{!r.ready && r.help?.url && <a href={r.help.url} target="_blank" rel="noreferrer" aria-label={`${r.label} website`}><ExternalLink size={13} /></a>}</li>
        ))}</ul>
      </footer>
    </div>
  );
}

interface DetailsProps { card: ModelCard; progress?: Progress; inUse: boolean; running: boolean; onUse(): void; onSwitch(): void; onError(e: unknown): void; clear(): void }

function Details({ card: c, progress, inUse, running, onUse, onSwitch, onError, clear }: DetailsProps) {
  const [sure, setSure] = useState(false);
  const facts = [['Parameters', c.params], ['Compression', c.quant], ['Download', gb(c.sizeGb)], ['Memory in use', c.fit && `about ${gb(c.fit.needsGb)}`], ['Takes in at once', c.context && `${Math.round(c.context / 1000)}K tokens`], ['Runs with', c.runtime]].filter(([, v]) => v);
  const start = () => { clear(); api('download', { model: c.model }).catch(onError); };
  const busy = progress && !progress.error;
  return (
    <article className="model-details">
      <h3>{c.label}</h3>
      <p className="model-by">{[c.maker, c.provider === 'relay' ? 'through its website' : c.model].filter(Boolean).join(', ')}</p>
      <ul className="caps">
        <li className={c.caps.tools ? '' : 'no'}><Wrench size={14} />{c.caps.tools ? 'Uses tools' : 'No tools'}</li>
        {c.caps.thinking && <li><Brain size={14} />Can think first</li>}
        {c.caps.vision && <li title="Pictures you attach and browser screenshots go to this model"><Eye size={14} />Sees pictures</li>}
      </ul>
      {c.fit && <p className={`fit-line ${c.fit.level}`}>{c.fit.text}.</p>}
      <h4>Good at</h4><p>{c.strengths}</p>
      <h4>Keep in mind</h4><p>{c.limits}</p>
      {c.provider === 'ollama' && <p className="tested">{c.tested ?? 'Not tested with Ember yet.'}</p>}
      {facts.length > 1 && <dl>{facts.map(([k, v]) => <div key={k as string}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <div className="model-actions">
        {c.ready && <button className="primary" disabled={inUse} onClick={onUse}>{inUse ? 'In use' : running ? 'Use for the next message' : 'Use this model'}</button>}
        {c.ready && running && !inUse && <button onClick={onSwitch} title="The new model takes over where the current one is">Switch the running task</button>}
        {c.downloadable && !busy && <button className={c.fit?.level === 'no' ? '' : 'primary'} onClick={start}><Download size={15} />Download {gb(c.sizeGb)}</button>}
        {!c.ready && !c.downloadable && <p>Install Ollama first. It's the program that runs this model.</p>}
        {busy && <><Bar progress={progress} /><button className="icon" onClick={() => { api('cancelDownload', { model: c.model }).catch(onError); }} aria-label="Stop the download" title="Stop. You can continue later"><X size={16} /></button></>}
        {c.ready && c.provider === 'ollama' && (sure
          ? <><button className="danger" onClick={() => { api('deleteModel', { model: c.model }).catch(onError); }}>Delete {gb(c.sizeGb)}</button><button className="quiet" onClick={() => setSure(false)}>Keep it</button></>
          : <button className="quiet" disabled={inUse} onClick={() => setSure(true)}><Trash2 size={15} />Delete from this PC</button>)}
      </div>
      {progress?.error && <p className="problem" role="alert">{progress.error}</p>}
    </article>
  );
}

function Bar({ progress: p }: { progress: Progress }) {
  return <div className="bar" role="progressbar" aria-valuenow={Math.round(p.percent ?? 0)} aria-valuemin={0} aria-valuemax={100} aria-label="Download"><span><i style={{ width: `${p.percent ?? 2}%` }} /></span><small>{p.status}{p.percent !== undefined && ` ${Math.floor(p.percent)}%`}</small></div>;
}

// Anything else in Ollama's library.
function AddByName({ onAdd, downloads, known }: { onAdd(m: string): void; downloads: Record<string, Progress>; known: ModelCard[] }) {
  const [name, setName] = useState('');
  const others = Object.values(downloads).filter((d) => !known.some((c) => c.model === d.model));
  return (
    <form className="add-model" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onAdd(name.trim()); setName(''); } }}>
      <label htmlFor="add-model">Another model from <a href="https://ollama.com/search" target="_blank" rel="noreferrer">Ollama's library</a></label>
      <div className="row"><input id="add-model" value={name} onChange={(e) => setName(e.target.value)} placeholder="name:size" spellCheck={false} /><button disabled={!name.trim()}>Download</button></div>
      {others.map((d) => <div key={d.model} className="other-download"><b>{d.model}</b>{d.error ? <p className="problem">{d.error}</p> : <Bar progress={d} />}</div>)}
    </form>
  );
}
