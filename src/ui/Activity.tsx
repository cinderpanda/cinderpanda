import { ArrowLeftRight, Blocks, BookHeart, BookOpen, Check, ChevronRight, ClipboardCopy, ClipboardList, FileText, Globe, Image, ListChecks, ListTodo, MessageSquareText, MonitorCog, Puzzle, ShieldX, Sparkle, Terminal, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Reasoning } from './Reasoning.tsx';
import { isFinal, type PlanItem, type Step, type Task } from '../shared/types.ts';
import { fixFor } from '../shared/website.ts';
import { DEPTH } from '../shared/thinking.ts';
import { WEBSITE } from '../shared/website.ts';
import { CopyButton } from './CopyButton.tsx';
import { language, m, t, tc } from './i18n/index.ts';
import { Picture } from './pictures.tsx';

const ICONS = { extension: Puzzle, thinking: Sparkle, note: MessageSquareText, relay: ClipboardCopy, system: MonitorCog, files: FileText, powershell: Terminal, roblox: Blocks, skill: BookOpen, model: ArrowLeftRight, browser: Globe, clipboard: ClipboardList, plan: ListTodo, image: Image, memory: BookHeart };
// What a model wrote itself stays in its language; only Cinderpanda's own titles are translated.
const titleOf = (s: Step) => (s.kind === 'powershell' ? t(s.title) : tc(s.title, s.kind === 'note'));
const STATUS: Record<Step['status'], string> = {
  running: m('Running'), waiting: m('Waiting for you'), ok: '', failed: m('Failed'), denied: m('You rejected this'), blocked: m('Blocked, did not run'), cancelled: m('Stopped'), unknown: m('Interrupted, result unknown'),
};

const two = (n: number) => String(n).padStart(2, '0');
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

// Thinking steps without a note are from older versions and have nothing to say.
const worthShowing = (s: Step) => s.kind !== 'thinking' || !!s.note || s.status === 'running';

// The status line while Cinderpanda works, and the way into what it did.
export function Activity({ task, writing, reasoning }: { task: Task; writing: boolean; reasoning?: boolean }) {
  const [open, setOpen] = useState(false);
  const live = !isFinal(task.state);
  const now = useNow(live);
  const steps = task.steps.filter(worthShowing);
  const actions = task.steps.filter((s) => s.callId || s.kind === 'relay');

  const current = steps.findLast((s) => s.status === 'running' || s.status === 'waiting');
  const waiting = task.state === 'AWAITING_APPROVAL' || task.state === 'WAITING_RELAY';
  const failed = actions.filter((s) => s.status === 'failed').length;
  const blocked = actions.filter((s) => s.status === 'blocked').length;
  const time = clock((task.finishedAt ?? now) - task.startedAt);
  const label = live
    ? (writing && (!current || current.kind === 'thinking') ? t('Writing') : !current ? t('Working') : current.title === 'Thinking' ? t('Thinking...') : `${titleOf(current)}${current.kind === 'files' && current.note ? ` · ${tc(current.note)}` : ''}`)
    : task.state === 'COMPLETED' ? t('Completed in {0}', time) : t('Stopped after {0}', time);
  const count = [actions.length && t('Steps: {0}', actions.length), failed && t('failed: {0}', failed), blocked && t('blocked: {0}', blocked)].filter(Boolean).join(', ');
  const tokens = task.usage && task.usage.input + task.usage.output;

  return (
    <>
    <section className={`activity${open ? ' open' : ''}${live ? ' live' : ''}`}>
      <button className="activity-bar" onClick={() => setOpen(!open)} aria-expanded={open}>
        {live ? <Pulse waiting={waiting} /> : failed ? <TriangleAlert size={15} /> : blocked ? <ShieldX size={15} /> : <ListChecks size={15} />}
        <span className={`activity-label${live && !waiting ? ' shimmer' : ''}`} aria-live="polite">{label}</span>
        {live && <time className="activity-time" role="timer" aria-live="off">{time}</time>}
        {count && <span className="activity-count">{count}</span>}
        <ChevronRight size={15} className="chevron" />
      </button>
      {live && !!task.plan?.length && <Plan items={task.plan} />}
      {open && !live && !!task.plan?.length && <Plan items={task.plan} />}
      {open && ((task.depth && task.depth !== 'none') || tokens) && <p className="activity-facts">{[task.depth && task.depth !== 'none' && `${t('Thinking')}: ${t(DEPTH[task.depth].label)}`, tokens && t('{0} tokens, counted by the provider', tokens.toLocaleString(language()))].filter(Boolean).join('. ')}</p>}
      {open && <ol className="timeline">{steps.map((s) => <StepRow key={s.id} step={s} live={live} />)}</ol>}
    </section>
    {(reasoning || task.provider === WEBSITE) && <Reasoning steps={task.steps} website={task.provider === WEBSITE} />}
    </>
  );
}

function Plan({ items }: { items: PlanItem[] }) {
  return <ol className="plan" aria-label={t('Plan')}>{items.map((p, i) => <li key={i} className={p.state}><i aria-hidden>{p.state === 'done' && <Check size={11} />}</i>{p.text}</li>)}</ol>;
}

// A glowing coal with a ring of heat around it.
function Pulse({ waiting }: { waiting: boolean }) {
  return <span className={`pulse${waiting ? ' waiting' : ''}`} aria-hidden><i /><b /></span>;
}

function StepRow({ step, live }: { step: Step; live: boolean }) {
  const [open, setOpen] = useState(false);
  const Icon = step.status === 'blocked' ? ShieldX : step.kind === 'thinking' && step.title !== 'Thinking' ? MessageSquareText : ICONS[step.kind];
  // What a model thought is never shown, also not from chats made before that was so.
  const output = step.kind === 'thinking' ? '' : step.output;
  const more = !!(step.input || output || step.note || step.images?.length);
  const status = STATUS[step.status];
  return (
    <li className={`step ${step.status}`}>
      <span className="step-icon"><Icon size={14} /></span>
      <div>
        <button className="step-head" onClick={() => setOpen(!open)} disabled={!more} aria-expanded={more ? open : undefined}>
          <span className="step-title">{titleOf(step)}</span>
          {status && <span className="step-status">{t(status)}</span>}
          {more && <ChevronRight size={14} className={`chevron${open ? ' down' : ''}`} />}
        </button>
        {open && (
          <div className="step-body">
            {step.input && <><h4>{step.kind === 'powershell' ? t('Script') : t('Request')}<CopyButton text={step.input} /></h4><pre>{step.input}</pre></>}
            {step.note && <p className="step-note">{step.note.split('\n').map((x) => tc(x)).join('\n')}</p>}
            {output && <><h4>{step.kind === 'note' || step.kind === 'model' ? t('Details') : step.status === 'failed' ? t('Error') : step.status === 'blocked' ? t('Why') : t('Result')}<CopyButton text={output} /></h4><pre>{step.kind === 'note' || step.kind === 'model' || step.status === 'blocked' || step.status === 'failed' ? tc(output) : output}</pre></>}
            {output && step.kind === 'note' && /website/.test(step.title) && fixFor(output) && <p className="fix">{t('What you can do: {0}', t(fixFor(output)))}</p>}
            {!!step.images?.length && <div className="pictures">{step.images.map((i) => <Picture key={i.id} image={i} live={live} />)}</div>}
          </div>
        )}
      </div>
    </li>
  );
}
