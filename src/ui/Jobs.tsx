import { ChevronRight, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Job } from '../shared/types.ts';
import { clock } from './Activity.tsx';
import { api } from './bridge.ts';
import { CopyButton } from './CopyButton.tsx';
import { m, t } from './i18n/index.ts';

const STATE: Record<Job['state'], string> = { running: m('Running in the background'), done: m('Finished'), failed: m('Did not work'), stopped: m('Stopped'), interrupted: m('Cut off when Cinderpanda closed') };

// Above the message box: what runs beside this chat, and what ended and nobody has looked at yet.
export function JobList({ jobs, busy, onGoOn, onError }: { jobs: Job[]; busy: boolean; onGoOn(job: Job): void; onError(e: unknown): void }) {
  const list = jobs.filter((j) => j.state === 'running' || (!j.told && !j.dismissed));
  const running = list.some((j) => j.state === 'running');
  const [now, setNow] = useState(Date.now);
  useEffect(() => { if (!running) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [running]);
  if (!list.length) return null;
  return (
    <ul className="jobs" aria-label={t('Background jobs')}>{list.map((j) => (
      <li key={j.id} className={j.state}>
        <details>
          <summary><ChevronRight size={15} /><span><b>{j.title}</b><small>{t(STATE[j.state])}, {clock((j.endedAt ?? Math.max(now, j.startedAt)) - j.startedAt)}</small></span></summary>
          <h4>{t('Output')}{j.output && <CopyButton text={j.output} />}</h4>
          <pre>{j.output || t('Nothing so far')}</pre>
          <h4>{t('Script')}<CopyButton text={j.script} /></h4>
          <pre>{j.script}</pre>
        </details>
        {j.state === 'running'
          ? <button onClick={() => { api('stopJob', { id: j.id }).catch(onError); }}><Square size={12} />{t('Stop')}</button>
          : <>
            {!busy && <button onClick={() => onGoOn(j)}>{t('Go on with the result')}</button>}
            <button className="icon" onClick={() => { api('dismissJob', { id: j.id }).catch(onError); }} aria-label={t('Dismiss')} title={t('Dismiss')}><X size={15} /></button>
          </>}
      </li>
    ))}</ul>
  );
}
