// The website's own switches for thinking and search, next to the message box. One click sets them on its page.
import { Brain, Check, ChevronDown, Globe, MousePointerClick } from 'lucide-react';
import { useState } from 'react';
import { isRisky, type CustomAction, type Done, type SiteInfo, type SiteLive, type SwitchId } from '../../shared/website.ts';
import { api, website } from '../bridge.ts';
import { m, t } from '../i18n/index.ts';
import { usePopover } from '../popover.ts';
import { useSites } from './store.ts';

const NAMES: Record<SwitchId, { name: string; on: string; off: string }> = {
  think: { name: m('Thinking'), on: m('Thinking is on for this website. Click to switch it off'), off: m('Thinking is off for this website. Click to switch it on') },
  search: { name: m('Search'), on: m('Search is on for this website. Click to switch it off'), off: m('Search is off for this website. Click to switch it on') },
};

interface Props { id: string; running: boolean; onError(e: unknown): void; onSetUp(id: string): void }
export function SiteSwitches(props: Props) {
  const { list, live } = useSites();
  const info = list.find((x) => x.site.id === props.id);
  return info ? <>{(['think', 'search'] as const).filter((k) => !info.site.off.includes(k)).map((k) => <OnOff key={k} k={k} info={info} live={live[props.id]} {...props} />)}
    {info.site.custom.map((a, i) => (a.off ? null : (a.kind === 'menu' ? a.choices.length > 0 && <Dropdown key={a.id} a={a} n={i} info={info} {...props} /> : a.when === 'manual' && a.steps.length > 0 && <Press key={a.id} a={a} info={info} {...props} />)))}</> : null;
}

// The user's own actions. Each does all of its steps on the page with one click here.
const sure = (name: string) => confirm(t('"{0}" sounds like something that can\'t be taken back or costs money. It is done on the website at once.', name));
function Press({ a, info, running, onError }: Props & { a: CustomAction; info: SiteInfo }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (isRisky(a) && !sure(a.name)) return;
    setBusy(true);
    try { const { problem } = await website<Done>('perform', info.site.id, { id: a.id }); if (problem) onError(new Error(problem)); } catch (e) { onError(e); } finally { setBusy(false); }
  };
  return <button type="button" className="picker-button own-button" disabled={running || busy} onClick={() => { void go(); }} title={t('Does this on the website: {0}', a.name)}><MousePointerClick size={15} /><span className={busy ? 'shimmer' : ''}>{a.name}</span></button>;
}
function Dropdown({ a, n, info, running, onError, onSetUp }: Props & { a: CustomAction; n: number; info: SiteInfo }) {
  const { open, setOpen, ref, show } = usePopover();
  const [busy, setBusy] = useState(false);
  const { id, custom } = info.site;
  const now = a.choices.find((c) => c.id === a.choice);
  const take = async (choice: string) => {
    setOpen(false);
    if (isRisky(a, choice) && !sure(a.choices.find((c) => c.id === choice)!.name)) return;
    setBusy(true);
    try {
      const { problem } = await website<Done>('perform', id, { id: a.id, choice });
      if (problem) onError(new Error(problem));
      else await api('saveSite', { id, patch: { custom: custom.map((x) => (x.id === a.id ? { ...x, choice } : x)) } }); // shown only once it really was taken
    } catch (e) { onError(e); } finally { setBusy(false); }
  };
  const anchor = `--own-${n}`;
  return (
    <div className="picker own-menu" ref={ref}>
      <button type="button" className="picker-button own-button" style={{ anchorName: anchor }} disabled={busy} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={[a.name, running && t('The running task keeps its mode. This is for your next message.')].filter(Boolean).join('. ')}><span className={busy ? 'shimmer' : ''}>{now ? `${a.name}: ${now.name}` : a.name}</span><ChevronDown size={14} /></button>
      {open && (
        <div className="menu" popover="manual" role="menu" aria-label={a.name} style={{ positionAnchor: anchor }} ref={show}>
          <div className="menu-list"><div className="menu-group">{a.choices.map((c) => <button key={c.id} type="button" role="menuitemradio" aria-checked={c.id === a.choice} disabled={!c.steps.length} onClick={() => { void take(c.id); }}><span>{c.name}</span>{c.id === a.choice && <Check size={15} />}</button>)}</div></div>
          <div className="menu-foot"><button type="button" onClick={() => { setOpen(false); onSetUp(id); }}>{t('Change the choices')}</button></div>
        </div>
      )}
    </div>
  );
}

function OnOff({ k, info, live, running, onError, onSetUp }: Props & { k: SwitchId; info: SiteInfo; live?: SiteLive }) {
  const { open, setOpen, ref, show } = usePopover();
  const { id, [k]: wish } = info.site;
  const { name, on: isOn, off: isOff } = NAMES[k];
  const seen = live?.open && live.page ? live.page.checks[k] : info.saved.checks?.[k];
  const known = !!seen?.usable && typeof seen.on === 'boolean';
  // What was chosen here counts. Before that, it is shown the way it is on the page.
  const on = wish === 'keep' ? seen?.on === true : wish === 'on';
  const flip = async () => {
    setOpen(!known && !on);
    try {
      await api('saveSite', { id, patch: { [k]: on ? 'off' : 'on' } });
      const { problem } = live?.open ? await website<{ problem?: string }>('flip', id, { id: k, on: !on }) : {};
      if (problem && known) onError(new Error(problem));
    } catch (e) { onError(e); }
  };
  const Icon = k === 'think' ? Brain : Globe;
  return (
    <div className={`picker switch-${k}`} ref={ref} data-tour={k === 'think' ? 'think' : undefined}>
      <button type="button" className="picker-button think-button switch-button" aria-pressed={on} aria-label={t(name)} onClick={() => { void flip(); }} title={[t(on ? isOn : isOff), running && t('The running task keeps its mode. This is for your next message.')].filter(Boolean).join('. ')}>
        <Icon size={15} /><span>{t(name)}</span>
      </button>
      {open && (
        <div className="menu switch-menu" role="dialog" aria-label={t(name)} popover="manual" ref={show}>
          <p role="status">{seen?.usable ? t('This part of the page doesn\'t say whether it is on or off, so Cinderpanda can\'t switch it.') : t('Cinderpanda doesn\'t see a switch for this on the page right now. Some websites show it only after the first message. As soon as it is there, it is set before your next message.')}</p>
          <button type="button" onClick={() => { setOpen(false); onSetUp(id); }}>{t('Choose it on the page')}</button>
        </div>
      )}
    </div>
  );
}
