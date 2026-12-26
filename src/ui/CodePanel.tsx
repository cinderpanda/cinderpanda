// The code workspace beside the chat: the files of this chat, to read, to edit and to compare.
// Files that exist only in the chat are saved while the user types. Files on this PC are saved only
// when the user says so, and never over a change that came from somewhere else.
import { Code, Copy, FilePlus2, FileText, Globe, HardDrive, Maximize2, Minimize2, PanelRightClose, Save, Square, Trash2, Undo2, X } from 'lucide-react';
import { createContext, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { languageName, languageOf } from '../shared/code.ts';
import { countChanges, diff, hunks, type Line } from '../shared/diff.ts';
import type { Task, WorkFile } from '../shared/types.ts';
import { api, saveAs } from './bridge.ts';
import { PanelEdge } from './BrowserPanel.tsx';
import { CopyButton } from './CopyButton.tsx';
import { highlight } from './highlight.tsx';
import { t, tc } from './i18n/index.ts';
import { Logo } from './Logo.tsx';

export type View = 'web' | 'code' | 'doc' | 'site';
// The AI website the open chat uses, if it uses one. Only then its page can be shown here.
export const SiteOfChat = createContext<string | undefined>(undefined);

// Both panels share one place, and this chooses between them.
export function PanelSwitch({ view, onView }: { view: View; onView(v: View): void }) {
  const site = useContext(SiteOfChat);
  return (
    <div className="panel-switch" role="radiogroup" aria-label={t('What is shown beside the chat')}>
      <button role="radio" aria-checked={view === 'web'} onClick={() => onView('web')} aria-label={t('Browser')} title={t('Browser')}><Globe size={15} /></button>
      <button role="radio" aria-checked={view === 'code'} onClick={() => onView('code')} aria-label={t('Code')} title={t('Code')}><Code size={15} /></button>
      <button role="radio" aria-checked={view === 'doc'} onClick={() => onView('doc')} aria-label={t('Documents')} title={t('Documents')}><FileText size={15} /></button>
      {site && <button role="radio" aria-checked={view === 'site'} onClick={() => onView('site')} aria-label={t('The AI website')} title={t('The AI website')}><Logo brand={`site:${site}`} size={16} /></button>}
    </div>
  );
}

const short = (name: string) => name.split('/').at(-1)!;
const linesOf = (text: string) => (text ? text.split('\n').length : 0);
export function changesOf(f: WorkFile) { return f.text === f.original ? undefined : countChanges(diff(f.original, f.text)); }
export function Changed({ file }: { file: WorkFile }) {
  const c = useMemo(() => changesOf(file), [file.text, file.original]);
  return c ? <span className="changed">{!!c.added && <ins>+{c.added}</ins>}{!!c.removed && <del>−{c.removed}</del>}</span> : null;
}

// What the user typed and what it was based on. Outside the component, so closing the panel or
// looking at another file loses nothing.
const edits = new Map<string, { text: string; base: string }>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

interface Props {
  files: WorkFile[]; chat?: string; selected?: string; task?: Task; wide: boolean;
  onSelect(id: string): void; onFile(f: WorkFile): void; onView(v: View): void; onWide(v: boolean): void; onHide(): void; onStop(): void; onResize(percent: number, done: boolean): void; onError(e: unknown): void;
}

export function CodePanel({ files, chat, selected, task, wide, onSelect, onFile, onView, onWide, onHide, onStop, onResize, onError }: Props) {
  const file = files.find((f) => f.id === selected) ?? files.at(-1);
  const [, redraw] = useState(0);
  const [tab, setTab] = useState<'edit' | 'changes'>('edit');
  const [naming, setNaming] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const edit = file && edits.get(file.id);
  const text = edit?.text ?? file?.text ?? '';
  const clash = !!edit && file.by === 'cinderpanda' && edit.base !== file.text && edit.text !== file.text;
  const run = (p: Promise<unknown>) => { p.catch(onError); };

  const save = async (id: string) => {
    clearTimeout(timers.get(id));
    const e = edits.get(id);
    if (!e) return;
    const f = await api('saveFile', { id, text: e.text, base: e.base });
    const now = edits.get(id);
    if (now && now.text === f.text) edits.delete(id); else if (now) now.base = f.text;
    onFile(f);
    redraw((n) => n + 1);
  };
  const type = (next: string) => {
    if (!file) return;
    const e = edits.get(file.id);
    if (next === file.text) edits.delete(file.id); else edits.set(file.id, { text: next, base: e?.base ?? file.text });
    redraw((n) => n + 1);
    clearTimeout(timers.get(file.id));
    if (!file.path && next !== file.text && !clash) timers.set(file.id, setTimeout(() => run(save(file.id)), 500));
  };
  const settle = (mine: boolean) => {
    if (!file) return;
    if (mine) { edits.set(file.id, { text, base: file.text }); run(save(file.id)); } else { edits.delete(file.id); redraw((n) => n + 1); }
  };
  const undo = async () => { if (!file) return; edits.delete(file.id); onFile(await api('undoFile', { id: file.id })); redraw((n) => n + 1); };
  useEffect(() => setRemoving(undefined), [file?.id]);

  const step = task?.steps.findLast((s) => s.status === 'running' || s.status === 'waiting');
  return (
    <section className="browser code-panel" aria-label={t('Code workspace')} onKeyDown={(e) => { if (e.ctrlKey && e.key === 's' && file) { e.preventDefault(); if (!clash) run(save(file.id)); } }}>
      <PanelEdge onResize={onResize} />
      <div className="browser-tabs">
        <PanelSwitch view="code" onView={onView} />
        <div className="file-tabs" role="tablist" aria-label={t('Files')}>
          {files.map((f) => (
            <button key={f.id} role="tab" aria-selected={f === file} className={f === file ? 'on' : ''} title={f.path ?? f.name} onClick={() => onSelect(f.id)} ref={f === file ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}>
              {f.path && <HardDrive size={13} />}<span>{short(f.name)}</span>{f.text !== f.original && <i className="dot" title={t('Changed')} />}
            </button>
          ))}
        </div>
        {chat && <button className="icon" onClick={() => setNaming(true)} aria-label={t('New file')} title={t('New file')}><FilePlus2 size={16} /></button>}
        <span className="push" />
        <button className="icon" onClick={() => onWide(!wide)} aria-label={wide ? t('Smaller') : t('Larger')} title={wide ? t('Smaller') : t('Larger')}>{wide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
        <button className="icon" onClick={onHide} aria-label={t('Hide')} title={t('Hide')}><PanelRightClose size={17} /></button>
      </div>

      <div className="code-head">
        {naming && chat ? (
          <form className="code-name" onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get('name')).trim();
            setNaming(false);
            if (name) run(api('addFile', { conversationId: chat, name }).then((f) => { onFile(f); onSelect(f.id); setTab('edit'); }));
          }}>
            <input name="name" autoFocus placeholder={t('File name, such as main.lua')} aria-label={t('File name, such as main.lua')} spellCheck={false} onKeyDown={(e) => { if (e.key === 'Escape') setNaming(false); }} />
            <button>{t('Create')}</button><button type="button" className="icon" onClick={() => setNaming(false)} aria-label={t('Close')}><X size={15} /></button>
          </form>
        ) : file && (
          <>
            <div className="code-views" role="tablist" aria-label={t('View')}>
              <button role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>{t('Code')}</button>
              <button role="tab" aria-selected={tab === 'changes'} onClick={() => setTab('changes')}>{t('Changes')}<Changed file={file} /></button>
            </div>
            <span className="push" />
            {file.path && edit && !clash && <button className="primary" onClick={() => run(save(file.id))}><Save size={14} />{t('Save')}</button>}
            {file.previous !== undefined && <button className="icon" onClick={() => run(undo())} aria-label={t('Undo the last change')} title={t('Undo the last change')}><Undo2 size={15} /></button>}
            <CopyButton label={t('Copy code')} text={text} />
            {!file.path && <button className="icon" onClick={() => run(saveAs(short(file.name), text))} aria-label={t('Save to this PC')} title={t('Save to this PC')}><Save size={15} /></button>}
            <button className="icon" onClick={() => (file.path ? run(api('removeFile', { id: file.id })) : setRemoving(file.id))} aria-label={file.path ? t('Remove from this list. The file stays on your PC') : t('Delete {0}', file.name)} title={file.path ? t('Remove from this list. The file stays on your PC') : t('Delete {0}', file.name)}>{file.path ? <X size={16} /> : <Trash2 size={15} />}</button>
          </>
        )}
      </div>

      {file ? (
        <div className="code-body">
          {removing === file.id && <div className="code-note" role="alert"><span>{t('Delete {0} from this chat for good?', file.name)}</span><button onClick={() => setRemoving(undefined)} autoFocus>{t('Keep it')}</button><button className="danger" onClick={() => { edits.delete(file.id); clearTimeout(timers.get(file.id)); run(api('removeFile', { id: file.id })); }}>{t('Delete')}</button></div>}
          {clash && <div className="code-note" role="alert"><span>{t('Cinderpanda changed this file while you were editing it.')}</span><button onClick={() => settle(false)}>{t('Use Cinderpanda\'s version')}</button><button onClick={() => settle(true)}>{t('Keep mine')}</button></div>}
          {tab === 'edit' ? <Editor key={file.id} text={text} language={languageOf(file.name)} name={file.name} onChange={type} /> : <Changes key={file.id} file={file} />}
        </div>
      ) : (
        <div className="browser-area"><p><Copy size={22} aria-hidden />{t('Code that Cinderpanda writes in this chat opens here. You can read it, change it and see what is different.')}</p></div>
      )}

      <footer className="browser-foot" aria-live="polite">
        {step ? <><span className={step.status === 'running' ? 'shimmer' : ''}>{tc(step.title)}</span><button onClick={onStop}><Square size={12} fill="currentColor" />{t('Stop')}</button></>
          : file ? <><span title={file.path ?? file.name}>{file.path ? (edit ? `${t('Not saved yet')}: ${file.path}` : file.path) : t('Only in this chat. Saved as you type')}</span><small>{languageName(languageOf(file.name))}, {t('{0} lines', linesOf(text))}</small></> : <span />}
      </footer>
    </section>
  );
}

// A plain text box lies exactly on top of the coloured code, so typing, selecting and undoing work
// as everywhere in Windows.
function Editor({ text, language, name, onChange }: { text: string; language: string; name: string; onChange(text: string): void }) {
  const shown = useDeferredValue(text);
  const colours = useMemo(() => highlight(shown, language), [shown, language]);
  const numbers = useMemo(() => Array.from({ length: Math.max(1, linesOf(text)) }, (_, i) => i + 1).join('\n'), [linesOf(text)]);
  const leave = useRef(false); // Escape, then Tab, moves on to the next control
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const box = e.currentTarget;
    const line = box.value.slice(box.value.lastIndexOf('\n', box.selectionStart - 1) + 1, box.selectionStart);
    const put = (s: string) => { e.preventDefault(); document.execCommand('insertText', false, s); }; // keeps Ctrl+Z working
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !leave.current) put(/^\t/m.test(text) || !/^ {2}/m.test(text) ? '\t' : /^ {2}\S/m.test(text) ? '  ' : '    ');
    else if (e.key === 'Enter' && !e.ctrlKey && /^\s+/.test(line)) put(`\n${/^\s+/.exec(line)![0]}`);
    leave.current = e.key === 'Escape';
  };
  return (
    <div className="editor">
      <pre className="numbers" aria-hidden>{numbers}</pre>
      <div className="editor-code">
        <pre aria-hidden>{shown === text ? colours : text}{'\n'}</pre>
        <textarea value={text} onChange={(e) => onChange(e.target.value)} onKeyDown={keys} aria-label={name} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" />
      </div>
    </div>
  );
}

function Changes({ file }: { file: WorkFile }) {
  const [all, setAll] = useState(file.previous === undefined);
  const before = all || file.previous === undefined ? file.original : file.previous;
  const parts = useMemo(() => hunks(diff(before, file.text)), [before, file.text]);
  const same = before === file.text;
  return (
    <div className="changes">
      {file.previous !== undefined && (
        <div className="code-views" role="radiogroup" aria-label={t('Changes')}>
          <button role="radio" aria-checked={!all} onClick={() => setAll(false)}>{t('Last change')}</button>
          <button role="radio" aria-checked={all} onClick={() => setAll(true)}>{t('All changes')}</button>
        </div>
      )}
      {same ? <p className="none">{t('Nothing has changed yet.')}</p> : (
        <div className="diff">
          {parts.map((p, i) => (typeof p === 'number' ? <div key={i} className="skip">{t('{0} equal lines', p)}</div> : <Row key={i} line={p} />))}
        </div>
      )}
    </div>
  );
}
const Row = ({ line: l }: { line: Line }) => <div className={l.kind}><i>{l.a}</i><i>{l.b}</i><b aria-hidden>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</b><code>{l.text || ' '}</code></div>;
