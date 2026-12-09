import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export function Table({ children, className = '', scrollLabel }) {
  const scroll = useRef(null);
  const [position, setPosition] = useState({ start: true, end: true });

  useEffect(() => {
    if (!scrollLabel) return;
    const element = scroll.current;
    const measure = () => {
      const start = element.scrollLeft < 2;
      const end = element.scrollWidth - element.clientWidth - element.scrollLeft < 2;
      setPosition((value) => value.start === start && value.end === end ? value : { start, end });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    observer?.observe(element.firstElementChild);
    element.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      observer?.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [scrollLabel]);

  const move = (direction) => {
    const element = scroll.current;
    element.scrollBy({ left: direction * element.clientWidth * 0.75 });
  };

  return (
    <>
      {scrollLabel && !(position.start && position.end) && (
        <div role="group" aria-label={'Desplazar ' + scrollLabel} className="flex items-center justify-end gap-1 border-b border-line bg-surface px-2">
          <span className="mr-1 text-xs font-semibold text-ink-muted">Columnas</span>
          {[[ChevronLeft, 'Ver columnas anteriores', -1, position.start], [ChevronRight, 'Ver columnas siguientes', 1, position.end]]
            .map(([Icon, label, direction, disabled]) => (
              <button key={label} type="button" aria-label={label} aria-disabled={disabled}
                className="ui-button grid h-9 w-9 place-items-center rounded-md text-ink-soft hover:bg-surface-muted aria-disabled:opacity-35"
                onClick={() => { if (!disabled) move(direction); }}>
                <Icon size={18} aria-hidden="true" />
              </button>
            ))}
        </div>
      )}
      <div ref={scroll} className="w-full overflow-x-auto overscroll-x-contain focus-visible:outline-offset-[-2px]"
        role={scrollLabel ? 'region' : undefined} aria-label={scrollLabel} tabIndex={scrollLabel ? 0 : undefined}>
        <table className={'w-full border-collapse tabular-nums ' + className}>
          {children}
        </table>
      </div>
    </>
  );
}


/**
 * Table header component
 */
export function TableHeader({ children, className = '' }) {
  return (
    <thead className={`bg-surface-muted border-b border-line ${className}`}>
      {children}
    </thead>
  );
}

/**
 * Table row component
 */
export function TableRow({ children, className = '', hover = true }) {
  return (
    <tr className={`border-b border-line last:border-b-0 ${hover ? 'hover:bg-brand-50/60 dark:hover:bg-brand-400/10 focus-within:bg-brand-50/60 dark:focus-within:bg-brand-400/10 transition-colors' : ''} ${className}`}>
      {children}
    </tr>
  );
}

/**
 * Table cell component (th o td)
 */
export function TableCell({ children, as = 'td', className = '', ...props }) {
  const Component = as;
  const baseClass = as === 'th' 
    ? 'px-4 py-3 text-left text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider'
    : 'px-4 py-3 text-sm text-gray-900 dark:text-gray-100';
  
  return (
    <Component scope={as === 'th' ? 'col' : undefined} className={`${baseClass} ${className}`} {...props}>
      {children}
    </Component>
  );
}
