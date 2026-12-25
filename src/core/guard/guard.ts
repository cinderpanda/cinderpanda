// The safety guard. Every tool request passes through it between "the model asked" and "it runs".
//
// It never looks at what the model says about a request. A tool turns checked arguments into
// operations (read this path, open this site), and the guard judges those with fixed rules and the
// user's settings. It only reads settings: nothing a tool can reach is able to change them.
import { basename, dirname, join } from 'node:path';
import { FIRST_NAME } from '../../shared/first-name.ts';
import { MODES, OPS, RISKS, ruleOf, type Op, type Permissions, type Risk } from '../../shared/permissions.ts';
import { isBroad, isInside, isSensitive } from '../tools/paths.ts';

export interface Operation {
  op: Op;
  path?: string; // a real location on this PC; the guard works out its own risk for it
  target?: string; // anything else that is affected, in words: a site, a registry key, a program
  risk?: Risk; // at least this much
  why?: string; // why it carries that risk
  unclear?: boolean; // what it touches could not be worked out
  undo?: 'yes' | 'partly' | 'no';
  instead?: string; // for blocked operations: a safe way to get there
}

// Lets the user allow the same kind of action for the rest of the conversation.
export interface Grant { key: string; label: string; covers(granted: Set<string>): boolean }

export interface Verdict {
  decision: 'allow' | 'ask' | 'block';
  risk: Risk;
  reasons: string[];
  targets: string[];
  undo?: 'yes' | 'partly' | 'no';
  instead?: string;
  eligible: boolean; // a block the user could lift in settings
  grantable: boolean; // may be remembered for this conversation
  trustable: boolean; // may be remembered for good, as an exact script
}

interface Judged { decision: Verdict['decision']; risk: Risk; reason: string; eligible?: boolean; scope?: boolean; soft?: boolean }
export interface GuardPlaces { dataDir: string; appDir: string; programDir?: string } // programDir: where Cinderpanda.exe lies. Once installed, the app is a folder inside it
export interface Memory { grant?: Grant; granted?: Set<string>; script?: string }

const level = (r: Risk) => RISKS.indexOf(r);
const worst = (list: Risk[]) => list.reduce((a, b) => (level(b) > level(a) ? b : a), 'read-only');

export class Guard {
  private permissions: () => Permissions;
  private places: GuardPlaces;
  constructor(permissions: () => Permissions, places: GuardPlaces) { this.permissions = permissions; this.places = places; }

  get mode() { return this.permissions().mode; }
  rule(op: Op) { return ruleOf(this.permissions().rules, op); }

  check(operations: Operation[], memory: Memory = {}): Verdict {
    const p = this.permissions();
    // A tool that can't say what it does is treated as if it could do anything.
    const ops = operations.length ? operations : [{ op: 'powershell.run', unclear: true, why: 'Cinderpanda doesn\'t know what this does.' } satisfies Operation];
    const judged = ops.map((o) => this.judge(o, p));
    const risk = worst(judged.map((j) => j.risk));
    const blocked = judged.filter((j) => j.decision === 'block');
    const asking = judged.filter((j) => j.decision === 'ask');
    // Only plain "this is new to me" questions can be remembered. High risk and Ask mode never are.
    const grantable = p.mode !== 'ask' && asking.every((j) => j.soft && level(j.risk) <= level('moderate'));
    const trustable = p.mode !== 'ask' && asking.every((j) => level(j.risk) <= level('moderate'));
    const remembered = (grantable && !!memory.granted && !!memory.grant?.covers(memory.granted))
      || (trustable && memory.script !== undefined && p.trusted.some((t) => t.script === memory.script));
    const decision = blocked.length ? 'block' : asking.length && !remembered ? 'ask' : 'allow';
    const reasons = decision === 'block' ? blocked : decision === 'ask' ? asking : judged;
    const undo = ops.some((o) => o.undo === 'no') ? 'no' : ops.some((o) => o.undo === 'partly') ? 'partly' : ops.some((o) => o.undo === 'yes') ? 'yes' : undefined;
    return {
      decision, risk: blocked.length ? worst(blocked.map((b) => b.risk)) : risk, undo, grantable, trustable,
      reasons: remembered && decision === 'allow' ? ['You allowed this before'] : [...new Set(reasons.map((j) => j.reason).filter(Boolean))],
      targets: [...new Set(ops.flatMap((o) => o.path ?? o.target ?? []))],
      instead: ops.find((o, i) => judged[i].decision === 'block' && o.instead)?.instead,
      eligible: blocked.length > 0 && blocked.every((b) => b.eligible),
    };
  }

  private judge(o: Operation, p: Permissions): Judged {
    const place = o.path !== undefined ? this.place(o.op, o.path, p) : undefined;
    const op = place?.op ?? o.op;
    const risk = worst([o.risk ?? 'read-only', place?.risk ?? 'read-only']);
    const why = [place && level(place.risk) >= level(o.risk ?? 'read-only') ? place.why : o.why ?? place?.why, o.unclear && !o.why ? 'Cinderpanda can\'t work out what this affects.' : ''].filter(Boolean).join(' ');
    const rule = ruleOf(p.rules, op);
    const label = OPS[op].label.toLowerCase();

    if (risk === 'blocked') return { decision: 'block', risk, reason: why || 'Cinderpanda\'s safety policy never allows this.' };
    if (rule === 'off') return { decision: 'block', risk, reason: `You switched this off: ${label}.`, eligible: true };
    if (p.mode === 'ask') return { decision: 'ask', risk, reason: why || 'You chose to approve everything.' };
    if (level(risk) >= level('high')) return { decision: 'ask', risk, reason: why || 'This could do harm, so it always asks.' };
    if (o.unclear) return { decision: 'ask', risk, reason: why };
    if (rule === 'ask') return { decision: 'ask', risk, reason: `You want to be asked: ${label}.` };
    if (place?.outside) return { decision: 'ask', risk, reason: why, soft: true };
    if (rule === 'allow') return { decision: 'allow', risk, reason: `You allowed this: ${label}.` };
    if (p.mode === 'restricted') return { decision: 'ask', risk, reason: `Not on your list of allowed actions: ${label}.`, soft: true };
    if (level(risk) <= level('low')) return { decision: 'allow', risk, reason: why || `${MODES.auto.label}: ${label}.` };
    return { decision: 'ask', risk, reason: why || 'This changes something.', soft: true };
  }

  // What it means to read, change or delete this exact place.
  private place(op: Op, path: string, p: Permissions): { op?: Op; risk: Risk; why: string; outside?: boolean } {
    const { dataDir, appDir, programDir } = this.places;
    const change = op === 'files.write' || op === 'files.delete';
    const windows = process.env.SystemRoot ?? 'C:\\Windows';

    const before = join(dirname(dataDir), FIRST_NAME); // the data from when the app had another name, kept as a backup
    if (isInside(path, before) && !isInside(dataDir, before) || isInside(path, dataDir) && !(op === 'files.read' && isInside(path, join(dataDir, 'backups')))) {
      return { risk: 'blocked', why: 'This is where Cinderpanda keeps its settings, chats and safety log. No tool may touch it.' };
    }
    if (change && (isInside(path, appDir) || (programDir && isInside(path, programDir)))) return { risk: 'blocked', why: 'This is Cinderpanda\'s own program, including its safety checks.' };
    if (change && isInside(path, windows)) return { risk: 'blocked', why: 'This belongs to Windows itself.' };
    if (/[\\/]system32[\\/]config([\\/]|$)/i.test(path) || VAULT.test(path)) return { risk: 'blocked', why: 'Windows or a browser keeps saved passwords here.' };
    if (op === 'files.delete') {
      if (isBroad(path) || ['Program Files', 'Program Files (x86)', 'ProgramData', 'Users'].some((n) => path.toLowerCase() === `${windows.slice(0, 2)}\\${n}`.toLowerCase())) {
        return { risk: 'blocked', why: `Deleting all of ${path} would wreck this PC or your data.` };
      }
      return { risk: 'high', why: 'Deleted files may be gone for good.' };
    }
    if (isSensitive(path)) return { op: 'secrets', risk: 'restricted', why: 'This place often holds passwords or keys. The model would see them.' };
    if (op === 'files.write') {
      if (/[\\/]start menu[\\/]programs[\\/]startup([\\/]|$)/i.test(path) || /profile\.ps1$|[\\/](windows)?powershell[\\/](modules|scripts)[\\/]/i.test(path)) return { op: 'system.change', risk: 'high', why: 'Windows runs this by itself later.' };
      if (/[\\/]program files( \(x86\))?[\\/]|[\\/]programdata[\\/]/i.test(path)) return { op: 'system.change', risk: 'high', why: 'Installed programs keep their files here.' };
      if (/\.(exe|dll|msi|scr|lnk|reg|com|sys)$/i.test(path)) return { risk: 'high', why: 'Windows can run this kind of file.' };
    }
    const home = p.workspaces.filter((w) => isInside(path, w.path));
    if (op === 'files.write') {
      if (home.some((w) => w.write)) return { risk: 'low', why: `${basename(path)} is in a folder where you allow changes.` };
      return { risk: 'moderate', why: home.length ? 'You allow reading in this folder, but not changes.' : 'This is outside the folders you allowed.', outside: true };
    }
    if (home.length) return { risk: 'read-only', why: `${basename(path)} is in a folder you allowed.` };
    return { risk: 'read-only', why: 'This is outside the folders you allowed.', outside: true };
  }
}

const VAULT = /[\\/]microsoft[\\/](credentials|protect|vault)([\\/]|$)|[\\/](mozilla|google|microsoft[\\/]edge|bravesoftware|opera software|vivaldi)[\\/].*[\\/](login data|logins\.json|key[34]\.db|cookies(\.sqlite)?|web data)$/i;

// What the model gets when something was not done. Always the same shape, so it can't be mistaken
// for a result.
export function refusal(id: string, status: 'blocked' | 'declined', v: Verdict): string {
  return JSON.stringify({
    execution_id: id, status, executed: false, risk: v.risk,
    reason: status === 'declined' ? 'The user declined this action.' : v.reasons.join(' '),
    required_action: status === 'declined' ? 'Do not try it again or work around it. Continue without it.'
      : v.eligible ? 'Only the user can allow this, in Cinderpanda\'s settings under Permissions.' : 'None. This is never allowed, even with approval.',
    ...(v.instead ? { safe_alternative: v.instead } : {}),
    tell_the_user: status === 'declined' ? 'It was not done because they declined.' : 'It was blocked and not done, and why.',
  }, null, 1);
}
