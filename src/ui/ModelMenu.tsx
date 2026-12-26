// The quick menu next to the message box: models that can be used right now. What can't be used yet
// stays in the list, and a click on it says what is missing.
import { ArrowRight, Check, ChevronDown, KeyRound, Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import { cloudForSite } from '../shared/cloud.ts';
import type { ModelInfo, ProviderStatus, Target, Task } from '../shared/types.ts';
import { WEBSITE } from '../shared/website.ts';
import { t } from './i18n/index.ts';
import { Locked } from './Locked.tsx';
import { brandOf, Logo } from './Logo.tsx';
import { usePopover } from './popover.ts';
import { useSites } from './sites/store.ts';

export const same = (a: Target, b: Target) => a.provider === b.provider && a.model === b.model;
export const findModel = (providers: ProviderStatus[], x: Target): [ProviderStatus?, ModelInfo?] => { const p = providers.find((y) => y.id === x.provider); return [p, p?.models.find((y) => y.id === x.model)]; };
export const labelOf = (providers: ProviderStatus[], x: Target) => findModel(providers, x)[1]?.label ?? (x.provider === WEBSITE ? t('Website not available') : x.model);
// On a website the logo is the site's own, because the site decides which model answers. A website
// the user added has the logo they gave it.
export const brandFor = (p: ProviderStatus | undefined, model: string) => (p?.kind === 'website' ? `site:${model}` : p?.kind === 'relay' ? { kimi: 'kimi', chatgpt: 'openai' }[model] ?? model : brandOf(model));
export const priceText = (x: Pick<ModelInfo, 'free' | 'price'>) => (x.free ? t('Free') : x.price ? `$${+x.price[0].toFixed(2)} / $${+x.price[1].toFixed(2)}` : '');

interface Props { providers: ProviderStatus[]; value: Target; running?: Task; onNext(x: Target): void; onSwitch(x: Target): void; onOpen(): void; onBrowse(): void; onKeys(site?: string): void; onWebsite(id: string): void; onAddWebsite?(): void }

// The same company's model through the user's own key, if there is one that works.
export const viaKey = (providers: ProviderStatus[], site: string): [ProviderStatus, ModelInfo] | undefined => {
  const brand = cloudForSite(site)?.id;
  for (const p of providers) if (brand && p.kind === 'cloud' && p.brand === brand) { const x = p.models.find((y) => !y.lock); if (x) return [p, x]; }
  return undefined;
};

const ORDER = { local: 0, cloud: 1, website: 2, relay: 3 };

export function ModelMenu({ providers, value, running, onNext, onSwitch, onOpen, onBrowse, onKeys, onWebsite, onAddWebsite }: Props) {
  const { list: sites } = useSites();
  const { open, setOpen, ref, show } = usePopover();
  const [now, setNow] = useState(false); // change the running task instead of the next message
  const [why, setWhy] = useState(''); // the locked model that is being explained
  const forTask = !!running && now;
  const marked = forTask ? running : value;
  const [provider, model] = findModel(providers, value);
  const groups = providers.filter((p) => p.models.length).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  return (
    <div className="picker" ref={ref} data-tour="model">
      <button type="button" className="picker-button" onClick={() => { if (!open) { onOpen(); setNow(!!running); setWhy(''); } setOpen(!open); }} aria-expanded={open} aria-haspopup="menu" title={provider?.kind === 'cloud' ? t('What you write is sent to {0}', provider.label) : provider?.kind === 'website' ? t('What you write is sent to the website {0}', model?.label ?? '') : undefined}>
        <Logo brand={brandFor(provider, value.model)} kind={provider?.kind ?? 'model'} size={15} /><span>{labelOf(providers, value)}</span><ChevronDown size={14} />
      </button>
      {open && (
        <div className="menu" role="menu" popover="manual" ref={show}>
          {running && (
            <div className="menu-scope">
              <div className="segments" role="radiogroup" aria-label={t('What to change')}>
                <button type="button" role="radio" aria-checked={now} onClick={() => setNow(true)}>{t('This task, now')}</button>
                <button type="button" role="radio" aria-checked={!now} onClick={() => setNow(false)}>{t('Next message')}</button>
              </div>
              <p>{now ? t('The new model takes over where this one is. Nothing is lost or repeated.') : t('The running task keeps its model.')}</p>
            </div>
          )}
          <div className="menu-list">
            {groups.map((p) => (
              <div key={p.id} className="menu-group">
                <h4>{p.kind === 'website' ? t('Your websites') : p.kind === 'relay' ? t('Websites') : p.kind === 'cloud' ? <span className="with-logo"><Logo brand={p.brand} kind="cloud" size={14} />{p.label}</span> : p.id === 'ollama' ? t('On this PC') : t('On this PC, {0}', p.label)}
                  <small>{p.kind === 'website' ? t('used through their pages') : p.kind === 'relay' ? t('with an API key, or by hand') : p.kind === 'cloud' ? (!p.ready ? t('not working') : p.models.some((x) => x.checking) ? t('checking your key') : t('your own key')) : t('your chats stay here')}</small></h4>
                {p.models.map((x) => {
                  const target = { provider: p.id, model: x.id };
                  // Known at once, while the list of models may still be on its way.
                  const setup = p.kind === 'website' ? !sites.find((s) => s.site.id === x.id)?.site.url : x.setup;
                  const on = same(target, marked);
                  const id = `${p.id}/${x.id}`;
                  const take = (y: Target) => { if (forTask) onSwitch(y); else onNext(y); setOpen(false); };
                  if (x.lock) return (
                    <div key={x.id}>
                      <button type="button" className="is-locked" aria-expanded={why === id} onClick={() => setWhy(why === id ? '' : id)}>
                        <Logo brand={brandFor(p, x.id)} kind="model" size={17} /><span>{x.label}<small>{t('locked')}</small></span><Lock size={14} />
                      </button>
                      {why === id && <Locked target={target} lock={x.lock} onKeys={() => { setOpen(false); onKeys(); }} />}
                    </div>
                  );
                  const key = p.kind === 'relay' ? viaKey(providers, x.id) : undefined;
                  if (p.kind === 'relay') return (
                    <button type="button" key={x.id} role="menuitemradio" aria-checked={on} onClick={() => { if (on) setOpen(false); else if (key) take({ provider: key[0].id, model: key[1].id }); else { setOpen(false); onKeys(x.id); } }}>
                      <Logo brand={brandFor(p, x.id)} kind="model" size={17} /><span>{x.label}<small>{on ? t('by hand') : key ? t('with your key') : t('needs an API key')}</small></span>{on ? <Check size={15} /> : !key && <KeyRound size={14} />}
                    </button>
                  );
                  return (
                    <button type="button" key={x.id} role="menuitemradio" aria-checked={on} onClick={() => { if (setup) { setOpen(false); onWebsite(x.id); } else take(target); }}>
                      <Logo brand={brandFor(p, x.id)} kind="model" size={17} /><span>{x.label}{setup ? <small>{t('needs its address')}</small> : !x.caps.tools && <small>{t('no tools')}</small>}{priceText(x) && <small title={x.free ? undefined : t('Dollars per million tokens, in and out')}>{priceText(x)}</small>}</span>{on && <Check size={15} />}
                    </button>
                  );
                })}
              </div>
            ))}
            {!providers.some((p) => p.kind === 'local' && p.models.length) && <p className="menu-none">{t('No local model is available. Open all models to see why.')}</p>}
          </div>
          <div className="menu-foot">
            <button type="button" onClick={() => { setOpen(false); onBrowse(); }}>{t('All models')}<ArrowRight size={15} /></button>
            <button type="button" onClick={() => { setOpen(false); onKeys(); }}><KeyRound size={14} />{t('Add an API key')}</button>
            {onAddWebsite && <button type="button" onClick={() => { setOpen(false); onAddWebsite(); }}><Plus size={14} />{t('Add website')}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
