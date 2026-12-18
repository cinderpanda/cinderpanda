import { t } from './i18n/index.ts';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { copyText } from './bridge.ts';

type Source = string | (() => string | { text: string; html?: string });

// Copies, and says so for a moment in the same place.
// Texts for the translation: m('Copy') m('Copied') m('Could not copy') m('Copy message') m('Copy code')
export function CopyButton({ text, label = 'Copy', words = false }: { text: Source; label?: string; words?: boolean }) {
  const [state, setState] = useState<'' | 'Copied' | 'Could not copy'>('');
  const copy = async () => {
    const got = typeof text === 'string' ? text : text();
    const { text: plain, html } = typeof got === 'string' ? { text: got, html: undefined } : got;
    try { await copyText(plain, html); setState('Copied'); } catch { setState('Could not copy'); }
    setTimeout(() => setState(''), 1600);
  };
  return (
    <button type="button" className={`copy${words ? ' quiet' : ' icon'}${state ? ' said' : ''}`} aria-label={t(state || label)} title={t(state || label)} onClick={(e) => { e.stopPropagation(); void copy(); }}>
      {state === 'Copied' ? <Check size={15} /> : <Copy size={15} />}{(words || state) && <span role="status">{t(state || label)}</span>}
    </button>
  );
}

// A rendered answer as clean HTML, so headings, lists and tables survive pasting into other programs.
export function cleanHtml(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('button').forEach((b) => b.remove());
  copy.querySelectorAll('*').forEach((x) => { for (const a of [...x.attributes]) if (a.name !== 'href') x.removeAttribute(a.name); });
  return copy.innerHTML;
}
