// The thinking mode, next to the permission button. Only the levels the chosen model really has are
// listed, each with the name the model itself uses for it.
import { Check, Sparkles } from 'lucide-react';
import { DEPTH, DEPTHS, EFFORT_LABEL, fitDepth, LIMIT_RANGE, offered, ROUNDS_RANGE, roundsFor, type Depth } from '../shared/thinking.ts';
import type { ModelInfo, Settings } from '../shared/types.ts';
import { t } from './i18n/index.ts';
import { usePopover } from './popover.ts';
import { Slider } from './settings/Looks.tsx';

export const depthName = (d: Depth) => t(DEPTH[d].label);

const Pips = ({ depth }: { depth: Depth }) => (
  <span className={`pips${depth === 'max' ? ' full' : ''}`} aria-hidden>{DEPTHS.slice(1).map((d, i) => <i key={d} className={i < DEPTHS.indexOf(depth) ? 'on' : ''} />)}</span>
);

interface Props { depth: Depth; model?: ModelInfo; website: boolean; running: boolean; settings: Settings; onDepth(d: Depth | 'auto'): void; onSave(p: Partial<Settings>): void }

export function ThinkMenu({ depth: wanted, model, website, running, settings, onDepth, onSave }: Props) {
  const { open, setOpen, ref, show } = usePopover();
  const efforts = website ? [] : model?.efforts;
  const levels = offered(efforts);
  // The wish is kept, so a model that has this level gets it again.
  const depth = website || model ? fitDepth(wanted, efforts) : wanted;
  const choice = levels.length > 1;
  // Where Cinderpanda can't set or see it, it must not claim that the model doesn't think.
  const fixed = website ? t('Up to the website') : model && !efforts?.length && model.caps.thinking ? t('Up to the model') : '';
  const auto = settings.autoDepth && !fixed && choice;
  const label = fixed || (auto ? t('Automatic') : depthName(depth));
  const name = model?.label ?? '';
  const why = website ? t('The website decides how much its model thinks. Cinderpanda can\'t set it.')
    : !model ? '' : !efforts?.length ? t('{0} has no thinking setting that Cinderpanda can change.', name)
    : levels[0].depth !== 'none' ? t('{0} always thinks. It can\'t be switched off.', name)
    : efforts.includes('on') && levels.length === 2 ? t('{0} only knows thinking on and off.', name) : '';
  // Without a thinking setting Cinderpanda works with its usual care, which is that of Medium.
  const work: Depth = depth === 'none' && !efforts?.length ? 'medium' : depth;
  const limits = settings.limits;
  const steps = roundsFor(work, limits);
  const setSteps = (n: number) => onSave({ limits: work === 'max' ? { ...limits, maxRounds: n } : { ...limits, rounds: { ...limits.rounds, [work]: n } } });
  const [least, most] = work === 'max' ? LIMIT_RANGE.maxRounds : ROUNDS_RANGE;
  const starts: Depth[] = DEPTHS.filter((d) => levels.some((l) => l.depth === d) || d === settings.newChatDepth);
  return (
    <div className="picker think" ref={ref} data-tour="think">
      <button type="button" className="picker-button think-button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog"
        title={[`${t('Thinking')}: ${label}`, why].filter(Boolean).join('. ')} aria-label={`${t('Thinking')}: ${label}`}>
        {auto ? <Sparkles size={14} /> : !fixed && <Pips depth={depth} />}<span>{label}</span>
      </button>
      {open && (
        <div className="menu think-menu" role="dialog" aria-label={t('Thinking mode')} popover="manual" ref={show}>
          {!fixed && <div className="menu-list" role="radiogroup" aria-label={t('Thinking mode')}>
            {choice && (
              <button type="button" role="radio" aria-checked={auto} onClick={() => onDepth('auto')}>
                <Sparkles size={15} /><span><b>{t('Automatic')}</b><small>{t('Cinderpanda looks at each request: quick for simple ones, deeper for hard ones')}</small></span>{auto ? <Check size={15} /> : <i />}
              </button>
            )}
            {levels.map(({ depth: d, effort }) => (
              <button type="button" key={d} role="radio" aria-checked={!auto && d === depth} onClick={() => { if (choice) onDepth(d); }}>
                <Pips depth={d} />
                <span><b>{depthName(d)}</b><small>{t(DEPTH[d].note)}</small></span>
                {effort && effort !== 'none' ? <em title={t('What {0} calls this level', name)}>{t(EFFORT_LABEL[effort])}</em> : !auto && d === depth ? <Check size={15} /> : <i />}
              </button>
            ))}
          </div>}
          {why && <p className="think-note" role="status">{why}</p>}
          {running && <p className="think-note">{t('The running task keeps its mode. This is for your next message.')}</p>}
          <div className="think-limits">
            <Slider label={t('Most steps')} value={steps} min={least} max={most} step={1} onChange={setSteps} />
            {work === 'max' && <Slider label={t('Longest time')} value={limits.maxMinutes} min={LIMIT_RANGE.maxMinutes[0]} max={LIMIT_RANGE.maxMinutes[1]} step={5} show={t('{0} min', limits.maxMinutes)} onChange={(maxMinutes) => onSave({ limits: { ...limits, maxMinutes } })} />}
            <p>{t('A step is one answer of the model, often with a tool. Cinderpanda uses as few as it can and says so when they run out.')}</p>
          </div>
          {choice && (
            <label className="think-default"><span>{t('New chats start with')}</span>
              <select value={settings.newChatDepth} onChange={(e) => onSave({ newChatDepth: e.target.value as Depth | 'last' })}>
                <option value="last">{t('The last one used')}</option>
                {starts.map((d) => <option key={d} value={d}>{depthName(d)}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
    </div>
  );
}
