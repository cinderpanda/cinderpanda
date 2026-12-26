// Features that are not finished. They are part of every copy of the app and stay off until the user joins. What is on is
// decided when the app starts, so joining and leaving restart it.
import { AppWindow, ExternalLink, FlaskConical, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { setExperimental } from '../bridge.ts';
import { m, t } from '../i18n/index.ts';

const FEATURES = [
  { id: 'websites', name: m('AI websites'), Icon: AppWindow, text: m('Chat with the AI of a website you add yourself, without leaving Cinderpanda. You choose its message box and buttons once, can add your own buttons and dropdowns, and can save all of it as a .json file.'), where: m('You find it in the sidebar under "Websites" and in the model menu.') },
];
const RISKS = [
  m('These features are not finished. They can be badly made, stop working, do something wrong or lose data.'),
  m('They can change or disappear with any update, and there is no promise of help.'),
  m('AI websites: many websites limit automated use in their terms. Such a website could block your account there.'),
  m('You use them at your own risk. As far as the law allows, the person who makes Cinderpanda is not responsible for any damage.'),
];

export function ExperimentalPage({ on, onError }: { on: boolean; onError(e: unknown): void }) {
  const [state, setState] = useState<'' | 'asks' | 'restarts'>('');
  const change = async (anyway: boolean) => {
    setState('restarts');
    try { const { busy } = await setExperimental(!on, anyway); if (busy) setState('asks'); } catch (e) { setState(''); onError(e); }
  };
  return (
    <>
      <p>{t('Be a beta tester: try new features before they are finished, and say what goes wrong.')}</p>
      <h3>{t('What is in it')}</h3>
      <ul className="lab-list">{FEATURES.map(({ id, name, Icon, text, where }) => <li key={id}><Icon size={20} aria-hidden /><div><b>{t(name)}</b><p>{t(text)}</p><small>{t(where)}</small></div></li>)}</ul>
      <h3>{on ? t('Keep in mind') : t('Read this first')}</h3>
      <ul className="warnings lab-risks">{RISKS.map((x) => <li key={x}><TriangleAlert size={15} aria-hidden /><span>{t(x)}</span></li>)}</ul>
      <div className="lab-go">
        <em className={`state ${on ? 'connected' : 'off'}`} role="status">{on ? t('You are a beta tester') : t('Switched off')}</em>
        {state === 'asks'
          ? <><p>{t('Something is still running. It stops if Cinderpanda restarts now.')}</p><div className="row"><button onClick={() => setState('')}>{t('Wait')}</button><button className="danger" onClick={() => { void change(true); }}>{t('Restart anyway')}</button></div></>
          : <div className="row"><button className={on ? '' : 'primary'} disabled={state === 'restarts'} onClick={() => { void change(false); }}><FlaskConical size={15} />{state === 'restarts' ? <span className="shimmer">{t('Getting ready and restarting')}</span> : on ? t('Switch off and restart') : t('I accept the risk, switch on and restart')}</button></div>}
        <p className="hint">{on ? t('What you set up stays on this PC and is there again when you switch it back on.') : t('Everything needed is already in the app, so nothing is downloaded or sent. You can switch it off here at any time.')}</p>
      </div>
      <p><a className="with-icon" href="https://github.com/cinderpanda/cinderpanda/issues" target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden />{t('Report a problem on GitHub')}</a></p>
    </>
  );
}
