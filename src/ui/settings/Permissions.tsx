// What Cinderpanda may do by itself. Everything here is enforced by the guard in the core; this page can
// only change the user's own settings, and no tool can reach it.
import { language, m, t, tc } from '../i18n/index.ts';
import { FolderPlus, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { infoOf, MODES, newlyRisky, OPS, RISK_LABEL, ruleOf, standing, type AuditEntry, type Mode, type Op, type Permissions, type Rule, type Standing } from '../../shared/permissions.ts';
import { api, browser, pickFolder } from '../bridge.ts';

const GROUPS = [...new Set(Object.values(OPS).map((o) => o.group))];
const DECISION: Record<AuditEntry['decision'], string> = { allowed: m('Ran by itself'), approved: m('You approved it'), declined: m('You rejected it'), blocked: m('Blocked') };
const OUTCOME: Record<AuditEntry['outcome'], string> = { 'not-run': m('did not run'), running: m('running'), ok: '', failed: m('failed'), cancelled: m('stopped'), unknown: m('interrupted, result unknown') };

const ROBLOX = OPS['roblox.read'].group;
const STANDING: [Standing, string][] = [['alone', m('Does it by itself')], ['checked', m('Does it by itself after a check')], ['asks', m('Asks you first')], ['never', m('Never does it')]];

function choices(op: Op, mode: Mode): [Rule, string][] {
  const o = OPS[op];
  if ('binary' in o) return [['off', m('Off')], ['allow', m('Allow')]];
  if ('always' in o) return [['mode', m('Ask every time')], ['off', m('Never')]];
  return [['mode', mode === 'auto' ? m('Automatic, checked') : m('Ask')], ['allow', m('Allow')], ['ask', m('Ask every time')], ['off', m('Never')]];
}

// What the AI may do in Studio with the settings as they are now, in one look.
function RobloxNow({ value: p }: { value: Permissions }) {
  const ops = (Object.keys(OPS) as Op[]).filter((op) => OPS[op].group === ROBLOX);
  return (
    <div className="rights">
      <h5>{t('What the AI may do in Studio right now')}</h5>
      <dl>{STANDING.map(([s, label]) => {
        const here = ops.filter((op) => standing(p, op) === s);
        return (here.length > 0 || s === 'never') && <div key={s} className={s}><dt>{t(label)}</dt><dd><ul>{here.map((op) => <li key={op}>{t(OPS[op].label)}</li>)}{s === 'never' && <li>{t('Change these permissions or ask Studio for more')}</li>}</ul></dd></div>;
      })}</dl>
    </div>
  );
}

function RiskDialog({ op, onClose, onAccept }: { op: Op; onClose(): void; onAccept(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [sure, setSure] = useState(false);
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector('button')?.focus(); }, []); // Cancel, so a stray key allows nothing
  return (
    <dialog ref={ref} className="confirm risky" onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }} aria-labelledby="risk-title" aria-describedby="risk-text">
      <h2 id="risk-title"><TriangleAlert size={19} />{t('Allow this without asking?')}</h2>
      <div id="risk-text">
        <p><b>{t(OPS[op].label)}</b></p>
        <p>{t(infoOf(op).danger!)}</p>
        {OPS[op].group === ROBLOX && <p>{t('Extra permissions can lead to harmful or unwanted actions in Roblox Studio. The AI makes mistakes, and texts in a place or a model can mislead it.')}</p>}
      </div>
      <label className="sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />{t('I understand the risk and want to allow this')}</label>
      <div className="row end"><button onClick={onClose}>{t('Cancel')}</button><button className="danger" disabled={!sure} onClick={onAccept}>{t('Allow')}</button></div>
    </dialog>
  );
}

export function PermissionsPage({ value: p, onChange, onError }: { value: Permissions; onChange(p: Permissions): void; onError(e: unknown): void }) {
  const [only, setOnly] = useState<'blocked' | undefined>();
  const [log, setLog] = useState<AuditEntry[]>();
  const [risky, setRisky] = useState<Op>();
  const save = (next: Partial<Permissions>, accepted?: Op[]) => { api('savePermissions', { ...next, accepted }).then(onChange).catch(onError); };
  const setRule = (op: Op, rule: Rule, accepted?: Op[]) => {
    const rules = { ...p.rules, [op]: rule };
    if (!accepted && newlyRisky(p.rules, rules).length) setRisky(op); else save({ rules }, accepted);
  };
  const load = useCallback(() => { api('audit', { only }).then(setLog).catch(onError); }, [only, onError]);
  useEffect(load, [load]);
  const addFolder = async () => {
    try {
      const path = await pickFolder();
      if (path) save({ workspaces: [...p.workspaces, { path, write: false }] });
    } catch (e) { onError(e); }
  };
  return (
    <>
      <fieldset className="modes">
        <legend>{t('How much may Cinderpanda do by itself?')}</legend>
        {(Object.keys(MODES) as Mode[]).map((mode) => (
          <label key={mode} className={p.mode === mode ? 'on' : ''}>
            <input type="radio" name="mode" checked={p.mode === mode} onChange={() => save({ mode })} />
            <span><b>{t(MODES[mode].label)}</b><small>{t(MODES[mode].note)}</small></span>
          </label>
        ))}
      </fieldset>
      <p className="hint">{t('In every mode, deleting, installing, changing Windows and reading passwords ask you each time. Some things are always blocked: wiping disks, turning off virus protection, running as administrator, and changing Cinderpanda itself.')}</p>

      <h3>{t('Folders')}</h3>
      <p className="hint">{t('Cinderpanda asks before it touches anything outside these folders.')}</p>
      <ul className="folders">
        {p.workspaces.map((w) => (
          <li key={w.path}>
            <code>{w.path}</code>
            <select value={w.write ? 'write' : 'read'} aria-label={t('Access to {0}', w.path)} onChange={(e) => save({ workspaces: p.workspaces.map((x) => (x === w ? { ...x, write: e.target.value === 'write' } : x)) })}>
              <option value="read">{t('Can read')}</option><option value="write">{t('Can read and change')}</option>
            </select>
            <button className="icon" onClick={() => save({ workspaces: p.workspaces.filter((x) => x !== w) })} aria-label={t('Remove {0}', w.path)}><Trash2 size={15} /></button>
          </li>
        ))}
        <li><button onClick={() => { void addFolder(); }}><FolderPlus size={16} />{t('Add folder')}</button></li>
      </ul>

      <h3>{t('Actions')}</h3>
      {p.mode === 'ask' && <p className="hint">{t('You chose to be asked every time, so "Allow" has no effect until you change the mode. "Never" always counts.')}</p>}
      {GROUPS.map((g) => (
        <section key={g} className="ops">
          <h4>{t(g)}</h4>
          {g === ROBLOX && <RobloxNow value={p} />}
          {(Object.keys(OPS) as Op[]).filter((op) => OPS[op].group === g).map((op) => (
            <label key={op} className="field"><span>{t(OPS[op].label)}{OPS[op].note && <small>{t(OPS[op].note!)}</small>}</span>
              <select value={ruleOf(p.rules, op)} onChange={(e) => setRule(op, e.target.value as Rule)}>
                {choices(op, p.mode).map(([r, label]) => <option key={r} value={r}>{t(label)}</option>)}
              </select>
            </label>
          ))}
          {g === 'Browser' && <div className="field"><span>{t('Logins and history in Cinderpanda\'s browser')}<small>{t('Closes its tabs and signs out everywhere in it. Firefox is not affected')}</small></span><button onClick={() => { browser('forget').catch(onError); }}>{t('Clear')}</button></div>}
        </section>
      ))}

      {risky && <RiskDialog key={risky} op={risky} onClose={() => setRisky(undefined)} onAccept={() => { setRule(risky, 'allow', [risky]); setRisky(undefined); }} />}

      {p.trusted.length > 0 && (
        <>
          <h3>{t('Scripts you always allow')}</h3>
          <ul className="folders">{p.trusted.map((x) => <li key={x.script}><details><summary>{x.reason || x.script.slice(0, 80)}</summary><pre>{x.script}</pre></details><button className="icon" onClick={() => save({ trusted: p.trusted.filter((y) => y !== x) })} aria-label={t('Stop allowing this script')}><Trash2 size={15} /></button></li>)}</ul>
        </>
      )}

      <h3>{t('History')}</h3>
      <div className="page-head">
        <div className="segments" role="radiogroup" aria-label={t('Which decisions')}>
          <button role="radio" aria-checked={!only} onClick={() => setOnly(undefined)}>{t('All decisions')}</button>
          <button role="radio" aria-checked={only === 'blocked'} onClick={() => setOnly('blocked')}>{t('Blocked or rejected')}</button>
        </div>
        {!!log?.length && <button className="quiet" onClick={() => { api('clearAudit').then(load).catch(onError); }}>{t('Clear history')}</button>}
      </div>
      {log && !log.length && <p className="hint">{only ? t('Nothing was blocked or rejected so far.') : t('Nothing yet. Every action and what was decided about it will be listed here.')}</p>}
      <ol className="audit">
        {log?.slice(0, 200).map((a) => (
          <li key={a.id}>
            <details>
              <summary><time>{new Date(a.at).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' })}</time><span>{/powershell|script/.test(a.tool) ? t(a.title) : tc(a.title)}</span><em className={`risk ${a.risk}`}>{t(RISK_LABEL[a.risk])}</em></summary>
              <p>{t(DECISION[a.decision])}{OUTCOME[a.outcome] && `, ${t(OUTCOME[a.outcome])}`}. {tc(a.reason)}</p>
              {a.targets.map((x) => <code key={x}>{x}</code>)}
              <p className="hint">{t('{0}, mode "{1}"', a.tool, t(MODES[a.mode].label))}</p>
            </details>
          </li>
        ))}
      </ol>
    </>
  );
}
