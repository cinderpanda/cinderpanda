import { ArrowUp, FileText, Mic, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { KEY_IN_TEXT } from '../shared/cloud.ts';
import type { DocRef, ImageRef, ProviderStatus, Target, Task, TextPart } from '../shared/types.ts';
import { language, t, tc } from './i18n/index.ts';
import { labelOf } from './ModelMenu.tsx';
import type { Talk } from './talk.ts';
import { TalkBar } from './TalkBar.tsx';
import { attach, DocChip, LONG_PASTE, nameOf, Picture, type Attachment } from './pictures.tsx';

export interface Draft { text: string; images: ImageRef[]; files: TextPart[]; docs: DocRef[] }
export interface ComposerHandle { add(files: File[]): void; say(text: string, always?: boolean): boolean } // say: adds spoken words to what is being written. False if nothing is
interface Props { running?: Task; providers: ProviderStatus[]; target: Target; handle: Ref<ComposerHandle>; talk: Talk; onMic(): void; onSend(d: Draft): Promise<boolean>; onStop(): void; onUse(t: Target): void; onKeys(): void; children: ReactNode }

export function Composer({ running, providers, target, handle, talk, onMic, onSend, onStop, onUse, onKeys, children }: Props) {
  const [text, setText] = useState('');
  const [items, setItems] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(0);
  const [problem, setProblem] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const t = ref.current!;
    t.style.height = '0';
    t.style.height = `${Math.min(t.scrollHeight, 260)}px`;
  }, [text]);

  const add = async (files: File[]) => {
    setProblem('');
    setBusy((n) => n + 1);
    const problems: string[] = [];
    for (const f of files.slice(0, 10)) try { const a = await attach(f); setItems((l) => [...l, a].slice(0, 10)); } catch (e) { problems.push((e as Error).message); }
    if (files.length > 10) problems.push(t('A message can carry 10 attachments.'));
    setProblem(problems.join(' '));
    setBusy((n) => n - 1);
  };
  useImperativeHandle(handle, () => ({
    add: (f) => { void add(f); },
    say: (words, always) => { if (!always && !text.trim() && !items.length) return false; setText((x) => (x.trim() ? `${x.trimEnd()} ${words}` : words)); return true; },
  }), [text, items]);
  useEffect(() => { if (!running) ref.current?.focus(); }, [!running]);

  const paste = (e: React.ClipboardEvent) => {
    const data = e.clipboardData;
    const plain = data.getData('text/plain');
    const files = [...data.files];
    // Word and Excel put a picture of the text next to the text. The text is what people mean.
    if (files.length && !plain.trim()) { e.preventDefault(); return void add(files.map((f) => (/^image\.\w+$/.test(f.name) ? new File([f], 'Pasted picture', { type: f.type }) : f))); }
    if (plain.length > LONG_PASTE) {
      e.preventDefault();
      setItems((l) => [...l, { key: crypto.randomUUID(), file: { name: 'Pasted text', text: plain } }].slice(0, 10));
    } else if (!plain && data.types.length) { e.preventDefault(); setProblem(t('What you copied has no text or picture that Cinderpanda can use.')); }
  };
  const submit = async () => {
    if ((!text.trim() && !items.length) || running || busy) return;
    const before = { text, items };
    setText(''); setItems([]); setProblem('');
    const ok = await onSend({ text, images: items.flatMap((i) => ('image' in i ? [i.image] : [])), files: items.flatMap((i) => ('file' in i ? [i.file] : [])), docs: items.flatMap((i) => ('doc' in i ? [i.doc] : [])) });
    if (!ok) { setText(before.text); setItems(before.items); }
  };

  // Said before sending: whether this model will really see the pictures.
  const pictures = items.some((i) => 'image' in i);
  const provider = providers.find((p) => p.id === target.provider);
  const model = provider?.models.find((m) => m.id === target.model);
  const seer = [...providers].sort((a, b) => Number(b.kind === 'local') - Number(a.kind === 'local')).flatMap((p) => (p.ready && p.kind !== 'relay' && p.kind !== 'website' ? p.models.filter((m) => m.caps.vision && !m.lock).map((m) => ({ provider: p.id, model: m.id })) : []))[0];
  const sight = !pictures || !model ? '' : provider?.kind === 'relay' ? t('Cinderpanda can\'t hand pictures to {0} for you. The next card lets you copy them over. Their text is included in the message.', model.label)
    : model.caps.vision ? '' : t('{0} can\'t see pictures. It only gets the text in them.', model.label);

  return (
    <form className="composer" data-tour="composer" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {talk.state !== 'off' && <TalkBar talk={talk} />}
      {(items.length > 0 || busy > 0) && (
        <ul className="attached" aria-label={t('Attached')}>
          {items.map((i) => (
            <li key={i.key}>
              {'image' in i ? <Picture image={i.image} /> : 'doc' in i ? <DocChip doc={i.doc} /> : <span className="file-chip"><FileText size={15} /><span>{tc(i.file.name)}<small>{t('{0} lines', i.file.text.split('\n').length.toLocaleString(language()))}</small></span></span>}
              {'file' in i && i.file.name === 'Pasted text' && i.file.text.length < 20_000 && <button type="button" className="link" onClick={() => { setText((t) => `${t}${i.file.text}`); setItems((l) => l.filter((x) => x !== i)); }}>{t('Put in message')}</button>}
              <button type="button" className="icon remove" onClick={() => setItems((l) => l.filter((x) => x !== i))} aria-label={t('Remove {0}', nameOf(i))}><X size={13} /></button>
            </li>
          ))}
          {busy > 0 && <li className="hint">{t('Adding')}</li>}
        </ul>
      )}
      {sight && <p className="composer-note">{sight}{provider?.kind !== 'relay' && seer && <button type="button" className="link" onClick={() => onUse(seer)}>{t('Use {0}, which can', labelOf(providers, seer))}</button>}</p>}
      {KEY_IN_TEXT.test(text) && <p className="composer-note problem" role="alert">{t('This looks like an API key. Don\'t send it in a chat, because it would be saved with the chat and shown to the model.')}<button type="button" className="link" onClick={() => { setText((x) => x.replace(new RegExp(KEY_IN_TEXT, 'g'), '')); onKeys(); }}>{t('Take it out and open API keys')}</button></p>}
      {problem && <p className="composer-note problem" role="alert">{tc(problem)}</p>}
      <textarea ref={ref} value={text} rows={1} autoFocus aria-label={t('Message Cinderpanda')}
        placeholder={running ? t('Cinderpanda is working. You can write your next message') : t('Ask Cinderpanda anything')}
        onChange={(e) => setText(e.target.value)} onPaste={paste}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }} />
      <div className="composer-row">
        <button type="button" className="icon" data-tour="attach" onClick={() => picker.current?.click()} aria-label={t('Attach pictures, documents or text files')} title={t('Attach pictures, documents or text files')}><Paperclip size={17} /></button>
        <input ref={picker} type="file" multiple hidden onChange={(e) => { void add([...e.target.files ?? []]); e.target.value = ''; }} />
        <button type="button" className={`icon${talk.state === 'off' ? '' : ' on'}`} aria-pressed={talk.state !== 'off'} onClick={onMic} aria-label={t('Talk to Cinderpanda')} title={t('Talk to Cinderpanda')}><Mic size={17} /></button>
        {children}
        {running
          ? <button type="button" className="send stop" onClick={onStop} aria-label={t('Stop')}><Square size={14} fill="currentColor" /></button>
          : <button className="send" disabled={(!text.trim() && !items.length) || busy > 0} aria-label={t('Send')}><ArrowUp size={18} /></button>}
      </div>
    </form>
  );
}
