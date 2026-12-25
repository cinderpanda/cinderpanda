// What Cinderpanda remembers across chats. Everything here belongs to the user: read, add, change, delete.
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { MEMORY_KINDS, type Memory, type MemoryKind, type MemorySettings, type Settings } from '../../shared/types.ts';
import { api, onEvent } from '../bridge.ts';
import { language, t } from '../i18n/index.ts';
import { Switch } from './Switch.tsx';

const KINDS = Object.keys(MEMORY_KINDS) as MemoryKind[];
interface Props { settings: Settings; onSave(p: Partial<Settings>): void; onError(e: unknown): void }

export function MemoryPage({ settings, onSave, onError }: Props) {
  const s = settings.memory;
  const [list, setList] = useState<Memory[]>();
  const [editing, setEditing] = useState<string>(); // an id, or 'new'
  const [clearing, setClearing] = useState(false);
  const [query, setQuery] = useState('');
  const set = (p: Partial<MemorySettings>) => onSave({ memory: { ...s, ...p } });
  const load = useCallback(() => { api('memories').then(setList).catch(onError); }, [onError]);
  useEffect(() => { load(); return onEvent((e) => { if (e.type === 'memories') load(); }); }, [load]);
  if (!list) return <p className="loading">{t('Loading')}</p>;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = list.filter((m) => words.every((w) => m.text.toLowerCase().includes(w)));
  return (
    <>
      <p className="hint">{t('Short facts that Cinderpanda keeps from one chat to the next, such as how you like answers or what you are building. They are stored on this PC, apart from your chats, so deleting a chat does not delete them.')}</p>
      {s.on && <p className="hint">{t('You can also ask in a chat: "Remember that I use Blender", "What do you remember about me?" or "Forget that I use Blender".')}</p>}
      <Switch label={t('Use memory')} note={t('Off: nothing is remembered or used. What is stored stays until you delete it')} checked={s.on} onChange={(on) => set({ on })} />
      {s.on && (
        <>
          <Switch label={t('Let Cinderpanda remember things by itself')} note={t('Only what you write in a chat yourself, never what a website or file says, and never keys or passwords. The chat shows it each time. Off: only when you ask for it')} checked={s.auto} onChange={(auto) => set({ auto })} />
          <Switch label={t('Also use memories with cloud models and websites')} note={t('On: the memories that fit your message are sent to that provider. Off: only models on this PC get them')} checked={s.cloud} onChange={(cloud) => set({ cloud })} />
        </>
      )}
      {s.on && s.auto && (
        <>
          <Wish label={t('What Cinderpanda should remember')} note={t('In your own words')} value={s.focus} placeholder={t('For example: my Roblox projects, and which programs I use')} onSave={(focus) => set({ focus })} />
          <Wish label={t('What Cinderpanda must never remember')} note={t('Separate with commas. A fact with these words is refused, whatever the model wants')} value={s.never} placeholder={t('For example: school, family, health')} onSave={(never) => set({ never })} />
        </>
      )}
      {settings.systemPrompt !== 'full' && <p className="hint">{t('Not sent at the moment, because of the system prompt chosen in Settings, Models.')}</p>}
      <h3>{t('Remembered: {0}', list.length)}</h3>
      {list.length > 8 && <label className="search"><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search memories')} /></label>}
      {editing === 'new' ? <Edit onDone={() => setEditing(undefined)} onError={onError} /> : <div className="row"><button onClick={() => setEditing('new')}><Plus size={15} />{t('Add a memory')}</button>
        {list.length > 0 && !clearing && <button className="quiet" onClick={() => setClearing(true)}><Trash2 size={15} />{t('Delete all')}</button>}</div>}
      {clearing && <div className="row"><span>{t('Delete all {0} memories? This can\'t be undone.', list.length)}</span><button className="danger" onClick={() => { api('clearMemories').catch(onError); setClearing(false); }}>{t('Delete all')}</button><button className="quiet" onClick={() => setClearing(false)}>{t('Keep them')}</button></div>}
      {!list.length && <p className="none">{t('Nothing is remembered yet.')}</p>}
      {KINDS.map((kind) => [kind, found.filter((m) => m.kind === kind)] as const).filter(([, l]) => l.length).map(([kind, l]) => (
        <section key={kind} className="memories">
          <h4>{t(MEMORY_KINDS[kind].label)}</h4>
          <ul>{l.map((m) => (editing === m.id ? <li key={m.id}><Edit memory={m} onDone={() => setEditing(undefined)} onError={onError} /></li> : (
            <li key={m.id}>
              <span>{m.text}<small>{m.from ? t('From a chat, {0}', day(m.updatedAt)) : t('You added this, {0}', day(m.updatedAt))}</small></span>
              <button className="icon" onClick={() => setEditing(m.id)} aria-label={t('Change: {0}', m.text)} title={t('Change')}><Pencil size={14} /></button>
              <button className="icon" onClick={() => { api('deleteMemory', { id: m.id }).catch(onError); }} aria-label={t('Delete: {0}', m.text)} title={t('Delete')}><Trash2 size={14} /></button>
            </li>
          )))}</ul>
        </section>
      ))}
      <p className="hint">{t('A deleted memory is no longer used anywhere. The chat it came from still holds the words you wrote there, until you delete that chat.')}</p>
    </>
  );
}

const day = (at: number) => new Date(at).toLocaleDateString(language(), { dateStyle: 'medium' });

function Wish({ label, note, value, placeholder, onSave }: { label: string; note: string; value: string; placeholder: string; onSave(v: string): void }) {
  const [text, setText] = useState(value);
  return (
    <label className="field stack"><span>{label}<small>{note}</small></span>
      <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== value) onSave(text); }} placeholder={placeholder} />
    </label>
  );
}

function Edit({ memory, onDone, onError }: { memory?: Memory; onDone(): void; onError(e: unknown): void }) {
  const [text, setText] = useState(memory?.text ?? '');
  const [kind, setKind] = useState<MemoryKind>(memory?.kind ?? 'wish');
  return (
    <form className="row memory-edit" onSubmit={(e) => { e.preventDefault(); api('saveMemory', { id: memory?.id, text, kind }).then(onDone, onError); }}>
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoFocus aria-label={t('What to remember')} placeholder={t('For example: Keep answers short')} />
      <select value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)} aria-label={t('Kind')}>{KINDS.map((k) => <option key={k} value={k}>{t(MEMORY_KINDS[k].label)}</option>)}</select>
      <button className="primary" disabled={!text.trim()}><Check size={15} />{t('Save')}</button>
      <button type="button" className="icon" onClick={onDone} aria-label={t('Cancel')} title={t('Cancel')}><X size={15} /></button>
    </form>
  );
}
