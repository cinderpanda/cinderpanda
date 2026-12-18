// The thinking mode, next to the permission button: how deep Ember goes, and what that really
// means for the model in use.
import { Check } from 'lucide-react';
import { applyDepth, atLeast, DEPTH, DEPTHS, explainDepth, LIMIT_RANGE, type Depth } from '../shared/thinking.ts';
import type { ModelInfo, Settings } from '../shared/types.ts';
import { t, tc } from './i18n/index.ts';
import { usePopover } from './popover.ts';
import { Slider } from './settings/Looks.tsx';

export const depthName = (d: Depth) => t(DEPTH[d].label);

interface Props { depth: Depth; model?: ModelInfo; website: boolean; running: boolean; settings: Settings; onDepth(d: Depth): void; onSave(p: Partial<Settings>): void }

export function ThinkMenu({ depth, model, website, running, settings, onDepth, onSave }: Props) {
  const { open, setOpen, ref, show } = usePopover();
  const level = DEPTHS.indexOf(depth);
  const explain = (d: Depth) => (website ? t('The website decides how much its model thinks. Here the mode only changes how Ember works.') : model ? tc(explainDepth(d, model.efforts, model.label)) : '');
  const limits = settings.limits;
  return (
    <div className="picker think" ref={ref} data-tour="think">
      <button type="button" className="picker-button think-button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog"
        title={[`${t('Thinking')}: ${depthName(depth)}`, explain(depth)].filter(Boolean).join('. ')} aria-label={`${t('Thinking')}: ${depthName(depth)}`}>
        <span className={`pips${depth === 'max' ? ' full' : ''}`} aria-hidden>{DEPTHS.slice(1).map((d, i) => <i key={d} className={i < level ? 'on' : ''} />)}</span><span>{depthName(depth)}</span>
      </button>
      {open && (
        <div className="menu think-menu" role="dialog" aria-label={t('Thinking mode')} popover="manual" ref={show}>
          <div className="menu-list" role="radiogroup" aria-label={t('Thinking mode')}>
            {DEPTHS.map((d, i) => {
              const how = website ? 'prompt' : applyDepth(d, model?.efforts).how;
              return (
                <button type="button" key={d} role="radio" aria-checked={d === depth} onClick={() => onDepth(d)}>
                  <span className={`pips${d === 'max' ? ' full' : ''}`} aria-hidden>{DEPTHS.slice(1).map((x, n) => <i key={x} className={n < i ? 'on' : ''} />)}</span>
                  <span><b>{depthName(d)}</b><small>{t(DEPTH[d].note)}</small></span>
                  {d === depth ? <Check size={15} /> : how !== 'exact' && <em title={explain(d)}>{how === 'prompt' ? t('Ember only') : t('closest')}</em>}
                </button>
              );
            })}
          </div>
          {explain(depth) && <p className="think-note" role="status">{explain(depth)}</p>}
          {running && <p className="think-note">{t('The running task keeps its mode. This is for your next message.')}</p>}
          {atLeast(depth, 'max') && (
            <div className="think-limits">
              <Slider label={t('Longest time')} value={limits.maxMinutes} min={LIMIT_RANGE.maxMinutes[0]} max={LIMIT_RANGE.maxMinutes[1]} step={5} show={t('{0} min', limits.maxMinutes)} onChange={(maxMinutes) => onSave({ limits: { ...limits, maxMinutes } })} />
              <Slider label={t('Most rounds')} value={limits.maxRounds} min={LIMIT_RANGE.maxRounds[0]} max={LIMIT_RANGE.maxRounds[1]} step={10} onChange={(maxRounds) => onSave({ limits: { ...limits, maxRounds } })} />
            </div>
          )}
          <label className="think-default"><span>{t('New chats start with')}</span>
            <select value={settings.newChatDepth} onChange={(e) => onSave({ newChatDepth: e.target.value as Depth | 'last' })}>
              <option value="last">{t('The last one used')}</option>
              {DEPTHS.map((d) => <option key={d} value={d}>{depthName(d)}</option>)}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
