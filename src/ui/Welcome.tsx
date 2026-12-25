// The first start: language, a model, the look, and then the tour. It can be closed at any point,
// and playing it again changes nothing that the user doesn't choose in it.
import { ArrowLeft, ArrowRight, Check, Cpu, Download, ExternalLink, Globe, KeyRound, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CloudConnection } from '../shared/cloud.ts';
import type { Download as Progress, ModelCard, ModelLibrary, Settings, Target } from '../shared/types.ts';
import { api, onEvent } from './bridge.ts';
import { PandaOnSwing } from './Companion.tsx';
import type { Pose } from './companion-state.ts';
import { LANGUAGES, m, t, tc } from './i18n/index.ts';
import { brandOf, Logo } from './Logo.tsx';
import { same } from './ModelMenu.tsx';
import { SafetyBox } from './Safety.tsx';
import { AddKey } from './settings/Keys.tsx';
import { Bar, gb, marketed } from './settings/Models.tsx';
import { THEMES, themeVars } from './theme.ts';

type Stage = 'hello' | 'how' | 'local' | 'key' | 'look' | 'end';
const POSES: Record<Stage, Pose> = { hello: 'idle', how: 'thinking', local: 'searching', key: 'reading', look: 'coding', end: 'completed' };
// The themes to begin with. All others are in the settings.
const FIRST_CHOICE = [{ id: 'cinder-day', note: m('Light'), best: false }, { id: 'cinder-night', note: m('Dark'), best: false }, { id: 'graphite', note: m('Dark and neutral'), best: true }];
const STAGES: Stage[] = ['hello', 'how', 'look', 'end'];

interface Props { greeted?: boolean; settings: Settings; current: Target; onSave(p: Partial<Settings>): void; onUse(x: Target): void; onClose(tour: boolean): void }

export function Welcome({ greeted, settings, current, onSave, onUse, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [stage, setStage] = useState<Stage>(greeted ? 'how' : 'hello');
  const stages = greeted ? STAGES.slice(1) : STAGES; // the first launch already said hello and asked for the language
  const [error, setError] = useState('');
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => { setError(''); ref.current?.querySelector<HTMLElement>('h2')?.focus(); }, [stage]);
  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  const at = stages.indexOf(stage === 'local' || stage === 'key' ? 'how' : stage);
  const back: Partial<Record<Stage, Stage>> = { how: greeted ? undefined : 'hello', local: 'how', key: 'how', look: 'how', end: 'look' };
  return (
    <dialog ref={ref} className={`welcome-dialog${greeted ? ' launch at-terms' : ''}`} onCancel={(e) => { e.preventDefault(); onClose(false); }} aria-labelledby="welcome-title">
      <div className={greeted ? 'launch-side' : 'welcome-panda'}>{greeted ? <div className="launch-panda"><PandaOnSwing pose={POSES[stage]} /></div> : <PandaOnSwing pose={POSES[stage]} />}</div>
      <div className="welcome-main">
        <button className="icon welcome-x" onClick={() => onClose(false)} aria-label={t('Skip the introduction')} title={t('Skip the introduction')}><X size={18} /></button>
        <div className="welcome-body">
          {stage === 'hello' && (
            <>
              <h2 id="welcome-title" tabIndex={-1}>{t('Hi, I\'m Cinderpanda')}</h2>
              <p>{t('I can answer questions, work on this PC, browse the web and build in Roblox Studio. Let\'s set me up together. It takes about two minutes, and you can change everything later.')}</p>
              <h4>{t('Which language do you prefer?')}</h4>
              <div className="languages" role="radiogroup" aria-label={t('Language')}>
                {LANGUAGES.map(([id, name]) => <button key={id} role="radio" lang={id} aria-checked={document.documentElement.lang.startsWith(id)} onClick={() => onSave({ language: id })}>{name}</button>)}
              </div>
            </>
          )}
          {stage === 'how' && (
            <>
              <h2 id="welcome-title" tabIndex={-1}>{t('How should I think?')}</h2>
              <p>{t('I need an AI model to work with. You can use several and switch between them at any time.')}</p>
              <div className="choices">
                <button onClick={() => setStage('local')}><Cpu size={20} /><span><b>{t('A model on this PC')}</b><small>{t('Free and private, also without internet. I look at your hardware and suggest one that fits.')}</small></span><ArrowRight size={17} /></button>
                <button onClick={() => setStage('key')}><KeyRound size={20} /><span><b>{t('My own API key')}</b><small>{t('The smartest models, from OpenAI, Anthropic, Google and others. They may charge you for it.')}</small></span><ArrowRight size={17} /></button>
                <button onClick={() => { onUse({ provider: 'relay', model: 'deepseek' }); setStage('look'); }}><Globe size={20} /><span><b>{t('A website, by paste and copy')}</b><small>{t('Smart models with a free account, such as DeepSeek. You carry each message over yourself.')}</small></span><ArrowRight size={17} /></button>
              </div>
            </>
          )}
          {stage === 'local' && <Local current={current} onUse={onUse} onError={fail} />}
          {stage === 'key' && <Key current={current} onUse={onUse} />}
          {stage === 'look' && (
            <>
              <h2 id="welcome-title" tabIndex={-1}>{t('Which theme do you like?')}</h2>
              <p>{t('Until you pick one, I am light or dark like Windows. You can change it at any time in Settings, with many more themes, all colours and over thirty fonts.')}</p>
              <div className="welcome-themes" role="radiogroup" aria-label={t('Theme')}>
                {FIRST_CHOICE.map(({ id, note, best }) => {
                  const x = THEMES.find((y) => y.id === id)!;
                  const side = x.dark ? 'dark' : 'light';
                  const on = settings.theme === side && settings.appearance[side] === id;
                  return (
                    <button key={id} className="theme-pick" role="radio" aria-checked={on} onClick={() => onSave({ theme: side, appearance: { ...settings.appearance, [side]: id } })}>
                      <span className="swatch" style={themeVars(x, settings.appearance) as React.CSSProperties}><i className="sw-side" /><i className="sw-user" /><i className="sw-line" /><i className="sw-line short" /><i className="sw-box"><b /></i></span>
                      <span className="theme-label">{on && <Check size={14} />}<b>{x.name}</b></span>
                      <small>{t(note)}</small>
                      {best && <em className="best">{t('Recommended')}</em>}
                    </button>
                  );
                })}
              </div>
              <label className="field"><span>{t('Show the panda')}<small>{t('I show what I\'m doing: thinking, searching, reading, coding')}</small></span><input type="checkbox" role="switch" checked={settings.companion.show} onChange={(e) => onSave({ companion: { ...settings.companion, show: e.target.checked } })} /></label>
            </>
          )}
          {stage === 'end' && (
            <>
              <h2 id="welcome-title" tabIndex={-1}>{t('You\'re all set')}</h2>
              <p>{t('Shall I show you around? I point at the real buttons and explain what each one does. You can stop at any time, and play it again from Settings.')}</p>
              <ul className="plain">
                <li>{t('I ask before anything risky, such as deleting or installing something.')}</li>
                <li>{t('Your chats stay on this PC. What goes to a provider or website is always shown.')}</li>
                <li>{t('I can be wrong. Check important things yourself.')}</li>
              </ul>
            </>
          )}
          {error && <p className="problem" role="alert">{tc(error)}</p>}
        </div>
        <footer>
          {back[stage] && <button className="quiet" onClick={() => setStage(back[stage]!)}><ArrowLeft size={16} />{t('Back')}</button>}
          <span className="dots" aria-label={t('Step {0} of {1}', at + 1, stages.length)} role="img">{stages.map((s, i) => <i key={s} className={i <= at ? 'on' : ''} />)}</span>
          {stage === 'hello' && <button className="primary" onClick={() => setStage('how')}>{t('Continue')}<ArrowRight size={16} /></button>}
          {stage === 'how' && <button className="quiet" onClick={() => setStage('look')}>{t('Decide later')}</button>}
          {(stage === 'local' || stage === 'key') && <button className="primary" onClick={() => setStage('look')}>{t('Continue')}<ArrowRight size={16} /></button>}
          {stage === 'look' && <button className="primary" onClick={() => setStage('end')}>{t('Continue')}<ArrowRight size={16} /></button>}
          {stage === 'end' && <><button onClick={() => onClose(false)}>{t('Start chatting')}</button><button className="primary" onClick={() => onClose(true)}>{t('Show me around')}<ArrowRight size={16} /></button></>}
        </footer>
      </div>
    </dialog>
  );
}

const LEVEL = { good: 0, tight: 1, slow: 2, no: 3 };
// Only models that can use tools, because Cinderpanda is not much without them.
export const recommend = (lib: ModelLibrary): ModelCard[] => lib.cards.filter((c) => c.provider === 'ollama' && c.caps.tools && c.fit && LEVEL[c.fit.level] < 2)
  .sort((a, b) => Number(!!b.ready) - Number(!!a.ready) || LEVEL[a.fit!.level] - LEVEL[b.fit!.level] || Number(!!b.tested) - Number(!!a.tested) || (b.sizeGb ?? 0) - (a.sizeGb ?? 0)).slice(0, 3);

function Local({ current, onUse, onError }: { current: Target; onUse(x: Target): void; onError(e: unknown): void }) {
  const [lib, setLib] = useState<ModelLibrary>();
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [asking, setAsking] = useState<string>();
  const load = useCallback(() => { api('library').then((l) => { setLib(l); setProgress((d) => ({ ...d, ...Object.fromEntries(l.downloads.map((x) => [x.model, x])) })); }).catch(onError); }, [onError]);
  useEffect(() => {
    load();
    addEventListener('focus', load); // back from installing Ollama
    const off = onEvent((e) => {
      if (e.type === 'models') load();
      if (e.type === 'download') setProgress((d) => { const next = { ...d, [e.download.model]: e.download }; if (e.done && !e.download.error) delete next[e.download.model]; return next; });
    });
    return () => { off(); removeEventListener('focus', load); };
  }, [load]);
  if (!lib) return <><h2 id="welcome-title" tabIndex={-1}>{t('A model on this PC')}</h2><p className="loading">{t('Looking at your hardware')}</p></>;
  const { gpu, vramGb, ramGb, diskGb } = lib.hardware;
  const ollama = lib.runtimes.find((r) => r.id === 'ollama');
  const picks = recommend(lib);
  return (
    <>
      <h2 id="welcome-title" tabIndex={-1}>{t('A model on this PC')}</h2>
      <dl className="needs">
        <div><dt>{t('Graphics card')}</dt><dd>{gpu ?? t('None found')}</dd></div>
        {vramGb > 0 && <div><dt>{t('Graphics memory')}</dt><dd>{marketed(vramGb)}</dd></div>}
        <div><dt>{t('Memory (RAM)')}</dt><dd>{marketed(ramGb)}</dd></div>
        {diskGb !== undefined && <div><dt>{t('Free space')}</dt><dd>{gb(diskGb)}</dd></div>}
      </dl>
      {!ollama?.ready && (
        <div className="notice"><p>{ollama?.installed ? t('Ollama is installed, but not running. Open it from the Start menu.') : t('First install Ollama, the free program that runs models. Then come back here.')}</p>
          <div className="row">{!ollama?.installed && <a className="button" href="https://ollama.com/download" target="_blank" rel="noreferrer">{t('Open {0}', 'ollama.com')}<ExternalLink size={14} /></a>}<button onClick={load}>{t('Check again')}</button></div></div>
      )}
      {picks[0] && <SafetyBox safety={picks[0].safety} folded />}
      <h4>{t('These fit your PC')}</h4>
      <ul className="picks">
        {picks.map((c) => {
          const d = progress[c.model];
          const target = { provider: c.provider, model: c.model };
          const short = diskGb !== undefined && !!c.sizeGb && diskGb < c.sizeGb + 2;
          return (
            <li key={c.model}>
              <div className="pick"><Logo brand={brandOf(c.model)} size={22} /><span><b>{c.label}</b><small>{tc(c.strengths)}</small></span>
                {c.ready ? (same(target, current) ? <span className="in-use"><Check size={14} />{t('In use')}</span> : <button onClick={() => onUse(target)}>{t('Use')}</button>)
                  : d && !d.error ? <button className="quiet" onClick={() => { api('cancelDownload', { model: c.model }).catch(onError); }}>{t('Stop')}</button>
                    : asking !== c.model && <button disabled={!c.downloadable} onClick={() => setAsking(c.model)}><Download size={15} />{gb(c.sizeGb)}</button>}
              </div>
              {d && !d.error && <Bar progress={d} />}
              {d?.error && <p className="problem" role="alert">{tc(d.error)}</p>}
              {asking === c.model && !d && !c.ready && (
                <div className="notice"><p>{t('This downloads {0} from Ollama\'s library and keeps it on this PC.', gb(c.sizeGb))} {diskGb !== undefined && t('You have {0} free.', gb(diskGb))}{short && ` ${t('That is not enough space. Free some up first.')}`}</p>
                  <div className="row"><button className="primary" disabled={short} onClick={() => { setAsking(undefined); api('download', { model: c.model }).catch(onError); }}>{t('Download {0}', gb(c.sizeGb))}</button><button className="quiet" onClick={() => setAsking(undefined)}>{t('Not now')}</button></div></div>
              )}
            </li>
          );
        })}
      </ul>
      {!picks.length && <p>{t('No model that can use tools fits this PC well. An API key or a website will work better here.')}</p>}
      {Object.values(progress).some((d) => !d.error) && <p className="hint">{t('You can go on. The download continues in the background.')}</p>}
    </>
  );
}

function Key({ current, onUse }: { current: Target; onUse(x: Target): void }) {
  const [done, setDone] = useState<CloudConnection>();
  return (
    <>
      <h2 id="welcome-title" tabIndex={-1}>{t('My own API key')}</h2>
      {done ? (
        <>
          <p>{t('{0} is connected. Which model do you want to use?', done.label)}</p>
          <ul className="picks">{done.models.filter((x) => done.shown.includes(x.id)).slice(0, 8).map((x) => {
            const target = { provider: done.id, model: x.id };
            return <li key={x.id}><div className="pick"><Logo brand={brandOf(x.id)} size={20} /><span><b>{x.label}</b></span>{same(target, current) ? <span className="in-use"><Check size={14} />{t('In use')}</span> : <button onClick={() => onUse(target)}>{t('Use')}</button>}</div></li>;
          })}</ul>
        </>
      ) : (
        <>
          <p>{t('Paste a key from a provider. Cinderpanda tests it and stores it encrypted. Using it may cost money at the provider.')}</p>
          <AddKey onDone={setDone} />
        </>
      )}
    </>
  );
}
