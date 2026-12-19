// What Ember may do by itself. Everything here is enforced by the guard in the core; this page can
// only change the user's own settings, and no tool can reach it.
import { language, m, t, tc } from '../i18n/index.ts';
import { FolderPlus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { MODES, OPS, RISK_LABEL, type AuditEntry, type Mode, type Op, type Permissions, type Rule } from '../../shared/permissions.ts';
import { api, browser, pickFolder } from '../bridge.ts';

const GROUPS = [...new Set(Object.values(OPS).map((o) => o.group))];
const DECISION: Record<AuditEntry['decision'], string> = { allowed: m('Ran by itself'), approved: m('You approved it'), declined: m('You rejected it'), blocked: m('Blocked') };
const OUTCOME: Record<AuditEntry['outcome'], string> = { 'not-run': m('did not run'), running: m('running'), ok: '', failed: m('failed'), cancelled: m('stopped'), unknown: m('interrupted, result unknown') };

function choices(op: Op, mode: Mode): [Rule, string][] {
  const o = OPS[op];
  if ('binary' in o) return [['off', m('Off')], ['allow', m('Allow')]];
  if ('always' in o) return [['mode', m('Ask every time')], ['off', m('Never')]];
  return [['mode', mode === 'auto' ? m('Automatic, checked') : m('Ask')], ['allow', m('Allow')], ['ask', m('Ask every time')], ['off', m('Never')]];
}

export function PermissionsPage({ value: p, onChange, onError }: { value: Permissions; onChange(p: Permissions): void; onError(e: unknown): void }) {
  const [only, setOnly] = useState<'blocked' | undefined>();
  const [log, setLog] = useState<AuditEntry[]>();
  const save = (next: Partial<Permissions>) => { api('savePermissions', next).then(onChange).catch(onError); };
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
        <legend>{t('How much may Ember do by itself?')}</legend>
        {(Object.keys(MODES) as Mode[]).map((mode) => (
          <label key={mode} className={p.mode === mode ? 'on' : ''}>
            <input type="radio" name="mode" checked={p.mode === mode} onChange={() => save({ mode })} />
            <span><b>{t(MODES[mode].label)}</b><small>{t(MODES[mode].note)}</small></span>
          </label>
        ))}
      </fieldset>
      <p className="hint">{t('In every mode, deleting, installing, changing Windows and reading passwords ask you each time. Some things are always blocked: wiping disks, turning off virus protection, running as administrator, and changing Ember itself.')}</p>

      <h3>{t('Folders')}</h3>
      <p className="hint">{t('Ember asks before it touches anything outside these folders.')}</p>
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
          {(Object.keys(OPS) as Op[]).filter((op) => OPS[op].group === g).map((op) => (
            <label key={op} className="field"><span>{t(OPS[op].label)}{OPS[op].note && <small>{t(OPS[op].note!)}</small>}</span>
              <select value={p.rules[op] ?? 'mode'} onChange={(e) => save({ rules: { ...p.rules, [op]: e.target.value as Rule } })}>
                {choices(op, p.mode).map(([r, label]) => <option key={r} value={r}>{t(label)}</option>)}
              </select>
            </label>
          ))}
          {g === 'Browser' && <div className="field"><span>{t('Logins and history in Ember\'s browser')}<small>{t('Closes its tabs and signs out everywhere in it. Firefox is not affected')}</small></span><button onClick={() => { browser('forget').catch(onError); }}>{t('Clear')}</button></div>}
        </section>
      ))}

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
