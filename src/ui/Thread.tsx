import { m, t, tc, useLanguage } from './i18n/index.ts';
import lua from 'highlight.js/lib/languages/lua';
import powershell from 'highlight.js/lib/languages/powershell';
import { common } from 'lowlight';
import { ArrowLeftRight, FileText, RotateCw } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { isFinal, type Message, type Target, type Task } from '../shared/types.ts';
import { Activity } from './Activity.tsx';
import { api } from './bridge.ts';
import { cleanHtml, CopyButton } from './CopyButton.tsx';
import { Picture } from './pictures.tsx';

// Luau, the language of Roblox Studio, is close enough to Lua to share its colours.
const LANGUAGES = { ...common, powershell, lua, luau: lua };

interface ThreadProps { messages: Message[]; nameOf(t: Target): string; drafts: Record<string, string>; id: string; reasoning?: boolean; children(task: Task, last: boolean): ReactNode }

export function Thread({ messages, drafts, id, nameOf, reasoning, children }: ThreadProps) {
  const ref = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const newest = messages.at(-1)?.id;
  useLayoutEffect(() => { stick.current = true; if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [id, newest]);
  useEffect(() => {
    // Follow new text only while the reader is already at the bottom.
    const o = new ResizeObserver(() => { if (stick.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight; });
    o.observe(inner.current!);
    return () => o.disconnect();
  }, []);
  return (
    <div className="thread" ref={ref} onScroll={(e) => {
      // Only scrolling up lets go of the bottom. Content that grows in the meantime must not.
      const t = e.currentTarget;
      if (t.scrollHeight - t.scrollTop - t.clientHeight < 60) stick.current = true;
      else if (t.scrollTop < lastTop.current - 1) stick.current = false;
      lastTop.current = t.scrollTop;
    }}>
      <div className="column" ref={inner}>
        {messages.map((m) => (m.role === 'user'
          ? <UserMessage key={m.id} message={m} />
          : <Reply key={m.id} message={m} reasoning={reasoning} by={m.task && nameOf(m.task)} draft={m.task && drafts[m.task.id]}>{m.task && children(m.task, m === messages.at(-1))}</Reply>))}
      </div>
    </div>
  );
}

function UserMessage({ message: m }: { message: Message }) {
  return (
    <div className="user-row">
      {!!m.images?.length && <div className="pictures">{m.images.map((i) => <Picture key={i.id} image={i} />)}</div>}
      {m.files?.map((f, i) => <details key={i} className="user-file"><summary><FileText size={15} />{f.name}</summary><div className="code"><CopyButton text={f.text} /><pre>{f.text}</pre></div></details>)}
      {m.content && <div className="user"><p>{m.content}</p></div>}
      {m.content && <CopyButton text={m.content} />}
    </div>
  );
}

// One task is always one reply, however many rounds and tools it took.
function Reply({ message: m, by, draft, reasoning, children }: { message: Message; reasoning?: boolean; by?: string; draft?: string; children: ReactNode }) {
  const live = !!m.task && !isFinal(m.task.state);
  const text = live ? draft : m.content;
  const body = useRef<HTMLDivElement>(null);
  return (
    <article className={`reply${live ? ' live' : ''}`}>
      {m.intro && <Prose text={m.intro} />}
      {m.task && <Activity task={m.task} writing={!!text?.trim()} reasoning={reasoning} />}
      {text && <div ref={body}><Prose text={text} /></div>}
      {children}
      {!live && m.content && <footer className="reply-foot"><CopyButton label={t('Copy message')} text={() => ({ text: m.content, html: body.current ? cleanHtml(body.current) : undefined })} />{by && <span>{by}</span>}</footer>}
    </article>
  );
}

interface Suggestion { target: Target; label: string; why: string }
interface OutcomeProps { task: Task; last: boolean; onResume(target?: Target): void; onUse(target: Target): void }

export function Outcome({ task, last, onResume, onUse }: OutcomeProps) {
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
  const text = { CANCELLED: m('You stopped this.'), INTERRUPTED: m('Ember closed before this was finished.'), COMPLETED: limit ? `${limit} What was done so far is saved.` : m('This model can\'t use tools.'), FAILED: task.error }[task.state as 'FAILED'] ?? '';
  const done = task.state === 'COMPLETED' && !limit;
  return (
    <div className={`outcome${task.state === 'FAILED' ? ' bad' : ''}`}>
      <span>{tc(text)}</span>
      {last && !done && <button onClick={() => onResume()}><RotateCw size={14} />{task.state === 'FAILED' ? t('Try again') : t('Continue')}</button>}
      {better && <button title={tc(better.why)} onClick={() => (done ? onUse(better.target) : onResume(better.target))}><ArrowLeftRight size={14} />{done ? t('Use {0}', better.label) : t('Continue with {0}', better.label)}</button>}
    </div>
  );
}

const Prose = memo(({ text }: { text: string }) => (
  <div className="prose">
    <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { languages: LANGUAGES }]]} components={{
      a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
      // Pictures from the internet are not loaded: a web address can carry private data out.
      img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined} target="_blank" rel="noreferrer">{alt || t('Picture')}</a>,
      pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
      table: ({ children }) => <div className="table"><table>{children}</table></div>,
    }}>{text}</Markdown>
  </div>
));

function CodeBlock({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  useLanguage();
  return <div className="code"><CopyButton label={t('Copy code')} text={() => ref.current?.textContent ?? ''} /><pre ref={ref}>{children}</pre></div>;
}
