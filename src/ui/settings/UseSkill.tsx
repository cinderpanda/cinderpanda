// The switches that turn a skill or an extension on or off. An extension, and a skill that controls the PC,
// show a warning first; the core refuses to switch them on without that.
import { MousePointer2, Puzzle } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MarketInfo } from '../../shared/types.ts';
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
      {asking && <Sure title={t('Let the AI control your PC?')} icon={<MousePointer2 size={19} />} onClose={() => setAsking(false)} onAccept={() => { setAsking(false); set(true, true); }}>
        <p>{t('In your chats, the AI can then read your open windows, click, type and open programs. It shows you its plan first, and it can make mistakes.')}</p>
        <p>{t('What it reads goes to the model you chose. With a cloud model or a website, that leaves your PC.')}</p>
        <p>{t('You see its cursor with its name while it works. Ctrl+Alt+Esc stops it at once.')}</p>
      </Sure>}
    </>
  );
}

export function UseExtension({ extension: x, onDone, onError }: { extension: { name: string; on: boolean }; onDone(m: MarketInfo): void; onError(e: unknown): void }) {
  const [asking, setAsking] = useState(false);
  const set = (on: boolean, accepted?: boolean) => { api('useExtension', { name: x.name, on, accepted }).then(onDone).catch(onError); };
  return (
    <>
      <Switch label={t('Use this extension')} note={t('Off: it does not run, and no model knows about it')} checked={x.on} onChange={(on) => { if (on) setAsking(true); else set(false); }} />
      {asking && <Sure title={t('Let this extension run?')} icon={<Puzzle size={19} />} onClose={() => setAsking(false)} onAccept={() => { setAsking(false); set(true, true); }}>
        <p>{t('An extension is a program made by someone else. A person has read its code, but they can miss something.')}</p>
        <p>{t('What it answers goes to the model you chose. With a cloud model or a website, that leaves your PC.')}</p>
        <p>{t('Cinderpanda asks you before the extension changes, sends or saves something, unless you allowed that in the permissions.')}</p>
      </Sure>}
    </>
  );
}

function Sure({ title, icon, children, onClose, onAccept }: { title: string; icon: ReactNode; children: ReactNode; onClose(): void; onAccept(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector('button')?.focus(); }, []); // Cancel, so a stray key switches nothing on
  return (
    <dialog ref={ref} className="confirm risky" onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }} aria-labelledby="sure-title" aria-describedby="sure-text">
      <h2 id="sure-title">{icon}{title}</h2>
      <div id="sure-text">{children}</div>
      <div className="row end"><button onClick={onClose}>{t('Cancel')}</button><button className="primary" onClick={onAccept}>{t('Yes, switch it on')}</button></div>
    </dialog>
  );
}
