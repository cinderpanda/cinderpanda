// An action of the user's own: a button that does several steps on the page, or a dropdown whose choices do.
import { CircleDot, Crosshair, FlaskConical, ListPlus, ListTree, Power, Trash2, X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { fixFor, isRisky, MOST_CHOICES, MOST_STEPS, type ActionStep, type CustomAction, type Picked, type Run, type Shown, type Tried } from '../../shared/website.ts';
import { m, t, tc } from '../i18n/index.ts';

const RUN: Record<Run, string> = { click: m('Click it'), on: m('Switch it on'), off: m('Switch it off'), text: m('Write a text into it'), choose: m('Choose from a list'), hover: m('Point at it') };
const WHEN: Record<CustomAction['when'], string> = { manual: m('Only when I press it'), newChat: m('At the start of every new chat'), message: m('Before every message') };

// What a part of the page says, for a list of steps.
export const saysOf = (p?: Picked) => (p ? p.name || p.list.find((l) => l.text)?.text || /\[(?:aria-label|title|placeholder)="([^"]+)"/.exec(p.list.map((l) => l.css).join(' '))?.[1] || '' : '');

// A problem or a result, and what usually helps.
export function Told({ tried }: { tried?: Tried | 'busy' }) {
  if (!tried || tried === 'busy') return null;
  const fix = tried.ok ? '' : fixFor(tried.text);
  return <div className="part-told" role="status"><p className={`part-tried tone ${tried.ok ? 'good' : 'bad'}`}>{tc(tried.text)}</p>{fix && <p className="fix">{t('What you can do: {0}', t(fix))}</p>}</div>;
}

type Found = { name: string; steps: ActionStep[] };
interface Tools {
  locked: boolean; open: boolean;
  pick(what: string, name: string, take: (p: Picked) => void): void;
  record(name: string, take: (steps: ActionStep[], others: Shown['others']) => void): void;
  read(name: string, take: (choices: Found[], from: Picked) => void): void;
}
// why: what is wrong with it on the page right now
interface Props extends Tools { action: CustomAction; status: ReactNode; why: string; tried: Record<string, Tried | 'busy'>; onChange(p: Partial<CustomAction>): void; onTry(choice?: string): void; onRemove(): void }

export function OwnAction({ action: a, status, why, tried, onChange, onTry, onRemove, ...tools }: Props) {
  const { locked, open, read, record } = tools;
  const name = a.name || t('Unnamed action');
  const key = `custom:${a.id}`;
  const risky = isRisky(a);
  const now = useRef(a); // recording takes a while, and names may be changed meanwhile
  now.current = a;
  const setChoice = (id: string, p: Partial<CustomAction['choices'][number]>) => onChange({ choices: now.current.choices.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  // Choices with the same name are read anew, the others stay.
  const take = (list: Found[], from: Picked) => {
    const { name: called, choices } = now.current;
    const kept = choices.map((c) => { const next = list.find((x) => x.name === c.name); return next ? { ...c, steps: next.steps } : c; });
    const added = list.filter((x) => !choices.some((c) => c.name === x.name)).map((x) => ({ ...x, id: crypto.randomUUID() }));
    onChange({ name: called || saysOf(from).slice(0, 60) || t('Choices'), choices: [...kept, ...added].slice(0, MOST_CHOICES) });
  };
  // One choice was shown on the page. The others in its list have the same way to them.
  const showed = (steps: ActionStep[], others: Shown['others']) => {
    const [way, end] = [steps.slice(0, -1), steps.at(-1)!];
    const list = others.length > 1 ? others.map((o) => ({ name: o.name, steps: [...way, { ...end, target: o.target }] })) : [{ name: (end.text || saysOf(end.target)).slice(0, 60) || t('Choice {0}', now.current.choices.length + 1), steps }];
    // What it opens from gives the name, without the choice that is set there now.
    const from = way.at(-1)?.target ?? end.target!;
    const short = from.list.flatMap((l) => l.text ?? []).sort((x, y) => x.length - y.length)[0];
    take(list, { ...from, name: short ?? from.name });
  };
  if (a.off) return (
    <li className="part own-action part-off">
      <div className="part-head"><b>{name}</b><em className="tone">{t('Switched off')}</em></div>
      <small>{t('It is not in the chat and never runs by itself. Its steps stay here.')}</small>
      <div className="row"><button onClick={() => onChange({ off: undefined })}><Power size={14} />{t('Switch on')}</button><button className="quiet" disabled={locked} onClick={onRemove}><Trash2 size={14} />{t('Delete action')}</button></div>
    </li>
  );
  return (
    <li className="part own-action">
      <div className="part-head"><b>{name}</b>{status}</div>
      {why && <Told tried={{ ok: false, text: why }} />}
      <div className="part-fields">
        <label>{t('Name')}<input value={a.name} maxLength={60} onChange={(e) => onChange({ name: e.target.value })} /></label>
        <label>{t('Shown in the chat as')}<select value={a.kind} onChange={(e) => onChange({ kind: e.target.value as CustomAction['kind'] })}><option value="button">{t('A button')}</option><option value="menu">{t('A dropdown')}</option></select></label>
        <label>{t('When')}<select value={a.when} disabled={risky} onChange={(e) => onChange({ when: e.target.value as CustomAction['when'] })}>{(Object.keys(WHEN) as CustomAction['when'][]).map((w) => <option key={w} value={w}>{t(WHEN[w])}</option>)}</select></label>
      </div>
      {risky && <p className="hint">{t('Because of its name, this is only done when you press it yourself.')}</p>}
      {a.kind === 'button' ? <Steps name={name} steps={a.steps} onChange={(steps) => onChange({ steps })} {...tools} /> : <>
        <div className="row"><button disabled={locked} onClick={() => read(name, take)}><ListTree size={14} />{t('Read the choices from the page')}</button><button disabled={locked} onClick={() => record(name, showed)}><CircleDot size={14} />{t('Show one choice on the page')}</button></div>
        <p className="hint">{t('Click the dropdown on the page once. Cinderpanda opens it and takes over what is in it.')} {t('If it is inside a menu, show one choice instead: go to it with the mouse as always and click it, then press Done. The other choices beside it are added too.')}</p>
        {a.choices.length > 0 && <ul className="own-choices">{a.choices.map((c) => (
          <li key={c.id}>
            <details><summary>{c.name || t('Unnamed choice')}<small>{t('Steps: {0}', c.steps.length)}</small></summary>
              <label className="field stack"><span>{t('Name')}</span><input value={c.name} maxLength={60} onChange={(e) => setChoice(c.id, { name: e.target.value })} /></label>
              <Steps name={`${name}: ${c.name}`} steps={c.steps} onChange={(steps) => setChoice(c.id, { steps })} {...tools} />
              <div className="row">
                <button className="quiet" disabled={locked || !open || !c.steps.length || tried[`${key}:${c.id}`] === 'busy'} onClick={() => onTry(c.id)}><FlaskConical size={14} />{t('Try it')}</button>
                <button className="quiet" onClick={() => onChange({ choices: a.choices.filter((x) => x.id !== c.id) })}><Trash2 size={14} />{t('Remove')}</button>
              </div>
            </details>
            <Told tried={tried[`${key}:${c.id}`]} />
          </li>
        ))}</ul>}
      </>}
      <Told tried={tried[key]} />
      <div className="row">
        {a.kind === 'menu' && <button disabled={a.choices.length >= MOST_CHOICES} onClick={() => onChange({ choices: [...a.choices, { id: crypto.randomUUID(), name: t('Choice {0}', a.choices.length + 1), steps: [] }] })}><ListPlus size={14} />{t('Add a choice')}</button>}
        {a.kind === 'button' && <button className="quiet" disabled={locked || !open || !a.steps.length || tried[key] === 'busy'} onClick={() => onTry()}><FlaskConical size={14} />{t('Try it')}</button>}
        <button className="quiet" disabled={locked} onClick={() => onChange({ off: true })}><Power size={14} />{t('Switch off')}</button>
        <button className="quiet" disabled={locked} onClick={onRemove}><Trash2 size={14} />{t('Delete action')}</button>
      </div>
    </li>
  );
}

function Steps({ name, steps, onChange, locked, pick, record }: Tools & { name: string; steps: ActionStep[]; onChange(s: ActionStep[]): void }) {
  const set = (i: number, p: Partial<ActionStep>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...p } : s)));
  return (
    <>
      {steps.length > 0 && <ol className="own-steps">{steps.map((s, i) => (
        <li key={i}>
          <select value={s.run} aria-label={t('What to do')} onChange={(e) => set(i, { run: e.target.value as Run })}>{(Object.keys(RUN) as Run[]).map((r) => <option key={r} value={r}>{t(RUN[r])}</option>)}</select>
          <span title={saysOf(s.target)}>{s.target ? saysOf(s.target) || t('A part without a name') : t('Not chosen yet')}</span>
          <button className="icon" disabled={locked} onClick={() => pick(s.run, name, (target) => set(i, { target }))} aria-label={t('Choose another')} title={t('Choose another')}><Crosshair size={14} /></button>
          <button className="icon" onClick={() => onChange(steps.filter((_, j) => j !== i))} aria-label={t('Remove step {0}', i + 1)} title={t('Remove')}><X size={14} /></button>
          {(s.run === 'text' || s.run === 'choose') && <input value={s.text} aria-label={s.run === 'text' ? t('Text to write') : t('Choice in the list')} placeholder={s.run === 'text' ? t('Text to write') : t('Choice in the list')} onChange={(e) => set(i, { text: e.target.value })} />}
        </li>
      ))}</ol>}
      <div className="row">
        <button disabled={locked} onClick={() => record(name, onChange)}><CircleDot size={14} />{steps.length ? t('Record again') : t('Record')}</button>
        <button className="quiet" disabled={locked || steps.length >= MOST_STEPS} onClick={() => pick('click', name, (target) => onChange([...steps, { target, run: 'click', text: '' }]))}><Crosshair size={14} />{t('Add one step')}</button>
      </div>
    </>
  );
}
