// The line above the message box while Cinderpanda listens. It is there whenever the microphone may be on.
import { Mic, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { m, t } from './i18n/index.ts';
import type { Talk } from './talk.ts';

const NOW: Record<Talk['state'], string> = {
  off: '', starting: m('Starting the microphone'), listening: m('Listening. Just talk'), hearing: m('Listening to you'), writing: m('Writing down what you said'),
  thinking: m('Thinking. The microphone is paused'), waiting: m('Your turn. The microphone is paused'),
};

export function TalkBar({ talk }: { talk: Talk }) {
  const bar = useRef<HTMLElement>(null);
  const read = useRef(talk.level);
  read.current = talk.level;
  useEffect(() => {
    let frame = 0;
    const draw = () => { if (bar.current) bar.current.style.transform = `scaleX(${Math.max(0.02, read.current())})`; frame = requestAnimationFrame(draw); };
    draw();
    return () => cancelAnimationFrame(frame);
  }, []);
  const live = talk.state === 'listening' || talk.state === 'hearing';
  return (
    <div className={`talk${live ? ' live' : ''}`}>
      <Mic size={16} aria-hidden />
      <span role="status">{t(NOW[talk.state])}</span>
      <span className="talk-level" aria-hidden><i ref={bar} /></span>
      <button type="button" className="quiet" onClick={talk.stop}><X size={14} />{t('Stop listening')}</button>
    </div>
  );
}
