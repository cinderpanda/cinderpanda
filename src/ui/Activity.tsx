import { ArrowLeftRight, Blocks, BookOpen, ChevronRight, ClipboardCopy, ClipboardList, FileText, Globe, Image, ListChecks, MessageSquareText, MonitorCog, ShieldX, Sparkle, Terminal, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isFinal, type Step, type Task } from '../shared/types.ts';
import { CopyButton } from './CopyButton.tsx';
import { Picture } from './pictures.tsx';

const ICONS = { thinking: Sparkle, note: MessageSquareText, relay: ClipboardCopy, system: MonitorCog, files: FileText, powershell: Terminal, roblox: Blocks, skill: BookOpen, model: ArrowLeftRight, browser: Globe, clipboard: ClipboardList, image: Image };
const STATUS: Record<Step['status'], string> = {
  running: 'Running', waiting: 'Waiting for you', ok: '', failed: 'Failed', denied: 'You rejected this', blocked: 'Blocked, did not run', cancelled: 'Stopped', unknown: 'Interrupted, result unknown',
};

const duration = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

// Thinking steps that left nothing to read would only add noise.
const worthShowing = (s: Step) => s.kind !== 'thinking' || !!s.output || s.status === 'running';

// The status line while Ember works, and the way into what it did.
export function Activity({ task, writing }: { task: Task; writing: boolean }) {
  const [open, setOpen] = useState(false);
  const live = !isFinal(task.state);
  const now = useNow(live);
  const steps = task.steps.filter(worthShowing);
  const actions = task.steps.filter((s) => s.callId || s.kind === 'relay');
  if (!live && !steps.length) return null;

  const current = steps.findLast((s) => s.status === 'running' || s.status === 'waiting');
  const waiting = task.state === 'AWAITING_APPROVAL' || task.state === 'WAITING_RELAY';
  const failed = actions.filter((s) => s.status === 'failed').length;
  const blocked = actions.filter((s) => s.status === 'blocked').length;
  const label = live
    ? (writing && (!current || current.kind === 'thinking') ? 'Writing' : current?.title ?? 'Thinking')
    : actions.length ? `${actions.length} ${actions.length === 1 ? 'step' : 'steps'}${failed ? `, ${failed} failed` : ''}${blocked ? `, ${blocked} blocked` : ''}` : 'Thought it through';

  return (
    <section className={`activity${open ? ' open' : ''}${live ? ' live' : ''}`}>
      <button className="activity-bar" onClick={() => setOpen(!open)} aria-expanded={open}>
        {live ? <Pulse waiting={waiting} /> : failed ? <TriangleAlert size={15} /> : blocked ? <ShieldX size={15} /> : <ListChecks size={15} />}
        <span className={`activity-label${live && !waiting ? ' shimmer' : ''}`} aria-live="polite">{label}</span>
        {live && actions.length > 0 && <span className="activity-count">{actions.length} {actions.length === 1 ? 'step' : 'steps'}</span>}
        <span className="activity-time">{duration((task.finishedAt ?? now) - task.startedAt)}</span>
        <ChevronRight size={15} className="chevron" />
      </button>
      {open && <ol className="timeline">{steps.map((s) => <StepRow key={s.id} step={s} />)}</ol>}
    </section>
  );
}

// A glowing coal with a ring of heat around it.
function Pulse({ waiting }: { waiting: boolean }) {
  return <span className={`pulse${waiting ? ' waiting' : ''}`} aria-hidden><i /><b /></span>;
}

function StepRow({ step }: { step: Step }) {
  const [open, setOpen] = useState(false);
  const Icon = step.status === 'blocked' ? ShieldX : ICONS[step.kind];
  const more = !!(step.input || step.output || step.images?.length);
  const status = STATUS[step.status];
  return (
    <li className={`step ${step.status}`}>
      <span className="step-icon"><Icon size={14} /></span>
      <div>
        <button className="step-head" onClick={() => setOpen(!open)} disabled={!more} aria-expanded={more ? open : undefined}>
          <span className="step-title">{step.title}</span>
          {status && <span className="step-status">{status}</span>}
          {more && <ChevronRight size={14} className={`chevron${open ? ' down' : ''}`} />}
        </button>
        {open && (
          <div className="step-body">
            {step.input && <><h4>{step.kind === 'powershell' ? 'Script' : 'Request'}<CopyButton text={step.input} /></h4><pre>{step.input}</pre></>}
            {step.output && <><h4>{step.kind === 'thinking' ? 'Reasoning' : step.kind === 'note' || step.kind === 'model' ? 'Details' : step.status === 'failed' ? 'Error' : step.status === 'blocked' ? 'Why' : 'Result'}<CopyButton text={step.output} /></h4><pre>{step.output}</pre></>}
            {!!step.images?.length && <div className="pictures">{step.images.map((i) => <Picture key={i.id} image={i} />)}</div>}
          </div>
        )}
      </div>
    </li>
  );
}
