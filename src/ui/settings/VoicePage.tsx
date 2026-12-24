// Voice input in the marketplace. It looks like an extension, but it is a part of Cinderpanda, because an
// extension can never reach the microphone. The user chooses how large the speech model is.
import { BadgeCheck, Check, Download, Mic, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MarketInfo, Settings } from '../../shared/types.ts';
import { VOICE, VOICE_LANGUAGES, VOICE_MODELS, VOICE_PROGRAM_SIZE, type VoiceModel } from '../../shared/voice.ts';
import { api, onEvent } from '../bridge.ts';
import { language, m, t } from '../i18n/index.ts';
import { Switch } from './Switch.tsx';

const TEXT: Record<VoiceModel, { name: string; note: string }> = {
  base: { name: m('Smaller'), note: m('For slower PCs. It mishears more, above all in languages other than English') },
  small: { name: m('Medium, recommended'), note: m('Understands well. The best choice for most PCs') },
  large: { name: m('Larger'), note: m('Understands best, also names and accents. It takes longer and needs a fast PC') },
};
const mb = (n: number) => `${Math.max(1, Math.round(n / 1e6)).toLocaleString(language())} MB`;
const tongue = (code: string) => { const n = new Intl.DisplayNames([language()], { type: 'language' }).of(code) ?? code; return n[0]!.toLocaleUpperCase(language()) + n.slice(1); };

export const VoiceIcon = ({ size }: { size: number }) => <span className="skill-icon voice-icon" style={{ width: size, height: size }}><Mic size={size / 2} aria-hidden /></span>;

export function VoicePage({ data, settings, onChange, onSave, onError }: { data: MarketInfo; settings: Settings; onChange(m: MarketInfo): void; onSave(p: Partial<Settings>): void; onError(e: unknown): void }) {
  const { voice } = data;
  const now = settings.voice;
  const [pick, setPick] = useState<VoiceModel>(voice.installed.includes(now.model) ? now.model : 'small');
  const [loading, setLoading] = useState<number>();
  const [sure, setSure] = useState(false);
  useEffect(() => onEvent((e) => { if (e.type === 'install' && e.name === VOICE) { setLoading(e.done); if (e.done === undefined) void api('market').then(onChange).catch(() => {}); } }), [onChange]);
  const here = voice.program && voice.installed.length > 0;
  const sizeOf = (id: VoiceModel) => VOICE_MODELS.find((x) => x.id === id)!.size + (voice.program ? 0 : VOICE_PROGRAM_SIZE);
  const total = sizeOf(pick);
  const install = () => {
    setLoading(0);
    api('installVoice', { model: pick }).then((x) => { onChange(x); onSave({ voice: { ...now, model: pick } }); }).catch((e) => { if (!/cancelled/.test((e as Error).message)) onError(e); }).finally(() => setLoading(undefined));
  };
  const remove = (model?: VoiceModel) => { setSure(false); api('removeVoice', { model }).then((x) => { onChange(x); onSave({ voice: now }); }).catch(onError); };
  const percent = loading === undefined ? 0 : Math.min(100, Math.floor(loading / total * 100));
  return (
    <article className="model-details">
      <div className="skill-head">
        <VoiceIcon size={84} />
        <div>
          <h3>{t('Voice input')}</h3>
          <p className="model-by"><span className="by">{t('by {0}', 'Cinderpanda Team')}<span className="mark" role="img" aria-label={t('Official')} title={t('Official')}><BadgeCheck size={17} aria-hidden /></span></span></p>
          <p className="market-tags"><span className="price">{t('Free')}</span><span>{t('Part of Cinderpanda')}</span></p>
        </div>
        {here && loading === undefined && <div className="model-actions">{sure
          ? <><button className="danger" onClick={() => remove()}>{t('Remove it')}</button><button className="quiet" onClick={() => setSure(false)}>{t('Keep it')}</button></>
          : <button className="quiet" onClick={() => setSure(true)}><Trash2 size={15} />{t('Remove')}</button>}</div>}
      </div>
      <p>{t('Talk instead of typing. Press the microphone in the message box and speak. After a short pause your words are sent, and when the answer is there, it listens again. Works well with Pawsteps while you are in another program.')}</p>

      {here && <>
        <Switch label={t('Use the microphone')} note={t('Off: Cinderpanda has no access to it. On: only while you talk with it')} checked={now.on} onChange={(on) => onSave({ voice: { ...now, on } })} />
        <Switch label={t('Quiet beeps while the AI thinks')} note={t('So you know that it heard you, also when you look at another window')} checked={now.sound} onChange={(sound) => onSave({ voice: { ...now, sound } })} />
        <label className="field"><span>{t('Language you speak')}<small>{t('Choose one if yours is often mistaken for another')}</small></span>
          <select value={now.language} onChange={(e) => onSave({ voice: { ...now, language: e.target.value } })}>
            <option value="auto">{t('Detect it each time')}</option>
            {VOICE_LANGUAGES.map((l) => [l, tongue(l)] as const).sort((a, b) => a[1].localeCompare(b[1], language())).map(([l, n]) => <option key={l} value={l}>{n}</option>)}
          </select></label>
      </>}

      <h4>{t('Speech model')}</h4>
      <div className="voice-models" role="radiogroup" aria-label={t('Speech model')}>
        {VOICE_MODELS.map(({ id, size }) => {
          const got = voice.installed.includes(id);
          return (
            <div key={id} className={`voice-model${pick === id ? ' on' : ''}`}>
              <button role="radio" aria-checked={pick === id} disabled={loading !== undefined} onClick={() => { setPick(id); if (got) onSave({ voice: { ...now, model: id } }); }}>
                <b>{t(TEXT[id].name)}</b><span>{mb(size)}</span><small>{t(TEXT[id].note)}</small>
              </button>
              {got && <span className="voice-got"><Check size={14} aria-hidden />{now.model === id ? t('In use') : t('Installed')}{voice.installed.length > 1 && loading === undefined && <button className="icon" onClick={() => remove(id)} aria-label={t('Remove {0}', t(TEXT[id].name))} title={t('Remove {0}', t(TEXT[id].name))}><Trash2 size={14} /></button>}</span>}
            </div>
          );
        })}
      </div>
      {loading !== undefined
        ? <div className="bar market-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={t('Downloading')}><span><i style={{ width: `${percent}%` }} /></span><small>{t('Downloading')}: {t('{0} of {1}', mb(loading), mb(total))}, {percent}% <button className="link" onClick={() => { void api('cancelVoice').catch(onError); }}><X size={12} />{t('Cancel')}</button></small></div>
        : (!voice.installed.includes(pick) || !voice.program) && <div className="row"><button className="primary" onClick={install}><Download size={15} />{t('Download and install, {0}', mb(total))}</button></div>}

      <section className="safety here">
        <h4><ShieldCheck size={17} aria-hidden />{t('Security')}</h4>
        <ul>
          <li className="good"><Check size={14} aria-hidden />{t('Your voice stays on this PC. It becomes text here, and the recording is never saved.')}</li>
          <li className="good"><Check size={14} aria-hidden />{t('While the microphone is on, you always see it above the message box. After five quiet minutes it switches itself off.')}</li>
          <li className="good"><Check size={14} aria-hidden />{t('No model, skill or other extension can use the microphone or switch it on.')}</li>
          <li className="good"><Check size={14} aria-hidden />{t('You can\'t approve anything by voice. Cards still need your click.')}</li>
          <li className="note"><Mic size={14} aria-hidden />{t('The text goes to the model you chose, like a typed message. With a cloud model or a website, it leaves your PC.')}</li>
        </ul>
      </section>
      <dl>
        <div><dt>{t('Download')}</dt><dd>{t('Speech program from GitHub, model from Hugging Face')}</dd></div>
        <div><dt>{t('Licence')}</dt><dd>whisper.cpp MIT, Whisper MIT</dd></div>
        {voice.disk > 0 && <div><dt>{t('Space on this PC')}</dt><dd>{mb(voice.disk)}</dd></div>}
      </dl>
    </article>
  );
}
