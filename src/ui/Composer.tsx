import { ArrowUp, FileText, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { ImageRef, ProviderStatus, Target, Task, TextPart } from '../shared/types.ts';
import { labelOf } from './ModelMenu.tsx';
import { attach, LONG_PASTE, Picture, type Attachment } from './pictures.tsx';

export interface Draft { text: string; images: ImageRef[]; files: TextPart[] }
export interface ComposerHandle { add(files: File[]): void }
interface Props { running?: Task; providers: ProviderStatus[]; target: Target; handle: Ref<ComposerHandle>; onSend(d: Draft): Promise<boolean>; onStop(): void; onUse(t: Target): void; children: ReactNode }

export function Composer({ running, providers, target, handle, onSend, onStop, onUse, children }: Props) {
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
    if (files.length > 10) problems.push('A message can carry 10 attachments.');
    setProblem(problems.join(' '));
    setBusy((n) => n - 1);
  };
  useImperativeHandle(handle, () => ({ add: (f) => { void add(f); } }), []);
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
    } else if (!plain && data.types.length) { e.preventDefault(); setProblem('What you copied has no text or picture that Ember can use.'); }
  };
  const submit = async () => {
    if ((!text.trim() && !items.length) || running || busy) return;
    const before = { text, items };
    setText(''); setItems([]); setProblem('');
    const ok = await onSend({ text, images: items.flatMap((i) => ('image' in i ? [i.image] : [])), files: items.flatMap((i) => ('file' in i ? [i.file] : [])) });
    if (!ok) { setText(before.text); setItems(before.items); }
  };

  // Said before sending: whether this model will really see the pictures.
  const pictures = items.some((i) => 'image' in i);
  const provider = providers.find((p) => p.id === target.provider);
  const model = provider?.models.find((m) => m.id === target.model);
  const seer = providers.flatMap((p) => (p.ready && p.kind === 'local' ? p.models.filter((m) => m.caps.vision).map((m) => ({ provider: p.id, model: m.id })) : []))[0];
  const sight = !pictures || !model ? '' : provider?.kind === 'relay' ? `Ember can't hand pictures to ${model.label} for you. The next card lets you copy them over. Their text is included in the message.`
    : model.caps.vision ? '' : `${model.label} can't see pictures. It only gets the text in them.`;

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {(items.length > 0 || busy > 0) && (
        <ul className="attached" aria-label="Attached">
          {items.map((i) => (
            <li key={i.key}>
              {'image' in i ? <Picture image={i.image} /> : <span className="file-chip"><FileText size={15} /><span>{i.file.name}<small>{i.file.text.split('\n').length.toLocaleString()} lines</small></span></span>}
              {'file' in i && i.file.name === 'Pasted text' && i.file.text.length < 20_000 && <button type="button" className="link" onClick={() => { setText((t) => `${t}${i.file.text}`); setItems((l) => l.filter((x) => x !== i)); }}>Put in message</button>}
              <button type="button" className="icon remove" onClick={() => setItems((l) => l.filter((x) => x !== i))} aria-label={`Remove ${'image' in i ? i.image.name : i.file.name}`}><X size={13} /></button>
            </li>
          ))}
          {busy > 0 && <li className="hint">Adding</li>}
        </ul>
      )}
      {sight && <p className="composer-note">{sight}{provider?.kind !== 'relay' && seer && <button type="button" className="link" onClick={() => onUse(seer)}>Use {labelOf(providers, seer)}, which can</button>}</p>}
      {problem && <p className="composer-note problem" role="alert">{problem}</p>}
      <textarea ref={ref} value={text} rows={1} autoFocus aria-label="Message Ember"
        placeholder={running ? 'Ember is working. You can write your next message' : 'Ask Ember anything'}
        onChange={(e) => setText(e.target.value)} onPaste={paste}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }} />
      <div className="composer-row">
        <button type="button" className="icon" onClick={() => picker.current?.click()} aria-label="Attach pictures or text files" title="Attach pictures or text files"><Paperclip size={17} /></button>
        <input ref={picker} type="file" multiple hidden onChange={(e) => { void add([...e.target.files ?? []]); e.target.value = ''; }} />
        {children}
        {running
          ? <button type="button" className="send stop" onClick={onStop} aria-label="Stop"><Square size={14} fill="currentColor" /></button>
          : <button className="send" disabled={(!text.trim() && !items.length) || busy > 0} aria-label="Send"><ArrowUp size={18} /></button>}
      </div>
    </form>
  );
}
