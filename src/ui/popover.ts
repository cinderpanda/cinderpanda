import { useEffect, useRef, useState } from 'react';

// Shown above everything else, so no scrolling area around it can cut it off. The place is in base.css.
const show = (menu: HTMLDivElement | null) => {
  menu?.showPopover();
  menu?.querySelector('[aria-checked=true]:is([role=menuitemradio], .menu-list [role=radio])')?.scrollIntoView({ block: 'nearest' });
};

// A small panel that opens from a button and closes on a click elsewhere or Escape.
export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus(); } };
    addEventListener('pointerdown', away);
    addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc); };
  }, [open]);
  return { open, setOpen, ref, show };
}
