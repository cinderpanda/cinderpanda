import { AppWindow, BookOpen, Code, Download, Globe, PanelLeft, Pencil, Plus, Search, Settings as Gear, ShieldCheck, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BrowserState } from '../shared/browser.ts';
import { MODES, type Permissions } from '../shared/permissions.ts';
import { isFinal, type Approval, type Conversation, type Job, type Load, type Message, type OpenDocument, type ProviderStatus, type RelayRequest, type Settings, type SiteWait, type Target, type WorkFile, type Working } from '../shared/types.ts';
import { api, browser, browserState, exportChat, notify, onEvent, setWords } from './bridge.ts';
import { BrowserPanel } from './BrowserPanel.tsx';
import { ApprovalCard, RelayCard, SiteWaitCard } from './Cards.tsx';
import { CodePanel, SiteOfChat, type View } from './CodePanel.tsx';
import { Companion } from './Companion.tsx';
import { JobList } from './Jobs.tsx';
import { Composer, type ComposerHandle, type Draft } from './Composer.tsx';
import { DocPanel } from './DocPanel.tsx';
import { applyLook } from './look.ts';
import { BUNDLED, loadCustomFonts } from './fonts.ts';
import { Meter } from './Meter.tsx';
import { ModelMenu, findModel, labelOf } from './ModelMenu.tsx';
import { Panda } from './Panda.tsx';
import { m, resolveLanguage, setLanguage, t, tc, useLanguage } from './i18n/index.ts';
import { Tour, type Section } from './Tour.tsx';
import { Welcome } from './Welcome.tsx';
import { SettingsDialog, type Page } from './settings/Settings.tsx';
import { useTalk } from './talk.ts';
import { ThinkMenu } from './ThinkMenu.tsx';
import { VOICE } from '../shared/voice.ts';
import { fixFor, WEBSITE } from '../shared/website.ts';
import { SitesPage } from './sites/Sites.tsx';
import { SiteSwitches } from './sites/Switches.tsx';
import { SitePanel } from './sites/SiteView.tsx';
import { setSites, watchSites } from './sites/store.ts';
import { FilesOfChat, Outcome, Thread } from './Thread.tsx';

const SUGGESTIONS = [m('What is using the most memory right now?'), m('How much space is left on my drives?'), m('Which version of Firefox do I have?')];
const DARK = matchMedia('(prefers-color-scheme: dark)');
const isSmall = () => innerWidth <= 760;

export function App({ greeted }: { greeted?: boolean }) {
  const [settings, setSettings] = useState<Settings>();
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState<string>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [relays, setRelays] = useState<RelayRequest[]>([]);
  const [experimental, setExperimental] = useState(false);
  const [waits, setWaits] = useState<SiteWait[]>([]); // tasks that wait for a sign-in
  const [atSites, setAtSites] = useState<{ id?: string; add?: number }>(); // the page "Websites" fills the window
  const unsaved = useRef<(go: () => void) => void>(undefined); // asks first, while a website has changes that are not saved
  const [copied, setCopied] = useState<string[]>([]); // relay codes already on the clipboard
  const [choice, setChoice] = useState<Target>({ provider: 'ollama', model: '' });
  const [sidebar, setSidebar] = useState(() => !isSmall());
  const [page, setPage] = useState<Page>(); // the open settings page
  const [site, setSite] = useState<string>(); // the website whose key is being asked for
  const [load, setLoad] = useState<Load | null>(null); // of this PC, while a local model works
  const [systemDark, setSystemDark] = useState(() => DARK.matches);
  const [deleting, setDeleting] = useState<Conversation>();
  const [error, setError] = useState('');
  const [permissions, setPermissions] = useState<Permissions>();
  const [web, setWeb] = useState<BrowserState>({ open: false, url: '', title: '', loading: false, back: false, forward: false, tabs: [] });
  const [panel, setPanel] = useState(false);
  const [view, setView] = useState<View>('web'); // what the panel shows
  const [files, setFiles] = useState<WorkFile[]>([]); // the code workspace of the open chat
  const [file, setFile] = useState<string>();
  const [jobs, setJobs] = useState<Job[]>([]); // scripts that run beside the open chat
  const [working, setWorking] = useState<Working>({ tasks: [], jobs: [] });
  const [docs, setDocs] = useState<OpenDocument[]>([]); // PDF files open beside this chat
  const [docAt, setDocAt] = useState<{ id: string; page?: number }>();
  const [wide, setWide] = useState(false);
  const [width, setWidth] = useState(45); // the browser's share of the window, in percent
  const [dropping, setDropping] = useState(false);
  const [intro, setIntro] = useState<'welcome' | { tour?: Section }>(); // the introduction, or one part of it
  useLanguage();
  const composerRef = useRef<ComposerHandle>(null);
  const runningRef = useRef<string>(undefined);
  const pageRef = useRef(page);
  pageRef.current = page;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const hiddenDuring = useRef<string>(undefined); // the user closed the panel during this task, so it stays closed
  const currentRef = useRef(current);
  const queryRef = useRef(query);
  queryRef.current = query;

  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  const refreshList = useCallback(() => {
    const q = queryRef.current;
    api('conversations', { query: q }).then((list) => { if (q === queryRef.current) setConversations(list); }).catch(fail);
  }, [fail]);
  // Asking every provider can take a while. An older answer never replaces a newer one.
  const askedProviders = useRef(0);
  const refreshProviders = useCallback(() => { const nr = ++askedProviders.current; api('providers').then((x) => { if (nr === askedProviders.current) setProviders(x); }).catch(fail); }, [fail]);
  const loadMessages = useCallback((id: string) => {
    api('files', { conversationId: id }).then((f) => { if (currentRef.current === id) setFiles(f); }).catch(fail);
    api('jobs', { conversationId: id }).then((j) => { if (currentRef.current === id) setJobs(j); }).catch(fail);
    api('documents', { conversationId: id }).then((d) => { if (currentRef.current === id) setDocs(d); }).catch(fail);
    api('messages', { conversationId: id }).then((m) => { if (currentRef.current === id) setMessages(m); }).catch(fail);
  }, [fail]);
  const putFile = useCallback((f: WorkFile) => { if (f.conversationId === currentRef.current) setFiles((l) => (l.some((x) => x.id === f.id) ? l.map((x) => (x.id === f.id && x.updatedAt <= f.updatedAt ? f : x)) : [...l, f])); }, []);
  const bootstrap = useCallback(async () => {
    const b = await api('bootstrap');
    setSettings(b.settings);
    setPermissions(b.permissions);
    setWidth(b.settings.browserWidth);
    setConversations(b.conversations);
    setApprovals(b.approvals);
    setRelays(b.relays);
    setWorking(b.working);
    setSites(b.sites);
    setWaits(b.waits);
    setExperimental(b.experimental);
    return b;
  }, []);

  useEffect(() => {
    bootstrap().then((b) => {
      setChoice({ provider: b.settings.provider, model: b.settings.model });
      if (!b.settings.tour.welcomed || b.settings.tour.again) setIntro('welcome');
    }).catch(fail);
    browser('layout').then(browserState).then(setWeb).catch(fail); // after a reload the panel starts closed
    refreshProviders();
    const offSites = watchSites();
    const off = onEvent((e) => {
      switch (e.type) {
        case 'conversations': return refreshList();
        case 'models': return refreshProviders();
        case 'message': {
          const m = e.message;
          if (m.task?.state === 'COMPLETED') notify(t('Cinderpanda is done'), m.content.slice(0, 120));
          if (m.conversationId !== currentRef.current) return;
          return setMessages((l) => (l.some((x) => x.id === m.id) ? l.map((x) => (x.id === m.id ? m : x)) : [...l, m]));
        }
        case 'task': return setMessages((l) => l.map((m) => (m.id === e.task.messageId ? { ...m, task: e.task } : m)));
        case 'load': return setLoad(e.load);
        case 'draft': return setDrafts((d) => ({ ...d, [e.taskId]: e.text }));
        case 'approval': notify(t('Cinderpanda needs your approval'), tc(e.approval.title)); return setApprovals((l) => [...l.filter((a) => a.id !== e.approval.id), e.approval]);
        case 'approval-closed': return setApprovals((l) => l.filter((a) => a.id !== e.id));
        case 'relay': return setRelays((l) => [...l.filter((r) => r.taskId !== e.relay.taskId), e.relay]);
        case 'relay-closed': return setRelays((l) => l.filter((r) => r.taskId !== e.taskId));
        case 'site-wait':
          notify(t('Cinderpanda needs you'), e.wait.person ? t('{0} needs something only you can do', e.wait.name) : t('Sign in to {0}', e.wait.name));
          setWaits((l) => [...l.filter((w) => w.taskId !== e.wait.taskId), e.wait]);
          if (e.wait.conversationId === currentRef.current && !pageRef.current) { setView('site'); setPanel(true); }
          return;
        case 'site-go': return setWaits((l) => l.filter((w) => w.taskId !== e.taskId));
        case 'relay-copied': return setCopied((l) => [...l.slice(-20), e.code]);
        case 'replaced': return setMessages((l) => l.filter((x) => !e.ids.includes(x.id)));
        case 'working': return setWorking(e.working);
        case 'job': {
          const j = e.job;
          if ((j.state === 'done' || j.state === 'failed') && !j.told && !j.dismissed) notify(j.state === 'done' ? t('A background job has finished') : t('A background job did not work'), j.title);
          if (j.conversationId !== currentRef.current) return;
          return setJobs((l) => (l.some((x) => x.id === j.id) ? l.map((x) => (x.id === j.id ? j : x)) : [...l, j]));
        }
        case 'file':
          putFile(e.file);
          // What Cinderpanda is working on is shown, unless the user closed the panel or is busy elsewhere.
          if (e.file.conversationId === currentRef.current && e.file.by === 'cinderpanda' && !pageRef.current && !document.activeElement?.closest('.editor') && (!hiddenDuring.current || hiddenDuring.current !== runningRef.current)) { setFile(e.file.id); setView('code'); if (innerWidth > 900) setPanel(true); }
          return;
        case 'file-gone': return setFiles((l) => l.filter((f) => f.id !== e.id));
        case 'document': {
          const d = e.document;
          if (d.conversationId !== currentRef.current) return;
          setDocs((l) => (l.some((x) => x.id === d.id) ? l.map((x) => (x.id === d.id ? d : x)) : [...l, d]));
          if (e.show) { setDocAt({ id: d.id, page: e.page }); setView('doc'); if (!pageRef.current) setPanel(true); }
          return;
        }
        case 'permissions': return setPermissions(e.permissions);
        case 'browser':
          setWeb(e.state);
          // Nothing pops up behind the settings, where the connection tests use the browser too.
          if (e.reveal && !pageRef.current && (!hiddenDuring.current || hiddenDuring.current !== runningRef.current)) { setView('web'); setPanel(true); }
          return;
        case 'core-restarted':
          bootstrap().catch(fail);
          setLoad(null);
          if (currentRef.current) loadMessages(currentRef.current);
          return setError(t('Cinderpanda\'s core stopped unexpectedly and was restarted. Choose Continue to pick the task up again.'));
      }
    });
    return () => { offSites(); off(); };
  }, [bootstrap, fail, loadMessages, putFile, refreshList, refreshProviders]);

  const dark = settings ? (settings.theme === 'system' ? systemDark : settings.theme === 'dark') : systemDark;
  useEffect(() => {
    const change = () => setSystemDark(DARK.matches);
    DARK.addEventListener('change', change);
    return () => DARK.removeEventListener('change', change);
  }, []);
  useLayoutEffect(() => { if (settings) applyLook(settings, dark); }, [settings, dark]);
  const wanted = settings && resolveLanguage(settings.language);
  useEffect(() => { if (wanted) setLanguage(wanted).then(() => setWords({
    ready: t('Ready for {0}'), readyBody: t('The next message is on your clipboard. Paste it into the same chat.'), folder: t('Choose a folder'), font: t('Choose a font'), fonts: t('Fonts'),
    cut: t('Cut'), copy: t('Copy'), paste: t('Paste'), all: t('Select all'),
    remoteBar: t('{0} is controlling this PC'), remoteStep: t('Step {0} of {1}'), remoteStop: t('Stop'),
    guideBy: t('{0} shows you the next step'), guideNext: t('Next'), guideStop: t('Stop'), guideWait: t('Looking for the next step'), trayOpen: t('Open Cinderpanda'), trayBusy: t('Working'), trayIdle: t('Nothing is running'), trayStop: t('Stop all work'), trayQuit: t('Quit'), trayQuitBusy: t('Stop all work and quit'),
    trayHidden: t('Cinderpanda goes on here'), trayHiddenBody: t('You find it next to the clock. Click the panda to open the window again.'),
  })).catch(fail); }, [wanted, fail]);
  const ready = !!settings;
  useEffect(() => {
    // Imported fonts live outside the app's own files, so they are loaded only when one is in use.
    const type = settings?.typography;
    if (type && [type.ui, type.read, type.code].some((f) => !BUNDLED.some((b) => b.family === f))) api('fonts').then((f) => loadCustomFonts(f.custom)).catch(fail);
  }, [ready]);

  useEffect(() => {
    const timer = setTimeout(refreshList, query ? 150 : 0);
    return () => clearTimeout(timer);
  }, [query, refreshList]);

  const leaveSites = useCallback((go: () => void) => { const then = () => { unsaved.current = undefined; setAtSites(undefined); go(); }; if (unsaved.current) unsaved.current(then); else then(); }, []);
  const open = useCallback((c?: Conversation) => leaveSites(() => {
    currentRef.current = c?.id;
    setCurrent(c?.id);
    setMessages([]);
    setFiles([]);
    setJobs([]);
    setFile(undefined);
    setDocs([]);
    setError('');
    const s = settingsRef.current;
    if (!c && s && s.newChatDepth !== 'last' && (s.autoDepth || s.newChatDepth !== s.depth)) api('saveSettings', { depth: s.newChatDepth, autoDepth: false }).then(setSettings).catch(fail);
    if (c) { setChoice({ provider: c.provider, model: c.model }); loadMessages(c.id); }
    if (isSmall()) setSidebar(false);
  }), [loadMessages, fail, leaveSites]);
  const openSites = (id?: string, add?: boolean) => { const go = () => { setPage(undefined); setAtSites({ id, ...(add ? { add: Date.now() } : {}) }); if (isSmall()) setSidebar(false); }; if (unsaved.current) unsaved.current(go); else go(); };

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.shiftKey || e.altKey) return;
      if (e.key === 'n') { e.preventDefault(); open(); }
      if (e.key === 'k') { e.preventDefault(); setSidebar(true); requestAnimationFrame(() => document.getElementById('search')?.focus()); }
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [open]);

  const save = (patch: Partial<Settings>) => api('saveSettings', patch).then(setSettings).catch(fail);
  const depth = settings?.autoDepth ? undefined : settings?.depth; // without one, Cinderpanda looks at the request itself
  const send = async (d: Draft, replaces?: string) => {
    setError('');
    try {
      const { conversationId } = await api('send', { conversationId: current, replaces, ...d, ...choice, depth });
      if (!current) { currentRef.current = conversationId; setCurrent(conversationId); loadMessages(conversationId); }
      return true;
    } catch (e) { fail(e); return false; }
  };

  // What was attached to the question stays with it, so only the text is sent.
  const again = (messageId: string, text: string) => send({ text, images: [], files: [], docs: [] }, messageId);
  const showVersion = (messageId: string) => api('showVersion', { messageId }).then((list) => { if (list[0]?.conversationId === currentRef.current) setMessages(list); }).catch(fail);

  // A search can hide the open chat from the list; its title should stay.
  const found = conversations.find((c) => c.id === current);
  const lastActive = useRef(found);
  if (found) lastActive.current = found;
  const active = lastActive.current?.id === current ? lastActive.current : undefined;
  const running = messages.find((m) => m.task && !isFinal(m.task.state))?.task;
  // Spoken words are sent at once, unless something is being written. Then they are added to it.
  const talk = useTalk({ voice: settings?.voice, running, onError: fail, onText: async (text) => {
    if (composerRef.current?.say(text)) return;
    if (!await send({ text, images: [], files: [], docs: [] })) composerRef.current?.say(text, true);
  } });
  runningRef.current = running?.id;
  const stop = () => { if (running) api('cancel', { taskId: running.id }).catch(fail); };
  const hidePanel = () => { setPanel(false); setWide(false); hiddenDuring.current = running?.id; };
  const openPanel = (what: View) => { hiddenDuring.current = undefined; setView(what); setPanel(true); if (what === 'web' && !web.open) browser('new').catch(fail); };
  const chatFiles = useMemo(() => ({ files, open: (id: string) => { hiddenDuring.current = undefined; setFile(id); setView('code'); setPanel(true); } }), [files]);
  const busy = new Set([...working.tasks, ...working.jobs]);
  const attention = new Set([...approvals, ...relays, ...waits].map((x) => x.conversationId));
  // The chat itself remembers the choice too, so it is the same after looking at another chat.
  const use = (t: Target) => { setChoice(t); void save(t); if (current) api('useModel', { conversationId: current, target: t }).catch(fail); };
  // Moving a running task also moves the chat, so the next message doesn't jump back.
  const switchTask = (t: Target) => { if (running) api('switchModel', { taskId: running.id, target: t }).then(() => use(t)).catch(fail); };
  const companion = settings?.companion;
  const openKeys = (to?: string) => { setSite(to); setPage('keys'); };
  const task = messages.findLast((m) => m.task)?.task;
  const errorBar = error && <div className="error-bar" role="alert"><span>{tc(error)}{choice.provider === WEBSITE && fixFor(error) && <small className="fix">{t('What you can do: {0}', t(fixFor(error)))}</small>}</span><button className="link" onClick={() => setError('')}>{t('Dismiss')}</button></div>;
  const composer = (
    <Composer key={current ?? 'new'} handle={composerRef} running={running} providers={providers} target={choice} talk={talk} onMic={() => { if (settings?.voice.on) talk.toggle(); else { setSite(VOICE); setPage('market'); } }} onSend={send} onStop={stop} onUse={use} onKeys={() => openKeys()}>
      <ModelMenu providers={providers} value={choice} running={running} onOpen={refreshProviders} onNext={use} onSwitch={switchTask} onBrowse={() => setPage('models')} onKeys={openKeys} onWebsite={openSites} onAddWebsite={experimental ? () => openSites(undefined, true) : undefined} />
      {permissions && <button type="button" data-tour="permissions" className={`picker-button mode-button${permissions.mode === 'ask' ? ' strict' : ''}`} onClick={() => setPage('permissions')} title={t('{0}. Click to change permissions', t(MODES[permissions.mode].label))} aria-label={t('Permissions: {0}', t(MODES[permissions.mode].label))}><ShieldCheck size={14} /><span>{t(MODES[permissions.mode].short)}</span></button>}
      {choice.provider === WEBSITE ? <SiteSwitches id={choice.model} running={!!running} onError={fail} onSetUp={openSites} /> : settings && <ThinkMenu depth={settings.depth} model={findModel(providers, choice)[1]} website={choice.provider === 'relay'} running={!!running} settings={settings} onDepth={(d) => { void save(d === 'auto' ? { autoDepth: true, newChatDepth: 'last' } : { depth: d, autoDepth: false }); }} onSave={save} />}
    </Composer>
  );

  const siteOfChat = !experimental ? undefined : running ? (running.provider === WEBSITE ? running.model : undefined) : choice.provider === WEBSITE ? choice.model : undefined;
  const side = panel && !atSites && (view !== 'site' || !!siteOfChat);
  const beside = {
    task: running, wide, onView: openPanel, onWide: setWide, onHide: hidePanel, onStop: stop, onError: fail,
    onResize: (percent: number, done: boolean) => { const w = Math.min(70, Math.max(25, percent)); setWide(false); setWidth(w); if (done) void save({ browserWidth: w }); },
  };

  return (
    <SiteOfChat value={siteOfChat}>
    <div className={`app${sidebar ? '' : ' narrow'}${side ? ' browsing' : ''}${atSites ? ' at-sites' : ''}`} style={side ? { '--web': `${wide ? 70 : width}vw` } as React.CSSProperties : undefined}>
      <aside className="sidebar" inert={!sidebar} data-tour="sidebar">
        <div className="brand">
          <Panda size={30} /><b>{t('Cinderpanda')}</b>
          <button className="icon" onClick={() => setSidebar(false)} aria-label={t('Hide sidebar')}><PanelLeft size={18} /></button>
        </div>
        <button className="new" data-tour="new" onClick={() => open()}><Plus size={17} />{t('New chat')}<kbd>{t('Ctrl N')}</kbd></button>
        <label className="search" data-tour="search"><Search size={15} /><input id="search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search chats')} /></label>
        <nav aria-label={t('Chats')}>
          {groupByDay(conversations).map(([day, list]) => (
            <div key={day} className="day">
              <h2>{day}</h2>
              {list.map((c) => (
                <ChatRow key={c.id} chat={c} on={!atSites && c.id === current} attention={attention.has(c.id)} working={busy.has(c.id)} onOpen={() => open(c)} onDelete={() => setDeleting(c)}
                  onRename={(title) => { api('rename', { conversationId: c.id, title }).catch(fail); }} />
              ))}
            </div>
          ))}
          {!conversations.length && <p className="none">{query ? t('No chats match that.') : t('Your chats will appear here.')}</p>}
        </nav>
        {experimental && <div className="side-sites">
          <button className="side-settings" onClick={() => openSites()} aria-current={atSites ? 'page' : undefined}><AppWindow size={17} />{t('Websites')}</button>
          <button className="icon" onClick={() => openSites(undefined, true)} aria-label={t('Add website')} title={t('Add website')}><Plus size={17} /></button>
        </div>}
        <button className="side-settings" onClick={() => setPage('guides')}><BookOpen size={17} />{t('Setup guide')}</button>
        <button className="side-settings" data-tour="settings" onClick={() => setPage('general')}><Gear size={17} />{t('Settings')}</button>
      </aside>
      {sidebar && <div className="scrim" onClick={() => setSidebar(false)} />}

      <main data-drop={t('Drop pictures, documents or text files here')} className={`${companion?.show ? 'has-perch' : ''}${dropping ? ' dropping' : ''}`}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
        onDrop={(e) => { e.preventDefault(); setDropping(false); composerRef.current?.add([...e.dataTransfer.files]); }}>
        {companion?.show && <Companion task={task} draft={task && drafts[task.id]} home={!current} calm={companion.calm} />}
        <header className="top">
          {!sidebar && <button className="icon" onClick={() => setSidebar(true)} aria-label={t('Show sidebar')}><PanelLeft size={18} /></button>}
          <h1>{active?.title}</h1>
          {current && <Meter key={current} chat={current} newest={running ? undefined : messages.at(-1)?.id} load={load?.conversationId === current ? load : undefined} />}
          {active && messages.length > 0 && (
            <button className="icon" onClick={() => { exportChat(active.id).catch(fail); }} aria-label={t('Save chat as a file')} title={t('Save chat as a file')}><Download size={17} /></button>
          )}
          {!side && siteOfChat && <button className="icon" onClick={() => openPanel('site')} aria-label={t('Show the AI website')} title={t('Show the AI website')}><AppWindow size={17} /></button>}
          {!side && <button className="icon" onClick={() => openPanel('code')} aria-label={t('Open the code workspace')} title={t('Open the code workspace')}><Code size={17} /></button>}
          {!side && <button className="icon" data-tour="browser" onClick={() => openPanel('web')} aria-label={t('Open Cinderpanda\'s browser')} title={t('Open Cinderpanda\'s browser')}><Globe size={17} /></button>}
        </header>
        {current ? (
          <FilesOfChat value={chatFiles}>
            <Thread busy={!!running} onAgain={again} onVersion={showVersion} onDocument={(id) => { api('showAttached', { conversationId: current, id }).catch(fail); }} messages={messages} drafts={drafts} id={current} reasoning={settings?.reasoning} fade={settings?.fadeText} nameOf={(t) => labelOf(providers, t)}>
              {(task, last) => (
                <>
                  {approvals.filter((a) => a.taskId === task.id).map((a) => <ApprovalCard key={a.id} approval={a} onError={fail} />)}
                  {relays.filter((r) => r.taskId === task.id).map((r) => <RelayCard key={r.code} relay={r} copied={copied.includes(r.code)} onError={fail} />)}
                  {waits.filter((w) => w.taskId === task.id).map((w) => <SiteWaitCard key={w.taskId} wait={w} onShow={() => openPanel('site')} onError={fail} />)}
                  <Outcome task={task} last={last} onSetUp={task.provider === WEBSITE ? () => openSites(task.model) : undefined} onUse={use} onResume={(target) => { if (target) use(target); api('resume', { taskId: task.id, target: target ?? (choice.model ? choice : undefined), depth }).catch(fail); }} />
                </>
              )}
            </Thread>
            <div className="dock">{errorBar}<JobList jobs={jobs} busy={!!running} onError={fail} onGoOn={(j) => { void send({ text: t('The background job "{0}" has ended. Go on with its result.', j.title), images: [], files: [], docs: [] }); }} />{composer}</div>
          </FilesOfChat>
        ) : (
          <div className="welcome">
            {companion && !companion.show && <Panda size={96} />}
            <h2>{t('What are we working on?')}</h2>
            {errorBar}
            {composer}
            <div className="ideas">{SUGGESTIONS.map((s) => <button key={s} onClick={() => { void send({ text: t(s), images: [], files: [], docs: [] }); }}>{t(s)}</button>)}</div>
          </div>
        )}
      </main>

      {atSites && <SitesPage at={atSites.id} add={atSites.add} settings={settings} onSave={save} sidebar={sidebar} current={choice} tasks={running?.provider === WEBSITE ? [running.model] : []} onSidebar={() => setSidebar(true)} onGo={(id) => setAtSites({ id })} onUse={(x) => leaveSites(() => use(x))} onPermissions={() => setPage('permissions')} onGuard={(ask) => { unsaved.current = ask; }} />}
      {side && view === 'site' && siteOfChat && <SitePanel key={siteOfChat} site={siteOfChat} {...beside} onSetUp={openSites} />}
      {side && view === 'web' && <BrowserPanel state={web} {...beside} />}
      {side && view === 'code' && <CodePanel files={files} chat={current} selected={file} onSelect={setFile} onFile={putFile} {...beside} />}
      {side && view === 'doc' && <DocPanel documents={docs} selected={docAt?.id} go={docAt} onSelect={(id) => setDocAt({ id })} onClose={(id) => { api('closeDocument', { id }).catch(fail); setDocs((l) => l.filter((d) => d.id !== id)); if (docs.length === 1) hidePanel(); }} {...beside} />}
      {page && settings && permissions && <SettingsDialog experimental={experimental} page={page} settings={settings} permissions={permissions} onPermissions={setPermissions} relays={relays} copied={copied} dark={dark} current={choice} running={!!running} site={site} onPage={(p, to) => { setSite(to); setPage(p); }} onSave={save} onUse={use} onSwitch={switchTask} onClose={() => setPage(undefined)} onWebsite={openSites} onIntro={(what) => { setPage(undefined); setIntro(what); }} />}
      {intro === 'welcome' && settings && (
        <Welcome greeted={greeted} settings={settings} current={choice} onSave={save} onUse={use}
          onClose={(tour) => { void save({ tour: { welcomed: true, again: false } }); setIntro(tour ? {} : undefined); }} />
      )}
      {intro && intro !== 'welcome' && (
        <Tour key={intro.tour ?? 'all'} section={intro.tour} onEnd={() => { setIntro(undefined); setPage(undefined); }}
          onGo={({ page: to, section }) => { setPage(to); if (section === 'chats' || (section === 'settings' && !to)) setSidebar(true); else if (isSmall()) setSidebar(false); }} />
      )}
      {deleting && (
        <DeleteDialog chat={deleting} onClose={() => setDeleting(undefined)} onDelete={async () => {
          setDeleting(undefined);
          try {
            await api('remove', { conversationId: deleting.id });
            if (deleting.id === current) open();
          } catch (e) { fail(e); }
        }} />
      )}
    </div>
    </SiteOfChat>
  );
}

function groupByDay(list: Conversation[]): [string, Conversation[]][] {
  const today = new Date().setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const groups = new Map<string, Conversation[]>();
  for (const c of list) {
    const name = c.updatedAt >= today ? t('Today') : c.updatedAt >= today - day ? t('Yesterday') : c.updatedAt >= today - 6 * day ? t('This week') : t('Earlier');
    const group = groups.get(name);
    if (group) group.push(c); else groups.set(name, [c]);
  }
  return [...groups];
}

interface ChatRowProps { chat: Conversation; on: boolean; attention: boolean; working: boolean; onOpen(): void; onDelete(): void; onRename(title: string): void }

function ChatRow({ chat, on, attention, working, onOpen, onDelete, onRename }: ChatRowProps) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <input className="rename" defaultValue={chat.title} autoFocus aria-label={t('Chat name')} onFocus={(e) => e.target.select()}
        onBlur={(e) => { setEditing(false); if (e.target.value !== chat.title) onRename(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.currentTarget.value = chat.title;
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
        }} />
    );
  }
  return (
    <div className={`chat${on ? ' on' : ''}`}>
      <button className="chat-open" onClick={onOpen} aria-current={on || undefined}><span>{chat.title}</span>{working && !attention && <i className="working" role="img" aria-label={t('Something is running here')} title={t('Something is running here')} />}{chat.snippet && <small>{chat.snippet}</small>}</button>
      {attention && <i className="dot" title={t('Waiting for you')} />}
      <button className="icon" onClick={() => setEditing(true)} aria-label={t('Rename {0}', chat.title)}><Pencil size={14} /></button>
      <button className="icon" onClick={onDelete} aria-label={t('Delete {0}', chat.title)}><Trash2 size={14} /></button>
    </div>
  );
}

function DeleteDialog({ chat, onClose, onDelete }: { chat: Conversation; onClose(): void; onDelete(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="confirm" onCancel={onClose} aria-labelledby="delete-title">
      <h2 id="delete-title">{t('Delete this chat?')}</h2>
      <p>{t('"{0}" and its activity history will be gone for good. Files Cinderpanda changed stay as they are.', chat.title)}</p>
      <div className="row end"><button onClick={onClose} autoFocus>{t('Keep it')}</button><button className="danger" onClick={onDelete}>{t('Delete chat')}</button></div>
    </dialog>
  );
}
