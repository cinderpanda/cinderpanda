// One AI website: its page on one side, everything that can be set about it on the other. Changes are
// a draft until "Save configuration", but they are checked and tried out on the real page at once.
import { Check, Crosshair, FileDown, FileUp, FlaskConical, ListPlus, LogOut, Radar, MessageSquarePlus, Pencil, Play, Power, RefreshCw, Save, Square, Trash2, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ACTIONS, isRisky, NEEDED, PICK_WORDS, READING, readSiteFile, SITE_RANGE, siteFile, siteOf, startOf, TOGGLE_WISH, type ActionId, type ActionStep, type Check as Seen, type CheckStatus, type Choice, type CustomAction, type Picked, type Reading, type Site, type SiteFile, type SiteInfo, type Shown, type SiteLive, type StopFound, type SwitchId, type ToggleWish, type Tried } from '../../shared/website.ts';
import { ROUNDS_RANGE, roundsFor } from '../../shared/thinking.ts';
import type { Settings } from '../../shared/types.ts';
import { api, saveAs, website } from '../bridge.ts';
import { m, t, tc } from '../i18n/index.ts';
import { SiteLogo } from '../Logo.tsx';
import { Switch } from '../settings/Switch.tsx';
import { LogoPick, type LogoChoice } from './LogoEditor.tsx';
import { OwnAction, Told } from './OwnActions.tsx';
import { AUTH, authTone, SiteView } from './SiteView.tsx';
import { needsNote, TermsNote } from './TermsNote.tsx';
import { logoOf, useSites } from './store.ts';

export const PART: Record<ActionId, [string, string]> = {
  input: [m('Message box'), m('Where a message is written')], send: [m('Send'), m('The button that sends the message')], newChat: [m('New chat'), m('Without it, the start page is opened for a new chat')],
  think: [m('Thinking'), m('The website\'s own switch for thinking, whatever it is called there. You can then use it from the chat')],
  search: [m('Search'), m('The switch for the website\'s own web search. You can then use it from the chat')], stop: [m('Stop the answer'), m('Pressed when you stop a task. Cinderpanda usually finds it by itself while an answer is written, so you don\'t have to be quick')], file: [m('Attachment'), m('The file field, or the button that belongs to it')],
};
// What it means when one is switched off.
const WITHOUT: Partial<Record<ActionId, string>> = {
  newChat: m('For a new chat, the start page is opened instead.'), think: m('It is not in the chat, and Cinderpanda never changes it on the page.'), search: m('It is not in the chat, and Cinderpanda never changes it on the page.'),
  stop: m('When you stop a task, the website goes on writing.'), file: m('Pictures can\'t be sent, and documents are sent as text.'),
};
const STATUS: Record<CheckStatus, [string, string]> = { valid: [m('Valid'), 'good'], invalid: [m('Invalid'), 'bad'], missing: [m('Not found'), 'bad'], unset: [m('Needs configuration'), 'warn'], unavailable: [m('Temporarily unavailable'), 'warn'] };
const WISH: Record<ToggleWish, string> = { keep: m('Leave it as it is'), on: m('Always on'), off: m('Always off') };
const READ: Record<keyof Reading, string> = { answer: m('Answer'), thinking: m('Its thinking'), busy: m('Sign that it is writing'), failure: m('Error message'), skip: m('Left out of answers') };

// Two settings are the same whatever order their parts are in.
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
const plain = ({ logo: _logo, ...rest }: Site) => JSON.stringify(sorted(rest));
const same = (a?: Picked, b?: Picked) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

interface Props { info: SiteInfo; live?: SiteLive; settings?: Settings; onSaveSettings(p: Partial<Settings>): void; busy: boolean; inUse: boolean; onUse(): void; onPermissions(): void; onError(e: unknown): void; onGuard(ask?: (go: () => void) => void): void }

export function Workspace({ info, live, settings, onSaveSettings, busy, inUse, onUse, onPermissions, onError, onGuard }: Props) {
  const { id } = info.site;
  const [draft, setDraft] = useState(info.site);
  const base = useRef(info.site);
  const [tried, setTried] = useState<Record<string, Tried | 'busy'>>({});
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [logo, setLogo] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [ask, setAsk] = useState<{ title: string; text: string; yes: string; go(): void; danger?: boolean }>();
  const [leaving, setLeaving] = useState<{ go(): void }>();
  const [loaded, setLoaded] = useState<{ file: string; host: string }>(); // host: the file was made for another website
  useEffect(() => {
    const old = base.current;
    base.current = info.site;
    // Its name and its switches can also be changed elsewhere. What was not touched here follows that.
    const taken = (d: Site) => Object.fromEntries((['name', 'think', 'search'] as const).filter((k) => d[k] === old[k]).map((k) => [k, info.site[k]]));
    setDraft((d) => (plain(d) === plain(old) ? info.site : { ...d, logo: info.site.logo, ...taken(d) }));
  }, [info.site]);
  const dirty = plain(draft) !== plain(info.site);
  const set = (p: Partial<Site>) => setDraft((d) => ({ ...d, ...p }));
  const run = (p: Promise<unknown>) => { p.catch(onError); };
  const open = !!live?.open;
  const picking = live?.picking;
  const recording = live?.recording;
  const parts = { actions: draft.actions, off: draft.off, custom: draft.custom, reading: draft.reading };
  const needs = needsNote(draft.url, info.site.accepted);

  // Checked again and again, because pages change without loading anew.
  const seen = useRef({ dirty, parts });
  seen.current = { dirty, parts };
  useEffect(() => {
    if (!open || picking || recording) return;
    const look = () => { website('check', id, seen.current.dirty ? { draft: seen.current.parts } : {}).catch(() => {}); };
    const first = setTimeout(look, 150);
    const timer = setInterval(look, 1500);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [open, picking, !!recording, id, JSON.stringify(parts), dirty]);
  useEffect(() => {
    if (!picking) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') run(website('unpick', id)); };
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [picking, id]);
  useEffect(() => () => { void website('unpick', id).catch(() => {}); void website('recorded', id, { keep: false }).catch(() => {}); }, [id]);

  // Without a name it could not be kept.
  const named = (list: CustomAction[]) => list.map((a) => ({ ...a, name: a.name.trim() || t('Unnamed action'), choices: a.choices.map((c) => ({ ...c, name: c.name.trim() || t('Unnamed choice') })) }));
  // The file gets what is set here now, also what is not saved yet.
  const toFile = async () => {
    onError('');
    const picture = info.site.logo.kind === 'own' ? await api('siteLogo', { id }) : undefined;
    await saveAs(`${draft.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'website'}.json`, siteFile({ ...draft, logo: info.site.logo, custom: named(draft.custom) }, picture));
  };
  // Its name, address and logo stay. Nothing counts before it is saved.
  const fromFile = async (file: File) => {
    onError('');
    const { config, url } = readSiteFile(await file.text());
    const go = () => { set(config); setTried({}); setLoaded({ file: file.name, host: siteOf(url) === siteOf(draft.url) ? '' : siteOf(url) }); };
    if (dirty) setAsk({ title: t('Replace your changes?'), text: t('The configuration of {0} has changes that are not saved yet.', info.site.name), yes: t('Load the file'), go }); else go();
  };
  const save = async (): Promise<boolean> => {
    setSaving(true);
    try {
      const { id: _id, logo: _logo, accepted: _accepted, ...patch } = draft;
      patch.custom = named(patch.custom);
      const saved = await api('saveSite', { id, patch, accepted });
      base.current = saved.site;
      setDraft(saved.site);
      setLoaded(undefined);
      onError('');
      return true;
    } catch (e) { onError(e); return false; } finally { setSaving(false); }
  };
  useEffect(() => { onGuard(dirty ? (go) => setLeaving({ go }) : undefined); return () => onGuard(); }, [dirty]);

  // What is known about one part. While the page is closed, that is what was seen the last time.
  const check = (key: string, now?: Picked, before?: Picked): Seen => {
    const c = open ? live?.page?.checks[key] : same(now, before) ? info.saved.checks?.[key] : undefined;
    if (c) return c;
    return now ? { status: 'unavailable', why: open ? m('It is being checked.') : m('Open the website to check it.'), by: 'chosen', usable: false } : { status: 'unset', why: m('Choose it on the page.'), by: '', usable: false };
  };
  const pick = async (what: string, name: string, take: (p: Picked) => void) => {
    onError('');
    try {
      if (!open) await website('start', id);
      const c = await website<Choice | null>('pick', id, { what, name, words: Object.fromEntries(PICK_WORDS.map((w) => [w, tc(w)])) });
      if (!c) return;
      if (!c.picked.list.length) throw new Error(t('This part can\'t be told apart from others on the page. Choose the part around it, with the arrow up key.'));
      take(c.picked);
    } catch (e) { onError(e); }
  };
  // The result, or why there is none, stands at the part it belongs to.
  const attempt = async <T extends Tried>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setTried((x) => ({ ...x, [key]: 'busy' }));
    try { const r = await fn(); setTried((x) => ({ ...x, [key]: r })); return r; }
    catch (e) { setTried((x) => ({ ...x, [key]: { ok: false, text: e instanceof Error ? e.message : String(e) } })); return undefined; }
  };
  const tryOut = (key: string, choice?: string) => attempt(choice ? `${key}:${choice}` : key, () => website<Tried>('test', id, { id: key, choice, draft: parts }));
  const findStop = async () => { const r = await attempt('stop', () => website<StopFound>('catchStop', id)); if (r?.picked) setDraft((d) => ({ ...d, actions: { ...d.actions, stop: r.picked } })); };
  const record = async (name: string, take: (s: ActionStep[], others: Shown['others']) => void) => {
    onError('');
    try { if (!open) await website('start', id); const l = await website<Shown | null>('record', id, { name }); if (l?.steps.length) take(l.steps, l.others); } catch (e) { onError(e); }
  };
  type Found = { name: string; steps: ActionStep[] };
  const readChoices = (key: string, name: string, take: (l: Found[], from: Picked) => void) => pick('click', name, (target) => {
    void attempt(key, async () => {
      const { problem, say, choices } = await website<{ problem?: string; say?: string; choices?: Found[] }>('choices', id, { target });
      if (!choices) return { ok: false, text: `${problem}${say ? ` The page says: "${say}"` : ''}` };
      take(choices, target);
      return { ok: true, text: 'The choices were read. Save the configuration to use them in the chat.' };
    });
  });
  const forget = (key: string) => setTried(({ [key]: _, ...rest }) => rest);
  const setAction = (k: ActionId, p?: Picked) => { forget(k); setDraft((d) => { const { [k]: _, ...rest } = d.actions; return { ...d, actions: p ? { ...rest, [k]: p } : rest }; }); };
  const setOff = (k: ActionId, v: boolean) => { forget(k); setDraft((d) => ({ ...d, off: ACTIONS.filter((x) => (x === k ? v : d.off.includes(x))) })); };
  const setCustom = (cid: string, p: Partial<CustomAction>) => { forget(`custom:${cid}`); setDraft((d) => ({ ...d, custom: d.custom.map((a) => { if (a.id !== cid) return a; const next = { ...a, ...p }; return isRisky(next) ? { ...next, when: 'manual' } : next; }) })); };

  const auth = open ? live!.auth : info.saved.auth;
  const locked = !!picking || !!recording || busy;
  return (
    <div className="workspace">
      <section className="browser site-panel" aria-label={t('The website {0}', info.site.name)}>
        <SiteView info={info} live={live} onError={onError} />
        <footer className="browser-foot" aria-live="polite">{recording
          ? <><span className="shimmer">{t('Click through it on the page: {0}. Steps so far: {1}', recording.name, recording.count)}</span><button onClick={() => run(website('recorded', id, { keep: false }))}><X size={13} />{t('Cancel')}</button><button disabled={!recording.count} onClick={() => run(website('recorded', id, { keep: true }))}><Check size={13} />{t('Done')}</button></>
          : picking
          ? <><span className="shimmer">{t('Click the part on the page: {0}', picking)}</span><button onClick={() => run(website('unpick', id))}><X size={13} />{t('Cancel')}</button></>
          : <span className={`tone ${authTone(auth)}`}>{t(AUTH[auth])}</span>}</footer>
      </section>
      <div className="site-setup">
        <div className="site-setup-body">
          <header className="site-head">
            <button className="site-logo-button" onClick={() => setLogo(true)} aria-label={t('Change the logo')} title={t('Change the logo')}><SiteLogo site={info.site} size={44} /><i><Pencil size={12} /></i></button>
            <div><h2>{renaming ? <NameField site={info.site} onDone={() => setRenaming(false)} onError={onError} /> : <button className="site-name" onClick={() => setRenaming(true)} title={t('Rename')} aria-label={t('Rename {0}', info.site.name)}><span>{info.site.name}</span><Pencil size={14} /></button>}</h2><p className={`tone ${authTone(auth)}`}>{t(AUTH[auth])}</p></div>
            <button onClick={onUse} disabled={!info.site.url}><MessageSquarePlus size={15} />{inUse ? t('Back to the chat') : t('Use in chat')}</button>
          </header>
          {busy && <p className="hint">{t('A task is using this website right now. Choosing and trying out wait until it is done.')}</p>}

          <section>
            <h3>{t('Browser session')}</h3>
            <p className="hint">{t('This website has cookies, storage and a sign-in of its own, apart from every other one here. You sign in on its page yourself. Cinderpanda never reads passwords and never gets around a sign-in, a code or a check for robots.')}</p>
            <div className="row">
              {open ? <button onClick={() => run(website('close', id))}><Square size={14} />{t('Close session')}</button> : <button disabled={!info.site.url} onClick={() => run(website('start', id))}><Play size={15} />{t('Open session')}</button>}
              <button disabled={!info.site.url} onClick={() => run(website('restart', id))} title={t('Closes the page and opens it again. You stay signed in')}><RefreshCw size={15} />{t('Reopen session')}</button>
              <button onClick={() => setAsk({ title: t('Sign out of {0}?', info.site.name), text: t('This deletes the cookies and storage of this one website, so you have to sign in again. Your settings stay.'), yes: t('Sign out'), go: () => run(website('signOut', id).then(() => website('start', id))) })}><LogOut size={15} />{t('Sign out')}</button>
              <button className="quiet" onClick={() => setAsk({ title: t('Clear this session?'), text: t('This deletes everything the website stored here: cookies, storage, sign-in and saved files. Your chats go on in new chats there. Your settings stay.'), yes: t('Clear session'), danger: true, go: () => run(website('clear', id)) })}><Trash2 size={15} />{t('Clear session')}</button>
            </div>
          </section>

          <section>
            <h3>{t('Parts of the page')}</h3>
            <p className="hint">{t('Press "Choose" and click the part on the page. Nothing on the page is pressed while you choose. The message box and Send are needed, everything else is optional.')} {t('What you don\'t want can be switched off, for example to make your own dropdown for it below.')}</p>
            <ul className="parts">
              {ACTIONS.map((k) => (draft.off.includes(k) ? (
                <li key={k} className="part part-off">
                  <div className="part-head"><b>{t(PART[k][0])}</b><em className="tone">{t('Switched off')}</em></div>
                  <small>{t(WITHOUT[k]!)}</small>
                  <div className="row"><button onClick={() => setOff(k, false)}><Power size={14} />{t('Switch on')}</button></div>
                </li>
              ) : (
                <Part key={k} name={t(PART[k][0])} note={t(PART[k][1])} optional={!NEEDED.includes(k)} chosen={draft.actions[k]} check={check(k, draft.actions[k], info.site.actions[k])} tried={tried[k]} locked={locked} open={open}
                  onPick={() => { void pick(k, t(PART[k][0]), (p) => setAction(k, p)); }} onTry={() => { void tryOut(k); }} onRemove={() => setAction(k)} onOff={NEEDED.includes(k) ? undefined : () => setOff(k, true)}>
                  {(k === 'think' || k === 'search') && <label className="part-extra">{t('Before a message')}<select value={draft[k]} onChange={(e) => set({ [k]: e.target.value as ToggleWish } satisfies Partial<Record<SwitchId, ToggleWish>>)}>{TOGGLE_WISH.map((w) => <option key={w} value={w}>{t(WISH[w])}</option>)}</select></label>}
                  {k === 'stop' && !draft.actions.stop && <div className="row"><button disabled={locked || tried.stop === 'busy' || !info.site.url} onClick={() => setAsk({ title: t('Find the button that stops an answer?'), text: t('Cinderpanda opens a new chat on the website, sends "Count from 1 to 300, one number per line.", catches the button as soon as it appears, and presses it. That uses one message of your account there.'), yes: t('Send and find it'), go: () => { void findStop(); } })}><Radar size={14} />{tried.stop === 'busy' ? t('Looking for it') : t('Find it for me')}</button></div>}
                </Part>
              )))}
            </ul>
          </section>

          <section>
            <h3>{t('Your own actions')}</h3>
            <p className="hint">{t('For anything else on the page, such as a reasoning level, a list of models or a button behind a menu. Press "Record" and click through it on the page. You then find it in the message box as a button or a dropdown that does all steps by itself.')}</p>
            <ul className="parts">
              {draft.custom.map((a) => {
                const key = `custom:${a.id}`;
                const first = (x?: CustomAction) => (x?.kind === 'menu' ? x.choices.find((c) => c.id === x.choice) ?? x.choices[0] : x)?.steps[0]?.target;
                const c = check(key, first(a), first(info.site.custom.find((x) => x.id === a.id)));
                const go = (choice?: string) => { if (isRisky(a, choice)) setAsk({ title: t('Really do this?'), text: t('"{0}" sounds like something that can\'t be taken back or costs money. It is done on the website at once.', a.name), yes: t('Do it'), danger: true, go: () => { void tryOut(key, choice); } }); else void tryOut(key, choice); };
                return (
                  <OwnAction key={a.id} action={a} status={<em className={`tone ${STATUS[c.status][1]}`} title={tc(c.why)}>{t(STATUS[c.status][0])}</em>} why={c.status === 'invalid' || c.status === 'missing' ? c.why : ''} tried={tried} locked={locked} open={open}
                    onChange={(p) => setCustom(a.id, p)} onTry={go} onRemove={() => setDraft((d) => ({ ...d, custom: d.custom.filter((x) => x.id !== a.id) }))}
                    pick={(what, name, take) => { void pick(what, name, take); }} record={(name, take) => { void record(name, take); }} read={(name, take) => { void readChoices(key, name, take); }} />
                );
              })}
            </ul>
            <div className="row"><button onClick={() => setDraft((d) => ({ ...d, custom: [...d.custom, { id: crypto.randomUUID(), name: '', kind: 'button', steps: [], choices: [], choice: '', when: 'manual' }] }))}><ListPlus size={15} />{t('Add a button')}</button><button onClick={() => setDraft((d) => ({ ...d, custom: [...d.custom, { id: crypto.randomUUID(), name: '', kind: 'menu', steps: [], choices: [], choice: '', when: 'manual' }] }))}><ListPlus size={15} />{t('Add a dropdown')}</button></div>
          </section>

          <section>
            <h3>{t('Configuration file')}</h3>
            <p className="hint">{t('Keep everything that is set here in a .json file, to load it again later or on another PC. It has the address, the parts of the page and your own actions, with the texts they write. It has no sign-in, no cookies and no chats. Whether the website may use Cinderpanda\'s tools is not in it either.')}</p>
            <div className="row"><button onClick={() => run(toFile())}><FileDown size={15} />{t('Save as a file')}</button><FileButton disabled={!!picking || !!recording} onFile={(f) => run(fromFile(f))} /></div>
            {loaded && <p className="part-tried" role="status">{t('{0} was loaded. Look through it, then press "Save configuration".', loaded.file)}{loaded.host && <> {t('It was made for {0}, so some parts may not fit here.', loaded.host)}</>}</p>}
          </section>

          <section>
            <h3>{t('Name and address')}</h3>
            <label className="field stack"><span>{t('Name')}</span><input value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} /></label>
            <label className="field stack"><span>{t('Website address')}<small>{t('Cinderpanda opens exactly this one. Another website closes the page, and chats start anew there.')}</small></span><input value={draft.url} onChange={(e) => { set({ url: e.target.value }); setAccepted(false); }} placeholder="https://" spellCheck={false} inputMode="url" /></label>
            <OneChat url={draft.url} onUse={(url) => set({ url })} />
            {needs && <TermsNote checked={accepted} onChange={setAccepted} />}
          </section>

          <section>
            <h3>{t('Cinderpanda\'s tools')}</h3>
            <Switch label={t('Let this website\'s AI use tools')} note={t('It can then ask for the same tools as other models, such as files, programs, the browser and your skills. It asks in its messages, and your permissions decide about each one')} checked={draft.tools} onChange={(tools) => set({ tools })} />
            {draft.tools && <p className="hint">{t('What the tools find is written into the chat on that website, together with Cinderpanda\'s instructions and what it remembers, if you allow that. Not every AI follows the rules for tools well.')} <button className="link" onClick={onPermissions}>{t('Look at the permissions')}</button></p>}
            {draft.tools && settings && <Amount label={t('Most steps')} note={t('A step is one answer with or without a tool. Counts at once, also for other models in the mode Medium')} value={roundsFor('medium', settings.limits)} range={ROUNDS_RANGE} onSave={(n) => onSaveSettings({ limits: { ...settings.limits, rounds: { ...settings.limits.rounds, medium: n } } })} />}
          </section>

          <section>
            <h3>{t('Longer tasks')}</h3>
            {!draft.tools && <Switch label={t('Tell the website how to go on by itself')} note={t('Adds a short note to the first message of a chat. With it, the AI can say that it wants to continue, is done, waits for you or has a problem')} checked={draft.explain} onChange={(explain) => set({ explain })} />}
            {!draft.tools && <Amount label={t('Most further steps')} note={t('How often Cinderpanda may send "Continue" by itself for one of your messages')} value={draft.maxSteps} range={SITE_RANGE.maxSteps} onSave={(maxSteps) => set({ maxSteps })} />}
            <Amount label={t('Time to open and send, in seconds')} value={draft.requestTimeout} range={SITE_RANGE.requestTimeout} onSave={(requestTimeout) => set({ requestTimeout })} />
            <Amount label={t('Time to wait for an answer, in seconds')} note={t('Counts from the last new words')} value={draft.responseTimeout} range={SITE_RANGE.responseTimeout} onSave={(responseTimeout) => set({ responseTimeout })} />
          </section>

          <details><summary>{t('How answers are read')}</summary>
            <p className="hint">{t('Cinderpanda works this out from the page. Only if that goes wrong, enter CSS selectors here.')}</p>
            {READING.map((k) => <Selector key={k} label={t(READ[k])} note={k === 'answer' && info.found ? t('Found by itself at the moment: {0}', info.found) : undefined} value={draft.reading[k]} onSave={(v) => set({ reading: { ...draft.reading, [k]: v } })} />)}
          </details>
        </div>
        <footer className="site-save">
          <span className="hint" role="status">{dirty ? t('There are changes that are not saved yet.') : t('Everything is saved.')}</span>
          <button className="quiet" disabled={!dirty || saving} onClick={() => { setDraft(info.site); setTried({}); setLoaded(undefined); }}><Undo2 size={15} />{t('Discard')}</button>
          <button className="primary" disabled={!dirty || saving || !!(needs && !accepted) || !draft.name.trim()} onClick={() => { void save(); }}><Save size={15} />{t('Save configuration')}</button>
        </footer>
      </div>
      {logo && <LogoDialog info={info} onClose={() => setLogo(false)} onError={onError} />}
      {ask && <Ask title={ask.title} text={ask.text} onClose={() => setAsk(undefined)}><button className={ask.danger ? 'danger' : 'primary'} onClick={() => { setAsk(undefined); ask.go(); }}>{ask.yes}</button></Ask>}
      {leaving && <Ask title={t('Save your changes?')} text={t('The configuration of {0} has changes that are not saved yet.', info.site.name)} keep={t('Keep editing')} onClose={() => setLeaving(undefined)}>
        <button onClick={() => { onGuard(); leaving.go(); }}>{t('Discard')}</button><button className="primary" disabled={!!(needs && !accepted)} onClick={() => { void save().then((ok) => { setLeaving(undefined); if (ok) { onGuard(); leaving.go(); } }); }}>{t('Save configuration')}</button></Ask>}
    </div>
  );
}

// Chooses a configuration file.
export function FileButton({ disabled, onFile }: { disabled?: boolean; onFile(f: File): void }) {
  const ref = useRef<HTMLInputElement>(null);
  return <><button type="button" disabled={disabled} onClick={() => ref.current?.click()}><FileUp size={15} />{t('Load from a file')}</button><input ref={ref} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} /></>;
}
// The logo in a file, the way the logo editor has it.
export const logoIn = ({ logo }: SiteFile): LogoChoice => (logo.kind === 'own' ? { ...logo, data: Uint8Array.from(atob(logo.url.slice(logo.url.indexOf(',') + 1)), (c) => c.charCodeAt(0)) } : logo);

// The address of one chat, copied from the browser. It works, but the start of the website is the better one to keep.
export function OneChat({ url, onUse }: { url: string; onUse(url: string): void }) {
  const start = startOf(url.trim());
  return start === url.trim() ? null : <p className="hint">{t('This is the address of one single chat. New chats start at {0}.', start)} <button type="button" className="link" onClick={() => onUse(start)}>{t('Use that address')}</button></p>;
}

interface PartProps { name: string; note?: string; optional: boolean; chosen?: Picked; check: Seen; tried?: Tried | 'busy'; locked: boolean; open: boolean; onPick(): void; onTry(): void; onRemove(): void; onOff?(): void; children?: ReactNode }
function Part({ name, note, optional, chosen, check: c, tried, locked, open, onPick, onTry, onRemove, onOff, children }: PartProps) {
  const idle = c.status === 'unset' && optional;
  const [word, tone] = idle ? [m('Not set, optional'), ''] : STATUS[c.status];
  return (
    <li className="part">
      <div className="part-head"><b>{name}</b><em className={`tone ${tone}`}>{t(word)}</em></div>
      {note && <small>{note}</small>}
      {!idle && <p className="part-why">{tc(c.why)}{c.label && c.status !== 'unset' && <> {t('It says "{0}".', c.label)}</>}{c.on === true ? ` ${t('On at the moment.')}` : c.on === false ? ` ${t('Off at the moment.')}` : ''}</p>}
      {children}
      <div className="row">
        <button disabled={locked} onClick={onPick}><Crosshair size={14} />{chosen ? t('Choose another') : t('Choose')}</button>
        <button className="quiet" disabled={locked || !open || c.status === 'unset' || tried === 'busy'} onClick={onTry}><FlaskConical size={14} />{t('Try it')}</button>
        {chosen && <button className="quiet" disabled={locked} onClick={onRemove}><Trash2 size={14} />{t('Remove')}</button>}
        {onOff && <button className="quiet" disabled={locked} onClick={onOff}><Power size={14} />{t('Switch off')}</button>}
      </div>
      <Told tried={tried} />
    </li>
  );
}

// Any name, saved at once. Escape leaves it as it was.
export function NameField({ site, onDone, onError }: { site: Site; onDone(): void; onError(e: unknown): void }) {
  return (
    <input className="site-rename" defaultValue={site.name} maxLength={60} autoFocus aria-label={t('Name of the website')} onFocus={(e) => e.target.select()}
      onBlur={(e) => { const name = e.target.value.trim(); onDone(); if (name && name !== site.name) api('saveSite', { id: site.id, patch: { name } }).catch(onError); }}
      onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.value = site.name; if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} />
  );
}

export function Ask({ title, text, keep, onClose, children }: { title: string; text: string; keep?: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="confirm" onCancel={onClose} aria-labelledby="ask-title"><h2 id="ask-title">{title}</h2><p>{text}</p><div className="row end"><button onClick={onClose} autoFocus>{keep ?? t('Cancel')}</button>{children}</div></dialog>;
}

export async function saveLogo(id: string, v: LogoChoice) {
  if (v.kind === 'own') { if (v.data) await api('saveSiteLogo', { id, data: v.data }); } else await api('saveSite', { id, patch: { logo: v } });
}
function LogoDialog({ info, onClose, onError }: { info: SiteInfo; onClose(): void; onError(e: unknown): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { logos } = useSites();
  const { site } = info;
  const [value, setValue] = useState<LogoChoice>(() => (site.logo.kind === 'own' ? { kind: 'own', url: logoOf(site, logos) ?? '' } : site.logo));
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="confirm logo-dialog" onCancel={onClose} aria-labelledby="logo-title">
      <h2 id="logo-title">{t('Logo of {0}', site.name)}</h2>
      <LogoPick name={site.name} value={value} onChange={setValue} />
      <div className="row end"><button onClick={onClose}>{t('Cancel')}</button><button className="primary" onClick={() => { saveLogo(site.id, value).then(onClose, (e) => { onClose(); onError(e); }); }}>{t('Save logo')}</button></div>
    </dialog>
  );
}

function Amount({ label, note, value, range: [min, max], onSave }: { label: string; note?: string; value: number; range: readonly [number, number]; onSave(v: number): void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const save = () => { const n = Math.min(max, Math.max(min, Math.round(+text))); if (!text.trim() || !isFinite(n)) return setText(String(value)); setText(String(n)); if (n !== value) onSave(n); };
  return <label className="field"><span>{label}{note && <small>{note}</small>}</span><input type="number" className="short" min={min} max={max} value={text} onChange={(e) => setText(e.target.value)} onBlur={save} /></label>;
}

function Selector({ label, note, value, onSave }: { label: string; note?: string; value: string; onSave(v: string): void }) {
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(value); setBad(false); }, [value]);
  const save = () => {
    const next = text.trim();
    try { if (next) document.createDocumentFragment().querySelector(next); } catch { return setBad(true); }
    setBad(false);
    if (next !== value) onSave(next);
  };
  return <label className="field stack"><span>{label}{note && <small>{note}</small>}{bad && <small className="problem">{t('This is not a valid selector, so it was not saved')}</small>}</span><input className="code-input" value={text} onChange={(e) => setText(e.target.value)} onBlur={save} spellCheck={false} aria-invalid={bad} /></label>;
}
