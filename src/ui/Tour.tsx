// The red panda shows the real window, one part after the other.
import { ArrowLeft, ArrowRight, RotateCcw, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '../shared/types.ts';
import { Activity } from './Activity.tsx';
import { PandaOnSwing } from './Companion.tsx';
import { m, t } from './i18n/index.ts';
import type { Page } from './settings/Settings.tsx';

export type Section = 'chats' | 'writing' | 'working' | 'settings';
export const SECTIONS: [Section, string][] = [['chats', m('Chats')], ['writing', m('Writing to Cinderpanda')], ['working', m('While Cinderpanda works')], ['settings', m('Settings')]];

interface Stop { section: Section; at?: string; page?: Page; title: string; text: string; example?: true }
const STOPS: Stop[] = [
  { section: 'chats', at: 'sidebar', title: m('Your chats'), text: m('Everything you talked about is here, newest first. Point at a chat to rename or delete it. An orange dot means I\'m waiting for you there.') },
  { section: 'chats', at: 'new', title: m('A fresh start'), text: m('Start a new chat for each topic. That keeps my answers focused. Ctrl+N does the same.') },
  { section: 'chats', at: 'search', title: m('Find it again'), text: m('Searches through all messages, not only titles. Ctrl+K jumps here.') },
  { section: 'writing', at: 'composer', title: m('Talk to me'), text: m('Write what you want in your own words. Enter sends, Shift+Enter starts a new line. You can also drop files here.') },
  { section: 'writing', at: 'attach', title: m('Pictures and files'), text: m('Attach pictures, PDF, Word, Excel, PowerPoint or text files, or just paste them. If the model can\'t see pictures, I read the text in them.') },
  { section: 'writing', at: 'model', title: m('Which model answers'), text: m('Switch between models on this PC, your API keys and websites. You can even switch in the middle of a task.') },
  { section: 'writing', at: 'permissions', title: m('What I may do by myself'), text: m('In Automatic, harmless things just happen and risky ones ask you first. In Ask, I ask about everything. Some things are always blocked.') },
  { section: 'writing', at: 'think', title: m('How hard I think'), text: m('No Think answers at once. Medium is good for most things. Ultra and Max investigate for a long time. Below the modes I tell you what your model really supports.') },
  { section: 'working', title: m('See what I\'m doing'), text: m('While I work, you see the current step and a clock. Click the line to open every step, with the exact scripts and results. This is an example:'), example: true },
  { section: 'working', at: 'browser', title: m('My own browser'), text: m('I open websites in here, apart from your own browser and its logins. You can watch, click along and stop me at any time.') },
  { section: 'working', at: 'panda', title: m('And this is me'), text: m('What I hold shows what I\'m really doing. A magnifying glass means searching, a book means reading. In Settings you can calm me down or hide me.') },
  { section: 'settings', at: 'settings', title: m('Settings'), text: m('Everything can be changed here. Let\'s have a look inside.') },
  { section: 'settings', at: 'page-models', page: 'models', title: m('Models'), text: m('All models with their strengths and limits, and whether they fit this PC. Nothing is downloaded until you press the button.') },
  { section: 'settings', at: 'page-keys', page: 'keys', title: m('API keys'), text: m('Optional. Paste a key and I find out whose it is, test it and list its models. Keys are stored encrypted.') },
  { section: 'settings', at: 'page-permissions', page: 'permissions', title: m('Permissions'), text: m('Decide per folder and per kind of action what I may do. Below is a list of everything I did.') },
  { section: 'settings', at: 'page-connections', page: 'connections', title: m('Connections and skills'), text: m('Roblox Studio connects here through MCP, a standard way for programs to offer tools. Skills are know-how that I load when a task needs it.') },
  { section: 'settings', at: 'page-market', page: 'market', title: m('Marketplace'), text: m('Skills from Cinderpanda\'s official list. Installing one only copies it. You decide when I use it.') },
  { section: 'settings', at: 'page-theme', page: 'theme', title: m('Themes'), text: m('Choose a theme or make your own. Every colour, the spacing and the corners can be changed.') },
  { section: 'settings', at: 'page-fonts', page: 'fonts', title: m('Fonts'), text: m('Separate fonts and sizes for the interface, messages and code.') },
  { section: 'settings', at: 'page-guides', page: 'guides', title: m('Setup guide'), text: m('Step-by-step help for everything that can be connected, with a real test for each.') },
  { section: 'settings', at: 'page-general', page: 'general', title: m('That\'s it'), text: m('Here you can change the language, tell me how you like your answers, and play this introduction again. Have fun!') },
];
const EXAMPLE: Task = {
  id: 'example', conversationId: '', messageId: '', provider: '', model: '', state: 'COMPLETED', depth: 'medium', startedAt: 0, finishedAt: 14_000,
  steps: [
    { id: '1', taskId: '', seq: 1, kind: 'powershell', title: m('Looking at the largest files'), status: 'ok', callId: '1', input: 'Get-ChildItem $HOME\\Downloads | Sort-Object Length -Descending | Select-Object -First 5', startedAt: 0 },
    { id: '2', taskId: '', seq: 2, kind: 'files', title: m('Reading notes.txt'), status: 'ok', callId: '2', startedAt: 0 },
  ],
};

interface Props { section?: Section; onGo(at: { page?: Page; section: Section }): void; onEnd(): void }
interface Place { x: number; y: number; w: number; h: number }

export function Tour({ section, onGo, onEnd }: Props) {
  const stops = section ? STOPS.filter((s) => s.section === section) : STOPS;
  const [n, setN] = useState(0);
  const [place, setPlace] = useState<Place>();
  const [home, setHome] = useState<Element>(document.body);
  const card = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 380, h: 240 });
  const stop = stops[n];
  const last = n === stops.length - 1;
  const go = (to: number) => { if (to >= stops.length) onEnd(); else setN(Math.max(0, to)); };

  useEffect(() => {
    onGo({ page: stop.page, section: stop.section });
    let before = '';
    const follow = () => {
      // An open dialog makes everything outside it unusable, so the tour moves inside.
      setHome(document.querySelector('dialog.settings[open]') ?? document.body);
      const el = stop.at ? document.querySelector(`[data-tour="${stop.at}"]`) : null;
      const r = el?.getBoundingClientRect();
      const now = r && r.width > 1 && r.right > 4 ? { x: Math.max(0, r.x - 5), y: Math.max(0, r.y - 5), w: Math.min(innerWidth, r.right + 5) - Math.max(0, r.x - 5), h: Math.min(innerHeight, r.bottom + 5) - Math.max(0, r.y - 5) } : undefined;
      if (JSON.stringify(now) !== before) { before = JSON.stringify(now); setPlace(now); }
    };
    follow();
    const timer = setInterval(follow, 80);
    return () => clearInterval(timer);
  }, [stop]);
  useLayoutEffect(() => {
    const el = document.querySelector<HTMLElement>('.tour');
    if (el && !el.matches(':popover-open')) el.showPopover();
    card.current?.querySelector<HTMLElement>('h3')?.focus();
  }, [home, n]);
  useLayoutEffect(() => { const r = card.current?.getBoundingClientRect(); if (r && (Math.abs(r.width - size.w) > 2 || Math.abs(r.height - size.h) > 2)) setSize({ w: r.width, h: r.height }); });
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const act = { ArrowRight: () => go(n + 1), ArrowLeft: () => go(n - 1), Escape: onEnd }[e.key];
      if (act) { e.preventDefault(); e.stopPropagation(); act(); }
    };
    addEventListener('keydown', keys, true);
    return () => removeEventListener('keydown', keys, true);
  });

  return createPortal(
    <div className="tour" popover="manual" role="dialog" aria-modal="true" aria-label={t('Tour')}>
      <div className={`tour-light${place ? '' : ' none'}`} style={place && { left: place.x, top: place.y, width: place.w, height: place.h }} />
      <div className="tour-card" ref={card} style={where(place, size, !!stop.page)}>
        <div className="tour-panda"><PandaOnSwing pose={stop.at === 'panda' || last ? 'completed' : stop.example ? 'executing' : 'reading'} /></div>
        <div>
          <p className="tour-step">{t('{0} of {1}', n + 1, stops.length)}</p>
          <h3 tabIndex={-1}>{t(stop.title)}</h3>
          <p>{t(stop.text)}</p>
          {stop.example && <div className="tour-example"><Activity task={EXAMPLE} writing={false} /></div>}
        </div>
        <button className="icon" onClick={onEnd} aria-label={t('End the tour')} title={t('End the tour')}><X size={17} /></button>
        <footer>
          {n > 0 && <button className="quiet" onClick={() => setN(0)} title={t('Start the tour again')} aria-label={t('Start the tour again')}><RotateCcw size={15} /></button>}
          {!last && <button className="quiet" onClick={onEnd}>{t('Skip the tour')}</button>}
          <span className="push" />
          {n > 0 && <button onClick={() => go(n - 1)}><ArrowLeft size={15} />{t('Back')}</button>}
          <button className="primary" onClick={() => go(n + 1)}>{last ? t('Done') : t('Next')}{!last && <ArrowRight size={15} />}</button>
        </footer>
      </div>
    </div>, home,
  );
}

// Beside the highlighted part if there is room, otherwise above or below it.
// In the settings it keeps to the lower right, so that the page it talks about stays visible.
function where(p: Place | undefined, { w, h }: { w: number; h: number }, aside: boolean): React.CSSProperties {
  const [W, H, gap] = [innerWidth, innerHeight, 14];
  const inX = (x: number) => Math.max(gap, Math.min(W - w - gap, x));
  const inY = (y: number) => Math.max(gap, Math.min(H - h - gap, y));
  if (aside && W > 900) return { left: W - w - 2 * gap, top: H - h - 2 * gap };
  if (!p) return { left: inX((W - w) / 2), top: inY((H - h) / 2) };
  if (p.x + p.w + gap + w < W) return { left: p.x + p.w + gap, top: inY(p.y) };
  if (p.y - gap - h > 0) return { left: inX(p.x), top: p.y - gap - h };
  if (p.y + p.h + gap + h < H) return { left: inX(p.x), top: p.y + p.h + gap };
  return { left: inX(p.x - gap - w), top: inY(p.y) };
}
