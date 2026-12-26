import { ArrowLeft, Blocks, BookHeart, BookOpen, Check, Cpu, FlaskConical, KeyRound, Palette, RefreshCw, ShieldCheck, SlidersHorizontal, Store, Type, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { standing, type Permissions } from '../../shared/permissions.ts';
import { CLOSING } from '../../shared/types.ts';
import type { ConnectionStatus, ProviderStatus, RelayRequest, Settings, SkillInfo, Target } from '../../shared/types.ts';
import { api } from '../bridge.ts';
import { PandaOnSwing } from '../Companion.tsx';
import { LANGUAGES, m, systemLanguage, t, tc } from '../i18n/index.ts';
import { SECTIONS, type Section } from '../Tour.tsx';
import { Guides } from './Guides.tsx';
import { ExperimentalPage } from './Experimental.tsx';
import { FontPage, ThemePage } from './Looks.tsx';
import { KeysPage } from './Keys.tsx';
import { Market } from './Market.tsx';
import { MemoryPage } from './Memory.tsx';
import { Models } from './Models.tsx';
import { PermissionsPage } from './Permissions.tsx';
import { Switch } from './Switch.tsx';
import { UseSkill } from './UseSkill.tsx';
import { TermsPart } from '../Terms.tsx';

export type Page = 'general' | 'guides' | 'permissions' | 'models' | 'keys' | 'memory' | 'theme' | 'fonts' | 'connections' | 'market' | 'experimental';
const PAGES = [['general', m('General'), SlidersHorizontal], ['guides', m('Setup guide'), BookOpen], ['permissions', m('Permissions'), ShieldCheck], ['models', m('Models'), Cpu], ['keys', m('API keys'), KeyRound], ['memory', m('Memory'), BookHeart], ['connections', m('Connections'), Blocks], ['market', m('Marketplace'), Store], ['theme', m('Theme'), Palette], ['fonts', m('Fonts'), Type], ['experimental', m('Experimental'), FlaskConical]] as const;

interface Props { experimental: boolean; permissions: Permissions; relays: RelayRequest[]; copied: string[]; onPermissions(p: Permissions): void; page: Page; settings: Settings; dark: boolean; current: Target; running: boolean; site?: string; onPage(p: Page, site?: string): void; onSave(p: Partial<Settings>): void; onUse(t: Target): void; onSwitch(t: Target): void; onClose(): void; onWebsite(id: string): void; onIntro(what: 'welcome' | { tour?: Section }): void }

export function SettingsDialog({ experimental, permissions, relays, copied, onPermissions, page, settings, dark, current, running, site, onPage, onSave, onUse, onSwitch, onClose, onWebsite, onIntro }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [back, setBack] = useState<() => void>(); // set while a skill fills the whole window
  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => setError(''), [page, back]);
  // Text that is still being typed is saved when its field loses focus.
  const close = () => { (document.activeElement as HTMLElement | null)?.blur(); onClose(); };
  const props = { settings, dark, onSave, onError: fail };
  return (
    <dialog ref={ref} className={`settings${back ? ' full' : ''}`} onCancel={(e) => { e.preventDefault(); if (back) back(); else close(); }} onClose={(e) => { if (e.target === e.currentTarget) close(); }} aria-labelledby="settings-title">
      <nav aria-label={t('Settings')}>
        <h2 id="settings-title">{t('Settings')}</h2>
        {PAGES.map(([id, name, Icon]) => <button key={id} data-tour={`page-${id}`} aria-current={page === id ? 'page' : undefined} onClick={() => onPage(id)}><Icon size={16} /><span>{t(name)}</span></button>)}
      </nav>
      <div key={page} className={`settings-page page-${page}`}>
        <header>{back ? <button className="quiet" onClick={back}><ArrowLeft size={17} />{t('Back to the marketplace')}</button> : <h2>{t(PAGES.find(([id]) => id === page)![1])}</h2>}<button className="icon" onClick={close} aria-label={t('Close settings')}><X size={18} /></button></header>
        {error && <div className="error-bar" role="alert"><span>{tc(error)}</span><button className="link" onClick={() => setError('')}>{t('Dismiss')}</button></div>}
        {page === 'general' && <General {...props} onIntro={onIntro} />}
        {page === 'guides' && <Guides first={site} relays={relays} copied={copied} onUse={onUse} onPage={onPage} onClose={close} onError={fail} />}
        {page === 'permissions' && <PermissionsPage value={permissions} onChange={onPermissions} onError={fail} />}
        {page === 'models' && <Models settings={settings} onSave={onSave} current={current} running={running} onUse={onUse} onSwitch={onSwitch} onKeys={(to) => onPage('keys', to)} onWebsite={onWebsite} onError={fail} />}
        {page === 'keys' && <KeysPage key={site ?? ''} {...props} current={current} site={site} onUse={onUse} onClose={close} />}
        {page === 'memory' && <MemoryPage {...props} />}
        {page === 'connections' && <Connections permissions={permissions} onMarket={() => onPage('market')} {...props} />}
        {page === 'market' && <Market settings={props.settings} onSave={props.onSave} first={site} permissions={permissions} onGuide={() => onPage('guides', 'skill')} onBack={setBack} onError={fail} />}
        {page === 'theme' && <ThemePage {...props} />}
        {page === 'fonts' && <FontPage {...props} />}
        {page === 'experimental' && <ExperimentalPage on={experimental} onError={fail} />}
      </div>
    </dialog>
  );
}

interface PageProps { settings: Settings; onSave(p: Partial<Settings>): void; onError(e: unknown): void }

const CLOSES: Record<Settings['closing'], string> = { busy: m('Stay in the tray while something runs'), always: m('Always stay in the tray'), never: m('Always quit') };
function General({ settings, onSave, onIntro }: PageProps & Pick<Props, 'onIntro'>) {
  const [custom, setCustom] = useState(settings.customInstructions);
  const c = settings.companion;
  return (
    <>
      <label className="field"><span>{t('Language')}<small>{t('Of the interface. Cinderpanda answers in the language you write in')}</small></span>
        <select value={settings.language} onChange={(e) => onSave({ language: e.target.value })} aria-label={t('Language')}>
          <option value="system">{t('Like Windows ({0})', LANGUAGES.find(([id]) => id === systemLanguage())![1])}</option>
          {LANGUAGES.map(([id, name]) => <option key={id} value={id} lang={id}>{name}</option>)}
        </select>
      </label>
      <label className="field stack"><span>{t('Your instructions')}<small>{t('Cinderpanda follows these in every chat')}</small></span>
        <textarea rows={5} value={custom} onChange={(e) => setCustom(e.target.value)} onBlur={() => { if (custom !== settings.customInstructions) onSave({ customInstructions: custom }); }} placeholder={t('For example: Keep answers short. I build games in Roblox Studio.')} />
      </label>
      {settings.systemPrompt !== 'full' && <p className="hint">{t('Not sent at the moment, because of the system prompt chosen in Settings, Models.')}</p>}
      <Switch label={t('Keep browser screenshots')} note={t('Off: pictures Cinderpanda takes in its browser are deleted when the task ends')} checked={settings.keepScreenshots} onChange={(keepScreenshots) => onSave({ keepScreenshots })} />
      <h3>{t('While a model works')}</h3>
      <Switch label={t('Show how busy this PC is')} note={t('At the top of the chat while a model on this PC answers. Processor, graphics card, memory and speed')} checked={settings.monitor} onChange={(monitor) => onSave({ monitor })} />
      <Switch label={t('Show a model\'s reasoning')} note={t('A closed section under the status line, only when the model gives Cinderpanda something to show')} checked={settings.reasoning} onChange={(reasoning) => onSave({ reasoning })} />
      <ReasoningModels />
      <Switch label={t('Fade in new words')} note={t('While Cinderpanda writes, each new word appears softly, from left to right')} checked={settings.fadeText} onChange={(fadeText) => onSave({ fadeText })} />
      <h3>{t('In the background')}</h3>
      <label className="field"><span>{t('When I close the window')}<small>{t('In the tray, tasks and background jobs go on. If Cinderpanda quits, they stop')}</small></span>
        <select value={settings.closing} onChange={(e) => onSave({ closing: e.target.value as Settings['closing'] })} aria-label={t('When I close the window')}>
          {CLOSING.map((c) => <option key={c} value={c}>{t(CLOSES[c])}</option>)}
        </select>
      </label>
      <Switch label={t('Keep this PC awake while something runs')} note={t('The screen may still turn off. Uses more battery on a laptop')} checked={settings.awake} onChange={(awake) => onSave({ awake })} />
      <h3>{t('Introduction')}</h3>
      <Switch label={t('Show it again at the next start')} note={t('The welcome and the tour. Your chats, keys, models and settings stay as they are')} checked={settings.tour.again} onChange={(again) => onSave({ tour: { welcomed: true, again } })} />
      <div className="row"><button onClick={() => onIntro('welcome')}>{t('Show it now')}</button><button onClick={() => onIntro({})}>{t('Only the tour')}</button></div>
      <div className="row small"><span className="hint">{t('One part of the tour:')}</span>{SECTIONS.map(([id, name]) => <button key={id} className="link" onClick={() => onIntro({ tour: id })}>{t(name)}</button>)}</div>
      <h3>{t('Companion')}</h3>
      <div className="companion-settings">
        <div className="companion-sample"><PandaOnSwing pose={c.show ? 'idle' : 'thinking'} /></div>
        <div>
          <Switch label={t('Show the panda')} note={t('It shows what Cinderpanda is doing: thinking, searching, reading, coding')} checked={c.show} onChange={(show) => onSave({ companion: { ...c, show } })} />
          <Switch label={t('Calm movement')} note={t('It changes poses but doesn\'t swing or look around')} checked={c.calm} onChange={(calm) => onSave({ companion: { ...c, calm } })} />
        </div>
      </div>
      <TermsPart />
      <p className="about">{t('Cinderpanda 0.7, powered by Gloss 1. Your chats and pictures are stored on this PC. What leaves it: chats with a model you use through an API key, what you paste into websites, and what you or Cinderpanda type in the browser.')}</p>
    </>
  );
}

// Which of the user's models have something to show, and what it costs.
function ReasoningModels() {
  const [list, setList] = useState<ProviderStatus[]>();
  useEffect(() => { api('providers').then(setList).catch(() => {}); }, []);
  if (!list) return null;
  const having = (kind: 'summary' | 'notes') => list.flatMap((p) => p.models.filter((x) => x.reasoning === kind && !x.lock).map((x) => x.label));
  const here = having('notes');
  const cloud = having('summary');
  return (
    <div className="hint reasoning-models">
      <p>{t('This makes no extra request and no model thinks more because of it. Cloud providers bill a model\'s thinking whether you see it or not. OpenAI may ask you to confirm your identity there first.')}</p>
      {here.length > 0 && <p>{t('On this PC, the notes the model writes while it thinks: {0}', here.join(', '))}</p>}
      {cloud.length > 0 && <p>{t('With your keys, a summary made by the provider: {0}', cloud.join(', '))}</p>}
      {!here.length && !cloud.length && <p>{t('None of your models offers this right now.')}</p>}
    </div>
  );
}

const STATE: Record<ConnectionStatus['state'], string> = { 'not-installed': m('Not installed'), off: m('Off'), connecting: m('Connecting'), waiting: m('Not connected'), connected: m('Connected'), error: m('Problem') };

const ORDER = ['alone', 'checked', 'asks', 'never'];
function Connections({ settings, permissions, onMarket, onSave, onError }: PageProps & { permissions: Permissions; onMarket(): void }) {
  const [data, setData] = useState<{ connections: ConnectionStatus[]; skills: SkillInfo[] }>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (retry: boolean) => { setBusy(retry); try { setData(await api('connections', { retry })); } catch (e) { onError(e); } finally { setBusy(false); } }, [onError]);
  useEffect(() => { void load(true); const timer = setInterval(() => { void load(false); }, 5000); return () => clearInterval(timer); }, [load, settings.roblox]);
  if (!data) return <p className="loading">{t('Checking connections')}</p>;
  return (
    <>
      {data.connections.map((c) => (
        <section key={c.id} className="connection">
          <div className="connection-head">
            <h3>{c.name}</h3><em className={`state ${c.state}`}>{t(STATE[c.state])}</em>
            <button className="icon" disabled={busy} onClick={() => { void load(true); }} aria-label={t('Check again')} title={t('Check again')}><RefreshCw size={15} className={busy ? 'spin' : ''} /></button>
            <input type="checkbox" role="switch" checked={settings.roblox} onChange={(e) => onSave({ roblox: e.target.checked })} aria-label={t('Use {0}', c.name)} />
          </div>
          <p>{tc(c.detail)}</p>
          {c.checks.length > 0 && <ol className="checks">{c.checks.map((k) => <li key={k.label} className={k.ok ? 'ok' : 'bad'}><i>{k.ok ? <Check size={13} /> : <X size={13} />}</i><span>{k.ok ? tc(k.label) : t('Not yet: {0}', tc(k.label))}{k.help && <small>{tc(k.help)}</small>}</span></li>)}</ol>}
          {c.tools.length > 0 && (
            <details><summary>{t('{0} tools, from Roblox\'s own MCP server', c.tools.length)}</summary>
              <ul className="tool-list">{c.tools.map((x) => ({ ...x, now: standing(permissions, x.op, x.asks) })).sort((a, b) => ORDER.indexOf(a.now) - ORDER.indexOf(b.now)).map((x) => <li key={x.name}><span>{tc(x.title)}</span><small>{x.now === 'never' ? t('Never') : x.now === 'asks' ? t('Asks first') : x.now === 'checked' ? t('Runs after a check') : x.op === 'roblox.read' ? t('Only reads') : t('Runs by itself')}</small></li>)}</ul>
            </details>
          )}
        </section>
      ))}
      <h3>{t('Skills')}</h3>
      <p className="hint">{t('A skill is written know-how that Cinderpanda loads when a chat needs it. The connection above provides the tools.')}</p>
      <div className="row"><button onClick={onMarket}><Store size={15} />{t('Open the marketplace')}</button></div>
      <ul className="skills">{data.skills.map((s) => (
        <li key={`${s.name} ${s.custom}`}>
          <b>{s.name}</b><p>{s.custom ? s.description : tc(s.description)}</p>
          {s.custom && (
            <>
              <UseSkill skill={s} note={s.unverified ? t('Unverified, from {0}. Nobody has checked it for Cinderpanda. It switches off when its file changes', s.unverified) : s.withdrawn ? t('From the marketplace, but taken off the list since. Better switch it off') : s.reviewed ? t('From the marketplace, verified version {0}. It switches off when its file changes', s.reviewed) : t('You added this one. Read it first: it tells the model what to do. It switches off when its file changes')} onDone={() => { void load(false); }} onError={onError} />
              <details><summary>{t('What it says')}</summary><pre>{s.text}</pre></details>
            </>
          )}
        </li>
      ))}</ul>
    </>
  );
}
