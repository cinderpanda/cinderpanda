// What Ember may do by itself. Everything here is enforced by the guard in the core; this page can
// only change the user's own settings, and no tool can reach it.
import { FolderPlus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { MODES, OPS, RISK_LABEL, type AuditEntry, type Mode, type Op, type Permissions, type Rule } from '../../shared/permissions.ts';
import { api, browser, pickFolder } from '../bridge.ts';

const GROUPS = [...new Set(Object.values(OPS).map((o) => o.group))];
const DECISION: Record<AuditEntry['decision'], string> = { allowed: 'Ran by itself', approved: 'You approved it', declined: 'You rejected it', blocked: 'Blocked' };
const OUTCOME: Record<AuditEntry['outcome'], string> = { 'not-run': 'did not run', running: 'running', ok: '', failed: 'failed', cancelled: 'stopped', unknown: 'interrupted, result unknown' };

function choices(op: Op, mode: Mode): [Rule, string][] {
  const o = OPS[op];
  if ('binary' in o) return [['off', 'Off'], ['allow', 'Allow']];
  if ('always' in o) return [['mode', 'Ask every time'], ['off', 'Never']];
  return [['mode', mode === 'auto' ? 'Automatic, checked' : 'Ask'], ['allow', 'Allow'], ['ask', 'Ask every time'], ['off', 'Never']];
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
        <legend>How much may Ember do by itself?</legend>
        {(Object.keys(MODES) as Mode[]).map((m) => (
          <label key={m} className={p.mode === m ? 'on' : ''}>
            <input type="radio" name="mode" checked={p.mode === m} onChange={() => save({ mode: m })} />
            <span><b>{MODES[m].label}</b><small>{MODES[m].note}</small></span>
          </label>
        ))}
      </fieldset>
      <p className="hint">In every mode, deleting, installing, changing Windows and reading passwords ask you each time. Some things are always blocked: wiping disks, turning off virus protection, running as administrator, and changing Ember itself.</p>

      <h3>Folders</h3>
      <p className="hint">Ember asks before it touches anything outside these folders.</p>
      <ul className="folders">
        {p.workspaces.map((w) => (
          <li key={w.path}>
            <code>{w.path}</code>
            <select value={w.write ? 'write' : 'read'} aria-label={`Access to ${w.path}`} onChange={(e) => save({ workspaces: p.workspaces.map((x) => (x === w ? { ...x, write: e.target.value === 'write' } : x)) })}>
              <option value="read">Can read</option><option value="write">Can read and change</option>
            </select>
            <button className="icon" onClick={() => save({ workspaces: p.workspaces.filter((x) => x !== w) })} aria-label={`Remove ${w.path}`}><Trash2 size={15} /></button>
          </li>
        ))}
        <li><button onClick={() => { void addFolder(); }}><FolderPlus size={16} />Add folder</button></li>
      </ul>

      <h3>Actions</h3>
      {p.mode === 'ask' && <p className="hint">You chose to be asked every time, so "Allow" has no effect until you change the mode. "Never" always counts.</p>}
      {GROUPS.map((g) => (
        <section key={g} className="ops">
          <h4>{g}</h4>
          {(Object.keys(OPS) as Op[]).filter((op) => OPS[op].group === g).map((op) => (
            <label key={op} className="field"><span>{OPS[op].label}{OPS[op].note && <small>{OPS[op].note}</small>}</span>
              <select value={p.rules[op] ?? 'mode'} onChange={(e) => save({ rules: { ...p.rules, [op]: e.target.value as Rule } })}>
                {choices(op, p.mode).map(([r, label]) => <option key={r} value={r}>{label}</option>)}
              </select>
            </label>
          ))}
          {g === 'Browser' && <div className="field"><span>Logins and history in Ember's browser<small>Closes its tabs and signs out everywhere in it. Firefox is not affected</small></span><button onClick={() => { browser('forget').catch(onError); }}>Clear</button></div>}
        </section>
      ))}

      {p.trusted.length > 0 && (
        <>
          <h3>Scripts you always allow</h3>
          <ul className="folders">{p.trusted.map((t) => <li key={t.script}><details><summary>{t.reason || t.script.slice(0, 80)}</summary><pre>{t.script}</pre></details><button className="icon" onClick={() => save({ trusted: p.trusted.filter((x) => x !== t) })} aria-label="Stop allowing this script"><Trash2 size={15} /></button></li>)}</ul>
        </>
      )}

      <h3>History</h3>
      <div className="page-head">
        <div className="segments" role="radiogroup" aria-label="Which decisions">
          <button role="radio" aria-checked={!only} onClick={() => setOnly(undefined)}>All decisions</button>
          <button role="radio" aria-checked={only === 'blocked'} onClick={() => setOnly('blocked')}>Blocked or rejected</button>
        </div>
        {!!log?.length && <button className="quiet" onClick={() => { api('clearAudit').then(load).catch(onError); }}>Clear history</button>}
      </div>
      {log && !log.length && <p className="hint">{only ? 'Nothing was blocked or rejected so far.' : 'Nothing yet. Every action and what was decided about it will be listed here.'}</p>}
      <ol className="audit">
        {log?.slice(0, 200).map((a) => (
          <li key={a.id}>
            <details>
              <summary><time>{new Date(a.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</time><span>{a.title}</span><em className={`risk ${a.risk}`}>{RISK_LABEL[a.risk]}</em></summary>
              <p>{DECISION[a.decision]}{OUTCOME[a.outcome] && `, ${OUTCOME[a.outcome]}`}. {a.reason}</p>
              {a.targets.map((t) => <code key={t}>{t}</code>)}
              <p className="hint">{a.tool}, mode "{MODES[a.mode].label}"</p>
            </details>
          </li>
        ))}
      </ol>
    </>
  );
}
