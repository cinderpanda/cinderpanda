// What a provider offers people to read about how a model got to its answer. Closed at first, and
// not there at all when the model gave nothing. Cinderpanda never writes anything into it itself.
import { ChevronRight, Sparkle } from 'lucide-react';
import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Step } from '../shared/types.ts';
import { t } from './i18n/index.ts';

// Pictures are not loaded, like in answers: a web address can carry private data out.
const Formatted = ({ text }: { text: string }) => (
  <div className="prose"><Markdown remarkPlugins={[remarkGfm]} components={{
    a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
    img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined} target="_blank" rel="noreferrer">{alt || t('Picture')}</a>,
  }}>{text}</Markdown></div>
);

// A website shows its thinking to everyone, so there it doesn't depend on the setting.
export function Reasoning({ steps, website }: { steps: Step[]; website?: boolean }) {
  const [open, setOpen] = useState(false);
  const parts = steps.filter((s) => s.reasoning?.trim());
  if (!parts.length) return null;
  return (
    <section className={`activity reasoning${open ? ' open' : ''}`}>
      <button className="activity-bar" onClick={() => setOpen(!open)} aria-expanded={open}><Sparkle size={15} /><span className="activity-label">{website ? t('Its thinking on the website') : t('How the model got there')}</span><ChevronRight size={15} className="chevron" /></button>
      {open && <div className="reasoning-text">{parts.map((s) => (website ? <Formatted key={s.id} text={s.reasoning!} /> : <p key={s.id}>{s.reasoning!.trim()}</p>))}<small>{website ? t('Read from the website, as far as it shows it.') : t('From the model or its provider. It can be incomplete or wrong.')}</small></div>}
    </section>
  );
}
