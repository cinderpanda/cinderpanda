import { Blocks, BookOpen, Check, Cpu, Palette, RefreshCw, ShieldCheck, SlidersHorizontal, Type, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Permissions } from '../../shared/permissions.ts';
import type { ConnectionStatus, RelayRequest, Settings, SkillInfo, Target } from '../../shared/types.ts';
import { api } from '../bridge.ts';
import { PandaOnSwing } from '../Companion.tsx';
import { Guides } from './Guides.tsx';
import { FontPage, ThemePage } from './Looks.tsx';
import { Models } from './Models.tsx';
import { PermissionsPage } from './Permissions.tsx';

export type Page = 'general' | 'guides' | 'permissions' | 'models' | 'theme' | 'fonts' | 'connections';
const PAGES = [['general', 'General', SlidersHorizontal], ['guides', 'Setup guide', BookOpen], ['permissions', 'Permissions', ShieldCheck], ['models', 'Models', Cpu], ['connections', 'Connections', Blocks], ['theme', 'Theme', Palette], ['fonts', 'Fonts', Type]] as const;

interface Props { permissions: Permissions; relays: RelayRequest[]; copied: string[]; onPermissions(p: Permissions): void; page: Page; settings: Settings; dark: boolean; current: Target; running: boolean; onPage(p: Page): void; onSave(p: Partial<Settings>): void; onUse(t: Target): void; onSwitch(t: Target): void; onClose(): void }

export function SettingsDialog({ permissions, relays, copied, onPermissions, page, settings, dark, current, running, onPage, onSave, onUse, onSwitch, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => setError(''), [page]);
  // Text that is still being typed is saved when its field loses focus.
  const close = () => { (document.activeElement as HTMLElement | null)?.blur(); onClose(); };
  const props = { settings, dark, onSave, onError: fail };
  return (
    <dialog ref={ref} className="settings" onCancel={(e) => { e.preventDefault(); close(); }} aria-labelledby="settings-title">
      <nav aria-label="Settings">
        <h2 id="settings-title">Settings</h2>
        {PAGES.map(([id, name, Icon]) => <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => onPage(id)}><Icon size={16} /><span>{name}</span></button>)}
      </nav>
      <div className={`settings-page page-${page}`}>
        <header><h2>{PAGES.find(([id]) => id === page)![1]}</h2><button className="icon" onClick={close} aria-label="Close settings"><X size={18} /></button></header>
        {error && <div className="error-bar" role="alert"><span>{error}</span><button className="link" onClick={() => setError('')}>Dismiss</button></div>}
        {page === 'general' && <General {...props} />}
        {page === 'guides' && <Guides relays={relays} copied={copied} onUse={onUse} onPage={onPage} onClose={close} onError={fail} />}
        {page === 'permissions' && <PermissionsPage value={permissions} onChange={onPermissions} onError={fail} />}
        {page === 'models' && <Models current={current} running={running} onUse={onUse} onSwitch={onSwitch} onError={fail} />}
        {page === 'connections' && <Connections {...props} />}
        {page === 'theme' && <ThemePage {...props} />}
        {page === 'fonts' && <FontPage {...props} />}
      </div>
    </dialog>
  );
}

interface PageProps { settings: Settings; onSave(p: Partial<Settings>): void; onError(e: unknown): void }

function Switch({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange(v: boolean): void }) {
  return <label className="field"><span>{label}{note && <small>{note}</small>}</span><input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>;
}

function General({ settings, onSave }: PageProps) {
  const [custom, setCustom] = useState(settings.customInstructions);
  const c = settings.companion;
  return (
    <>
      <label className="field stack"><span>Your instructions<small>Ember follows these in every chat</small></span>
        <textarea rows={5} value={custom} onChange={(e) => setCustom(e.target.value)} onBlur={() => { if (custom !== settings.customInstructions) onSave({ customInstructions: custom }); }} placeholder="For example: Keep answers short. I build games in Roblox Studio." />
      </label>
      <Switch label="Let local models think first" note="Slower, but often better on harder questions" checked={settings.localThinking} onChange={(localThinking) => onSave({ localThinking })} />
      <h3>Companion</h3>
      <div className="companion-settings">
        <div className="companion-sample"><PandaOnSwing pose={c.show ? 'idle' : 'thinking'} /></div>
        <div>
          <Switch label="Show the panda" note="It shows what Ember is doing: thinking, searching, reading, coding" checked={c.show} onChange={(show) => onSave({ companion: { ...c, show } })} />
          <Switch label="Calm movement" note="It changes poses but doesn't swing or look around" checked={c.calm} onChange={(calm) => onSave({ companion: { ...c, calm } })} />
        </div>
      </div>
      <p className="about">Ember 0.3, powered by Gloss 1. Your chats and pictures stay on this PC, except what you paste into websites or type in the browser.</p>
    </>
  );
}

const STATE: Record<ConnectionStatus['state'], string> = { 'not-installed': 'Not installed', off: 'Off', connecting: 'Connecting', waiting: 'Not connected', connected: 'Connected', error: 'Problem' };

function Connections({ settings, onSave, onError }: PageProps) {
  const [data, setData] = useState<{ connections: ConnectionStatus[]; skills: SkillInfo[] }>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (retry: boolean) => { setBusy(retry); try { setData(await api('connections', { retry })); } catch (e) { onError(e); } finally { setBusy(false); } }, [onError]);
  useEffect(() => { void load(true); const t = setInterval(() => { void load(false); }, 5000); return () => clearInterval(t); }, [load, settings.roblox]);
  if (!data) return <p className="loading">Checking connections</p>;
  return (
    <>
      {data.connections.map((c) => (
        <section key={c.id} className="connection">
          <div className="connection-head">
            <h3>{c.name}</h3><em className={`state ${c.state}`}>{STATE[c.state]}</em>
            <button className="icon" disabled={busy} onClick={() => { void load(true); }} aria-label="Check again" title="Check again"><RefreshCw size={15} className={busy ? 'spin' : ''} /></button>
            <input type="checkbox" role="switch" checked={settings.roblox} onChange={(e) => onSave({ roblox: e.target.checked })} aria-label={`Use ${c.name}`} />
          </div>
          <p>{c.detail}</p>
          {c.checks.length > 0 && <ol className="checks">{c.checks.map((k) => <li key={k.label} className={k.ok ? 'ok' : 'bad'}><i>{k.ok ? <Check size={13} /> : <X size={13} />}</i><span>{k.ok ? k.label : `Not yet: ${k.label}`}{k.help && <small>{k.help}</small>}</span></li>)}</ol>}
          {c.tools.length > 0 && (
            <details><summary>{c.tools.length} tools, from Roblox's own MCP server</summary>
              <ul className="tool-list">{[...c.tools].sort((a, b) => Number(a.asks) - Number(b.asks)).map((t) => <li key={t.name}><span>{t.title}</span><small>{t.asks ? 'Asks first' : 'Only reads'}</small></li>)}</ul>
            </details>
          )}
        </section>
      ))}
      <h3>Skills</h3>
      <p className="hint">A skill is written know-how that Ember loads when a chat needs it. The connection above provides the tools.</p>
      <ul className="skills">{data.skills.map((s) => <li key={s.name}><b>{s.name}</b><p>{s.description}</p>{s.custom && <small>Yours</small>}</li>)}</ul>
    </>
  );
}
