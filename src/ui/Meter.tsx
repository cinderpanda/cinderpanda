// What a model on this PC is using, at the top of the chat. Two different things, kept apart: what
// is in use right now, and what this chat has used so far. A value the PC doesn't report says so.
import { Gauge } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { ChatUse, Load } from '../shared/types.ts';
import { clock } from './Activity.tsx';
import { api } from './bridge.ts';
import { language, t } from './i18n/index.ts';
import { usePopover } from './popover.ts';

const percent = (n?: number) => (n === undefined ? undefined : `${Math.round(n)}%`);
// Counted in steps of 1024 and called GB, the way Windows and the makers of graphics cards do it.
const size = (n: number) => { const x = (n * 1e9) / 2 ** 30; return x < 10 ? x.toFixed(1) : String(Math.round(x)); };
const gb = (n?: number) => (n === undefined ? undefined : `${size(n)} GB`);
const part = (n?: number, of?: number) => (n === undefined ? undefined : of ? `${size(n)} / ${size(of)} GB` : gb(n));
const speed = (n?: number) => (n === undefined ? undefined : t('{0} tokens/s', n < 10 ? n.toFixed(1) : Math.round(n)));
const time = (ms?: number) => (ms === undefined ? undefined : ms < 1000 ? '< 00:01' : clock(ms));

export function Meter({ load, chat, newest }: { load?: Load; chat: string; newest?: string }) {
  const { open, setOpen, ref, show } = usePopover();
  const [use, setUse] = useState<ChatUse>();
  const busy = !!load;
  // The totals change when a reply of the model ends, not in between.
  useEffect(() => {
    let gone = false;
    api('chatUse', { conversationId: chat }).then((u) => { if (!gone) setUse(u); }, () => {});
    return () => { gone = true; };
  }, [chat, busy, newest, open]);
  const sum = use?.local;
  if (!load && !sum) return null;
  return (
    <div className="meter" ref={ref}>
      <button type="button" className={`meter-button${load ? ' live' : ' icon'}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" title={load ? t('What this PC is doing right now') : t('What this chat has used')} aria-label={load ? t('What this PC is doing right now') : t('What this chat has used')}>
        {load ? (
          <>
            <Reading name="CPU" value={percent(load.cpu)} />
            <Reading name="GPU" value={percent(load.gpu)} />
            <Reading name="RAM" value={load.ramGb !== undefined && load.ramOfGb ? percent((100 * load.ramGb) / load.ramOfGb) : undefined} late />
            <Reading name="VRAM" value={load.vramGb !== undefined && load.vramOfGb ? percent((100 * load.vramGb) / load.vramOfGb) : gb(load.vramGb)} late />
            <Reading name="" value={speed(load.perSecond)} />
          </>
        ) : <Gauge size={17} />}
      </button>
      {open && (
        <div className="menu meter-menu" role="dialog" aria-label={t('Use of this PC')} popover="manual" ref={show}>
          {load && (
            <section>
              <h4>{t('Right now')}<small>{load.engine}</small></h4>
              <dl>
                <Row name={t('Processor')} value={percent(load.cpu)} more={load.engineCpu !== undefined && t('{0} alone: {1}', load.engine, percent(load.engineCpu)!)} />
                <Row name={t('Graphics card')} value={percent(load.gpu)} more={[load.watts !== undefined && `${Math.round(load.watts)} W`, load.celsius !== undefined && `${Math.round(load.celsius)} °C`].filter(Boolean).join(', ')} />
                <Row name={t('Memory (RAM)')} value={part(load.ramGb, load.ramOfGb)} more={load.engineRamGb !== undefined && t('{0} alone: {1}', load.engine, gb(load.engineRamGb)!)} />
                <Row name={t('Graphics memory (VRAM)')} value={part(load.vramGb, load.vramOfGb)} />
                <Row name={t('Traffic in graphics memory')} value={percent(load.gpuMemory)} />
                <Row name={t('Speed')} value={speed(load.perSecond)} more={load.tokens > 0 && t('{0} tokens in this answer so far', load.tokens.toLocaleString(language()))} />
              </dl>
            </section>
          )}
          <section>
            <h4>{t('This chat so far')}</h4>
            {sum ? (
              <dl>
                <Row name={t('Written')} value={t('{0} tokens', sum.output.toLocaleString(language()))} more={speed(sum.writeMs ? (sum.output * 1000) / sum.writeMs : undefined)} />
                <Row name={t('Read')} value={t('{0} tokens', sum.input.toLocaleString(language()))} />
                <Row name={t('Time the model worked')} value={time(sum.ms)} more={t('answers: {0}', sum.replies.toLocaleString(language()))} />
                <Row name={t('Processor time')} value={time(sum.cpuMs)} more={sum.cpuMs !== undefined && t('over all cores, only the model\'s program')} />
                <Row name={t('Graphics card time')} value={time(sum.gpuMs)} more={!!sum.gpuSeenMs && sum.gpuMs !== undefined && t('{0} busy on average', percent((100 * sum.gpuMs) / sum.gpuSeenMs)!)} />
                <Row name={t('Most memory (RAM)')} value={gb(sum.ramPeakGb)} />
                <Row name={t('Most graphics memory')} value={gb(sum.vramPeakGb)} />
                <Row name={t('Power of the graphics card')} value={sum.wattHours === undefined ? undefined : `${sum.wattHours < 10 ? sum.wattHours.toFixed(2) : Math.round(sum.wattHours)} Wh`} />
              </dl>
            ) : <p>{t('The sums appear when the first answer is done.')}</p>}
            {use?.cloud && <p>{t('Cloud models used {0} tokens more in this chat.', (use.cloud.input + use.cloud.output).toLocaleString(language()))}</p>}
            <p>{t('The graphics card is measured as a whole, so other programs count too.')}</p>
          </section>
        </div>
      )}
    </div>
  );
}

function Reading({ name, value, late }: { name: string; value?: string; late?: boolean }) {
  return <span className={late ? 'late' : undefined}>{name && <small>{name}</small>}{value ?? <i title={t('Not available')}>{name ? '–' : '… tokens/s'}</i>}</span>;
}
function Row({ name, value, more }: { name: string; value?: string; more?: ReactNode }) {
  return <div><dt>{name}</dt><dd className={value === undefined ? 'missing' : undefined}>{value ?? t('Not available')}{value !== undefined && more && <small>{more}</small>}</dd></div>;
}
