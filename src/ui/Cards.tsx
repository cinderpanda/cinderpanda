import { m, t, tc } from './i18n/index.ts';
import { Check, Copy, ExternalLink, LogIn, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { MODES, RISK_LABEL } from '../shared/permissions.ts';
import type { Approval, Decision, RelayRequest, SiteWait } from '../shared/types.ts';
import { api, copyImage, copyRelay } from './bridge.ts';
import { CopyButton } from './CopyButton.tsx';
import { Picture } from './pictures.tsx';

const UNDO = { yes: m('This can be undone.'), partly: m('This can only partly be undone.'), no: m('This can\'t be undone.') };

// Everything here except the title and the preview comes from the guard, not from the model.
export function ApprovalCard({ approval: a, onError }: { approval: Approval; onError(e: unknown): void }) {
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState(false);
  const [sure, setSure] = useState(false);
  const restricted = a.risk === 'restricted';
  const act = (p: Promise<unknown>) => { setBusy(true); p.catch((e) => { setBusy(false); onError(e); }); };
  const decide = (choice: Decision['choice']) => act(api('decide', { approvalId: a.id, choice }));
  const locked = busy || (restricted && !sure);
  return (
    <section className="card approval" aria-label={t('Approval needed')}>
      <header>
        <h3>{a.previewKind === 'script' ? t(a.title) : tc(a.title)}</h3>
        <span className={`risk ${a.risk}`}><ShieldAlert size={14} />{t(RISK_LABEL[a.risk])}</span>
      </header>
      <p className="card-note">{tc(a.note)}</p>
      {a.previewKind === 'steps' ? <ol className="preview plan-steps">{a.preview.split('\n').map((l, i) => <li key={i}>{tc(l)}</li>)}</ol> : <div className="code">
        <CopyButton text={a.preview} />
        <pre className="preview">
          {a.previewKind === 'diff'
            ? a.preview.split('\n').map((l, i) => <span key={i} className={l.startsWith('+ ') ? 'add' : l.startsWith('- ') ? 'del' : ''}>{`${l}\n`}</span>)
            : a.preview}
        </pre>
      </div>}
      {a.facts?.map((f) => <p key={f} className="card-small">{tc(f)}</p>)}
      <dl className="facts">
        <dt>{t('Why it asks')}</dt><dd>{a.reasons.length ? a.reasons.map((r) => <p key={r}>{tc(r)}</p>) : t('You want to be asked about this.')}</dd>
        {a.targets.length > 0 && <><dt>{t('Affects')}</dt><dd>{a.targets.slice(0, a.targets.length > 8 ? 3 : 8).map((x) => <code key={x}>{x}</code>)}{a.targets.length > 8 && <details><summary>{t('{0} more', a.targets.length - 3)}</summary>{a.targets.slice(3).map((x) => <code key={x}>{x}</code>)}</details>}</dd></>}
        <dt>{t('Undo')}</dt><dd>{a.undo ? t(UNDO[a.undo]) : a.risk === 'read-only' || restricted ? t('It changes nothing.') : t('Cinderpanda can\'t tell whether this can be undone.')}</dd>
      </dl>
      {a.caution && <p className="card-small">{tc(a.caution)}</p>}
      {details && (
        <dl className="facts details">
          <dt>{t('Tool')}</dt><dd><code>{a.tool}</code></dd>
          <dt>{t('Request')}</dt><dd><pre>{a.details}</pre></dd>
          <dt>{t('Mode')}</dt><dd>{t(MODES[a.mode].label)}</dd>
        </dl>
      )}
      {restricted && <label className="sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />{t('I understand that the model will see this')}</label>}
      <div className="row">
        <button className="primary" disabled={locked} onClick={() => decide('once')}>{a.previewKind === 'steps' ? t('Approve this plan') : t('Approve once')}</button>
        <button disabled={busy} onClick={() => decide('deny')}>{t('Reject')}</button>
        <button className="quiet" disabled={busy} onClick={() => act(api('cancel', { taskId: a.taskId }))}>{t('Cancel task')}</button>
        <button className="quiet push" aria-expanded={details} onClick={() => setDetails(!details)}>{details ? t('Hide details') : t('View details')}</button>
      </div>
      {(a.grantLabel || a.trustable) && (
        <div className="row small">
          {a.grantLabel && <button className="link" disabled={locked} onClick={() => decide('conversation')} title={t('Until you close Cinderpanda')}>{tc(a.grantLabel)}</button>}
          {a.trustable && <button className="link" disabled={locked} onClick={() => decide('always')} title={t('You can take this back in Settings, Permissions')}>{t('Always allow exactly this script')}</button>}
        </div>
      )}
    </section>
  );
}

// The task stands still until the user has signed in on the website. It notices that by itself.
export function SiteWaitCard({ wait: w, onShow, onError }: { wait: SiteWait; onShow(): void; onError(e: unknown): void }) {
  return (
    <section className="card site-wait" aria-label={t('Waiting for you on {0}', w.name)}>
      <header><h3>{w.person ? t('{0} needs something only you can do', w.name) : t('Sign in to {0}', w.name)}</h3></header>
      <p className="card-note">{w.person ? t('It asks for a code or checks that you are not a robot. Do that on its page. Your message goes on by itself afterwards.') : t('Sign in on its page as usual, also with a code if it asks for one. Your message goes on by itself afterwards.')}</p>
      <div className="row"><button className="primary" onClick={onShow}><LogIn size={15} />{t('Show the website')}</button><button className="quiet" onClick={() => { api('cancel', { taskId: w.taskId }).catch(onError); }}>{t('Cancel task')}</button></div>
    </section>
  );
}

export function RelayCard({ relay: r, copied, onError }: { relay: RelayRequest; copied: boolean; onError(e: unknown): void }) {
  const [manual, setManual] = useState(false);
  const [fresh, setFresh] = useState(r.fresh);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [picture, setPicture] = useState('');
  const copy = (open: boolean, startOver = false) => { if (startOver) setFresh(true); copyRelay(r.taskId, open, startOver).catch(onError); };
  const submit = async () => {
    try {
      const res = await api('relayReply', { taskId: r.taskId, text, manual: true });
      if (!res.accepted) setProblem(res.reason ?? t('That reply was not accepted.'));
    } catch (e) { onError(e); }
  };
  const step = copied ? 'now' : '';
  const many = r.images.length > 1;
  return (
    <section className="card relay" aria-label={t('Relay to {0}', r.siteName)}>
      <ol>
        <li className={copied ? 'done' : 'now'}>
          <span className="num">{copied ? <Check size={14} /> : 1}</span>
          {copied ? <span>{t('Message copied')}</span> : <button className="primary" onClick={() => copy(true)}>{t('Copy and open {0}', r.siteName)}<ExternalLink size={15} /></button>}
        </li>
        <li className={step}><span className="num">2</span><span>{r.images.length ? (fresh ? t('Paste it into a new chat. Don\'t send it yet') : t('Paste it into the same chat. Don\'t send it yet')) : fresh ? t('Paste it into a new chat and send it') : t('Paste it into the same chat and send it')}</span></li>
        {r.images.length > 0 && (
          <li className={step}>
            <span className="num">3</span>
            <div className="relay-pictures">
              <span>{many ? t('Copy each picture and paste it there too, then send. Without them, {0} only gets the text', r.siteName) : t('Copy the picture and paste it there too, then send. Without it, {0} only gets the text', r.siteName)}</span>
              {r.images.map((i) => <span key={i.id}><Picture image={i} /><button onClick={() => { copyImage(i).then(() => setPicture(i.id), onError); }}>{picture === i.id ? <Check size={14} /> : <Copy size={14} />}{picture === i.id ? t('Copied') : t('Copy picture')}</button></span>)}
            </div>
          </li>
        )}
        <li className={step}><span className="num">{r.images.length ? 4 : 3}</span><span>{t('When the reply is finished, press {0}\'s copy button. Cinderpanda picks it up by itself', r.siteName)}</span></li>
      </ol>
      {manual ? (
        <div className="manual">
          <textarea value={text} onChange={(e) => { setText(e.target.value); setProblem(''); }} rows={5} aria-label={t('{0}\'s reply', r.siteName)} placeholder={t('Paste the whole reply here')} autoFocus />
          {problem && <p className="problem" role="alert">{tc(problem)}</p>}
          <div className="row">
            <button className="primary" disabled={!text.trim()} onClick={() => { void submit(); }}>{t('Use this reply')}</button>
            <button className="quiet" onClick={() => setManual(false)}>{t('Close')}</button>
          </div>
        </div>
      ) : (
        <div className="row small">
          {copied && <button className="link" onClick={() => copy(false)}>{t('Copy again')}</button>}
          {!fresh && <button className="link" onClick={() => copy(true, true)}>{t('Start over in a new chat')}</button>}
          <button className="link" onClick={() => setManual(true)}>{t('Paste the reply by hand')}</button>
        </div>
      )}
    </section>
  );
}
