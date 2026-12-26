// Theme and font pages. Both end in the same preview, which is drawn with real styles.
import { m, t } from '../i18n/index.ts';
import { Check, Copy, Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { Appearance, CustomFont, Settings, Theme, Typography } from '../../shared/types.ts';
import { api, importFont } from '../bridge.ts';
import { BUNDLED, isMono, loadCustomFonts, type Font, type FontKind } from '../fonts.ts';
import { COLOR_NAMES, DEFAULT_LOOK, DEFAULT_TYPE, THEMES, activeTheme, themeVars, typeVars } from '../theme.ts';

interface Props { settings: Settings; dark: boolean; onSave(p: Partial<Settings>): void; onError(e: unknown): void }

export function Slider({ label, value, min, max, step = 1, show, onChange }: { label: string; value: number; min: number; max: number; step?: number; show?: string; onChange(n: number): void }) {
  return <label className="slider"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} style={{ '--at': `${((value - min) / (max - min)) * 100}%` } as CSSProperties} onChange={(e) => onChange(Number(e.target.value))} /><output>{show ?? value}</output></label>;
}

export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange(v: T): void }) {
  return <div className="segments" role="radiogroup" aria-label={label}>{options.map(([id, name]) => <button type="button" key={id} role="radio" aria-checked={value === id} onClick={() => onChange(id)}>{name}</button>)}</div>;
}

function Preview({ vars, children }: { vars: Record<string, string>; children?: ReactNode }) {
  return (
    <div className="preview-pane" style={vars as CSSProperties} aria-label={t('Preview')}>
      <div className="pv-side"><b>{t('Cinderpanda')}</b><span className="on">{t('Inventory script')}</span><span>{t('Weekend plans')}</span></div>
      <div className="pv-main">
        <p className="pv-user">{t('Why does my sword hit twice?')}</p>
        <div className="pv-reply"><p>{t('The {0} event fires for every body part. Add a short {1}:').split(/(\{\d\})/).map((x) => (x === '{0}' ? <strong key={x}>Touched</strong> : x === '{1}' ? <a key={x}>cooldown</a> : x))}</p>
          <pre><span className="hljs-keyword">if</span> cooldown[player] <span className="hljs-keyword">then return end</span>{'\n'}cooldown[player] = <span className="hljs-literal">true</span> <span className="hljs-comment">-- 0.5 s, zażółć</span></pre></div>
        <div className="pv-box"><span>{t('Ask Cinderpanda anything')}</span><i /></div>
        {children}
      </div>
    </div>
  );
}

// ---- themes ----
export function ThemePage({ settings, dark, onSave }: Props) {
  const a = settings.appearance;
  const [draft, setDraft] = useState<Theme>();
  const now = activeTheme(a, dark);
  const save = (p: Partial<Appearance>, extra: Partial<Settings> = {}) => onSave({ appearance: { ...a, ...p }, ...extra });
  // Choosing a theme of the other brightness also leaves "Like Windows", or nothing would change.
  const choose = (t: Theme, more: Partial<Appearance> = {}) => save({ ...more, [t.dark ? 'dark' : 'light']: t.id }, t.dark === dark ? {} : { theme: t.dark ? 'dark' : 'light' });
  const groups = [...new Set(THEMES.map((t) => t.group))].map((g) => [g, THEMES.filter((t) => t.group === g)] as const);
  const copyOf = (x: Theme) => setDraft({ ...structuredClone(x), id: crypto.randomUUID(), name: t('My {0}', x.name), group: m('Yours') });

  if (draft) {
    const exists = a.custom.some((t) => t.id === draft.id);
    return (
      <div className="theme-editor">
        <div className="page-head"><input className="theme-name" value={draft.name} maxLength={40} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label={t('Theme name')} />
          <Segments label={t('Brightness')} value={draft.dark ? 'dark' : 'light'} options={[['light', t('Light')], ['dark', t('Dark')]]} onChange={(v) => setDraft({ ...draft, dark: v === 'dark' })} /></div>
        <div className="editor-split">
          <ul className="colors">{COLOR_NAMES.map(([key, name]) => (
            <li key={key}><label><input type="color" value={draft.colors[key]} onChange={(e) => setDraft({ ...draft, colors: { ...draft.colors, [key]: e.target.value } })} /><span>{t(name)}</span><code>{draft.colors[key]}</code></label></li>
          ))}</ul>
          <div><Preview vars={themeVars(draft, a)} /><p className="hint">{t('If a text colour would be hard to read, Cinderpanda shifts it just enough.')}</p></div>
        </div>
        <div className="row">
          <button className="primary" onClick={() => { const t = { ...draft, name: draft.name.trim() || 'My theme' }; choose(t, { custom: exists ? a.custom.map((c) => (c.id === t.id ? t : c)) : [...a.custom, t] }); setDraft(undefined); }}>{t('Save and use')}</button>
          <button className="quiet" onClick={() => setDraft(undefined)}>{t('Cancel')}</button>
          {exists && <button className="quiet push" onClick={() => { save({ custom: a.custom.filter((c) => c.id !== draft.id), ...(a.light === draft.id ? { light: 'cinder-day' } : {}), ...(a.dark === draft.id ? { dark: 'cinder-night' } : {}) }); setDraft(undefined); }}><Trash2 size={15} />{t('Delete theme')}</button>}
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="field"><span>{t('Brightness')}<small>{t('With "Like Windows", Cinderpanda keeps one light and one dark theme and switches between them')}</small></span>
        <Segments label={t('Brightness')} value={settings.theme} options={[['system', t('Like Windows')], ['light', t('Light')], ['dark', t('Dark')]]} onChange={(theme) => onSave({ theme })} /></div>
      <div className="theme-groups">
        <section><h4>{t('Yours')}</h4><div className="themes">
          {a.custom.map((x) => <ThemeCard key={x.id} theme={x} look={a} on={now.id === x.id} onClick={() => choose(x)} action={<button className="icon" onClick={() => setDraft(x)} aria-label={t('Edit {0}', x.name)}><Pencil size={13} /></button>} />)}
          <button className="theme-new" onClick={() => copyOf(now)}><Plus size={17} />{t('Make a theme')}<small>{t('from {0}', now.name)}</small></button>
        </div></section>
        {groups.map(([g, list]) => <section key={g}><h4>{t(g)}</h4><div className="themes">{list.map((x) => <ThemeCard key={x.id} theme={x} look={a} on={now.id === x.id} onClick={() => choose(x)} action={<button className="icon" onClick={() => copyOf(x)} aria-label={t('Customize {0}', x.name)} title={t('Customize a copy')}><Copy size={13} /></button>} />)}</div></section>)}
      </div>
      <h3>{t('Shape and spacing')}</h3>
      <div className="field"><span>{t('Density')}</span><Segments label={t('Density')} value={a.density} options={[['compact', t('Compact')], ['comfortable', t('Comfortable')], ['spacious', t('Spacious')]]} onChange={(density) => save({ density })} /></div>
      <Slider label={t('Contrast')} value={a.contrast} min={0} max={100} step={5} show={a.contrast === 50 ? t('Normal') : `${a.contrast > 50 ? '+' : ''}${a.contrast - 50}`} onChange={(contrast) => save({ contrast })} />
      <Slider label={t('Rounded corners')} value={a.radius} min={0} max={20} show={`${a.radius} px`} onChange={(radius) => save({ radius })} />
      <div className="row"><button onClick={() => onSave({ theme: 'system', appearance: { ...a, light: 'cinder-day', dark: 'cinder-night', ...DEFAULT_LOOK } })}><RotateCcw size={15} />{t('Back to Cinderpanda\'s look')}</button></div>
    </>
  );
}

function ThemeCard({ theme: t, look, on, onClick, action }: { theme: Theme; look: Appearance; on: boolean; onClick(): void; action: ReactNode }) {
  return (
    <div className={`theme${on ? ' on' : ''}`}>
      <button className="theme-pick" onClick={onClick} aria-pressed={on}>
        <span className="swatch" style={themeVars(t, look) as CSSProperties}><i className="sw-side" /><i className="sw-user" /><i className="sw-line" /><i className="sw-line short" /><i className="sw-box"><b /></i></span>
        <span className="theme-label">{on && <Check size={14} />}{t.name}</span>
      </button>
      {action}
    </div>
  );
}

// ---- fonts ----
const PARTS = [['ui', m('Interface')], ['read', m('Messages')], ['code', m('Code')]] as const;

export function FontPage({ settings, dark, onSave, onError }: Props) {
  const saved = settings.typography;
  const [part, setPart] = useState<(typeof PARTS)[number][0]>('ui');
  const [trial, setTrial] = useState<string>(); // only previewed until "Use this font"
  const [query, setQuery] = useState('');
  const [more, setMore] = useState<{ installed: string[]; custom: CustomFont[] }>({ installed: [], custom: [] });
  useEffect(() => { api('fonts').then(async (f) => { await loadCustomFonts(f.custom); setMore(f); }).catch(onError); }, [onError]);
  const save = (p: Partial<Typography>) => onSave({ typography: { ...saved, ...p } });

  const fonts = useMemo<Font[]>(() => [
    ...more.custom.map((f) => ({ ...f, kind: 'Yours' as FontKind })), ...BUNDLED,
    ...more.installed.filter((n) => !BUNDLED.some((b) => b.family === n)).map((family) => ({ family, kind: 'On this PC' as FontKind })),
  ], [more]);
  const monoHere = useMemo(() => new Set(more.installed.filter(isMono)), [more.installed]);
  const list = fonts.filter((f) => f.family.toLowerCase().includes(query.trim().toLowerCase())
    && (part !== 'code' ? f.kind !== m('Code') : f.kind === m('Code') || f.kind === 'Yours' || monoHere.has(f.family)));
  const kinds = [...new Set(list.map((f) => f.kind))];
  const picked = trial ?? saved[part];
  const add = async () => {
    try {
      const f = await importFont();
      if (!f) return;
      await loadCustomFonts([f]);
      setMore((m) => ({ ...m, custom: [...m.custom.filter((c) => c.file !== f.file), f] }));
      setTrial(f.family);
    } catch (e) { onError(e); }
  };
  return (
    <>
      <div className="page-head">
        <Segments label={t('Where the font is used')} value={part} options={PARTS.map(([id, name]) => [id, t(name)] as const)} onChange={(p) => { setPart(p); setTrial(undefined); }} />
        <button onClick={() => { void add(); }}><Plus size={15} />{t('Import a font')}</button>
      </div>
      <div className="font-split">
        <div>
          <label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search {0} fonts', fonts.length)} /></label>
          <div className="font-list" role="listbox" aria-label={t('Fonts')}>
            {kinds.map((k) => (
              <section key={k}><h4>{t(k)}</h4>{list.filter((f) => f.kind === k).map((f) => (
                <div key={f.family + (f.file ?? '')} className="font-row">
                  <button role="option" aria-selected={picked === f.family} style={{ fontFamily: `"${f.family} Variable", "${f.family}", sans-serif` }} onClick={() => setTrial(f.family)}>{f.family}{saved[part] === f.family && <Check size={14} />}</button>
                  {f.file && <button className="icon" aria-label={t('Remove {0}', f.family)} onClick={() => { api('removeFont', { file: f.file! }).then(() => { setMore((m) => ({ ...m, custom: m.custom.filter((c) => c.file !== f.file) })); const back = Object.fromEntries(PARTS.filter(([p]) => saved[p] === f.family).map(([p]) => [p, DEFAULT_TYPE[p]])); if (Object.keys(back).length) save(back); setTrial(undefined); }).catch(onError); }}><Trash2 size={13} /></button>}
                </div>
              ))}</section>
            ))}
            {!list.length && <p className="none">{t('No font matches that.')}</p>}
          </div>
        </div>
        <div>
          <Preview vars={{ ...themeVars(activeTheme(settings.appearance, dark), settings.appearance), ...typeVars({ ...saved, [part]: picked }) }} />
          <div className="row">
            <button className="primary" disabled={picked === saved[part]} onClick={() => { save({ [part]: picked }); setTrial(undefined); }}>{picked === saved[part] ? t('Using {0}', picked) : t('Use {0}', picked)}</button>
            {part !== 'code' && <button className="quiet" onClick={() => { save({ ui: picked, read: picked }); setTrial(undefined); }}>{t('Use for interface and messages')}</button>}
          </div>
        </div>
      </div>
      <h3>{t('Size and readability')}</h3>
      <Slider label={t('Interface size')} value={saved.uiSize} min={12} max={20} step={0.5} show={`${saved.uiSize} px`} onChange={(uiSize) => save({ uiSize })} />
      <Slider label={t('Message size')} value={saved.readSize} min={13} max={24} step={0.5} show={`${saved.readSize} px`} onChange={(readSize) => save({ readSize })} />
      <Slider label={t('Code size')} value={saved.codeSize} min={11} max={20} step={0.5} show={`${saved.codeSize} px`} onChange={(codeSize) => save({ codeSize })} />
      <Slider label={t('Weight')} value={saved.weight} min={300} max={600} step={25} show={saved.weight === 400 ? 'Regular' : String(saved.weight)} onChange={(weight) => save({ weight })} />
      <Slider label={t('Line height')} value={saved.lineHeight} min={1.3} max={2.1} step={0.05} show={saved.lineHeight.toFixed(2)} onChange={(lineHeight) => save({ lineHeight })} />
      <div className="row"><button onClick={() => { setTrial(undefined); onSave({ typography: DEFAULT_TYPE }); }}><RotateCcw size={15} />{t('Back to the default fonts')}</button></div>
    </>
  );
}
