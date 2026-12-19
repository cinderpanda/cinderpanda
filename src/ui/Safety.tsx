// What happens to a chat with this model, shown wherever a model is picked.
import { Check, Info, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { Safety } from '../shared/types.ts';
import { m, t, tc } from './i18n/index.ts';

const TITLE = { here: m('Your chats stay on this PC'), leaves: m('Your chats leave this PC'), unknown: m('Runs on this PC, but made by a stranger') };
const ICON = { good: Check, note: Info, warn: TriangleAlert };

export function SafetyBox({ safety, folded }: { safety: Safety; folded?: boolean }) {
  const Shield = safety.stays === 'here' ? ShieldCheck : ShieldAlert;
  const points = <ul>{safety.points.map((p) => { const Icon = ICON[p.kind]; return <li key={p.text} className={p.kind}><Icon size={14} aria-hidden />{tc(p.text)}</li>; })}</ul>;
  return (
    <section className={`safety ${safety.stays}`}>
      <h4><Shield size={17} aria-hidden />{t(TITLE[safety.stays])}</h4>
      <p>{t('Your safety matters the most to us. Here is what we checked, and what to know.')}</p>
      {folded ? <details><summary>{t('What was checked')}</summary>{points}</details> : points}
    </section>
  );
}
