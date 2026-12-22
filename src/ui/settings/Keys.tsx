// API keys and other model servers. A key typed here goes straight to the main process, which
// encrypts it. It can be replaced and removed, but never shown again.
import { Check, ClipboardCopy, ExternalLink, Info, KeyRound, Lock, Pencil, Plus, RefreshCw, Search, Server, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CLOUD, cloudById, cloudForSite, detectKey, knowsItself, lockText, TIER_LABEL, type CloudConnection, type Protocol } from '../../shared/cloud.ts';
import { LIMIT_RANGE } from '../../shared/thinking.ts';
import type { Settings, Target } from '../../shared/types.ts';
import { api, onEvent, removeKey, saveKey } from '../bridge.ts';
import { language, t, tc } from '../i18n/index.ts';
import { brandOf, Logo } from '../Logo.tsx';
import { Locked } from '../Locked.tsx';
import { priceText, same } from '../ModelMenu.tsx';
import { Slider } from './Looks.tsx';

const PROTOCOLS: [Protocol, string][] = [['chat', 'OpenAI Chat Completions'], ['responses', 'OpenAI Responses'], ['anthropic', 'Anthropic Messages']];

// What each website is called, for the note that explains why it needs a key.
const SITES: Record<string, string> = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek', kimi: 'Kimi', qwen: 'Qwen' };

interface Props { settings: Settings; current: Target; site?: string; onSave(p: Partial<Settings>): void; onUse(x: Target): void; onClose(): void; onError(e: unknown): void }

export function KeysPage({ settings, current, site, onSave, onUse, onClose, onError }: Props) {
  const [list, setList] = useState<CloudConnection[]>();
  const [adding, setAdding] = useState(!!site);
  const wanted = site ? cloudForSite(site) : undefined;
  const load = useCallback(() => { api('cloud').then(setList).catch(onError); }, [onError]);
  useEffect(() => { load(); return onEvent((e) => { if (e.type === 'models') load(); }); }, [load]);
  if (!list) return <p className="loading">{t('Loading')}</p>;
  return (
    <>
      {site && wanted && !list.some((c) => c.provider === wanted.id && c.ok && c.models.some((x) => c.shown.includes(x.id) && x.access?.open !== false)) && (
        <div className="notice site-note">
          <p className="with-logo"><Logo brand={wanted.id} kind="cloud" size={20} /><b>{t('{0} needs an API key to work inside Cinderpanda', SITES[site])}</b></p>
          <p>{t('Cinderpanda can\'t use your account on the website, because the company does not allow apps to do that. With a key from {0}, Cinderpanda sends your messages there itself. A key is separate from a subscription to the website and may cost money per message.', wanted.label)}</p>
          <div className="row"><a className="button" href={wanted.keys} target="_blank" rel="noreferrer">{t('Get a key from {0}', wanted.label)}<ExternalLink size={14} /></a>
            <button className="quiet" onClick={() => { onUse({ provider: 'relay', model: site }); onClose(); }}><ClipboardCopy size={15} />{t('Without a key: paste and copy by hand')}</button></div>
        </div>
      )}
      <p className="hint">{t('Optional. With your own key, Cinderpanda can use large models that don\'t fit on this PC, and does all the work by itself. The provider may charge your account for it. Models on this PC and websites work without any key.')}</p>
      {list.map((c) => <Connection key={c.id} connection={c} current={current} onUse={onUse} onError={onError} />)}
      {adding || !list.length
        ? <AddKey preselect={wanted?.id} onDone={() => { setAdding(false); load(); }} onCancel={list.length ? () => setAdding(false) : undefined} />
        : <div className="row"><button className="primary" onClick={() => setAdding(true)}><Plus size={16} />{t('Add an API key')}</button></div>}
      <h3>{t('Safety')}</h3>
      <Slider label={t('Most per reply')} value={settings.limits.cloudTokens} min={LIMIT_RANGE.cloudTokens[0]} max={2000} step={50} show={t('{0}K tokens', settings.limits.cloudTokens)} onChange={(cloudTokens) => onSave({ limits: { ...settings.limits, cloudTokens } })} />
      <ul className="plain">
        <li>{t('When one reply has used this much at a provider, Cinderpanda stops and writes down what it has. For a hard limit on money, set one in your account at the provider.')}</li>
        <li>{t('Windows encrypts your keys for your user account. Cinderpanda never shows them again and keeps them out of chats, logs and files. A harmful program running under your own Windows account could still get at them.')}</li>
        <li>{t('With a cloud model, your messages and everything Cinderpanda reads for them go to that provider. Screenshots of websites are only sent after you agree.')}</li>
      </ul>
    </>
  );
}

// Used here and in the welcome.
export function AddKey({ preselect = '', onDone, onCancel }: { preselect?: string; onDone(c: CloudConnection): void; onCancel?(): void }) {
  const [key, setKey] = useState('');
  const [chosen, setChosen] = useState(preselect);
  const [label, setLabel] = useState('');
  const [base, setBase] = useState('');
  const [protocol, setProtocol] = useState<Protocol>('chat');
  const [local, setLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const found = detectKey(key);
  // A key that certainly belongs to one company never goes to another, whatever was chosen before.
  const provider = found.provider && chosen !== 'custom' ? found.provider : chosen;
  const known = cloudById(provider);
  const custom = provider === 'custom';
  const ok = custom ? /^https?:\/\/\S+$/.test(base.trim()) && (!!key.trim() || local) : !!known && !!key.trim() && !found.problem;
  const submit = async () => {
    setBusy(true); setProblem('');
    try {
      const c = await saveKey({ provider, key: key.trim(), ...(custom ? { label, base, protocol, local } : {}) });
      setKey('');
      onDone(c);
    } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="add-key" onSubmit={(e) => { e.preventDefault(); if (ok && !busy) void submit(); }}>
      <label className="field stack"><span>{t('API key')}</span>
        <input type="password" value={key} onChange={(e) => { setKey(e.target.value); setProblem(''); }} placeholder={t('Paste your key here')} autoComplete="off" spellCheck={false} data-private /></label>
      {found.problem ? <p className="problem" role="alert">{tc(found.problem)}</p>
        : key.trim() && (!chosen || (found.provider && found.provider !== chosen && chosen !== 'custom')) && (found.provider
          ? <p className="key-found" role="status"><Logo brand={found.provider} kind="cloud" size={18} />{t('This is a key from {0}.', cloudById(found.provider)!.label)}<button type="button" className="link" onClick={() => setChosen('custom')}>{t('Use another service')}</button></p>
          : <p className="key-found" role="status"><Info size={17} />{found.candidates.length
            ? t('This could be from {0}. Choose the right one. Cinderpanda doesn\'t try it out at each of them, because a key should only go to the company it belongs to.', found.candidates.map((c) => cloudById(c)!.label).join(', '))
            : t('Cinderpanda doesn\'t know this kind of key. Choose who it is from, or enter the address of the service yourself.')}</p>)}
      {(chosen === 'custom' || !key.trim() || !found.provider) && (
        <div className="provider-pick" role="radiogroup" aria-label={t('Provider')}>
          {[...CLOUD].sort((a, b) => Number(found.candidates.includes(b.id)) - Number(found.candidates.includes(a.id))).map((c) => (
            <button type="button" key={c.id} role="radio" aria-checked={provider === c.id} className={found.candidates.includes(c.id) ? 'likely' : ''} onClick={() => { setChosen(c.id); setProblem(''); }}><Logo brand={c.id} kind="cloud" size={18} />{c.label}</button>
          ))}
          <button type="button" role="radio" aria-checked={custom} onClick={() => { setChosen('custom'); setProblem(''); }}><Server size={17} />{t('Another service')}</button>
        </div>
      )}
      {known && <p className="hint"><a href={known.keys} target="_blank" rel="noreferrer">{t('Get a key from {0}', known.label)}<ExternalLink size={13} /></a>{known.note && <><br />{tc(known.note)}</>}</p>}
      {custom && (
        <div className="custom-server">
          <p className="hint">{t('Works with any service that speaks one of these three formats. Its documentation names the address, often under "OpenAI compatible".')}</p>
          <label className="field stack"><span>{t('Name')}</span><input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder={t('For example: My server')} /></label>
          <label className="field stack"><span>{t('Address')}</span><input value={base} onChange={(e) => setBase(e.target.value)} placeholder="https://api.example.com/v1" spellCheck={false} /></label>
          <label className="field"><span>{t('Format')}</span><select value={protocol} onChange={(e) => setProtocol(e.target.value as Protocol)}>{PROTOCOLS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label className="sure"><input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} />{t('This server is on my own PC or network')}</label>
        </div>
      )}
      {problem && <p className="problem" role="alert">{tc(problem)}</p>}
      {known && !knowsItself(known.id) && <p className="hint">{t('To see which models this key may use, Cinderpanda then sends one tiny test message to each model in the menu, at most 12. That costs a few tokens.')}</p>}
      <div className="row">
        <button className="primary" disabled={!ok || busy}>{busy ? t('Testing the connection') : t('Test and save')}</button>
        {onCancel && <button type="button" className="quiet" onClick={onCancel}>{t('Cancel')}</button>}
      </div>
    </form>
  );
}

function Connection({ connection: c, current, onUse, onError }: { connection: CloudConnection; current: Target; onUse(x: Target): void; onError(e: unknown): void }) {
  const [mode, setMode] = useState<'' | 'replace' | 'remove'>('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [why, setWhy] = useState('');
  const run = async (what: string, job: () => Promise<unknown>) => { setBusy(what); setProblem(''); try { await job(); return true; } catch (e) { setProblem((e as Error).message); return false; } finally { setBusy(''); } };
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = c.models.filter((x) => words.every((w) => `${x.label} ${x.id} ${x.free ? 'free' : ''}`.toLowerCase().includes(w))).sort((a, b) => Number(c.shown.includes(b.id)) - Number(c.shown.includes(a.id)));
  return (
    <section className="connection key-card">
      <div className="connection-head">
        <Logo brand={c.provider} kind="cloud" size={22} /><h3>{c.label}</h3>
        <em className={`state ${c.ok === false ? 'error' : c.ok ? 'connected' : ''}`}>{c.ok === false ? t('Problem') : c.ok ? t('Connected') : t('Not tested')}</em>
        <button className="icon" disabled={!!busy} onClick={() => { void run('test', () => api('refreshCloud', { id: c.id })); }} aria-label={t('Test again')} title={t('Test again and look for new models')}><RefreshCw size={15} className={busy === 'test' ? 'spin' : ''} /></button>
      </div>
      <p className="key-line"><KeyRound size={14} />{c.ending ? t('Key ending in {0}', c.ending) : t('No key needed')}{c.provider === 'custom' && <code>{c.base}</code>}{c.checkedAt && <span>{t('tested {0}', new Date(c.checkedAt).toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'short' }))}</span>}</p>
      {c.ok !== true && c.detail && !problem && <p className={c.ok === false ? 'problem' : 'hint'}>{tc(c.detail)}</p>}
      {c.tier && <p className="tier"><em className={c.tier.level}>{t(TIER_LABEL[c.tier.level])}</em><span>{tc(c.tier.why)}{c.tier.detail && ` ${tc(c.tier.detail)}`}</span></p>}
      {c.checking && <p className="hint" role="status"><RefreshCw size={13} className="spin" /> {t('Checking which models your key may use')}</p>}
      {problem && <p className="problem" role="alert">{tc(problem)}</p>}
      {mode === 'replace' && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run('replace', () => saveKey({ id: c.id, provider: c.provider, key: key.trim() })).then((ok) => { if (ok) { setMode(''); setKey(''); } }); }}>
          <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t('Paste the new key')} aria-label={t('New key')} autoComplete="off" spellCheck={false} autoFocus data-private />
          <button className="primary" disabled={!key.trim() || !!busy}>{busy === 'replace' ? t('Testing the connection') : t('Test and replace')}</button>
          <button type="button" className="quiet" onClick={() => { setMode(''); setKey(''); }}>{t('Keep the old key')}</button>
        </form>
      )}
      {mode === 'remove' && (
        <div className="row"><span>{t('Remove this key from Cinderpanda? Your chats stay. The key itself stays valid until you delete it at the provider.')}</span>
          <button className="danger" disabled={!!busy} onClick={() => { removeKey(c.id).catch(onError); }}>{t('Remove')}</button><button className="quiet" onClick={() => setMode('')}>{t('Keep it')}</button></div>
      )}
      {!mode && <div className="row"><button onClick={() => setMode('replace')}><Pencil size={14} />{t('Replace key')}</button><button className="quiet" onClick={() => setMode('remove')}><Trash2 size={14} />{t('Remove')}</button></div>}
      <details>
        <summary>{t('Models in the menu: {0} of {1}', c.shown.length, c.models.length)}</summary>
        <div className="cloud-models">
          {c.models.length > 8 && <label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search models')} /></label>}
          <ul>
            {found.slice(0, 100).map((x) => {
              const on = c.shown.includes(x.id);
              const target = { provider: c.id, model: x.id };
              const lock = x.access?.open === false;
              return (
                <li key={x.id} className={lock ? 'is-locked' : undefined}>
                  <label><input type="checkbox" checked={on} disabled={!on && c.shown.length >= 40} onChange={() => { api('showCloudModels', { id: c.id, shown: on ? c.shown.filter((s) => s !== x.id) : [...c.shown, x.id] }).catch(onError); }} />
                    <Logo brand={brandOf(x.id)} size={16} /><span>{x.label}<small>{[priceText(x), x.vision && t('sees pictures'), x.efforts.length > 0 && t('can think'), !x.tools && t('no tools'), on && !x.access && !c.checking && !c.local && t('not checked yet')].filter(Boolean).join(', ')}</small></span></label>
                  {lock ? <button className="quiet" aria-expanded={why === x.id} onClick={() => setWhy(why === x.id ? '' : x.id)}><Lock size={14} />{t('Why?')}</button> : on && (same(target, current) ? <span className="in-use"><Check size={14} />{t('In use')}</span> : <button className="quiet" onClick={() => onUse(target)}>{t('Use')}</button>)}
                  {lock && why === x.id && <Locked target={target} lock={lockText(x.access!.kind ?? 'gone', c.label)} />}
                </li>
              );
            })}
          </ul>
          {found.length > 100 && <p className="hint">{t('{0} more. Search to find them.', found.length - 100)}</p>}
          <form className="row" onSubmit={(e) => { e.preventDefault(); void run('add', () => api('addCloudModel', { id: c.id, model: name })).then((ok) => { if (ok) setName(''); }); }}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Add a model by its exact name')} aria-label={t('Add a model by its exact name')} spellCheck={false} /><button disabled={!name.trim() || !!busy}>{t('Add')}</button>
          </form>
        </div>
      </details>
    </section>
  );
}
