import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, MoreHorizontal } from 'lucide-react';
import Button from './Button.jsx';

/**
 * Botón "Más acciones" con menú desplegable (patrón WAI-ARIA de botón de menú).
 * items: [{ label, onClick, icon?, danger? }]; los valores falsos se ignoran.
 * Las acciones danger van al final, separadas y en rojo. Sin elementos no se muestra.
 */
export default function ActionMenu({ items, label = 'Más acciones', className = '' }) {
  const list = items.filter(Boolean);
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const trigger = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    wrap.current?.querySelector('[role="menuitem"]')?.focus();
    const away = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  if (!list.length) return null;

  const close = () => { setOpen(false); trigger.current?.focus(); };
  const onMenuKey = (e) => {
    const els = [...wrap.current.querySelectorAll('[role="menuitem"]')];
    const i = els.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: els.length - 1 }[e.key];
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (e.key === 'Tab') setOpen(false);
    else if (to !== undefined) { e.preventDefault(); els[(to + els.length) % els.length].focus(); }
  };

  const renderItem = ({ label: text, onClick, icon: Icon, danger }) => (
    <button
      key={text}
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={() => { close(); onClick(); }}
      className={`flex w-full items-center gap-2.5 rounded-lg px-3 h-11 lg:h-9 text-left text-sm font-medium focus:outline-none ${danger
        ? 'text-danger-700 hover:bg-danger-50 focus:bg-danger-50 dark:text-danger-400 dark:hover:bg-danger-950/40 dark:focus:bg-danger-950/40'
        : 'text-ink hover:bg-surface-muted focus:bg-surface-muted'}`}
    >
      {Icon && <Icon size={16} aria-hidden="true" className="shrink-0" />}
      {text}
    </button>
  );
  const safe = list.filter(i => !i.danger);
  const risky = list.filter(i => i.danger);

  return (
    <div ref={wrap} className={`relative ${className}`}>
      <Button
        ref={trigger}
        variant="secondary"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(o => !o)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); } }}
        className="h-11 lg:h-10 gap-2 w-full"
      >
        <MoreHorizontal size={16} aria-hidden="true" /> {label}
        <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </Button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKey}
          className="absolute right-0 top-full z-30 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-1 shadow-lg"
        >
          {safe.map(renderItem)}
          {safe.length > 0 && risky.length > 0 && <div role="separator" className="my-1 border-t border-line" />}
          {risky.map(renderItem)}
        </div>
      )}
    </div>
  );
}
