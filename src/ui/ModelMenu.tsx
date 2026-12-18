// The quick menu next to the message box: models that can be used right now.
import { ArrowRight, Check, ChevronDown, Globe, HardDrive } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ProviderStatus, Target, Task } from '../shared/types.ts';

export const same = (a: Target, b: Target) => a.provider === b.provider && a.model === b.model;
export const labelOf = (providers: ProviderStatus[], t: Target) => providers.find((p) => p.id === t.provider)?.models.find((m) => m.id === t.model)?.label ?? t.model;

interface Props { providers: ProviderStatus[]; value: Target; running?: Task; onNext(t: Target): void; onSwitch(t: Target): void; onOpen(): void; onBrowse(): void }

export function ModelMenu({ providers, value, running, onNext, onSwitch, onOpen, onBrowse }: Props) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(false); // change the running task instead of the next message
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    addEventListener('pointerdown', away);
    addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc); };
  }, [open]);
  const forTask = !!running && now;
  const marked = forTask ? running : value;
  const web = value.provider === 'relay';
  return (
    <div className="picker" ref={ref}>
      <button type="button" className="picker-button" onClick={() => { if (!open) { onOpen(); setNow(!!running); } setOpen(!open); }} aria-expanded={open} aria-haspopup="menu">
        {web ? <Globe size={14} /> : <HardDrive size={14} />}{labelOf(providers, value)}<ChevronDown size={14} />
      </button>
      {open && (
        <div className="menu" role="menu">
          {running && (
            <div className="menu-scope">
              <div className="segments" role="radiogroup" aria-label="What to change">
                <button type="button" role="radio" aria-checked={now} onClick={() => setNow(true)}>This task, now</button>
                <button type="button" role="radio" aria-checked={!now} onClick={() => setNow(false)}>Next message</button>
              </div>
              <p>{now ? 'The new model takes over where this one is. Nothing is lost or repeated.' : 'The running task keeps its model.'}</p>
            </div>
          )}
          <div className="menu-list">
            {providers.filter((p) => p.models.length).map((p) => (
              <div key={p.id} className="menu-group">
                <h4>{p.kind === 'relay' ? 'Websites' : `On this PC${p.id === 'ollama' ? '' : `, ${p.label}`}`}{p.kind === 'relay' && <small>you paste and copy</small>}</h4>
                {p.models.map((m) => {
                  const t = { provider: p.id, model: m.id };
                  const on = same(t, marked);
                  return (
                    <button type="button" key={m.id} role="menuitemradio" aria-checked={on} onClick={() => { if (forTask) onSwitch(t); else onNext(t); setOpen(false); }}>
                      <span>{m.label}{!m.caps.tools && <small>no tools</small>}</span>{on && <Check size={15} />}
                    </button>
                  );
                })}
              </div>
            ))}
            {!providers.some((p) => p.kind === 'local' && p.models.length) && <p className="menu-none">No local model is available. Open all models to see why.</p>}
          </div>
          <button type="button" className="menu-all" onClick={() => { setOpen(false); onBrowse(); }}>All models<ArrowRight size={15} /></button>
        </div>
      )}
    </div>
  );
}
