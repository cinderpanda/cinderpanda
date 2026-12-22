// What a provider offers people to read about how a model got to its answer. Closed at first, and
// not there at all when the model gave nothing. Cinderpanda never writes anything into it itself.
import { ChevronRight, Sparkle } from 'lucide-react';
import { useState } from 'react';
import type { Step } from '../shared/types.ts';
import { t } from './i18n/index.ts';

export function Reasoning({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false);
  const parts = steps.filter((s) => s.reasoning?.trim());
  if (!parts.length) return null;
  return (
    <section className={`activity reasoning${open ? ' open' : ''}`}>
      <button className="activity-bar" onClick={() => setOpen(!open)} aria-expanded={open}><Sparkle size={15} /><span className="activity-label">{t('How the model got there')}</span><ChevronRight size={15} className="chevron" /></button>
      {open && <div className="reasoning-text">{parts.map((s) => <p key={s.id}>{s.reasoning!.trim()}</p>)}<small>{t('From the model or its provider. It can be incomplete or wrong.')}</small></div>}
    </section>
  );
}
