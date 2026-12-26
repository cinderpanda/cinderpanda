import { m, t, tc, useLanguage } from './i18n/index.ts';
import { ArrowLeftRight, ChevronLeft, ChevronRight, Code, FileText, Pencil, RefreshCw, RotateCw, Settings2 } from 'lucide-react';
import { createContext, memo, use, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { belongsInWorkspace, blocksOf, defaultName, languageName, languageOf, MARK, MARKED, markFor, unfold } from '../shared/code.ts';
import { FIRST_FILE_MARK } from '../shared/first-name.ts';
import { changedBy, isFinal, type Message, type Target, type Task, type WorkFile } from '../shared/types.ts';
import { fixFor } from '../shared/website.ts';
import { Activity } from './Activity.tsx';
import { api } from './bridge.ts';
import { Changed } from './CodePanel.tsx';
import { cleanHtml, CopyButton } from './CopyButton.tsx';
import { fadeNew, type Births } from './fade.ts';
import { LANGUAGES } from './highlight.tsx';
import { DocChip, Picture } from './pictures.tsx';

// The files of the open chat, for the cards that stand in an answer where its code was.
export const FilesOfChat = createContext<{ files: WorkFile[]; open(id: string): void }>({ files: [], open() {} });

interface ThreadProps { busy: boolean; onAgain(messageId: string, text: string): Promise<boolean>; onVersion(messageId: string): Promise<void>; onDocument(id: string): void; messages: Message[]; nameOf(t: Target): string; drafts: Record<string, string>; id: string; reasoning?: boolean; fade?: boolean; children(task: Task, last: boolean): ReactNode }

export function Thread({ busy, onAgain, onVersion, onDocument, messages, drafts, id, nameOf, reasoning, fade, children }: ThreadProps) {
  const ref = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const newest = messages.at(-1)?.id;
  const stay = useRef(false); // going through versions must not move what is being compared
  useLayoutEffect(() => { if (stay.current) { stay.current = stick.current = false; return; } stick.current = true; if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [id, newest]);
  useEffect(() => {
    // Follow new text only while the reader is already at the bottom.
    const o = new ResizeObserver(() => { if (stick.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight; });
    o.observe(inner.current!);
    return () => o.disconnect();
  }, []);
  const go = (messageId: string) => { stay.current = true; void onVersion(messageId).finally(() => { requestAnimationFrame(() => { stay.current = false; }); }); };
  return (
    <div className="thread" ref={ref} onScroll={(e) => {
      // Only scrolling up lets go of the bottom. Content that grows in the meantime must not.
      const t = e.currentTarget;
      if (t.scrollHeight - t.scrollTop - t.clientHeight < 60) stick.current = true;
      else if (t.scrollTop < lastTop.current - 1) stick.current = false;
      lastTop.current = t.scrollTop;
    }}>
      <div className="column" ref={inner}>
        {messages.map((m, i) => (m.role === 'user'
          ? <UserMessage key={m.id} message={m} after={messages.slice(i + 1)} busy={busy} onAgain={onAgain} onVersion={go} onEdit={() => { stick.current = false; }} onDocument={onDocument} />
          : <Reply key={m.id} message={m} busy={busy} question={messages[i - 1]} last={m === messages.at(-1)} onAgain={onAgain} onVersion={go} reasoning={reasoning} fade={fade} by={m.task && nameOf(m.task)} draft={m.task && drafts[m.task.id]}>{m.task && children(m.task, m === messages.at(-1))}</Reply>))}
      </div>
    </div>
  );
}

// Goes through the versions of a question. Each has its own answer and all that followed it.
function Versions({ of: v, busy, onVersion }: { of?: Message['versions']; busy: boolean; onVersion(id: string): void }) {
  if (!v) return null;
  return (
    <span className="versions" role="group" aria-label={t('Versions')}>
      <button type="button" className="icon" disabled={busy || v.at === 0} onClick={() => onVersion(v.ids[v.at - 1]!)} aria-label={t('Earlier version')} title={t('Earlier version')}><ChevronLeft size={15} /></button>
      <span aria-label={t('Version {0} of {1}', v.at + 1, v.ids.length)}>{v.at + 1} / {v.ids.length}</span>
      <button type="button" className="icon" disabled={busy || v.at === v.ids.length - 1} onClick={() => onVersion(v.ids[v.at + 1]!)} aria-label={t('Later version')} title={t('Later version')}><ChevronRight size={15} /></button>
    </span>
  );
}

function Edit({ message: m, after, onAgain, onClose }: { message: Message; after: Message[]; onAgain: ThreadProps['onAgain']; onClose(): void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(m.content);
  const [sending, setSending] = useState(false);
  const attached = !!(m.images?.length || m.files?.length || m.docs?.length);
  const can = !sending && (!!text.trim() || attached);
  useEffect(() => { const x = ref.current!; x.focus(); x.setSelectionRange(x.value.length, x.value.length); x.form!.scrollIntoView({ block: 'nearest' }); }, []);
  const submit = async () => { if (!can) return; setSending(true); if (await onAgain(m.id, text)) onClose(); else setSending(false); };
  return (
    <form className="edit" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <textarea ref={ref} value={text} aria-label={t('Edit message')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); }
      }} />
      <p className="hint">{after.length > 1 ? t('The messages after this one move to the earlier version. You can go back to it at any time.') : t('The earlier version is kept. You can go back to it at any time.')}
        {after.some((x) => changedBy(x.task).length) && <> {t('What Cinderpanda already did, such as changed files, is not undone.')}</>}</p>
      <div className="row end"><button type="button" onClick={onClose}>{t('Cancel')}</button><button className="primary" disabled={!can}>{t('Send')}</button></div>
    </form>
  );
}

function UserMessage({ message: m, after, busy, onAgain, onVersion, onEdit, onDocument }: { message: Message; after: Message[]; busy: boolean; onAgain: ThreadProps['onAgain']; onVersion(id: string): void; onEdit(): void; onDocument(id: string): void }) {
  const [editing, setEditing] = useState(false);
  return (
    <div className={`user-row${editing ? ' editing' : ''}`}>
      {!!m.images?.length && <div className="pictures">{m.images.map((i) => <Picture key={i.id} image={i} />)}</div>}
      {!!m.docs?.length && <div className="user-docs">{m.docs.map((d) => (d.kind === 'pdf' ? <button key={d.id} type="button" className="doc-open" onClick={() => onDocument(d.id)} title={t('Show {0}', d.name)}><DocChip doc={d} /></button> : <DocChip key={d.id} doc={d} />))}</div>}
      {m.files?.map((f, i) => <details key={i} className="user-file"><summary><FileText size={15} />{f.name}</summary><div className="code"><CopyButton text={f.text} /><pre>{f.text}</pre></div></details>)}
      {editing ? <Edit message={m} after={after} onAgain={onAgain} onClose={() => setEditing(false)} /> : <>
        {m.content && <div className="user"><p>{m.content}</p></div>}
        <div className="user-tools">
          {m.content && <CopyButton text={m.content} />}
          {!busy && <button type="button" className="icon" onClick={() => { onEdit(); setEditing(true); }} aria-label={t('Edit message')} title={t('Edit message')}><Pencil size={15} /></button>}
          <Versions of={m.versions} busy={busy} onVersion={onVersion} />
        </div>
      </>}
    </div>
  );
}

// One task is always one reply, however many rounds and tools it took.
function Reply({ message: m, question, last, busy, onAgain, onVersion, by, draft, reasoning, fade, children }: { message: Message; question?: Message; last: boolean; busy: boolean; onAgain: ThreadProps['onAgain']; onVersion(id: string): void; reasoning?: boolean; fade?: boolean; by?: string; draft?: string; children: ReactNode }) {
  const live = !!m.task && !isFinal(m.task.state);
  const text = live ? draft && withoutCode(draft) : m.content;
  const { files } = use(FilesOfChat);
  const births = useRef<Births>([]);
  const marked = m.content.search(MARKED) >= 0;
  const body = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const did = changedBy(m.task).length > 0;
  const again = () => { setAsking(false); if (question) void onAgain(question.id, question.content); };
  return (
    <article className={`reply${live ? ' live' : ''}`}>
      {m.intro && <Prose text={m.intro} />}
      {m.task && <Activity task={m.task} writing={!!text?.trim()} reasoning={reasoning} />}
      {text && <div ref={body}><Prose text={text} births={live && fade ? births.current : undefined} /></div>}
      {m.task && <Touched task={m.task} text={text ?? ''} />}
      {children}
      {!live && (m.content || last) && <footer className="reply-foot">{m.content && <CopyButton label={t('Copy message')} text={() => ({ text: unfold(m.content, files), html: body.current && !marked ? cleanHtml(body.current) : undefined })} />}
        {last && question && !busy && <button type="button" className="icon" onClick={() => (did ? setAsking(true) : again())} aria-label={t('Regenerate answer')} title={t('Regenerate answer')}><RefreshCw size={15} /></button>}
        <Versions of={question?.versions} busy={busy} onVersion={onVersion} />{by && <span>{by}</span>}</footer>}
      {asking && !busy && <div className="notice" role="group" aria-label={t('Regenerate answer')}><p>{t('Cinderpanda did something for this answer that may have changed files, settings or something else. A new answer doesn\'t undo that, and Cinderpanda may do it again.')}</p>
        <div className="row"><button onClick={again}>{t('Regenerate answer')}</button><button onClick={() => setAsking(false)}>{t('Cancel')}</button></div></div>}
    </article>
  );
}

interface Suggestion { target: Target; label: string; why: string }
// onSetUp: for a website, opens its configuration
interface OutcomeProps { task: Task; last: boolean; onSetUp?(): void; onResume(target?: Target): void; onUse(target: Target): void }

export function Outcome({ task, last, onSetUp, onResume, onUse }: OutcomeProps) {
  const [better, setBetter] = useState<Suggestion | null>(null);
  const final = isFinal(task.state);
  const noTools = task.state === 'COMPLETED' && task.steps.some((s) => s.kind === 'note' && s.title.endsWith("can't use tools"));
  const ask = last && final && (task.state === 'FAILED' || noTools);
  useEffect(() => {
    setBetter(null);
    let gone = false;
    if (ask) api('suggestModel', { taskId: task.id }).then((b) => { if (!gone) setBetter(b); }, () => {}); // only a hint
    return () => { gone = true; };
  }, [ask, task.id]);
  const limit = task.state === 'COMPLETED' && last ? task.unfinished : undefined; // answered, but not done
  if (!final || (task.state === 'COMPLETED' && !limit && !(noTools && better))) return null;
  const text = { CANCELLED: m('You stopped this.'), INTERRUPTED: m('Cinderpanda closed before this was finished.'), COMPLETED: limit ? `${limit} What was done so far is saved.` : m('This model can\'t use tools.'), FAILED: task.error }[task.state as 'FAILED'] ?? '';
  const done = task.state === 'COMPLETED' && !limit;
  const fix = onSetUp && last ? fixFor(task.state === 'FAILED' ? task.error : limit) : '';
  return (
    <div className={`outcome${task.state === 'FAILED' ? ' bad' : ''}`}>
      <span>{tc(text)}{fix && <small className="fix">{t('What you can do: {0}', t(fix))}</small>}</span>
      {fix && <button onClick={onSetUp}><Settings2 size={14} />{t('Open its configuration')}</button>}
      {last && !done && <button onClick={() => onResume()}><RotateCw size={14} />{task.state === 'FAILED' ? t('Try again') : t('Continue')}</button>}
      {better && <button title={tc(better.why)} onClick={() => (done ? onUse(better.target) : onResume(better.target))}><ArrowLeftRight size={14} />{done ? t('Use {0}', better.label) : t('Continue with {0}', better.label)}</button>}
    </div>
  );
}

// While an answer is written, long code in it is shown as a card right away. The core moves it into
// the workspace when the answer is complete.
function withoutCode(draft: string): string {
  let out = '';
  let at = 0;
  for (const b of blocksOf(draft)) {
    if (!belongsInWorkspace(b)) continue;
    out += `${draft.slice(at, b.start)}${markFor(`${defaultName(b)}\n${b.lines}`)}`;
    at = b.end;
  }
  return out + draft.slice(at);
}

// Files this reply made or changed with tools, unless the answer has a card for them already.
function Touched({ task, text }: { task: Task; text: string }) {
  const { files } = use(FilesOfChat);
  const shown = new Set([...text.matchAll(MARKED)].map((x) => x[1]));
  const places = new Set(task.steps.filter((s) => s.kind === 'files' && s.status === 'ok' && /^(Creating|Replacing|Editing) /.test(s.title)).map((s) => s.input?.toLowerCase()));
  const mine = files.filter((f) => places.has((f.path ?? `workspace/${f.name}`).toLowerCase()) && (f.path || !shown.has(f.name)));
  return mine.length ? <div className="file-cards">{mine.map((f) => <FileCard key={f.id} file={f} name={f.name} />)}</div> : null;
}

function FileCard({ name, file, writing }: { name: string; file?: WorkFile; writing?: number }) {
  const { open } = use(FilesOfChat);
  useLanguage();
  return (
    <button type="button" className={`file-card${writing ? ' shimmer-card' : ''}`} disabled={!file} onClick={() => file && open(file.id)}>
      <Code size={17} /><span><b>{name}</b><small>{writing ? t('Writing, {0} lines so far', writing) : file ? `${languageName(languageOf(name))}, ${t('{0} lines', file.text.split('\n').length)}` : t('No longer in the workspace')}</small></span>
      {file && <><Changed file={file} /><em>{t('Open')}</em></>}
    </button>
  );
}

const Prose = memo(({ text, births }: { text: string; births?: Births }) => (
  <div className="prose">
    <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { languages: LANGUAGES, plainText: [MARK, FIRST_FILE_MARK] }], ...(births ? [fadeNew(births)] : [])]} components={{
      a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
      // Pictures from the internet are not loaded: a web address can carry private data out.
      img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined} target="_blank" rel="noreferrer">{alt || t('Picture')}</a>,
      pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
      table: ({ children }) => <div className="table"><table>{children}</table></div>,
    }}>{text}</Markdown>
  </div>
));

const plain = (n: ReactNode): string => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(plain).join('') : plain((n as { props?: { children?: ReactNode } } | null)?.props?.children ?? ''));

function CodeBlock({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  useLanguage();
  const { files } = use(FilesOfChat);
  const code = (Array.isArray(children) ? children[0] : children) as { props?: { className?: string; children?: ReactNode } } | undefined;
  if (code?.props && [MARK, FIRST_FILE_MARK].some((x) => code.props!.className?.includes(`language-${x}`))) {
    const [name, lines] = plain(code.props.children).trim().split('\n');
    return <FileCard name={name} file={lines ? undefined : files.find((f) => !f.path && f.name === name)} writing={Number(lines) || undefined} />;
  }
  return <div className="code"><CopyButton label={t('Copy code')} text={() => ref.current?.textContent ?? ''} /><pre ref={ref}>{children}</pre></div>;
}
