import { Check, Copy, ExternalLink, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { MODES, RISK_LABEL } from '../shared/permissions.ts';
import type { Approval, Decision, RelayRequest } from '../shared/types.ts';
import { api, copyImage, copyRelay } from './bridge.ts';
import { CopyButton } from './CopyButton.tsx';
import { Picture } from './pictures.tsx';

const UNDO = { yes: 'This can be undone.', partly: 'This can only partly be undone.', no: 'This can\'t be undone.' };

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
    <section className="card approval" aria-label="Approval needed">
      <header>
        <h3>{a.title}</h3>
        <span className={`risk ${a.risk}`}><ShieldAlert size={14} />{RISK_LABEL[a.risk]}</span>
      </header>
      <p className="card-note">{a.note}</p>
      <div className="code">
        <CopyButton text={a.preview} />
        <pre className="preview">
          {a.previewKind === 'diff'
            ? a.preview.split('\n').map((l, i) => <span key={i} className={l.startsWith('+ ') ? 'add' : l.startsWith('- ') ? 'del' : ''}>{`${l}\n`}</span>)
            : a.preview}
        </pre>
      </div>
      <dl className="facts">
        <dt>Why it asks</dt><dd>{a.reasons.length ? a.reasons.map((r) => <p key={r}>{r}</p>) : 'You want to be asked about this.'}</dd>
        {a.targets.length > 0 && <><dt>Affects</dt><dd>{a.targets.map((t) => <code key={t}>{t}</code>)}</dd></>}
        <dt>Undo</dt><dd>{a.undo ? UNDO[a.undo] : a.risk === 'read-only' || restricted ? 'It changes nothing.' : 'Ember can\'t tell whether this can be undone.'}</dd>
      </dl>
      {a.caution && <p className="card-small">{a.caution}</p>}
      {details && (
        <dl className="facts details">
          <dt>Tool</dt><dd><code>{a.tool}</code></dd>
          <dt>Request</dt><dd><pre>{a.details}</pre></dd>
          <dt>Mode</dt><dd>{MODES[a.mode].label}</dd>
        </dl>
      )}
      {restricted && <label className="sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />I understand that the model will see this</label>}
      <div className="row">
        <button className="primary" disabled={locked} onClick={() => decide('once')}>Approve once</button>
        <button disabled={busy} onClick={() => decide('deny')}>Reject</button>
        <button className="quiet" disabled={busy} onClick={() => act(api('cancel', { taskId: a.taskId }))}>Cancel task</button>
        <button className="quiet push" aria-expanded={details} onClick={() => setDetails(!details)}>{details ? 'Hide details' : 'View details'}</button>
      </div>
      {(a.grantLabel || a.trustable) && (
        <div className="row small">
          {a.grantLabel && <button className="link" disabled={locked} onClick={() => decide('conversation')} title="Until you close Ember">{a.grantLabel}</button>}
          {a.trustable && <button className="link" disabled={locked} onClick={() => decide('always')} title="You can take this back in Settings, Permissions">Always allow exactly this script</button>}
        </div>
      )}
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
      if (!res.accepted) setProblem(res.reason ?? 'That reply was not accepted.');
    } catch (e) { onError(e); }
  };
  const step = copied ? 'now' : '';
  const many = r.images.length > 1;
  return (
    <section className="card relay" aria-label={`Relay to ${r.siteName}`}>
      <ol>
        <li className={copied ? 'done' : 'now'}>
          <span className="num">{copied ? <Check size={14} /> : 1}</span>
          {copied ? <span>Message copied</span> : <button className="primary" onClick={() => copy(true)}>Copy and open {r.siteName}<ExternalLink size={15} /></button>}
        </li>
        <li className={step}><span className="num">2</span><span>Paste it into <b>{fresh ? 'a new chat' : 'the same chat'}</b>{r.images.length ? '. Don\'t send it yet' : ' and send it'}</span></li>
        {r.images.length > 0 && (
          <li className={step}>
            <span className="num">3</span>
            <div className="relay-pictures">
              <span>Copy {many ? 'each picture' : 'the picture'} and paste it there too, then send. Without {many ? 'them' : 'it'}, {r.siteName} only gets the text</span>
              {r.images.map((i) => <span key={i.id}><Picture image={i} /><button onClick={() => { copyImage(i).then(() => setPicture(i.id), onError); }}>{picture === i.id ? <Check size={14} /> : <Copy size={14} />}{picture === i.id ? 'Copied' : 'Copy picture'}</button></span>)}
            </div>
          </li>
        )}
        <li className={step}><span className="num">{r.images.length ? 4 : 3}</span><span>When the reply is finished, press {r.siteName}'s copy button. Ember picks it up by itself</span></li>
      </ol>
      {manual ? (
        <div className="manual">
          <textarea value={text} onChange={(e) => { setText(e.target.value); setProblem(''); }} rows={5} aria-label={`${r.siteName}'s reply`} placeholder="Paste the whole reply here" autoFocus />
          {problem && <p className="problem" role="alert">{problem}</p>}
          <div className="row">
            <button className="primary" disabled={!text.trim()} onClick={() => { void submit(); }}>Use this reply</button>
            <button className="quiet" onClick={() => setManual(false)}>Close</button>
          </div>
        </div>
      ) : (
        <div className="row small">
          {copied && <button className="link" onClick={() => copy(false)}>Copy again</button>}
          {!fresh && <button className="link" onClick={() => copy(true, true)}>Start over in a new chat</button>}
          <button className="link" onClick={() => setManual(true)}>Paste the reply by hand</button>
        </div>
      )}
    </section>
  );
}
