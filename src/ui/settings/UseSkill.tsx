// The switch that turns a skill of the user on or off. One that controls the PC shows a warning first;
// the core refuses to switch it on without that.
import { MousePointer2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../bridge.ts';
import { t } from '../i18n/index.ts';
import { Switch } from './Switch.tsx';

interface Props { skill: { name: string; on: boolean; connection?: string }; note: string; onDone(): void; onError(e: unknown): void }

export function UseSkill({ skill: s, note, onDone, onError }: Props) {
  const [asking, setAsking] = useState(false);
  const set = (on: boolean, accepted?: boolean) => { api('useOwnSkill', { name: s.name, on, accepted }).then(onDone).catch(onError); };
  return (
    <>
      <Switch label={t('Use this skill')} note={note} checked={s.on} onChange={(on) => { if (on && s.connection === 'remote-control') setAsking(true); else set(on); }} />
      {asking && <Sure onClose={() => setAsking(false)} onAccept={() => { setAsking(false); set(true, true); }} />}
    </>
  );
}

function Sure({ onClose, onAccept }: { onClose(): void; onAccept(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector('button')?.focus(); }, []); // Cancel, so a stray key switches nothing on
  return (
    <dialog ref={ref} className="confirm risky" onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }} aria-labelledby="sure-title" aria-describedby="sure-text">
      <h2 id="sure-title"><MousePointer2 size={19} />{t('Let the AI control your PC?')}</h2>
      <div id="sure-text">
        <p>{t('In your chats, the AI can then read your open windows, click, type and open programs. It shows you its plan first, and it can make mistakes.')}</p>
        <p>{t('What it reads goes to the model you chose. With a cloud model or a website, that leaves your PC.')}</p>
        <p>{t('You see its cursor with its name while it works. Ctrl+Alt+Esc stops it at once.')}</p>
      </div>
      <div className="row end"><button onClick={onClose}>{t('Cancel')}</button><button className="primary" onClick={onAccept}>{t('Yes, switch it on')}</button></div>
    </dialog>
  );
}
